#!/usr/bin/env python3
"""Refresh and read official Canadian federal CSV resources located by the source register."""
import argparse
import csv
from datetime import datetime, timezone
import fcntl
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import sys
import tempfile
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

from lib.committee_files import official
from lib.federal_bulk_csv import scan
from lib.hosted_federal_bulk import csv_identity
from lib.parliament_intake import atomic_write
from lib.wq_catalog import UA

DEFAULT_ROOT = Path("data/corpus/federal-bulk")
INDEX = Path("data/corpus/federal-source-inventory/inventory.sqlite")
DISCLOSURES = {
    "proactive-contracts": ("d8f85d91-7dec-4fd1-8055-483b77225d8b", "contracts", {
        "fac950c0-00d5-4ec1-a4d3-9cbebf98a305": ("contract-awards", "current"),
        "7f9b18ca-f627-4852-93d5-69adeb9437d6": ("contract-awards", "legacy"),
        "fa4ff6c4-e9af-4491-9d4e-2b468e415a68": ("contract-nil", "nil-return"),
        "2e9a82e2-bb18-4bff-a61e-59af3b429672": ("contract-aggregates", "small-contract-aggregates"),
    }),
    "proactive-travel": ("009f9a49-c2d9-4d29-a6d4-1a228da335ce", "travelq", {
        "8282db2a-878f-475c-af10-ad56aa8fa72c": ("travel-expenses", "expenses"),
        "d3f883ce-4133-48da-bc76-c6b063d257a2": ("expense-nil", "nil-return"),
    }),
    "proactive-hospitality": ("b9f51ef4-4605-4ef2-8231-62a2edda1b54", "hospitalityq", {
        "7b301f1a-2a7a-48bd-9ea9-e0ac4a5313ed": ("hospitality-expenses", "expenses"),
        "36a3b6cc-4f45-4081-8dbd-2340ca487041": ("expense-nil", "nil-return"),
    }),
}
SERIES = ("official-titles", "service-inventory", "grant-awards", "ati-summaries", *DISCLOSURES)


class PublisherRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urlsplit(newurl)
        published_path = urlsplit(req.full_url).path.partition("/resource/")[2]
        blob_path = "/opengovprod/resources/" + published_path.replace("/download/", "/", 1)
        publisher_blob = (bool(published_path) and target.scheme == "https" and
                          target.netloc == "opencanada.blob.core.windows.net" and target.path == blob_path)
        if not official(newurl) and not publisher_blob:
            raise ValueError("Resource redirected outside an official publication host")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def published_resources(series):
    with sqlite3.connect(INDEX.resolve().as_uri() + "?mode=ro", uri=True) as db:
        observation = db.execute("""SELECT observed_at, inventory FROM catalogue_observations
          WHERE series=? AND endpoint='entry_url' ORDER BY observed_at DESC LIMIT 1""", (series,)).fetchone()
    if not observation:
        raise ValueError("Refresh the federal source inventory first")
    resources = [r for r in json.loads(observation[1])["resources"] if r["format"].upper() == "CSV"]
    if not resources or not all(official(r["url"]) for r in resources):
        raise ValueError("Missing official CSV resources")
    return observation[0], resources


SCHEMA_BASE = "https://open.canada.ca/data/recombinant/published-schema/"
LEGACY_SCHEMA_BASE = "https://open.canada.ca/data/recombinant-published-schema/"


def same_schema_url(entry_url, schema_url):
    """The publisher moved this family (301) while its CKAN metadata still lists the
    old URL; both generations name the same schema document, so compare canonically."""
    return (entry_url or "").replace(LEGACY_SCHEMA_BASE, SCHEMA_BASE) == schema_url


def disclosure_catalogue(root, opener, series):
    dataset_id, dictionary_name, registered = DISCLOSURES[series]
    catalogue_url = "https://open.canada.ca/data/api/3/action/package_show?id=" + dataset_id
    schema_url = f"https://open.canada.ca/data/recombinant/published-schema/{dictionary_name}.json"

    def read_json(url):
        with opener.open(Request(url, headers={"User-Agent": UA}), timeout=45) as response:
            limit = 2 * 1024 * 1024
            raw = response.read(limit + 1)
            if response.status != 200 or not 0 < len(raw) <= limit:
                raise ValueError(f"Invalid {series} input from {url}")
        digest = hashlib.sha256(raw).hexdigest()
        atomic_write(root / "objects" / (digest + ".json"), raw)
        return json.loads(raw), {"url": url, "bytes": len(raw), "sha256": digest}

    document, catalogue = read_json(catalogue_url)
    package = document["result"]
    if (document.get("success") is not True or package.get("id") != dataset_id
            or package.get("organization", {}).get("name") != "tbs-sct"):
        raise ValueError(f"Unexpected {series} publisher or package")
    entries = {row["id"]: row for row in package["resources"]}
    if (len(entries) != len(package["resources"])
            or not set(registered).issubset(entries)
            or not any(same_schema_url(entry.get("url"), schema_url) for entry in entries.values())):
        raise ValueError(f"{series} catalogue lacks registered resources or its schema")
    schema, schema_ref = read_json(schema_url)
    if not isinstance(schema, dict) or not schema:
        raise ValueError(f"{series} publisher schema is empty")
    resources = []
    for resource, (validation_series, scope) in registered.items():
        row = entries[resource]
        csv_identity(dataset_id, row)
        if row.get("format") != "CSV" or set(row.get("language", [])) != {"en", "fr"}:
            raise ValueError(f"Unexpected {series} {scope} format or language")
        resources.append({"id": resource, "url": row["url"], "validationSeries": validation_series,
                          "scope": scope, "languages": row["language"], "catalogue": catalogue, "schema": schema_ref})
    return package["metadata_modified"], resources


def scan_resource(stream, series, resource):
    return scan(stream, resource.get("validationSeries", series), urlsplit(resource["url"]).path.endswith("-nil.csv"))


def capture(resource, series, root, opener):
    # One archive is written per resource. The stream is bounded by the actual
    # free space even when the publisher omits a length or changes its file.
    agent = UA if series in DISCLOSURES else "CivicSignal public data intake"
    request = Request(resource["url"], headers={"Accept-Encoding": "identity", "User-Agent": agent})
    digest = hashlib.sha256()
    reserve = 64 * 1024 * 1024
    available = shutil.disk_usage(root).free - reserve
    with opener.open(request, timeout=60) as response:
        size = int(response.headers["Content-Length"]) if response.headers.get("Content-Length") else None
        if response.status != 200 or available < 1024 * 1024:
            raise ValueError(f"Cannot stage resource: status {response.status}, free bytes after reserve {available}")
        first = response.read(1024 * 1024)
        if size and size > available and first:
            estimate = size * len(gzip.compress(first, compresslevel=3)) // len(first)
            if estimate > available:
                raise ValueError(f"Estimated compressed CSV needs {estimate} bytes; {available} available after reserve")
        with tempfile.NamedTemporaryFile(dir=root, suffix=".gz") as candidate:
            with gzip.GzipFile(fileobj=candidate, mode="wb", compresslevel=3, mtime=0) as archive:
                total = 0
                data = first
                while data:
                    total += len(data)
                    if shutil.disk_usage(root).free - reserve < len(data):
                        raise ValueError(f"Insufficient space to finish the compressed CSV after {total} source bytes")
                    digest.update(data)
                    archive.write(data)
                    data = response.read(1024 * 1024)
            candidate.flush()
            if size is not None and total != size:
                raise ValueError(f"Incomplete CSV body: got {total} of {size} bytes")
            with gzip.open(candidate.name, "rt", encoding="utf-8-sig", newline="") as stream:
                fields, rows = scan_resource(stream, series, resource)
            hexdigest = digest.hexdigest()
            target = root / "objects" / (hexdigest + ".csv.gz")
            target.parent.mkdir(exist_ok=True)
            try:
                os.link(candidate.name, target)
            except FileExistsError:
                with gzip.open(target, "rb") as existing:
                    if hashlib.file_digest(existing, "sha256").hexdigest() != hexdigest:
                        raise ValueError("Stored CSV checksum mismatch")
        return {**resource, "fields": fields, "rows": rows, "bytes": total, "sha256": hexdigest,
                "finalUrl": urlsplit(response.geturl())._replace(query="", fragment="").geturl(), "lastModified": response.headers.get("Last-Modified")}


def refresh(root, series):
    opener = build_opener(PublisherRedirect())
    if series in DISCLOSURES:
        catalogue_date, resources = disclosure_catalogue(root, opener, series)
    else:
        catalogue_date, resources = published_resources(series)
    records = [capture(r, series, root, opener) for r in resources]
    with sqlite3.connect(root / "publications.sqlite") as db:
        db.execute("""CREATE TABLE IF NOT EXISTS publications(series TEXT, observed_at TEXT, catalogue_date TEXT,
                    resources TEXT NOT NULL, PRIMARY KEY(series,observed_at))""")
        observed = datetime.now(timezone.utc).isoformat()
        db.execute("INSERT INTO publications VALUES (?,?,?,?)", (series, observed, catalogue_date, json.dumps(records)))
    print(json.dumps({"series": series, "observedAt": observed,
                      "resources": [{"id": r["id"], "rows": r["rows"], "sha256": r["sha256"]} for r in records]}))


def latest_resources(root, series):
    with sqlite3.connect((root / "publications.sqlite").resolve().as_uri() + "?mode=ro", uri=True) as db:
        row = db.execute("SELECT resources FROM publications WHERE series=? ORDER BY observed_at DESC LIMIT 1", (series,)).fetchone()
    if not row:
        raise ValueError(f"No published CSV set for {series}")
    return json.loads(row[0])


def verify_disclosure(root, series):
    resources = latest_resources(root, series)
    _, _, registered = DISCLOSURES[series]
    observed = {resource["id"]: (resource["validationSeries"], resource["scope"]) for resource in resources}
    if observed != registered or len(resources) != len(registered):
        raise ValueError(f"Archived {series} record does not contain the registered resources")
    for name in ("catalogue", "schema"):
        ref = resources[0][name]
        original = (root / "objects" / (ref["sha256"] + ".json")).read_bytes()
        if (len(original) != ref["bytes"] or hashlib.sha256(original).hexdigest() != ref["sha256"]
                or not all(resource[name] == ref for resource in resources)):
            raise ValueError(f"Archived {series} {name} differs from its receipt")
    for resource in resources:
        path = root / "objects" / (resource["sha256"] + ".csv.gz")
        digest = hashlib.sha256()
        size = 0
        with gzip.open(path, "rb") as stream:
            while block := stream.read(1024 * 1024):
                digest.update(block)
                size += len(block)
        with gzip.open(path, "rt", encoding="utf-8-sig", newline="") as stream:
            fields, rows = scan_resource(stream, series, resource)
        if (size, digest.hexdigest(), fields, rows) != (
                resource["bytes"], resource["sha256"], resource["fields"], resource["rows"]):
            raise ValueError(f"{series} source failed replay: {resource['scope']}")
    print(json.dumps({"series": series, "sourcesVerified": len(resources) + 2,
                      "rowsByScope": {resource["scope"]: resource["rows"] for resource in resources}}))


def search(root, series, query, limit):
    count = 0
    for resource in latest_resources(root, series):
        with gzip.open(root / "objects" / (resource["sha256"] + ".csv.gz"), "rt", encoding="utf-8-sig", newline="") as stream:
            for ordinal, record in enumerate(csv.DictReader(stream), start=1):
                if any(query.casefold() in v.casefold() for v in record.values()):
                    print(json.dumps({"url": resource["url"], "sha256": resource["sha256"],
                                      "record": ordinal, "fields": record}, ensure_ascii=False))
                    count += 1
                    if count == limit:
                        return


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["refresh", "search", "verify"])
    parser.add_argument("series", choices=SERIES)
    parser.add_argument("--root", type=Path, default=DEFAULT_ROOT)
    parser.add_argument("--query")
    parser.add_argument("--limit", type=int, default=10)
    args = parser.parse_args()
    if args.action == "search":
        if not args.query or not 1 <= args.limit <= 100:
            parser.error("Search requires nonempty --query and --limit from 1 to 100")
        search(args.root, args.series, args.query, args.limit)
    elif args.action == "verify":
        if args.series not in DISCLOSURES:
            parser.error("verify requires a proactive disclosure series")
        verify_disclosure(args.root, args.series)
    else:
        args.root.mkdir(parents=True, exist_ok=True)
        with (args.root / (args.series + ".lock")).open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            refresh(args.root, args.series)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, sqlite3.Error, csv.Error) as error:
        sys.exit(str(error))
