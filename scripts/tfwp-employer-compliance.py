#!/usr/bin/env python3
"""Archive the source data linked from both IRCC employer compliance editions."""

import argparse
from collections import Counter
from datetime import date, datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import subprocess
from urllib.parse import urljoin

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory


COLLECTION = "tfwp-employer-compliance"
PAGES = {
    "en": "https://www.canada.ca/en/immigration-refugees-citizenship/services/work-canada/employers-non-compliant.html",
    "fr": "https://www.canada.ca/fr/immigration-refugies-citoyennete/services/travailler-canada/employeurs-non-conformes.html",
}
DATA = "https://www.canada.ca/content/dam/ircc/documents/json/non_compliant.json"
FIELDS = {"bn_operating", "bn_legal", "reason", "date"}


def source_limit(url):
    if url == DATA:
        return 16_000_000
    if url in PAGES.values():
        return 512_000
    raise ValueError(f"Unexpected employer compliance source: {url}")


def fetch(url):
    limit = source_limit(url)
    result = subprocess.run(
        ["curl", "--disable", "--fail", "--silent", "--show-error", "--globoff", "--proto", "=https",
         "--max-time", "25", "--max-filesize", str(limit), "--write-out", "%{stderr}\n%{http_code}", url],
        capture_output=True, timeout=30,
    )
    detail = result.stderr.decode(errors="replace").strip().splitlines()
    if result.returncode or not detail or detail[-1] != "200" or not 0 < len(result.stdout) <= limit:
        raise ValueError(f"Invalid employer compliance response for {url}: {' '.join(detail)[-500:]}")
    return result.stdout


def edition(body, url, language):
    page = tree(body.decode("utf-8-sig"))
    root = page.find(lambda node: node.tag == "html")
    template = page.find(lambda node: node.tag == "tbody" and node.attrs.get("data-wb-json"))
    if root is None or root.attrs.get("lang") != language or template is None:
        raise ValueError(f"Missing official {language} employer compliance table")
    mapping = json.loads(template.attrs["data-wb-json"])
    fields = {item["value"].removeprefix("/") for item in mapping["mapping"]}
    if (urljoin(url, mapping["url"]) != DATA + "#/list"
            or fields != FIELDS | {f"{field}_{language}" for field in ("bn_address", "penalty", "status")}):
        raise ValueError(f"Unexpected {language} employer compliance mapping")
    return {"url": url, "dataUrl": urljoin(url, mapping["url"]), "publishedFields": sorted(fields)}


def collect(_session, acquire):
    editions = {language: edition(acquire(url), url, language) for language, url in PAGES.items()}
    rows = json.loads(acquire(DATA))["list"]
    if not isinstance(rows, list) or not rows:
        raise ValueError("Empty employer compliance list")
    expected_fields = set().union(*(source["publishedFields"] for source in editions.values()))
    dates = []
    invalid_dates = Counter()
    language_counts = {language: Counter() for language in editions}
    fingerprints = set()
    for row in rows:
        if set(row) != expected_fields or any(not isinstance(value, str) for value in row.values()):
            raise ValueError("An employer compliance row does not match the publisher's bilingual mappings")
        try:
            dates.append(date.fromisoformat(row["date"]))
        except ValueError:
            invalid_dates[row["date"]] += 1
        for language, counts in language_counts.items():
            for field in ("bn_address", "penalty", "status"):
                counts[field] += bool(row[f"{field}_{language}"].strip())
        fingerprints.add(sha256(json.dumps(row, sort_keys=True, ensure_ascii=False).encode()).hexdigest())
    if not dates:
        raise ValueError("Employer compliance source has no recognizable decision dates")
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "editions": editions, "coverage": {"sourceRows": len(rows),
            "distinctSourceRowFingerprints": len(fingerprints), "fieldCountsByLanguage": language_counts,
            "earliestIsoDecisionDate": min(dates).isoformat(), "latestIsoDecisionDate": max(dates).isoformat(),
            "nonIsoOrInvalidPublisherDates": invalid_dates, "publisherSuppliesDecisionId": "id" in expected_fields}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    operation = parser.add_mutually_exclusive_group(required=True)
    operation.add_argument("--output", type=Path)
    operation.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        if args.output:
            result = archive_inventory(args.output, None, collect, fetch)
            print(json.dumps(result["coverage"], ensure_ascii=False))
        else:
            print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, collect, source_limit), ensure_ascii=False))
    except (KeyError, OSError, subprocess.TimeoutExpired, TypeError, ValueError) as error:
        parser.exit(1, f"Employer compliance publication failed: {error}\n")


if __name__ == "__main__":
    main()
