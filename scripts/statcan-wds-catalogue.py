#!/usr/bin/env python3
"""Archive the Statistics Canada table catalogue and one dated release listing."""
import argparse
from collections import Counter
from datetime import date, datetime, timezone
from functools import partial
import json
from pathlib import Path
import re
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "statcan-wds-catalogue"
ORIGIN = "https://www150.statcan.gc.ca"
REST = ORIGIN + "/t1/wds/rest/"
CATALOGUE = REST + "getAllCubesListLite"
CHANGES = REST + "getChangedCubeList/"
FIELDS = ("cansimId", "cubeTitleEn", "cubeTitleFr", "cubeStartDate", "cubeEndDate", "releaseTime", "issueDate",
          "archived", "subjectCode", "surveyCode", "frequencyCode")
LANGUAGES = {"en": ("cubeTitleEn", "/t1/tbl1/en/tv.action"), "fr": ("cubeTitleFr", "/t1/tbl1/fr/tv.action")}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def byte_limit(url):
    if url == CATALOGUE:
        return 32 * 1024**2
    day = url.removeprefix(CHANGES)
    if url.startswith(CHANGES) and date.fromisoformat(day).isoformat() == day:
        return 4 * 1024**2
    raise ValueError("Unrecognized Statistics Canada Web Data Service URL")


def fetch(url):
    limit = byte_limit(url)
    with build_opener(NoRedirect()).open(Request(url, headers={
        "User-Agent": UA, "Accept": "application/json",
    }), timeout=35) as source:
        if source.status != 200 or source.headers.get_content_type() != "application/json":
            raise ValueError(f"Statistics Canada returned an unexpected response: {url}")
        return source.read(limit + 1)


def load(acquire, url):
    raw = acquire(url)
    if not 0 < len(raw) <= byte_limit(url):
        raise ValueError(f"Invalid Statistics Canada source size: {url}")
    return json.loads(raw)


def product_id(row):
    product = row["productId"]
    if type(product) is not int or not re.fullmatch(r"[0-9]{8}", str(product)):
        raise ValueError(f"Invalid Statistics Canada product ID: {product}")
    return product


def product_record(row):
    product = product_id(row)
    record = {field: row[field] for field in FIELDS}
    if record["archived"] not in ("1", "2") or datetime.fromisoformat(record["releaseTime"]).utcoffset() is None:
        raise ValueError(f"Invalid catalogue release time or archive code for {product}")
    record["productId"] = product
    record["citations"] = {lang: f"{ORIGIN}{path}?pid={product}01" for lang, (_, path) in LANGUAGES.items()}
    record["corrections"] = [{"date": datetime.fromisoformat(note["correctionDate"]).isoformat(),
                              "notesAvailable": {lang: bool(note.get(f"correctionNote{lang.title()}")) for lang in LANGUAGES}}
                             for note in row["corrections"]]
    return record


def collect(_scope, acquire, *, release_day):
    rows = load(acquire, CATALOGUE)
    if not isinstance(rows, list) or not rows:
        raise ValueError("Statistics Canada catalogue contains no table inventory")
    records = sorted((product_record(row) for row in rows), key=lambda row: row["productId"])
    ids = {row["productId"] for row in records}
    if len(ids) != len(records):
        raise ValueError("Statistics Canada catalogue repeats a product ID")

    changed = load(acquire, CHANGES + release_day)
    if (changed.get("status") != "SUCCESS" or not isinstance(changed.get("object"), list)
            or not changed["object"]):
        raise ValueError("Statistics Canada did not supply the dated change inventory")
    changes = {}
    for row in changed["object"]:
        pid = product_id(row)
        if (row["responseStatusCode"] != 0 or pid in changes
                or datetime.fromisoformat(row["releaseTime"]).date().isoformat() != release_day):
            raise ValueError(f"Invalid or repeated Statistics Canada release item: {pid}")
        changes[pid] = row["releaseTime"]
    return {"schemaVersion": 1, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat(), "releaseDay": release_day,
            "coverage": {"complete": True, "scope": "WDS table metadata catalogue and one dated change inventory",
                         "catalogueProducts": len(records), "titlesByLanguage": {
                             lang: sum(bool(row[field]) for row in records) for lang, (field, _) in LANGUAGES.items()},
                         "archiveCodeCounts": dict(Counter(row["archived"] for row in records)),
                         "productsWithCorrections": sum(bool(row["corrections"]) for row in records),
                         "changedProducts": len(changes), "changedProductsAbsentFromCurrentCatalogue": sorted(changes.keys()-ids)},
            "records": records,
            "officialChanges": [{"productId": product, "releaseTime": recent} for product, recent in sorted(changes.items())]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    operation = parser.add_mutually_exclusive_group(required=True)
    operation.add_argument("--output", type=Path)
    operation.add_argument("--verify-archive", type=Path)
    parser.add_argument("--release-day", type=date.fromisoformat, help="Publisher release date, required for acquisition")
    args = parser.parse_args()
    try:
        if args.output:
            if args.release_day is None:
                parser.error("--release-day is required for acquisition")
            collect_day = partial(collect, release_day=args.release_day.isoformat())
            result = archive_inventory(args.output, None, collect_day, fetch)["coverage"]
        else:
            stored_day = json.loads(args.verify_archive.read_bytes())["releaseDay"]
            collect_day = partial(collect, release_day=stored_day)
            result = replay_inventory(args.verify_archive, COLLECTION, collect_day, byte_limit)
        print(json.dumps(result, ensure_ascii=False))
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
