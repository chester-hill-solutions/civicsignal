#!/usr/bin/env python3
"""Archive the official daily catalogue and reconcile its public CKAN identities."""

import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
import gzip
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.geospatial_receipt import summarize
from lib.http_retry import retry_http
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "federal-open-data-catalogue"
CKAN = "https://open.canada.ca/data/en/api/3/action/"
CATALOGUE_ID = "c4c5c7f1-bfa6-4ff6-b4a0-c164cb2060f7"
RESOURCE_ID = "27f49273-d645-4950-9a58-c3086d833d57"
SNAPSHOT = "https://open.canada.ca/static/od-do-canada.jsonl.gz"
DESCRIPTOR = CKAN + "package_show?id=" + CATALOGUE_ID
PUBLIC_SEARCH = CKAN + "package_search?rows=0"
PUBLIC_LIST = CKAN + "package_list"
FACETS = ("organization", "frequency", "type")
FEDERAL_SEARCH = CKAN + "package_search?" + urlencode({
    "rows": 0, "fq": "jurisdiction:federal", "facet.field": json.dumps(FACETS, separators=(",", ":")), "facet.limit": -1,
})
BOUNDS = {SNAPSHOT: 100_000_000, DESCRIPTOR: 200_000, PUBLIC_SEARCH: 100_000,
          PUBLIC_LIST: 5_000_000, FEDERAL_SEARCH: 500_000}
ID = re.compile(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}", re.I)
INTERVAL = re.compile(r"P(?:[1-9][0-9]*|0\.[0-9]+)[DMWY]")
MAX_EXPANDED = 800_000_000
# Live packages created or withdrawn after the daily snapshot. Federal identities stay exact.
IDENTITY_DRIFT = 500


def byte_limit(url):
    if url not in BOUNDS:
        raise ValueError(f"Unexpected Open Data catalogue source: {url}")
    return BOUNDS[url]


class ExactURL(HTTPRedirectHandler):
    def redirect_request(self, *_args):
        return None


def _fetch(url):
    limit = byte_limit(url)
    request = Request(url, headers={"User-Agent": UA, "Accept-Encoding": "identity"})
    with build_opener(ExactURL()).open(request, timeout=120) as response:
        raw = response.read(limit + 1)
        length = response.headers.get("Content-Length")
        if response.status != 200 or not 0 < len(raw) <= limit or (length and int(length) != len(raw)):
            raise ValueError(f"Incomplete Open Data catalogue response: {url}")
    return raw


def fetch(url):
    return retry_http(url, lambda: _fetch(url))


def ckan(get, url):
    payload = json.loads(get(url))
    if payload.get("success") is not True:
        raise ValueError(f"Open Data CKAN action failed: {url}")
    return payload["result"]


def declaration(frequency):
    if INTERVAL.fullmatch(frequency) or frequency == "continual":
        return "recurring"
    if frequency in {"as_needed", "irregular", "not_planned", "unknown"}:
        return frequency
    return "unspecified" if not frequency else "other_publisher_declaration"


def compact_resource(row, package_id):
    if (not ID.fullmatch(row["id"]) or row["package_id"] != package_id
            or not isinstance(row.get("language"), list) or not all(isinstance(lang, str) for lang in row["language"])):
        raise ValueError(f"Invalid resource identity in Open Data catalogue: {package_id}")
    return {"id": row["id"], "url": row["url"], "format": row.get("format"),
            "type": row.get("resource_type"), "languages": row["language"],
            "lastModified": row.get("last_modified"), "datastoreActive": row.get("datastore_active") is True}


def source_lines(raw):
    total = 0
    with gzip.GzipFile(fileobj=BytesIO(raw)) as expanded:
        for row in expanded:
            total += len(row)
            if total > MAX_EXPANDED:
                raise ValueError("Open Data snapshot exceeds the expanded size bound")
            yield json.loads(row)


def gather(raw):
    names, ids, resources_seen = set(), set(), set()
    totals, organizations, frequencies, types = Counter(), Counter(), Counter(), Counter()
    resource_kinds, languages, formats, classes, titles = Counter(), Counter(), Counter(), Counter(), Counter()
    endpoint_counts = Counter()
    recurring_groups = defaultdict(Counter)
    records = {}
    for package in source_lines(raw):
        key, name = package["id"], package["name"]
        if (not ID.fullmatch(key) or not name or key in ids or name in names
                or package["state"] != "active" or package.get("private") is not False):
            raise ValueError("Open Data snapshot has duplicate or nonpublic package identity")
        names.add(name)
        ids.add(key)
        jurisdiction = package["jurisdiction"]
        totals[jurisdiction] += 1
        if jurisdiction != "federal":
            continue
        publisher = package["organization"]["name"]
        frequency = package.get("frequency") or ""
        cadence = declaration(frequency)
        portal_type = package["type"]
        series = package.get("data_series_name") or {}
        title = package["title_translated"]
        for lang in ("en", "fr"):
            titles[lang] += bool(title.get(lang))
        organizations[publisher] += 1
        frequencies[frequency] += 1
        types[portal_type] += 1
        classes[cadence] += 1
        recurring_groups[publisher][cadence] += 1
        resources = [compact_resource(row, key) for row in package["resources"]]
        if package["num_resources"] != len(resources):
            raise ValueError(f"Open Data resource count differs from package declaration: {key}")
        for resource in resources:
            if resource["id"] in resources_seen:
                raise ValueError(f"Open Data snapshot repeats a resource ID: {resource['id']}")
            resources_seen.add(resource["id"])
            resource_kinds[resource["type"] or "unspecified"] += 1
            formats[resource["format"] or "unspecified"] += 1
            languages.update(set(resource["languages"]))
            endpoint_counts["ckanDatastoreActive"] += resource["datastoreActive"]
            endpoint_counts["declaredApi"] += resource["type"] == "api"
            endpoint_counts["declaredWebService"] += resource["type"] == "web_service"
        records[key] = {"name": name, "publisher": publisher, "title": title, "type": portal_type, "frequency": frequency,
                        "cadence": cadence, "seriesName": series, "seriesIssue": package.get("data_series_issue_identification"),
                        "subject": package.get("subject"), "licenseId": package.get("license_id"), "collection": package.get("collection"),
                        "sourceModified": package.get("date_modified"), "metadataModified": package["metadata_modified"],
                        "resources": resources}
    return names, records, {
        "jurisdictions": dict(totals), "publishers": dict(organizations),
        "frequency": dict(frequencies), "portalType": dict(types), "cadenceClass": dict(classes),
        "publisherCadence": {publisher: dict(counts) for publisher, counts in recurring_groups.items()},
        "resourceType": dict(resource_kinds), "declaredResourceFormats": dict(formats),
        "declaredResourceLanguages": dict(languages), "translatedPackageTitles": dict(titles),
        "declaredEndpoints": dict(endpoint_counts), "federalResourceRows": len(resources_seen),
    }


def validate_catalogue(get):
    descriptor = ckan(get, DESCRIPTOR)
    if (descriptor["id"] != CATALOGUE_ID or descriptor["organization"]["name"] != "tbs-sct"
            or descriptor["frequency"] != "P1D" or not any(
                row["id"] == RESOURCE_ID and row["url"] == SNAPSHOT and row["format"].upper() == "JSONL"
                for row in descriptor["resources"])):
        raise ValueError("Open Data package no longer declares its daily JSONL file")


def collect(_scope, get):
    validate_catalogue(get)
    names, records, totals = gather(get(SNAPSHOT))
    public_names = set(ckan(get, PUBLIC_LIST))
    public_count = ckan(get, PUBLIC_SEARCH)["count"]
    federal = ckan(get, FEDERAL_SEARCH)
    added, removed = public_names - names, names - public_names
    # The snapshot is published daily around 15:00 UTC; the standing run is later, so a
    # handful of identities created or withdrawn in between is expected. Keep the control
    # exact for the federal scope that is indexed, and bound the non-federal churn.
    if (len(public_names) != public_count or len(added) > IDENTITY_DRIFT or len(removed) > IDENTITY_DRIFT
            or len(records) != federal["count"] or totals["jurisdictions"]["federal"] != len(records)):
        raise ValueError("Daily Open Data snapshot and live CKAN package identities or counts differ")
    for facet, measure in zip(FACETS, ("publishers", "frequency", "portalType"), strict=True):
        live = {row["name"]: row["count"] for row in federal["search_facets"][facet]["items"]}
        if live != totals[measure]:
            raise ValueError(f"Daily Open Data snapshot differs from live CKAN facet: {facet}")
    totals["liveIdentityDrift"] = {
        "added": len(added), "removed": len(removed), "bound": IDENTITY_DRIFT,
        "addedSha256": sha256("\n".join(sorted(added)).encode()).hexdigest(),
        "removedSha256": sha256("\n".join(sorted(removed)).encode()).hexdigest(),
    }
    geospatial = summarize(records)
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "publisherCatalogueId": CATALOGUE_ID, "publisherResourceId": RESOURCE_ID,
            "sourceUrl": SNAPSHOT, "recordsByPackageId": records, "totals": totals, "geospatial": geospatial,
            "coverage": {"complete": True, "scope": "Open Data public catalogue identities and all federal package and resource metadata",
                         "livePublicPackageIdentitiesMatched": len(names), "federalPackages": len(records),
                         "federalPublishers": len(totals["publishers"]), "federalResourceRows": totals["federalResourceRows"],
                         "recurringFederalPackages": totals["cadenceClass"].get("recurring", 0),
                         "federalTitlesByLanguage": totals["translatedPackageTitles"],
                         "payloadsVerified": 0,
                         "geospatial": {key: geospatial[key] for key in
                                        ("packages", "resources", "recordsPerCollection", "sinceBaseline")}}}


def lookup(path, package_id):
    raw = path.read_bytes()
    digest = sha256(raw).hexdigest()
    retained = path.parent / "sources" / "inventories" / COLLECTION / (digest + ".json")
    if not retained.is_file() or retained.read_bytes() != raw:
        raise ValueError("The catalogue pointer differs from the retained inventory")
    packet = json.loads(raw)
    if packet["collection"] != COLLECTION or packet["coverage"]["complete"] is not True:
        raise ValueError("The catalogue is incomplete")
    records = packet["recordsByPackageId"]
    selected = records.get(package_id)
    if selected is None:
        return {"packageId": package_id, "status": "outside-archived-federal-catalogue", "manifestSha256": digest}
    return {"packageId": package_id, "status": "catalogued", "manifestSha256": digest, "record": selected}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    mode.add_argument("--lookup", metavar=("ARCHIVE", "PACKAGE_ID"), nargs=2)
    args = parser.parse_args()
    if args.output:
        packet = archive_inventory(args.output, None, collect, fetch, retain_complete=True)
        result = {"coverage": packet["coverage"], "totals": {k: packet["totals"][k] for k in ("cadenceClass", "declaredEndpoints")}}
    elif args.verify_archive:
        result = replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit)
    else:
        archive, package_id = args.lookup
        if not ID.fullmatch(package_id):
            parser.error("Expected an official Open Data package UUID")
        result = lookup(Path(archive), package_id)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
