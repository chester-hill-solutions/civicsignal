#!/usr/bin/env python3
"""Archive the official bilingual CBSA D-memoranda inventory with source citations."""

import argparse
from collections import Counter
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urljoin, urlsplit

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory


COLLECTION = "cbsa-d-memoranda"
BASE = "https://www.cbsa-asfc.gc.ca/publications/dm-md/"
LOCALES = {"en": "eng", "fr": "fra"}
STATUS = {"en": {"Active": "active", "Cancelled": "cancelled"},
          "fr": {"Actif": "active", "Annulé": "cancelled"}}
FIELDS = {"NUMBER", "PUBLISHED", "LAST_UPDATED", "SUBJECT", "STATUS", "SERIES", "DEPT", "KEYWORDS"}
IDENTIFIER = re.compile(r"D([1-9][0-9]*)-[0-9]+-[0-9]+")
CONTROL = "D1-2-1"


def source_limit(url):
    if any(url == BASE + f"dmemoranda-datasource-{code}.json" for code in LOCALES.values()):
        return 4_000_000
    if any(url in (BASE + f"d1-d23-{code}.html", BASE + f"d1/d1-2-1-{code}.html") for code in LOCALES.values()):
        return 1_000_000
    raise ValueError(f"Unregistered CBSA source: {url}")


def fetch(url):
    limit = source_limit(url)
    result = subprocess.run(
        ["curl", "--disable", "--fail", "--silent", "--show-error", "--proto", "=https", "--max-time", "25",
         "--max-filesize", str(limit), "--write-out", "%{stderr}\n%{http_code}", url],
        capture_output=True, timeout=30,
    )
    status = result.stderr.decode(errors="replace").strip().splitlines()
    if result.returncode or not status or status[-1] != "200" or not 0 < len(result.stdout) <= limit:
        raise ValueError(f"Invalid CBSA response for {url}: {' '.join(status)[-500:]}")
    return result.stdout


def index_source(body, language, url):
    page = tree(body.decode("utf-8-sig"))
    language_tag = page.find(lambda node: node.tag == "html")
    table = page.find(lambda node: node.tag == "table" and node.attrs.get("id") == "dmemo-tbl")
    params = json.loads(table.attrs["data-wb-tables"]) if table else {}
    data_url = urljoin(url, params["ajaxSource"])
    if (language_tag is None or language_tag.attrs.get("lang") != language
            or data_url != BASE + f"dmemoranda-datasource-{LOCALES[language]}.json"
            or {item["data"] for item in params["columns"]} != FIELDS):
        raise ValueError(f"CBSA index mapping differs for {language}")
    return {"url": url, "dataUrl": data_url, "renderedPageSize": params["pageLength"]}


def records(body, language):
    editions = {}
    for row in json.loads(body)["data"]:
        if set(row) != FIELDS or any(not isinstance(value, str) for value in row.values()):
            raise ValueError("Invalid CBSA catalogue row fields")
        number = tree(row["NUMBER"])
        memo = number.text().strip()
        match = IDENTIFIER.fullmatch(memo)
        if not match or memo in editions:
            raise ValueError(f"Invalid or duplicated CBSA memorandum identity: {memo}")
        link = number.find(lambda node: node.tag == "a" and node.attrs.get("href"))
        url = urljoin(BASE, link.attrs["href"]) if link else None
        parsed = urlsplit(url) if url else None
        if parsed and (parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password):
            raise ValueError(f"Unrecognized citation scheme for {memo}")
        status = STATUS[language][row["STATUS"]]
        if not url and status == "active":
            raise ValueError(f"Active memorandum lacks a publisher link: {memo}")
        if not row["SERIES"].startswith("D" + match[1] + " "):
            raise ValueError(f"Catalogue series differs from the memorandum ID: {memo}")
        cancelled = re.search(r"\b[0-9]{4}-[0-9]{2}-[0-9]{2}\b", row["SUBJECT"]) if status == "cancelled" else None
        editions[memo] = {"title": row["SUBJECT"], "url": url, "status": status,
                          "published": date.fromisoformat(row["PUBLISHED"]).isoformat(),
                          "updated": date.fromisoformat(row["LAST_UPDATED"]).isoformat(),
                          "cancelledAt": date.fromisoformat(cancelled[0]).isoformat() if cancelled else None,
                          "series": row["SERIES"], "department": row["DEPT"]}
    if CONTROL not in editions:
        raise ValueError("The CBSA catalogue is missing its expected active control")
    return editions


def control(body, language, url):
    page = tree(body.decode("utf-8-sig"))
    html = page.find(lambda node: node.tag == "html")
    title = page.find(lambda node: node.tag == "h1" and node.attrs.get("id") == "wb-cont")
    if html is None or html.attrs.get("lang") != language or title is None or not title.text():
        raise ValueError(f"Missing official CBSA control edition at {url}")
    return {"url": url, "heading": title.text()}


def collect(_session, acquire):
    indexes = {}
    catalogues = {}
    for language, code in LOCALES.items():
        url = BASE + f"d1-d23-{code}.html"
        indexes[language] = index_source(acquire(url), language, url)
        catalogues[language] = records(acquire(indexes[language]["dataUrl"]), language)
    controls = {}
    for language, editions in catalogues.items():
        url = editions[CONTROL]["url"]
        controls[language] = control(acquire(url), language, url)
    en, fr = catalogues["en"], catalogues["fr"]
    count = {language: dict(Counter(row["status"] for row in editions.values()))
             for language, editions in catalogues.items()}
    coverage = {"complete": True, "byLanguage": count, "pairedIds": len(en.keys() & fr.keys()),
                "englishOnly": sorted(en.keys() - fr.keys()), "frenchOnly": sorted(fr.keys() - en.keys()),
                "metadataDifferences": {field: sorted(memo for memo in en.keys() & fr.keys() if en[memo][field] != fr[memo][field])
                                        for field in ("status", "published", "updated", "cancelledAt")}}
    rows = [{"id": memo, "editions": {language: editions[memo] for language, editions in catalogues.items() if memo in editions}}
            for memo in sorted(en.keys() | fr.keys())]
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "coverage": coverage, "indexes": indexes, "controls": controls, "records": rows}


def compare(previous, current):
    before = {row["id"]: row["editions"] for row in previous["records"]}
    after = {row["id"]: row["editions"] for row in current["records"]}
    changes = []
    for memo in sorted(before.keys() & after.keys()):
        for language in sorted(before[memo].keys() | after[memo].keys()):
            prior = before[memo].get(language)
            edition = after[memo].get(language)
            if prior != edition:
                changes.append({"id": memo, "language": language, "before": prior, "after": edition})
    return {"addedIds": sorted(after.keys() - before.keys()),
            "unlistedIds": sorted(before.keys() - after.keys()), "editionChanges": changes}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    operation = parser.add_mutually_exclusive_group(required=True)
    operation.add_argument("--output", type=Path)
    operation.add_argument("--verify-archive", type=Path)
    operation.add_argument("--compare-archive", type=Path)
    parser.add_argument("--prior", type=Path)
    args = parser.parse_args()
    try:
        if args.compare_archive:
            if not args.prior:
                parser.error("--compare-archive requires --prior")
            for path in (args.prior, args.compare_archive):
                replay_inventory(path, COLLECTION, collect, source_limit)
            result = compare(json.loads(args.prior.read_text()), json.loads(args.compare_archive.read_text()))
        elif args.verify_archive:
            result = replay_inventory(args.verify_archive, COLLECTION, collect, source_limit)
        else:
            result = archive_inventory(args.output, None, collect, fetch)["coverage"]
        print(json.dumps(result, ensure_ascii=False))
    except (KeyError, OSError, subprocess.TimeoutExpired, TypeError, ValueError) as error:
        parser.exit(1, f"CBSA publication failed: {error}\n")


if __name__ == "__main__":
    main()
