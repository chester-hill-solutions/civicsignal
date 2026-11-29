#!/usr/bin/env python3
"""Archive a historical Canada Gazette Part III volume and locate bilingual Acts."""

import argparse
from datetime import date, datetime, timezone
from functools import partial
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import parse_qs, urlencode, urljoin, urlsplit

from lib.parliament_intake import archive_inventory, replay_inventory


SPEC = importlib.util.spec_from_file_location("gazette_part_three", Path(__file__).with_name("gazette-part-three.py"))
gazette = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(gazette)

COLLECTION = "gazette-part-three-history"
PUBLICATIONS_CATALOGUE = "https://publications.gc.ca/site/eng/9.500170/publication.html"
PUBLICATIONS_PDF = r"https://publications\.gc\.ca/collections/collection_[0-9]{{4}}/gazette/SP2-11-{volume}-{issue}\.pdf"
PUBLICATIONS_NOTICE = "https://publications.gc.ca/site/archivee-archived.html"
CHAPTER = {"en": "chapter", "fr": "chapitre"}
RANGE_JOIN = {"en": "to", "fr": "à"}
PAIR_JOIN = {"en": "and", "fr": "et"}
PRINTED_CHAPTER = re.compile(r"^[ \t]*(?:[0-9]+[ \t]+)?CHAPTER[ \t]+([1-9][0-9]*)"
                             r"[ \t]+CHAPITRE[ \t]+([1-9][0-9]*)(?:[ \t]+[0-9]+)?[ \t]*$", re.M)
PRINTED_YEAR = re.compile(r"\bSTATUTES OF CANADA\s+([0-9]{4})[ \t]+LOIS DU CANADA \(([0-9]{4})\)")


def mirror_pdf_url(url):
    return bool(re.fullmatch(PUBLICATIONS_PDF.format(volume=r"[1-9]\d*", issue=r"[1-9]\d*"), url))


def mirror_notice_url(pdf):
    return PUBLICATIONS_NOTICE + "?" + urlencode({"url": pdf})


def source_kind(url):
    if url == PUBLICATIONS_CATALOGUE:
        return "text/html", gazette.MAX_HTML_BYTES
    if mirror_pdf_url(url):
        return "application/pdf", gazette.MAX_PDF_BYTES
    if url.startswith(PUBLICATIONS_NOTICE + "?"):
        targets = parse_qs(urlsplit(url).query).get("url", [])
        if len(targets) == 1 and mirror_pdf_url(targets[0]) and mirror_notice_url(targets[0]) == url:
            return "text/html", gazette.MAX_HTML_BYTES
    return gazette.source_kind(url)


def fetch_source(url):
    if url.startswith(gazette.GAZETTE + "/"):
        return gazette.fetch_url(url)
    media, limit = source_kind(url)
    headers = {"Accept": media, "User-Agent": "CivicSignal Canada Gazette intake/1.0"}
    if media == "application/pdf":
        headers["Referer"] = mirror_notice_url(url)
    request = gazette.Request(url, headers=headers)
    with gazette.build_opener(gazette.NoRedirect()).open(request, timeout=30) as response:
        if response.status != 200 or response.headers.get_content_type() != media:
            raise ValueError(f"Unexpected Government of Canada Publications response from {url}")
        body = response.read(limit + 1)
    if not 0 < len(body) <= limit:
        raise ValueError(f"Government of Canada Publications response is empty or exceeds bounds: {url}")
    return body


def mirror_issue_pdf(archive, issue):
    document = gazette.tree(archive.decode("utf-8-sig"))
    pattern = PUBLICATIONS_PDF.format(volume=issue["volume"], issue=issue["number"])
    urls = {urljoin(PUBLICATIONS_CATALOGUE, link.attrs["href"]) for link in gazette.find_links(document)}
    matches = sorted(url for url in urls if re.fullmatch(pattern, url))
    if len(matches) != 1:
        raise ValueError("Government of Canada Publications does not list exactly one matching Part III issue PDF")
    return {**issue, "indexedPdfUrl": issue["pdfUrl"], "pdfUrl": matches[0]}


def check_mirror_notice(body, notice_url, pdf_url):
    document = gazette.tree(body.decode("utf-8-sig"))
    if not any(urljoin(notice_url, link.attrs["href"]) == pdf_url for link in gazette.find_links(document)):
        raise ValueError("The Government of Canada archival notice does not link to the listed Part III PDF")


def indexed_chapters(cell, language, year):
    chunks = cell.findall(lambda node: node.tag == "li")
    if chunks:
        numbers = [chapter_label(chunk, language, year) for chunk in chunks]
        if len(numbers) != len(set(numbers)):
            raise ValueError("Repeated chapter in the Part III issue index")
        return sorted(numbers)
    join = rf"({RANGE_JOIN[language]}|{PAIR_JOIN[language]})"
    match = re.fullmatch(rf"(?:{CHAPTER[language]}\s+)?([1-9][0-9]*)(?:\s+{join}\s+([1-9][0-9]*))?",
                         cell.text(), re.I)
    if not match:
        raise ValueError(f"Unrecognized Part III chapter range: {cell.text()}")
    first, last = int(match[1]), int(match[3] or match[1])
    if match[2] and match[2].lower() == PAIR_JOIN[language]:
        if last <= first:
            raise ValueError("Invalid Part III issue chapter pair")
        return [first, last]
    if not 0 <= last - first < gazette.MAX_CHAPTERS:
        raise ValueError("Invalid Part III issue chapter range")
    return list(range(first, last + 1))


def chapter_label(chunk, language, year):
    links = gazette.find_links(chunk)
    label = re.fullmatch(rf"{CHAPTER[language]}\s+([1-9][0-9]*)", chunk.text(), re.I)
    if label:
        return int(label[1])
    citation = re.fullmatch(rf".+\s+\({gazette.CITATION[language]}\)", links[0].text(), re.I) if len(links) == 1 else None
    if citation and int(citation[1]) == year:
        return int(citation[2])
    if len(links) == 1:
        url = urlsplit(links[0].attrs["href"])
        path = re.fullmatch(rf"{gazette.ANNUAL_PATH[language]}{year}_([1-9]\d*)/?", url.path, re.I)
        if (path and url.scheme in {"http", "https"} and url.netloc in {gazette.JUSTICE, "laws.justice.gc.ca"}
                and not url.query and not url.fragment):
            number = int(path[1])
            numbered = re.fullmatch(rf".+\s+\({gazette.CITATION[language]}\)\d+", links[0].text(), re.I)
            truncated = re.fullmatch(rf".+\s+\(L\.C\.\s+{year},\s+c", links[0].text(), re.I) if language == "fr" else None
            if truncated or (numbered and (int(numbered[1]), int(numbered[2])) == (year, number)):
                return number
    raise ValueError(f"Unrecognized Part III {language} chapter label: {chunk.text()}")


def issue_index(body, year, language, url):
    main = gazette.main_content(body, language)
    heading = main.find(lambda node: node.tag == "h1")
    volume = re.search(r"\bVolume\s+([1-9][0-9]*)$", heading.text(), re.I) if heading else None
    caption = main.find(lambda node: node.tag == "caption" and node.attrs.get("id") == "a01")
    table = caption.parent.find(lambda node: node.tag == "tbody") if caption and caption.parent.tag == "table" else None
    if not volume or not table:
        raise ValueError(f"Missing official {language} Part III volume index: {url}")
    rows = {}
    for row in table.children:
        cells = [cell for cell in row.children if cell.tag == "td"]
        if row.tag != "tr" or len(cells) != 3:
            raise ValueError(f"Unrecognized Part III issue row: {url}")
        links = gazette.find_links(cells[2])
        pdf = urljoin(url, links[0].attrs["href"]) if len(links) == 1 else ""
        identity = gazette.pdf_identity(pdf)
        if not identity or (int(identity[1]), int(identity[2])) != (year, int(volume[1])) or int(identity[3]) == 0:
            raise ValueError(f"Part III PDF identity does not match the volume index: {pdf}")
        number = int(identity[3])
        if number in rows:
            raise ValueError(f"Repeated Part III issue number: {pdf}")
        rows[number] = {"volume": int(volume[1]), "number": number, "pdfUrl": pdf,
                        "publicationDate": date.fromisoformat(cells[0].attrs["data-order"]).isoformat(),
                        "chapters": indexed_chapters(cells[1], language, year)}
    if not rows:
        raise ValueError(f"No issue PDFs listed in {url}")
    return rows


def verify_issue_cover(pdf, issue, year, dates):
    cover = gazette.extract_cover(pdf)
    verified = []
    for day in sorted(set(dates.values())):
        candidate = {**issue, "publicationDate": day}
        if dates["en"] != dates["fr"]:
            candidate["indexPublicationDates"] = dates
        for cover_year in sorted({year, date.fromisoformat(day).year}):
            chapters = {(cover_year, number) for number in issue["chapters"]}
            try:
                gazette.verify_cover(pdf, candidate, chapters, extract=lambda _: cover)
            except ValueError:
                continue
            if cover_year != year:
                candidate["coverStatuteYear"] = cover_year
            verified.append(candidate)
            break
    if len(verified) != 1:
        raise ValueError(f"Unable to reconcile the bilingual index with the PDF cover: {issue['pdfUrl']}")
    return verified[0]


def chapter_pages(pdf, issue, year):
    extract = subprocess.run(["pdftotext", "-layout", "-", "-"], input=pdf, capture_output=True, timeout=90)
    if extract.returncode or not 0 < len(extract.stdout) <= 48 * 1024**2:
        raise ValueError(f"Part III PDF text extraction failed within bounds: {issue['pdfUrl']}")
    expected = set(issue["chapters"])
    pages = {}
    for page, text in enumerate(extract.stdout.decode("utf-8").split("\f"), 1):
        if "coverStatuteYear" in issue and PRINTED_YEAR.findall(text) != [(str(year), str(year))]:
            continue
        for english, french in PRINTED_CHAPTER.findall(text):
            if english != french:
                raise ValueError(f"Printed chapter editions disagree on page {page}: {issue['pdfUrl']}")
            if int(english) in expected:
                pages.setdefault(int(english), page)
    return pages


def collect(_unused, fetch, *, year, selected_issue=None, mirror_issue=None):
    indexes = {language: f"{gazette.GAZETTE}/rp-pr/p3/{year}/index-{code}.html"
               for language, code in gazette.LANGUAGES.items()}
    listed = {language: issue_index(fetch(url), year, language, url) for language, url in indexes.items()}
    identities = {language: {number: (issue["volume"], issue["pdfUrl"], issue["chapters"])
                             for number, issue in editions.items()} for language, editions in listed.items()}
    if identities["en"] != identities["fr"]:
        raise ValueError(f"English and French Part III indexes disagree for {year}")
    index = listed["en"]
    if selected_issue is not None and selected_issue not in index:
        raise ValueError(f"Issue {selected_issue} is absent from the official Part III index for {year}")
    selected = index.items() if selected_issue is None else [(selected_issue, index[selected_issue])]
    if mirror_issue is not None and mirror_issue not in dict(selected):
        raise ValueError(f"The selected Part III scope has no issue {mirror_issue} to acquire from Publications Canada")
    issues = []
    acts = {}
    unlocated = []
    chapters = set()
    for issue_number, issue in sorted(selected):
        overlap = chapters.intersection(issue["chapters"])
        if overlap:
            raise ValueError(f"Duplicate chapters across Part III issues: {sorted(overlap)}")
        chapters.update(issue["chapters"])
        if issue_number == mirror_issue:
            issue = mirror_issue_pdf(fetch(PUBLICATIONS_CATALOGUE), issue)
            notice_url = mirror_notice_url(issue["pdfUrl"])
            check_mirror_notice(fetch(notice_url), notice_url, issue["pdfUrl"])
        pdf = fetch(issue["pdfUrl"])
        dates = {language: editions[issue_number]["publicationDate"] for language, editions in listed.items()}
        issue = verify_issue_cover(pdf, issue, year, dates)
        issue = {**issue, "pdfSha256": sha256(pdf).hexdigest()}
        issues.append(issue)
        pages = chapter_pages(pdf, issue, year)
        for number in issue["chapters"]:
            if number not in pages:
                unlocated.append({"chapter": number, "pdfUrl": issue["pdfUrl"]})
                continue
            acts[number] = {"statuteYear": year, "chapter": number, "volume": issue["volume"],
                            "issueNumber": issue["number"], "publicationDate": issue["publicationDate"],
                            "pdfUrl": issue["pdfUrl"], "pdfSha256": issue["pdfSha256"], "pdfPage": pages[number],
                            "citations": {"en": f"S.C. {year}, c. {number}", "fr": f"L.C. {year}, ch. {number}"}}
    packet = {"schemaVersion": 1, "collection": COLLECTION, "year": year,
            "observedAt": datetime.now(timezone.utc).isoformat(), "indexes": indexes, "issues": issues,
            "coverage": {"complete": not unlocated, "issues": len(issues), "indexedChapters": len(chapters),
                         "verifiedBilingualChapterPages": len(acts), "unlocatedChapters": unlocated},
            "records": [acts[number] for number in sorted(acts)]}
    if selected_issue is not None:
        packet["selectedIssue"] = selected_issue
        packet["editionDenominator"] = {"issues": len(index),
                                       "chapters": sum(len(issue["chapters"]) for issue in index.values())}
    if mirror_issue is not None:
        packet["mirrorIssue"] = mirror_issue
        packet["mirrorCatalogue"] = PUBLICATIONS_CATALOGUE
    return packet


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--year", type=int)
    parser.add_argument("--issue", type=int, help="Verify one indexed issue in a separate output archive")
    parser.add_argument("--mirror-issue", type=int, help="Acquire one issue from the official Publications Canada catalogue")
    args = parser.parse_args()
    try:
        if args.verify_archive:
            manifest = json.loads(args.verify_archive.read_bytes())
            year = manifest["year"]
            selected_issue = manifest.get("selectedIssue")
            mirror_issue = manifest.get("mirrorIssue")
            if args.year is not None and args.year != year:
                parser.error("--year disagrees with the archived volume")
            if args.issue is not None and args.issue != selected_issue:
                parser.error("--issue disagrees with the archived selection")
            if args.mirror_issue is not None and args.mirror_issue != mirror_issue:
                parser.error("--mirror-issue disagrees with the archived acquisition")
        else:
            year = args.year
            selected_issue = args.issue
            mirror_issue = args.mirror_issue
        if type(year) is not int or not 1998 <= year <= 2099:
            parser.error("A Canada Gazette volume year from 1998 onward is required")
        collector = partial(collect, year=year, selected_issue=selected_issue, mirror_issue=mirror_issue)
        if args.verify_archive:
            result = replay_inventory(args.verify_archive, COLLECTION, collector, lambda url: source_kind(url)[1])
        else:
            packet = archive_inventory(args.output, None, collector, fetch_source, retain_complete=True)
            result = {"year": packet["year"], "coverage": packet["coverage"]}
        print(json.dumps(result))
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
