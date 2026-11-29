#!/usr/bin/env python3
"""Archive Justice Laws' current bilingual Annual Statutes catalogue and as-enacted Acts."""

import argparse
from datetime import date, datetime, timezone
from functools import partial
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import cls, tree
from lib.parliament_intake import archive_inventory


COLLECTION = "justice-annual-statutes"
ORIGIN = "https://laws-lois.justice.gc.ca"
LANGUAGES = {"en": ("/eng/annualstatutes/", "Annual Statutes", "FullText.html", "c.", "S.C."),
             "fr": ("/fra/LoisAnnuelles/", "Lois annuelles", "TexteComplet.html", "ch.", "L.C.")}
ASSENT = {"en": r"Assented to", "fr": r"Sanctionnée(?: le)?"}
BILL = {"en": "Bill", "fr": "Projet de loi"}
MAX_INDEX_BYTES = 2 * 1024**2
MAX_ACT_BYTES = 16 * 1024**2
MAX_RUN_BYTES = 128 * 1024**2
DEFAULT_CHAPTERS = 48
MAX_CHAPTERS = 64


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def source_policy(url):
    part = urlsplit(url)
    if f"{part.scheme}://{part.netloc}" == ORIGIN and not part.query and not part.fragment:
        for base, _, fulltext, _, _ in LANGUAGES.values():
            if re.fullmatch(rf"{base}(?:index[0-9]{{4}}\.html|[0-9]{{4}}_[1-9][0-9]{{0,3}}/)?", part.path, re.I):
                return MAX_INDEX_BYTES
            if re.fullmatch(rf"{base}[0-9]{{4}}_[1-9][0-9]{{0,3}}/{re.escape(fulltext)}", part.path, re.I):
                return MAX_ACT_BYTES
    raise ValueError(f"Invalid Justice Laws annual statutes source URL: {url}")


def fetch_url(url):
    limit = source_policy(url)
    request = Request(url, headers={"Accept": "text/html", "User-Agent": "CivicSignal Justice Laws intake/1.0"})
    with build_opener(NoRedirect()).open(request, timeout=18) as response:
        if response.status != 200 or response.headers.get_content_type() != "text/html":
            raise OSError(f"Unexpected response for {url}: HTTP {response.status}, {response.headers.get_content_type()}")
        body = response.read(limit + 1)
    if not 0 < len(body) <= limit:
        raise OSError(f"Empty source or {limit}-byte bound exceeded: {url}")
    return body


def main_content(body, language):
    document = tree(body.decode("utf-8-sig"))
    html = document.find(lambda node: node.tag == "html")
    main = document.find(lambda node: node.tag == "main")
    if not html or html.attrs.get("lang", "").split("-", 1)[0] != language or not main:
        raise ValueError(f"Missing {language} Justice Laws document content")
    return main


def heading(node):
    title = node.find(lambda item: item.tag == "h1" and item.attrs.get("id") == "wb-cont")
    return title.text() if title else ""


def links(node):
    return node.findall(lambda item: item.tag == "a" and item.attrs.get("href"))


def advertised_years(body, language, source):
    base, label, _, _, _ = LANGUAGES[language]
    main = main_content(body, language)
    if heading(main) != label:
        raise ValueError(f"Invalid Justice Laws Annual Statutes landing page: {source}")
    years = {}
    for link in links(main):
        url = urljoin(source, link.attrs["href"])
        found = re.fullmatch(rf"{re.escape(ORIGIN + base)}index([0-9]{{4}})\.html", url, re.I)
        if found:
            year = int(found[1])
            if not link.text().startswith(str(year)) or year in years or not 2001 <= year <= 2200:
                raise ValueError(f"Unexpected Annual Statutes year link: {url}")
            years[year] = url
    if not years:
        raise ValueError(f"No Annual Statutes years advertised at {source}")
    return years


def assent_date(value, language, year):
    if not value:
        return None
    match = re.fullmatch(rf"{ASSENT[language]} ([0-9]{{4}}-[0-9]{{2}}-[0-9]{{2}})", value)
    if not match or date.fromisoformat(match[1]).year != year:
        raise ValueError(f"Unrecognized Justice Laws assent date: {value}")
    return match[1]


def catalogue(body, year, language, source):
    base, label, _, abbreviation, _ = LANGUAGES[language]
    main = main_content(body, language)
    if heading(main) != f"{year} {label}":
        raise ValueError(f"Justice Laws yearly catalogue identity differs at {source}")
    entries = main.findall(lambda item: cls(item, "annual"))
    chapters = {}
    for row in entries:
        left = row.find(lambda item: cls(item, "annualLeft"))
        right = row.find(lambda item: cls(item, "annualRight"))
        marker = "".join(segment for segment in left.segments if isinstance(segment, str)) if left else ""
        chapter = re.fullmatch(rf"{year}, {re.escape(abbreviation)} ([1-9][0-9]{{0,3}})", " ".join(marker.split()))
        candidates = links(left) if left else []
        if not chapter or len(candidates) != 1 or not candidates[0].text():
            raise ValueError(f"Malformed Annual Statutes chapter entry at {source}")
        number = int(chapter[1])
        cited = urljoin(source, candidates[0].attrs["href"])
        canonical = ORIGIN + base + f"{year}_{number}/"
        if cited.casefold() not in {canonical.casefold(), canonical[:-1].casefold()} or number in chapters:
            raise ValueError(f"Invalid or duplicate Annual Statutes chapter link: {cited}")
        bill = row.find(lambda item: cls(item, "bill"))
        indicated = re.fullmatch(rf"\({BILL[language]} ([CS]-[1-9][0-9]*[A-Z]?) ?\)",
                                 bill.text().replace("–", "-")) if bill else None
        if bill and not indicated:
            raise ValueError(f"Unrecognized Annual Statutes bill identifier at {cited}")
        chapters[number] = {"title": candidates[0].text(), "catalogueUrl": source, "listedUrl": cited, "contentsUrl": canonical,
                            "billNumber": indicated[1] if indicated else None,
                            "assentDate": assent_date(right.text(), language, year) if right else None}
    if not chapters:
        raise ValueError(f"Annual Statutes catalogue contains no recognized chapters: {source}")
    return chapters


def use_document_heading(main, year, chapter, language, listed_title, schema_version):
    _, _, _, abbreviation, citation = LANGUAGES[language]
    suffix = f"{citation} {year}, {abbreviation} {chapter}"
    title = heading(main)
    omitted = schema_version >= 3 and title == f"{listed_title} ()"
    if not omitted and not title.endswith(f" ({suffix})"):
        raise ValueError("Justice Laws chapter heading does not match the indexed identity")
    return suffix


def acquire_edition(raw_fetch, year, chapter, language, edition, schema_version):
    source = edition["contentsUrl"]
    base = source
    try:
        contents = raw_fetch(source)
        main = main_content(contents, language)
        citation = use_document_heading(main, year, chapter, language, edition["title"], schema_version)
        header = main.find(lambda item: item.attrs.get("id") == "printAll")
        fulltext = base + LANGUAGES[language][2]
        listed = [urljoin(base, link.attrs["href"]) for link in links(header)] if header else []
        if listed.count(fulltext) != 1:
            raise ValueError("Justice Laws contents lacks its expected public full-text link")
        source = fulltext
        document = raw_fetch(source)
        main = main_content(document, language)
        use_document_heading(main, year, chapter, language, edition["title"], schema_version)
        container = main.find(lambda item: item.attrs.get("id") == "docCont")
        intro = container.find(lambda item: cls(item, "intro")) if container else None
        identity = intro.find(lambda item: cls(item, "ChapterNumber")) if intro else None
        assent = intro.find(lambda item: cls(item, "AssentedDate")) if intro else None
        published_assent = assent_date(assent.text(), language, year) if assent else None
        chapter_verified = identity is not None and identity.text() == citation
        if identity is None and schema_version >= 2 and intro:
            # Some official editions cite the chapter in the page heading only.
            # Match the printed Act title and assent to the index as well.
            title = intro.find(lambda item: cls(item, "Title-of-Act"))
            chapter_verified = (title is not None and title.text() == edition["title"]
                                and published_assent is not None and published_assent == edition["assentDate"]
                                and container.find(lambda item: cls(item, "sectionLabel")) is not None)
        if not chapter_verified or not container.find(lambda item: cls(item, "LongTitle")):
            raise ValueError("Justice Laws full text lacks the indexed chapter identity or legislative content")
        if edition["assentDate"] and published_assent and published_assent != edition["assentDate"]:
            raise ValueError("Justice Laws catalogue and full text give different royal assent dates")
        return {"status": "verified", "url": fulltext, "sha256": sha256(document).hexdigest(),
                "bytes": len(document), "assentDate": published_assent, "citation": citation}
    except (OSError, ValueError) as error:
        return {"status": "unavailable" if isinstance(error, OSError) else "invalid", "url": source,
                "reason": str(error)[-1200:]}


def collect(_unused, fetch, *, max_chapters=DEFAULT_CHAPTERS, requested=(), requested_year=None, schema_version=3):
    remaining = MAX_RUN_BYTES

    def bounded(url):
        nonlocal remaining
        limit = source_policy(url)
        if remaining < limit:
            raise OSError("Annual Statutes run byte budget exhausted")
        body = fetch(url)
        if not 0 < len(body) <= limit:
            raise OSError(f"Empty source or {limit}-byte bound exceeded: {url}")
        remaining -= len(body)
        return body

    roots = {language: ORIGIN + spec[0] for language, spec in LANGUAGES.items()}
    advertised = {language: advertised_years(bounded(url), language, url) for language, url in roots.items()}
    if requested_year is None:
        year = max(advertised["en"])
        if year != max(advertised["fr"]):
            raise ValueError("English and French Justice Laws catalogues disagree on the latest available year")
    else:
        year = requested_year
        if any(year not in urls for urls in advertised.values()):
            raise ValueError("Requested year is absent from the official bilingual Annual Statutes index")
    indexes = {language: urls[year] for language, urls in advertised.items()}
    editions = {language: catalogue(bounded(url), year, language, url) for language, url in indexes.items()}
    en, fr = editions["en"], editions["fr"]
    if set(en) != set(fr):
        raise ValueError("English and French Annual Statutes chapter inventories disagree")
    if not 1 <= max_chapters <= MAX_CHAPTERS or len(requested) != len(set(requested)) or len(requested) > max_chapters:
        raise ValueError(f"Select at most {MAX_CHAPTERS} distinct chapters per intake")
    if set(requested) - set(en):
        raise ValueError("A requested chapter is absent from the official bilingual catalogue")
    selected = set(requested or sorted(en, reverse=True)[:max_chapters])
    records = []
    paired = 0
    gaps = []
    for chapter in sorted(en):
        versions = {language: rows[chapter] for language, rows in editions.items()}
        facts = {}
        for field in ("billNumber", "assentDate"):
            values = {row[field] for row in versions.values() if row[field] is not None}
            if len(values) > 1:
                raise ValueError(f"English and French Annual Statutes {field} differs for chapter {chapter}")
            facts[field] = next(iter(values), None)
        if chapter in selected:
            for language, edition in versions.items():
                edition["document"] = acquire_edition(bounded, year, chapter, language, edition, schema_version)
                if edition["document"]["status"] != "verified":
                    gaps.append({"chapter": chapter, "language": language, **edition["document"]})
            paired += all(edition["document"]["status"] == "verified" for edition in versions.values())
        records.append({"key": f"{year}:{chapter}", "year": year, "chapter": chapter, **facts, "editions": versions})
    numbering = sorted(set(range(1, max(en) + 1)) - set(en))
    selection = {"maxChapters": max_chapters, "requested": list(requested)}
    if requested_year is not None:
        selection["year"] = requested_year
    return {"schemaVersion": schema_version, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "year": year, "catalogues": {"roots": roots, "yearIndexes": indexes},
            "selection": selection,
            "coverage": {"listedChapters": len(en), "selectedChapters": len(selected), "verifiedBilingualActs": paired,
                         "unselectedChapters": sorted(set(en) - selected), "numberingGaps": numbering,
                         "documentGaps": gaps, "complete": paired == len(en) and not numbering}, "records": records}


def verify_archive(output):
    raw = output.read_bytes()
    digest = sha256(raw).hexdigest()
    packet = json.loads(raw)
    root = output.parent / "sources"
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw:
        raise ValueError("Annual Statutes manifest differs from the archived inventory")
    if datetime.fromisoformat(packet["observedAt"]).utcoffset() is None:
        raise ValueError("Annual Statutes observation must have a timezone")
    sources = {row["url"]: row for row in packet["sources"]}
    if len(sources) != len(packet["sources"]):
        raise ValueError("Duplicate Annual Statutes source URL")
    failures = {gap["url"]: gap["reason"] for gap in packet["coverage"]["documentGaps"] if gap["status"] == "unavailable"}

    def replay(url):
        row = sources.pop(url, None)
        if not row and url in failures:
            raise OSError(failures[url])
        if not row or not re.fullmatch(r"[a-f0-9]{64}", row["sha256"]):
            raise ValueError(f"Missing retained Annual Statutes source: {url}")
        key, size = row["sha256"], row["bytes"]
        path = root / "objects" / key[:2] / key
        if type(size) is not int or not 0 < size <= source_policy(url) or path.stat().st_size != size:
            raise ValueError(f"Invalid retained Annual Statutes source size: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != key:
            raise ValueError(f"Invalid retained Annual Statutes source hash: {url}")
        return body

    selection = packet["selection"]
    if packet["schemaVersion"] not in (1, 2, 3):
        raise ValueError("Unknown Annual Statutes manifest version")
    expected = collect(None, replay, max_chapters=selection["maxChapters"], requested=selection["requested"],
                       requested_year=selection.get("year"), schema_version=packet["schemaVersion"])
    expected["observedAt"] = packet["observedAt"]
    if sources or expected != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("Annual Statutes manifest differs from a replay of the retained publisher evidence")
    return {"collection": COLLECTION, "manifestSha256": digest, "observedAt": packet["observedAt"],
            "year": packet["year"], "coverage": packet["coverage"], "sourcesVerified": len(packet["sources"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    operation = parser.add_mutually_exclusive_group(required=True)
    operation.add_argument("--output", type=Path)
    operation.add_argument("--verify-archive", type=Path)
    parser.add_argument("--year", type=int, help="Select an advertised historical year for a separate archive")
    parser.add_argument("--max-chapters", type=int, default=DEFAULT_CHAPTERS)
    parser.add_argument("--chapter", type=int, action="append", default=[])
    args = parser.parse_args()
    try:
        if args.verify_archive:
            if args.year is not None:
                parser.error("archive replay uses the year in the retained manifest")
            print(json.dumps(verify_archive(args.verify_archive)))
            return
        fetch = partial(collect, max_chapters=args.max_chapters, requested=args.chapter, requested_year=args.year)
        packet = archive_inventory(args.output, None, fetch, fetch_url, retain_complete=True)
        print(f"Archived {packet['coverage']['verifiedBilingualActs']} bilingual Acts from the {packet['year']} annual catalogue")
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
