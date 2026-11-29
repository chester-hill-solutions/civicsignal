#!/usr/bin/env python3
"""Archive the House's bilingual Status of House Business PDF for session 45-1."""
import argparse
from datetime import date, datetime, timezone
from pathlib import Path
import json
import re
import subprocess
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "house-business-status"
SOURCE = "https://www.ourcommons.ca/Content/House/451/status/statuspaper.PDF"
SESSION = "45-1"
MAX_PDF_BYTES = 16 * 1024**2
LANGUAGES = ("en", "fr")
PARTS = ("I", "II", "III", "IV", "V")
CONTENTS = {"en": "TABLE OF CONTENTS", "fr": "TABLE DES MATIÈRES"}
TOC_ENTRY = re.compile(r"\s*(.+?)(?:\s*\.\s*)+\s*([0-9]+)\s*")
PART_ENTRY = re.compile(r"PART(?:IE)? ([IVX]+) [–—-] ")
BILL_HEADING = re.compile(r"^([CS]-[0-9]+)(R)?[^\S\n]+[—–][^\S\n]", re.MULTILINE)
FRENCH_MONTHS = ("janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre",
                 "octobre", "novembre", "décembre")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def byte_limit(url):
    if url != SOURCE:
        raise ValueError("Unexpected House Status of Business URL")
    return MAX_PDF_BYTES


def fetch(url):
    maximum = byte_limit(url)
    with build_opener(NoRedirect()).open(Request(url, headers={
        "User-Agent": "CivicSignal parliamentary status intake/1.0", "Accept": "application/pdf",
    }), timeout=30) as response:
        if response.status != 200 or response.headers.get_content_type() != "application/pdf":
            raise ValueError("House Status of Business did not return its PDF edition")
        length = response.headers.get("Content-Length")
        data = response.read(maximum + 1)
        if length is not None and len(data) != int(length):
            raise ValueError("House Status of Business PDF transfer was incomplete")
    return data


def pdf_command(body, *args):
    try:
        result = subprocess.run(args, input=body, capture_output=True, timeout=40, check=True)
    except subprocess.SubprocessError as error:
        raise ValueError(f"{args[0]} could not read the House Status of Business PDF") from error
    return result.stdout.decode("utf-8")


def columns(body):
    if not 0 < len(body) <= MAX_PDF_BYTES or not body.startswith(b"%PDF-") or not body.rstrip().endswith(b"%%EOF"):
        raise ValueError("House Status of Business PDF framing is incomplete")
    info = pdf_command(body, "pdfinfo", "-")
    size = re.search(r"^Page size:\s+612 x 792 pts\b", info, re.MULTILINE)
    count = re.search(r"^Pages:\s+([0-9]+)$", info, re.MULTILINE)
    if not size or not count or not 3 <= int(count[1]) <= 1_000:
        raise ValueError("House Status of Business changed its letter-sized page layout or page count")
    result = {}
    for lang, offset in zip(LANGUAGES, ("0", "306")):
        text = pdf_command(body, "pdftotext", "-layout", "-enc", "UTF-8", "-x", offset,
                           "-W", "306", "-H", "792", "-", "-")
        pages = text.split("\f")
        if pages[-1].strip() or len(pages) != int(count[1]) + 1:
            raise ValueError(f"PDF page extraction did not reproduce the {lang} column count")
        result[lang] = pages[:-1]
    return result


def cover_date(en, fr):
    en_date = re.search(r"^[A-Za-z]+, [A-Za-z]+ [0-9]{1,2}, [0-9]{4}\b", en, re.MULTILINE)
    fr_date = re.search(r"^Le \w+ ([0-9]{1,2})(?:er)? (\w+) ([0-9]{4})\b", fr, re.MULTILINE)
    if (not en_date or not fr_date or "45th PARLIAMENT, FIRST SESSION" not in en
            or "45e LÉGISLATURE, PREMIÈRE SESSION" not in fr or "STATUS OF HOUSE BUSINESS" not in en
            or "ÉTAT DES TRAVAUX DE LA" not in fr or "CHAMBRE" not in fr):
        raise ValueError("The bilingual cover does not identify the House publication and session 45-1")
    published_en = datetime.strptime(en_date[0], "%A, %B %d, %Y").date()
    published_fr = date(int(fr_date[3]), FRENCH_MONTHS.index(fr_date[2]) + 1, int(fr_date[1]))
    if published_en != published_fr:
        raise ValueError("The two columns give different publication dates")
    return published_en.isoformat()


def contents(pages, lang):
    index = next((number for number, page in enumerate(pages[:8], 1) if CONTENTS[lang] in page), None)
    if index is None:
        raise ValueError(f"The House PDF has no {lang} table of contents")
    entries = []
    parts = {}
    part = None
    for page in pages[index - 1:]:
        if parts and len(parts) == len(PARTS):
            break
        for line in page.splitlines():
            match = TOC_ENTRY.fullmatch(line)
            if not match:
                continue
            title, page_number = " ".join(match[1].split()), int(match[2])
            part_match = PART_ENTRY.match(title)
            if part_match:
                part = part_match[1]
                if part in parts:
                    raise ValueError(f"Duplicate House Status of Business part {part}")
                parts[part] = page_number
            if part is None or not index < page_number <= len(pages):
                raise ValueError(f"Invalid {lang} contents entry: {title}")
            entries.append((part, bool(part_match), title, page_number))
    if tuple(parts) != PARTS or list(parts.values()) != sorted(set(parts.values())):
        raise ValueError(f"House Status of Business {lang} contents did not identify all five parts")
    if any(not pages[number - 1].strip() for number in parts.values()):
        raise ValueError(f"House Status of Business {lang} has a missing part opening page")
    return entries, parts


def collect(_scope, acquire):
    pages = columns(acquire(SOURCE))
    published = cover_date(*(pages[lang][0] for lang in LANGUAGES))
    tables = {lang: contents(pages[lang], lang) for lang in LANGUAGES}
    if [(part, heading, page) for part, heading, _, page in tables["en"][0]] != [
        (part, heading, page) for part, heading, _, page in tables["fr"][0]
    ]:
        raise ValueError("English and French House contents do not align by part and page")
    coverage = {}
    records = []
    bills = {}
    for lang in LANGUAGES:
        entries, parts = tables[lang]
        start, end = parts["I"], parts["III"]
        bills[lang] = [(match[1], bool(match[2]), number)
                       for number in range(start, end) for match in BILL_HEADING.finditer(pages[lang][number - 1])]
        bill_ids = {bill for bill, _, _ in bills[lang]}
        if not bill_ids or len(bill_ids) != len(bills[lang]):
            raise ValueError(f"Missing or duplicate {lang} bill headings in House Status of Business")
        records.extend({"kind": "contents-entry", "language": lang, "part": part, "partHeading": heading,
                        "title": title, "page": page, "sourceUrl": f"{SOURCE}#page={page}"}
                       for part, heading, title, page in entries)
        records.extend({"kind": "bill-heading", "language": lang, "billNumber": bill, "session": SESSION,
                        "royalRecommendationFootnote": royal, "page": page, "sourceUrl": f"{SOURCE}#page={page}"}
                       for bill, royal, page in bills[lang])
        coverage[lang] = {"contentsEntries": len(entries), "billHeadings": len(bill_ids), "partStartPages": parts,
                          "pagesWithText": sum(bool(page.strip()) for page in pages[lang])}
    if [(bill, royal) for bill, royal, _ in bills["en"]] != [(bill, royal) for bill, royal, _ in bills["fr"]]:
        raise ValueError("English and French House bill headings do not reconcile")
    return {"schemaVersion": 1, "collection": COLLECTION, "session": SESSION, "publishedDate": published,
            "observedAt": datetime.now(timezone.utc).isoformat(), "records": records,
            "coverage": {"complete": True, "scope": "current bilingual session 45-1 Status of House Business PDF",
                         "sourcePages": len(pages["en"]), **coverage}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--output", type=Path)
    group.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        if args.output:
            packet = archive_inventory(args.output, SESSION, collect, fetch)
            print(json.dumps({"publishedDate": packet["publishedDate"], "coverage": packet["coverage"]}, ensure_ascii=False))
        else:
            print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit), ensure_ascii=False))
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
