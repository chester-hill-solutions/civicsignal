#!/usr/bin/env python3
"""Archive and replay GC InfoBase fiscal tables with separate spending and authority series."""

import argparse
from collections import Counter
import csv
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from hashlib import sha256
import io
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.parliament_intake import archive_inventory

COLLECTION = "gc-infobase-spending"
PACKAGE_ID = "a35cf382-690c-4221-a971-cf0fd189a46f"
API = "https://open.canada.ca/data/en/api/3/action/package_show?id=" + PACKAGE_ID
MAX_BYTES = 24 * 1024**2
TABLES = {
    "voted-authorities": ("3f7a7a82-86f8-4018-ad4e-33e7d9a2d1f0", "organizations_voted_authorities.csv", ("authority",)),
    "voted-spending": ("e62ecde5-36cb-438c-88e2-ce93f97ef302", "organizations_voted_spending.csv", ("expenditure",)),
    "statutory-spending": ("5e0af485-927f-4ba1-97ea-ad992b6eb239", "organizations_statutory_spending.csv", ("expenditure",)),
    "statutory-forecasts": ("300c46f3-0afe-49b3-a068-870afc567a10", "organizations_statutory_estimates.csv", ()),
    "voted-lapse": ("4beb37df-3245-4a68-9a6d-759f1c7948f5", "organizations_voted_lapse.csv", ()),
    "statutory-lapse": ("bcb71642-e684-4034-ba42-b66d23bc6abd", "organizations_statutory_lapse.csv", ()),
    "transfer-payments": ("b54512ea-1257-4eb6-b968-a5f8e700c53a", "organizations_transfer_payments.csv", ("authority", "expenditure")),
}


def resource_identity(url):
    return next((resource for resource, filename, _ in TABLES.values()
                 if url == f"https://open.canada.ca/data/dataset/{PACKAGE_ID}/resource/{resource}/download/{filename}"), None)


def fetch(url):
    resource = resource_identity(url)
    if url != API and resource is None:
        raise ValueError("Unregistered GC InfoBase URL")

    class Redirects(HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            target = urlsplit(newurl)
            if (resource is None or target.scheme != "https" or target.netloc != "opencanada.blob.core.windows.net"
                    or not target.path.startswith(f"/opengovprod/resources/{resource}/")):
                raise ValueError("GC InfoBase resource redirected outside its official resource path")
            return super().redirect_request(req, fp, code, msg, headers, newurl)

    request = Request(url, headers={"User-Agent": "CivicSignal public data intake"})
    try:
        with build_opener(Redirects()).open(request, timeout=30) as response:
            body = response.read(MAX_BYTES + 1)
            if response.status != 200 or not 0 < len(body) <= MAX_BYTES:
                raise ValueError("Unexpected GC InfoBase response size or status")
    except OSError as error:
        raise OSError(f"GC InfoBase could not retrieve the registered resource {url}: {type(error).__name__}") from None
    return body


def profile(body, required_amounts):
    reader = csv.DictReader(io.StringIO(body.decode("utf-8-sig"), newline=""), strict=True)
    columns = reader.fieldnames or []
    amount_columns = {"authority", "expenditure", "forecast", "estimate", "lapse", "amount", "lapsed",
                      "non_lapsed", "capital_carry_forward", "operating_carry_forward"}
    amounts = tuple(k for k in columns if k in amount_columns)
    if (len(set(columns)) != len(columns) or not {"year", "organization_id", *required_amounts}.issubset(columns)
            or not amounts):
        raise ValueError(f"Unexpected GC InfoBase fiscal columns: {columns}")
    counts = Counter()
    populated = 0
    missing_organizations = 0
    for row in reader:
        year = row.get("year") or ""
        if None in row or None in row.values() or not re.fullmatch(r"20\d{2}|19\d{2}", year):
            raise ValueError(f"Malformed GC InfoBase row {reader.line_num}")
        missing_organizations += not row["organization_id"].strip()
        for field in amounts:
            if row[field].strip():
                try:
                    value = Decimal(row[field])
                except InvalidOperation as error:
                    raise ValueError(f"Invalid GC InfoBase amount on row {reader.line_num}") from error
                if not value.is_finite():
                    raise ValueError(f"Invalid GC InfoBase amount on row {reader.line_num}")
                populated += 1
        counts[year] += 1
    if not counts or not populated:
        raise ValueError("GC InfoBase fiscal table has no published values")
    return columns, dict(sorted(counts.items())), missing_organizations


def collect(_scope, acquire):
    catalogue = json.loads(acquire(API))
    package = catalogue["result"]
    if (catalogue.get("success") is not True or package.get("id") != PACKAGE_ID
            or package.get("organization", {}).get("name") != "tbs-sct"):
        raise ValueError("GC InfoBase catalogue identity or publisher changed")
    resources = {item["id"]: item for item in package["resources"]}
    if len(resources) != len(package["resources"]):
        raise ValueError("GC InfoBase catalogue has repeated resource identifiers")
    records, tables, absent = [], {}, []
    for series, (resource, _, required) in TABLES.items():
        entry = resources.get(resource)
        if entry is None:
            # The publisher dropped a declared resource. Keep the series named and
            # empty, and never report the occurrence as complete.
            absent.append(series)
            tables[series] = {"resourceId": resource, "url": None, "columns": [], "rows": 0,
                              "rowsWithoutOrganizationId": 0, "state": "absent-from-catalogue"}
            continue
        url = entry["url"]
        if resource_identity(url) != resource or entry.get("format") != "CSV":
            raise ValueError(f"Unexpected GC InfoBase source for {series}")
        columns, years, missing_organizations = profile(acquire(url), required)
        tables[series] = {"resourceId": resource, "url": url, "columns": columns, "rows": sum(years.values()),
                          "rowsWithoutOrganizationId": missing_organizations}
        records.extend({"id": f"{series}/{year}", "table": series, "publisherYearLabel": year, "rows": n,
                        "sourceUrl": url} for year, n in years.items())
    coverage = {"complete": not absent, "tables": len(tables), "sourceRows": sum(t["rows"] for t in tables.values())}
    if absent:
        coverage.update(reason="declared resource absent from the GC InfoBase catalogue: " + ", ".join(absent),
                        emptyTables=absent)
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "catalogueUrl": API, "tables": tables, "records": records, "coverage": coverage}


def verify_archive(path):
    raw = path.read_bytes()
    manifest = json.loads(raw)
    digest = sha256(raw).hexdigest()
    root = path.parent / "sources"
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw:
        raise ValueError("GC InfoBase manifest differs from the retained inventory")
    receipts = {x["url"]: x for x in manifest["sources"]}
    if len(receipts) != len(manifest["sources"]):
        raise ValueError("GC InfoBase manifest repeats a source receipt")

    def replay(url):
        item = receipts.pop(url)
        key, size = item["sha256"], item["bytes"]
        if not re.fullmatch(r"[a-f0-9]{64}", key) or not 0 < size <= MAX_BYTES:
            raise ValueError("Invalid GC InfoBase object reference")
        source = root / "objects" / key[:2] / key
        if source.is_symlink() or not source.is_file() or source.stat().st_size != size:
            raise ValueError("Missing or incomplete GC InfoBase source object")
        content = source.read_bytes()
        if sha256(content).hexdigest() != key:
            raise ValueError("GC InfoBase archive hash mismatch")
        return content

    result = collect(None, replay)
    result["observedAt"] = manifest["observedAt"]
    if receipts or result != {k: v for k, v in manifest.items() if k != "sources"}:
        raise ValueError("GC InfoBase archive does not reproduce its inventory")
    return {"collection": COLLECTION, "manifestSha256": digest, "coverage": result["coverage"],
            "sourcesVerified": len(manifest["sources"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        result = verify_archive(args.verify_archive) if args.verify_archive else archive_inventory(args.output, None, collect, fetch)
    except (OSError, ValueError, KeyError, csv.Error) as error:
        parser.error(str(error))
    print(json.dumps(result if args.verify_archive else result["coverage"]))


if __name__ == "__main__":
    main()
