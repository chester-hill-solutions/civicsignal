#!/usr/bin/env python3
"""Reconcile bilingual public appropriation Acts with their enacted chapter originals."""

import argparse
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "federal-appropriation-acts"
LANGUAGES = ("en", "fr")
TABLES = {"en": "https://laws-lois.justice.gc.ca/PDF/tops/eng/A.pdf",
          "fr": "https://laws-lois.justice.gc.ca/PDF/tops/fra/C.pdf"}
SUPPLY = {"en": "https://www.canada.ca/en/treasury-board-secretariat/services/planned-government-spending/appropriation-acts.html",
          "fr": "https://www.canada.ca/fr/secretariat-conseil-tresor/services/depenses-prevues/lois-credits.html"}
PERIOD = r"(\d{4})\s*[-–—‑]\s*(\d{4}|\d{2})"
TITLE = {"en": rf"Appropriation\s+Act\s+No\.?\s*(\d+)\s*,?\s*{PERIOD}",
         "fr": rf"Loi\s+de\s+crédits?\s+n[oº°]\s*(\d+)\s+pour\s+{PERIOD}"}
REGISTER = {"en": rf"^\s*—\s*No\.?\s*(\d+)\s*,\s*{PERIOD}\s*,\s*(\d{{4}})\s*,\s*c\.\s*(\d+)\b",
            "fr": rf"^\s*—\s*n[oº°]\s*(\d+)\s+pour\s+{PERIOD}\s*,\s*(\d{{4}})\s*,\s*ch\.\s*(\d+)\b"}
ASSENT = {"en": r"\[\s*Assented\s*to\s*(\d{1,2})(?:st|nd|rd|th)?\s*([a-z]+)\s*,?\s*(\d{4})\s*\]",
          "fr": r"\[\s*Sanctionnée?\s+le\s+(\d{1,2})(?:er)?\s+([a-zéû]+)\s+(\d{4})\s*\]"}
MONTHS = {"en": "january february march april may june july august september october november december".split(),
          "fr": "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split()}
BILL = re.compile(r"/Bills/(\d{2})(\d)/Government/(C-[1-9]\d*)/", re.I)
FIRST_CALENDAR_YEAR = 1998
MAX_SOURCE_BYTES = 8 * 1024**2
MAX_GAZETTE_PDF_BYTES = 24 * 1024**2


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def byte_limit(url):
    if url not in (*TABLES.values(), *SUPPLY.values()):
        raise ValueError(f"Unexpected appropriation catalogue URL: {url}")
    return MAX_SOURCE_BYTES


def fetch(url):
    limit = byte_limit(url)
    media = "application/pdf" if url in TABLES.values() else "text/html"
    request = Request(url, headers={"Accept": media, "User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
    with build_opener(NoRedirect()).open(request, timeout=30) as response:
        body = response.read(limit + 1)
        if response.status != 200 or response.headers.get_content_type() != media or not 0 < len(body) <= limit:
            raise ValueError(f"Unexpected appropriation catalogue response: {url}")
    return body


def print_pdf(body, first=None, last=None):
    if not body.startswith(b"%PDF-"):
        raise ValueError("Appropriation source is missing its PDF signature")
    pages = [] if first is None else ["-f", str(first), "-l", str(last)]
    result = subprocess.run(["pdftotext", "-raw", *pages, "-", "-"], input=body, capture_output=True, timeout=120)
    if result.returncode != 0:
        raise ValueError("Could not extract the archived appropriation PDF")
    return result.stdout.decode("utf-8").replace("\ufeff", " ")


def fiscal_key(number, start, end):
    year = int(start)
    if int(end) != (year + 1) % (100 if len(end) == 2 else 10000):
        raise ValueError(f"Invalid appropriation fiscal period: {start}-{end}")
    return year, int(number)


def statute_register(body, language):
    rows, revision = {}, None
    labels = {"en": "Appropriation Acts", "fr": "Crédits, Lois de"}
    for page, text in enumerate(print_pdf(body).split("\f"), 1):
        if page == 1:
            revision = " ".join(text.splitlines()[2].split())
        if labels[language] not in text:
            continue
        for match in re.finditer(REGISTER[language], text, re.M | re.I):
            number, start, end, calendar, chapter = match.groups()
            if int(calendar) < FIRST_CALENDAR_YEAR:
                continue
            key = fiscal_key(number, start, end)
            if key in rows:
                raise ValueError(f"Duplicate {language} appropriation in the Justice table: {key}")
            rows[key] = {"year": int(calendar), "chapter": int(chapter), "pdfPage": page, "printedLine": match[0].strip()}
    if not rows or not revision:
        raise ValueError(f"Justice table did not identify {language} appropriation Acts")
    return rows, revision


def supply_index(body, language):
    root = tree(body.decode("utf-8-sig"))
    html = root.find(lambda node: node.tag == "html")
    main = root.find(lambda node: node.tag == "main")
    if not html or html.attrs.get("lang", "").split("-", 1)[0] != language or not main:
        raise ValueError(f"Treasury Board's {language} supply index has an unexpected identity")
    rows = {}
    for node in main.findall(lambda item: item.tag == "li"):
        if any(child is not node and child.tag == "li" for child in node.walk()):
            continue
        title = re.match(TITLE[language], node.text(), re.I)
        if not title:
            continue
        key = fiscal_key(*title.groups())
        assets = sorted({urljoin(SUPPLY[language], anchor.attrs["href"]) for anchor in node.findall(
            lambda item: item.tag == "a" and item.attrs.get("href")) if not anchor.attrs["href"].startswith("#")})
        bills = {link.groups() for url in assets if urlsplit(url).hostname in ("www.parl.ca", "www.ourcommons.ca")
                 and (link := BILL.search(urlsplit(url).path))}
        if key in rows or len(bills) > 1:
            raise ValueError(f"Conflicting {language} Treasury Board appropriation entry: {key}")
        bill = None
        if bills:
            parliament, session, number = next(iter(bills))
            bill = {"parliament": int(parliament), "session": int(session), "number": number.upper()}
        rows[key] = {"label": node.text(), "sourceUrls": assets, "bill": bill}
    if not rows:
        raise ValueError(f"No Acts found in the {language} Treasury Board supply index")
    return rows


def pinned_manifest(path, collection):
    raw = path.read_bytes()
    digest = sha256(raw).hexdigest()
    manifest = json.loads(raw)
    snapshot = path.parent / "sources" / "inventories" / collection / (digest + ".json")
    if manifest.get("collection") != collection or snapshot.read_bytes() != raw:
        raise ValueError(f"Appropriation input differs from its archived manifest: {path}")
    return manifest, digest


def original(path, digest, maximum):
    if not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ValueError("Invalid appropriation source hash")
    source = path.parent / "sources" / "objects" / digest[:2] / digest
    if source.is_symlink() or not source.is_file() or not 0 < source.stat().st_size <= maximum:
        raise ValueError(f"Missing or unbounded appropriation source object: {digest}")
    body = source.read_bytes()
    if sha256(body).hexdigest() != digest:
        raise ValueError(f"Appropriation source hash mismatch: {digest}")
    return body


def find_titles(text, key):
    result = {}
    for language, pattern in TITLE.items():
        match = next((m for m in re.finditer(pattern, text, re.I) if fiscal_key(*m.groups()) == key), None)
        if match:
            result[language] = " ".join(match[0].split())
    return result


def assent(text, year):
    dates = {}
    for language, pattern in ASSENT.items():
        matches = re.findall(pattern, text, re.I)
        values = {date(int(y), MONTHS[language].index(month.casefold()) + 1, int(day)).isoformat()
                  for day, month, y in matches if int(y) == year and month.casefold() in MONTHS[language]}
        if len(values) == 1:
            dates[language] = values.pop()
    if len(dates) == 2 and dates["en"] == dates["fr"]:
        return dates["en"], "bilingual-assent-labels"
    repeated = rf"{ASSENT['en']}\s*{ASSENT['en']}"
    if dates.keys() == {"en"} and (match := re.search(repeated, text, re.I)) and match.groups()[:3] == match.groups()[3:]:
        return dates["en"], "same-assent-date-in-two-printed-columns"
    return None, None


def gazette_chapters(path, expected):
    packet, manifest_sha = pinned_manifest(path, "gazette-part-three-history")
    counts = defaultdict(list)
    for row in packet["records"]:
        if row["chapter"] in expected:
            counts[row["pdfSha256"]].append(row)
    results = {}
    for digest, rows in counts.items():
        first = min(row["pdfPage"] for row in rows)
        last = max(row["pdfPage"] for row in rows) + 2
        pages = print_pdf(original(path, digest, MAX_GAZETTE_PDF_BYTES), first, last).split("\f")
        for row in rows:
            number = row["chapter"]
            offset = row["pdfPage"] - first
            header = " ".join(pages[offset].split())
            text = " ".join(" ".join(pages[offset:offset + 3]).split())
            titles = find_titles(text, expected[number])
            if (set(titles) != set(LANGUAGES) or not all(re.search(rf"\b{label}\s+{number}\b", header, re.I)
                                                         for label in ("chapter", "chapitre"))):
                raise ValueError(f"Gazette chapter does not verify both appropriation titles: {packet['year']}:{number}")
            assent_date, assent_source = assent(text, packet["year"])
            results[number] = {"titles": titles, "assentDate": assent_date, "assentSource": assent_source, "civilYear": row["statuteYear"],
                               "chapter": number, "citationUrl": f"{row['pdfUrl']}#page={row['pdfPage']}",
                               "sourceSha256": digest, "manifestSha256": manifest_sha, "citations": row["citations"]}
    if results.keys() != expected.keys():
        raise ValueError(f"Missing Gazette appropriation chapter coordinates: {path}")
    return results


def current_chapters(path):
    packet, manifest_sha = pinned_manifest(path, "justice-annual-statutes")
    results = {}
    for row in packet["records"]:
        en = row["editions"]["en"]
        if not (matched := re.fullmatch(TITLE["en"], en["title"], re.I)):
            continue
        key = fiscal_key(*matched.groups())
        if key in results:
            raise ValueError(f"Duplicate appropriation identity in Justice annual statutes: {key}")
        editions = {}
        for language, edition in row["editions"].items():
            doc = edition.get("document") or {}
            if doc.get("status") != "verified":
                raise ValueError(f"No verified Justice appropriation original: {row['key']} {language}")
            body = original(path, doc["sha256"], MAX_SOURCE_BYTES)
            root = tree(body.decode("utf-8-sig"))
            main = root.find(lambda node: node.attrs.get("id") == "docCont")
            title = main.find(lambda node: "Title-of-Act" in node.attrs.get("class", "").split()) if main else None
            if title is None or title.text() != edition["title"] or set(find_titles(title.text(), key)) != {language}:
                raise ValueError(f"Justice appropriation title changed: {row['key']} {language}")
            editions[language] = {"title": title.text(), "citationUrl": doc["url"], "citation": doc["citation"], "sourceSha256": doc["sha256"]}
        results[key] = {"civilYear": row["year"], "chapter": row["chapter"], "billNumber": row["billNumber"],
                        "assentDate": row["assentDate"], "editions": editions, "manifestSha256": manifest_sha}
    return packet["year"], results


def collect(_scope, acquire, *, gazette, justice):
    registers = {lang: statute_register(acquire(TABLES[lang]), lang) for lang in LANGUAGES}
    supplies = {lang: supply_index(acquire(SUPPLY[lang]), lang) for lang in LANGUAGES}
    current_year, current = current_chapters(justice)
    expected = defaultdict(dict)
    authority = {}
    if registers["fr"][0].keys() - registers["en"][0].keys():
        raise ValueError("French-only appropriations in the Justice reference table require chapter verification")
    for key, ref in registers["en"][0].items():
        year, chapter = ref["year"], ref["chapter"]
        if year == current_year:
            chapter_record = current.get(key, {})
            if chapter_record.get("chapter") != chapter:
                raise ValueError(f"The Justice chapter differs from the registered appropriation: {key}")
        elif year < current_year:
            if chapter in expected[year]:
                raise ValueError(f"Duplicate appropriation citation in the Justice reference table: {year}:{chapter}")
            expected[year][chapter] = key
        else:
            raise ValueError("The Justice public statute table has advanced beyond the selected annual archive")
    if expected.keys() != set(range(FIRST_CALENDAR_YEAR, current_year)):
        raise ValueError("The historical appropriation calendar is incomplete")
    for year, chapters in sorted(expected.items()):
        for number, row in gazette_chapters(gazette / str(year) / "latest.json", chapters).items():
            authority[chapters[number]] = row
    authority.update(current)

    records = []
    for key, row in sorted(authority.items()):
        fiscal, number = key
        index = {lang: registers[lang][0].get(key) for lang in LANGUAGES}
        links = {lang: supplies[lang].get(key) for lang in LANGUAGES}
        bills = [entry["bill"] for entry in links.values() if entry and entry["bill"]]
        if bills and (any(value != bills[0] for value in bills) or (row.get("billNumber") and row["billNumber"] != bills[0]["number"])):
            raise ValueError(f"Treasury Board and enacted bill identity differ: {key}")
        records.append({"id": f"SC-{row['civilYear']}-c{row['chapter']}",
                        "fiscalYear": f"{fiscal}-{(fiscal + 1) % 100:02}", "appropriationNumber": number,
                        "authority": row, "justiceReferenceTable": index, "treasuryBoardSupplyIndex": links,
                        "parliamentaryBill": bills[0] if bills else None})
    counts = Counter(row["authority"]["civilYear"] for row in records)
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "coverage": {"complete": True, "calendarActsFrom": min(counts), "calendarActsThrough": max(counts),
                         "actsPerCalendarYear": {str(year): count for year, count in sorted(counts.items())},
                         "bilingualActOriginals": len(records),
                         "verifiedAssentDates": sum(bool(row["authority"].get("assentDate")) for row in records),
                         "billSessionLinks": sum(bool(row["parliamentaryBill"]) for row in records)},
            "justiceReferenceTableRevisions": {lang: values[1] for lang, values in registers.items()},
            "unreconciledTreasuryBoardIndexKeys": {lang: [f"{year}/{number}" for year, number in sorted(rows.keys() - authority.keys())]
                                                   for lang, rows in supplies.items()},
            "records": records}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--gazette-root", type=Path, required=True)
    parser.add_argument("--latest-justice-archive", type=Path, required=True)
    args = parser.parse_args()

    def derive(scope, acquire):
        return collect(scope, acquire, gazette=args.gazette_root, justice=args.latest_justice_archive)

    if args.output:
        def preserve_previous(scope, acquire):
            candidate = derive(scope, acquire)
            if args.output.is_file():
                prior = json.loads(args.output.read_bytes())
                records = {record["id"]: record for record in candidate["records"]}
                for record in prior["records"]:
                    newer = records.get(record["id"])
                    if newer is None or (record["authority"].get("assentDate") and not newer["authority"].get("assentDate")):
                        raise ValueError(f"Appropriation archive lost previously verified evidence: {record['id']}")
            return candidate
        packet = archive_inventory(args.output, None, preserve_previous, fetch)
        result = {"collection": COLLECTION, "coverage": packet["coverage"], "sourcesArchived": len(packet["sources"])}
    else:
        result = replay_inventory(args.verify_archive, COLLECTION, derive, byte_limit)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
