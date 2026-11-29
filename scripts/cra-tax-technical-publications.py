#!/usr/bin/env python3
"""Archive the CRA's bilingual public folio, memoranda and bulletin inventories."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urljoin, urlsplit

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "cra-tax-technical-publications"
BASE = "https://www.canada.ca"
EN_TAX = "/en/revenue-agency/services/tax/technical-information"
FR_TAX = "/fr/agence-revenu/services/impot/renseignements-techniques"
FOLIOS = {
    "en": EN_TAX + "/income-tax/income-tax-folios-index",
    "fr": FR_TAX + "/impot-revenu/folios-impot-revenu",
}
GST = {"en": EN_TAX + "/technical-information-gst-hst", "fr": FR_TAX + "/renseignements-techniques-tps-tvh"}
INDEXES = {
    "folio": {lang: BASE + path + ".html" for lang, path in FOLIOS.items()},
    "memorandum": {"en": BASE + GST["en"] + "/gst-hst-memoranda-series.html",
                   "fr": BASE + GST["fr"] + "/series-memorandums-tps-tvh.html"},
    "bulletin": {"en": BASE + GST["en"] + "/gst-hst-tech-info-bulletin.html",
                 "fr": BASE + GST["fr"] + "/bulletins-info-tech-tps-tvh.html"},
}
PUBLICATIONS = {"en": "/en/revenue-agency/services/forms-publications/publications/",
                "fr": "/fr/agence-revenu/services/formulaires-publications/publications/"}
SAMPLES = {"folio": ("S3F8",), "memorandum": ("16-5", "16-5-1"), "bulletin": ("B-032",)}
LIMIT = 2 * 1024 * 1024
ARCHIVED = re.compile(r"^ARCHIV(?:ED|ÉE?)(?:\s*[-–])?\s*", re.I)


def accepted_path(url):
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.netloc != "www.canada.ca" or parts.query or parts.fragment:
        return None
    if not re.fullmatch(r"/[a-z0-9/-]+\.html", parts.path):
        return None
    return parts.path


def byte_limit(url):
    path = accepted_path(url)
    if path and (any(url in pair.values() for pair in INDEXES.values()) or
                 any(path.startswith(prefix) for prefix in (*PUBLICATIONS.values(), *(p + "/" for p in FOLIOS.values())))):
        return LIMIT
    raise ValueError(f"Unexpected CRA publication source: {url}")


def fetch(url):
    limit = byte_limit(url)
    result = subprocess.run(
        ("curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https",
         "--connect-timeout", "6", "--max-time", "20", "--max-filesize", str(limit), "--fail",
         "--write-out", "%{stderr}\\n%{http_code} %{content_type}", url),
        capture_output=True, timeout=23,
    )
    lines = result.stderr.decode("utf-8", "replace").strip().splitlines()
    status, _, media = (lines[-1] if lines else "").partition(" ")
    if (result.returncode or status != "200" or media.partition(";")[0].lower() != "text/html"
            or not 0 < len(result.stdout) <= limit):
        raise OSError(f"CRA source unavailable: {url} (HTTP {status or 'no response'})")
    return result.stdout


def page(body, lang):
    root = tree(body.decode("utf-8-sig"))
    html = root.find(lambda n: n.tag == "html")
    main = root.find(lambda n: n.tag == "main")
    if not html or html.attrs.get("lang", "").lower().split("-", 1)[0] != lang or not main:
        raise ValueError(f"CRA source did not return the requested {lang} publication page")
    return main


def index(body, url, lang, series):
    main = page(body, lang)
    entries = {}
    folio_series = None
    for node in main.walk():
        if series == "folio" and node.tag == "h2":
            folio_series = re.fullmatch(r"s([1-7])", node.attrs.get("id", ""), re.I)
        if node.tag != "a" or "href" not in node.attrs:
            continue
        title = node.text()
        target = urljoin(url, node.attrs["href"])
        path = accepted_path(target)
        if not path:
            continue
        archive_notice = ARCHIVED.match(title)
        label = title[archive_notice.end():] if archive_notice else title
        if series == "folio":
            number = re.match(r"Folio\s+([0-9]+)", label, re.I)
            if not folio_series or not number or not path.startswith(FOLIOS[lang] + "/"):
                continue
            ident = f"S{folio_series[1]}F{number[1]}"
        else:
            number = re.match(r"(B-[0-9]{3}[A-Z]?|[0-9]+(?:-[0-9]+)+)\b", label)
            if not number or not path.startswith(PUBLICATIONS[lang]):
                continue
            ident = number[1]
            if ident.startswith("B-") != (series == "bulletin"):
                continue
        if ident in entries and target != entries[ident]["url"]:
            raise ValueError(f"Conflicting URLs for CRA {series} {ident} ({lang})")
        entries[ident] = {"recordType": "index", "series": series, "language": lang, "publicationId": ident,
                          "title": title, "listedAsArchived": bool(archive_notice), "url": target, "sourceUrl": url}
    if not entries:
        raise ValueError(f"CRA {series} index had no qualified {lang} records")
    return entries


def original(body, record):
    main = page(body, record["language"])
    title = main.find(lambda n: n.tag == "h1")
    if not title or not title.text() or not main.find(lambda n: n.tag == "p" and n.text()):
        raise ValueError(f"CRA linked original has no publication body: {record['url']}")
    modified = main.find(lambda n: n.tag == "time" and n.attrs.get("property") == "dateModified")
    authorities = {}
    for anchor in main.findall(lambda n: n.tag == "a" and "href" in n.attrs):
        url = anchor.attrs["href"]
        parts = urlsplit(url)
        if (parts.scheme == "https" and parts.netloc in {"laws-lois.justice.gc.ca", "laws.justice.gc.ca"}
                and anchor.text()):
            authorities[url] = anchor.text()
    return {**record, "recordType": "original", "title": title.text(), "sourceUrl": record["url"],
            "siteModifiedDate": modified.attrs.get("datetime", modified.text()) if modified else None,
            "linkedJusticeLawsReferences": [{"url": link, "label": label} for link, label in authorities.items()]}


def collect(_session, acquire):
    records = []
    coverage = {}
    for series, editions in INDEXES.items():
        indexed = {lang: index(acquire(url), url, lang, series) for lang, url in editions.items()}
        ids = {lang: set(entries) for lang, entries in indexed.items()}
        common = ids["en"] & ids["fr"]
        sources = []
        for ident in SAMPLES[series]:
            if ident not in common:
                raise ValueError(f"Expected CRA {series} control no longer appears in both indexes: {ident}")
            for entries in indexed.values():
                record = entries[ident]
                sources.append(original(acquire(record["url"]), record))
        for entries in indexed.values():
            records.extend(entries.values())
        records.extend(sources)
        coverage[series] = {
            "indexRecords": {lang: len(entries) for lang, entries in indexed.items()},
            "pairedPublisherIds": len(common),
            "editionOnlyIds": {lang: sorted(keys - common) for lang, keys in ids.items()},
            "originalControls": len(sources),
        }
    return {"schemaVersion": 1, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "sourceIndexes": INDEXES, "records": records, "coverage": {"series": coverage, "complete": True}}


def verify_archive(output):
    return replay_inventory(output, COLLECTION, collect, byte_limit)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        result = verify_archive(args.verify_archive) if args.verify_archive else archive_inventory(args.output, None, collect, fetch)["coverage"]
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as error:
        parser.error(str(error))
    print(json.dumps(result))


if __name__ == "__main__":
    main()
