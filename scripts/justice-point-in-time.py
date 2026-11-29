#!/usr/bin/env python3
"""Archive bilingual whole-instrument point-in-time indexes and selected Justice Laws versions."""
import argparse
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urljoin

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "justice-point-in-time"
BASE = "https://laws-lois.justice.gc.ca"
INSTRUMENTS = {
    "C-15.31": {"en": BASE + "/eng/acts/C-15.31/", "fr": BASE + "/fra/lois/C-15.31/"},
    "SOR/2012-134": {"en": BASE + "/eng/regulations/SOR-2012-134/",
                     "fr": BASE + "/fra/reglements/DORS-2012-134/"},
}
VERSION = re.compile(r"([0-9]{8})/P1TT3xt3\.html")
INTERVAL = re.compile(r"(\d{4}-\d{2}-\d{2}) (?:to|au) (\d{4}-\d{2}-\d{2})")
LIMIT = 4 * 1024 * 1024
RECENT_EDITIONS = 2


def byte_limit(url):
    for editions in INSTRUMENTS.values():
        for root in editions.values():
            if url.startswith(root) and (url == root + "PITIndex.html" or VERSION.fullmatch(url[len(root):])):
                return LIMIT
    raise ValueError(f"Unexpected Justice Laws archive URL: {url}")


def fetch(url):
    limit = byte_limit(url)
    result = subprocess.run(
        ("curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https",
         "--connect-timeout", "6", "--max-time", "24", "--max-filesize", str(limit), "--fail",
         "--write-out", "%{stderr}\\n%{http_code} %{content_type}", url),
        capture_output=True, timeout=26,
    )
    lines = result.stderr.decode("utf-8", "replace").strip().splitlines()
    status, _, media = (lines[-1] if lines else "").partition(" ")
    if (result.returncode or status != "200" or media.partition(";")[0].lower() != "text/html"
            or not 0 < len(result.stdout) <= limit):
        raise OSError(f"Justice Laws archive unavailable: {url} (HTTP {status or 'no response'})")
    return result.stdout


def page(body, lang):
    root = tree(body.decode("utf-8-sig"))
    html = root.find(lambda n: n.tag == "html")
    if not html or html.attrs.get("lang", "").lower().split("-", 1)[0] != lang:
        raise ValueError(f"Justice Laws archive did not identify the requested {lang} edition")
    return root


def read_index(body, base, lang, instrument):
    root = page(body, lang)
    heading = root.find(lambda n: n.tag == "h2" and "PITIndex" in n.attrs.get("class", "").split())
    title = root.find(lambda n: n.tag == "h1" and "HeadTitle" in n.attrs.get("class", "").split())
    if not heading or not title:
        raise ValueError(f"Justice Laws previous versions index is missing its heading: {instrument} ({lang})")
    index_url = base + "PITIndex.html"
    records = {}
    for link in heading.parent.findall(lambda n: n.tag == "a" and "href" in n.attrs):
        href = link.attrs["href"]
        matched = VERSION.fullmatch(href)
        if not matched:
            continue
        dates = INTERVAL.search(link.text())
        if not dates:
            raise ValueError(f"Archive version lacks a stated date interval: {href}")
        start, end = dates.groups()
        if start.replace("-", "") != matched[1] or date.fromisoformat(start) > date.fromisoformat(end) or start in records:
            raise ValueError(f"Archive date interval conflicts with version URL or is repeated: {href}")
        records[start] = {"instrumentId": instrument, "language": lang, "title": title.text(),
                          "inForceFrom": start, "inForceThrough": end, "listedAt": index_url,
                          "url": urljoin(base, href)}
    if not records:
        raise ValueError(f"No official historical version intervals found: {instrument} ({lang})")
    ordered = sorted(records.values(), key=lambda record: record["inForceFrom"])
    for earlier, later in zip(ordered, ordered[1:]):
        if earlier["inForceThrough"] >= later["inForceFrom"]:
            raise ValueError(f"Overlapping historical version intervals: {instrument} ({lang})")
    return records


def qualify_original(body, record):
    root = page(body, record["language"])
    version = root.find(lambda n: n.tag == "div" and n.attrs.get("class") == "info" and INTERVAL.search(n.text()))
    if not version or INTERVAL.search(version.text()).groups() != (record["inForceFrom"], record["inForceThrough"]):
        raise ValueError(f"Archived text disagrees with the official index interval: {record['url']}")
    title = root.find(lambda n: n.tag in ("h1", "h2") and "Title-of-Act" in n.attrs.get("class", "").split())
    if not title or not title.text() or not record["title"].startswith(title.text()):
        raise ValueError(f"Archived text does not identify the indexed instrument: {record['url']}")
    return version.text()


def collect(_session, acquire):
    records = []
    coverage = {}
    for instrument, editions in INSTRUMENTS.items():
        indexes = {lang: read_index(acquire(base + "PITIndex.html"), base, lang, instrument)
                   for lang, base in editions.items()}
        en = indexes["en"]
        fr = indexes["fr"]
        if en.keys() != fr.keys() or any(en[start]["inForceThrough"] != fr[start]["inForceThrough"] for start in en):
            raise ValueError(f"Bilingual Justice Laws intervals differ: {instrument}")
        newest = set(sorted(en, reverse=True)[:RECENT_EDITIONS])
        for lang, edition in indexes.items():
            for start, record in edition.items():
                original = None
                if start in newest:
                    original = qualify_original(acquire(record["url"]), record)
                records.append({**record, "originalArchived": original is not None, "originalIntervalLabel": original})
        coverage[instrument] = {"pairedPeriods": len(en), "archivedOriginals": len(newest) * len(editions),
                                "oldestListedFrom": min(en), "latestListedFrom": max(en)}
    return {"schemaVersion": 1, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "records": records, "coverage": {"instruments": coverage, "complete": True}}


def verify_archive(output):
    return replay_inventory(output, COLLECTION, collect, byte_limit)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--output", type=Path)
    action.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        result = verify_archive(args.verify_archive) if args.verify_archive else archive_inventory(args.output, None, collect, fetch)["coverage"]
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as error:
        parser.error(str(error))
    print(json.dumps(result))


if __name__ == "__main__":
    main()
