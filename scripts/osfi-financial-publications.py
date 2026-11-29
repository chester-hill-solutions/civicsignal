#!/usr/bin/env python3
"""Archive OSFI's bilingual registry and bounded financial return scopes."""

import argparse
from collections import Counter
import csv
from datetime import date, datetime, timezone
from io import StringIO
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import urlencode, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "osfi-financial-publications"
PORTAL = "https://open.canada.ca"
API = PORTAL + "/data/api/3/action/"
CATALOGUE = API + "package_search?" + urlencode({"fq": "organization:osfi-bsif", "rows": 100, "sort": "id asc"})
REGISTER = "b27ec3ef-7338-4e76-a6fd-128339a92df5"
UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
DOWNLOAD = re.compile(rf"/data/dataset/({UUID})/resource/({UUID})/download/([a-z_0-9-]+\.csv)")
PAGE_SIZE = 250
MAX_BYTES = 4 * 1024**2
INSTITUTION_CLASSES = ("Banks", "Foreign bank branches", "Trust companies", "Loan companies", "Retail associations")
DIRECTORY_NAMES = {
    "institutions": {"en": "OSFI_WHO_WE_REGULATE_FI_ENG", "fr": "OSFI_WHO_WE_REGULATE_FI_FR"},
    "pensionPlans": {"en": "OSFI_WHO_WE_REGULATE_PP_ENG", "fr": "OSFI_WHO_WE_REGULATE_PP_FR"},
}
DIRECTORY_FIELDS = {
    "institutions": {"en": ("Company Name", "FI Type Name", "FI Group Name", "FI Industry Name", "Canadian Trade Company Name", "Authorized Insurance Classes"),
                     "fr": ("Nom de l’entreprise", "Nom du type d’IF", "Nom du groupe de l’IF", "Nom du secteur de l’IF", "Nom commercial de l’entreprise au Canada", "Branche d’assurance autorisée")},
    "pensionPlans": {"en": ("Plan Name", "Plan Registration Number", "Plan Sponsor Name"),
                     "fr": ("Nom du régime de retraite", "Numéro d’agrément", "Nom du répondant")},
}
CALENDAR_DAY = "Calendar Month/Mois civil"
POINT = "Data Point Address/Adresse de point de donnee"
CODE = "Return/Releve"
FISCAL_PERIOD = "Fiscal Quarter"


def byte_limit(url):
    parts = urlsplit(url)
    if (parts.scheme, parts.netloc) != ("https", "open.canada.ca") or parts.fragment:
        raise ValueError(f"Unexpected OSFI publisher URL: {url}")
    if url == CATALOGUE or parts.path == "/data/api/3/action/datastore_search" or (not parts.query and DOWNLOAD.fullmatch(parts.path)):
        return MAX_BYTES
    raise ValueError(f"Unregistered OSFI publisher URL: {url}")


def fetch(url):
    maximum = byte_limit(url)
    resource = DOWNLOAD.fullmatch(urlsplit(url).path)

    class Redirects(HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            parsed = urlsplit(newurl)
            expected = f"/opengovprod/resources/{resource[2]}/{resource[3]}" if resource else None
            if not expected or (parsed.scheme, parsed.netloc, parsed.path) != ("https", "opencanada.blob.core.windows.net", expected):
                raise ValueError("OSFI download redirected outside its registered resource")
            return super().redirect_request(req, fp, code, msg, headers, newurl)

    req = Request(url, headers={"User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
    with build_opener(Redirects()).open(req, timeout=40) as response:
        body = response.read(maximum + 1)
        if response.status != 200 or not 0 < len(body) <= maximum:
            raise ValueError(f"Incomplete OSFI response: {url}")
    return body


def result(body):
    packet = json.loads(body)
    if packet.get("success") is not True or not isinstance(packet.get("result"), dict):
        raise ValueError("OSFI CKAN request did not return a result")
    return packet["result"]


def resource_url(package, resource):
    url = urljoin(PORTAL, resource["url"])
    match = DOWNLOAD.fullmatch(urlsplit(url).path)
    if not match or (match[1], match[2]) != (package, resource["id"]):
        raise ValueError("OSFI resource path disagrees with the catalogue identity")
    byte_limit(url)
    return url


def csv_rows(body, required, *, escapechar=None):
    table = csv.DictReader(StringIO(body.decode("utf-8-sig"), newline=""), strict=True, escapechar=escapechar)
    headings = table.fieldnames or []
    if len(headings) != len(set(headings)) or not set(required).issubset(headings):
        raise ValueError(f"OSFI CSV lacks a required field: {sorted(set(required) - set(headings))}")
    rows = []
    for row in table:
        if None in row or None in row.values():
            raise ValueError("OSFI CSV row differs in length from its header")
        rows.append(row)
    if not rows:
        raise ValueError("OSFI CSV has no rows")
    return rows


def datastore_url(resource, limit, **options):
    return API + "datastore_search?" + urlencode({"resource_id": resource, "limit": limit, **options})


def datastore(body, identity):
    page = result(body)
    if page.get("resource_id") != identity or page.get("total_was_estimated") is True or not isinstance(page.get("total"), int):
        raise ValueError(f"Unverified OSFI Datastore identity or count: {identity}")
    return page


def publication_day(resource):
    return date.fromisoformat(resource["date_published"]).isoformat()


def read_directory(package, acquire):
    result = {}
    for scope, languages in DIRECTORY_NAMES.items():
        result[scope] = {}
        for lang, unique in languages.items():
            candidates = [r for r in package["resources"] if r.get("unique_identifier") == unique and r["format"] == "CSV"]
            if len(candidates) != 1 or candidates[0].get("language") != [lang]:
                raise ValueError(f"OSFI directory lacks a unique {scope}/{lang} resource")
            resource = candidates[0]
            url = resource_url(package["id"], resource)
            raw = acquire(url)
            if resource.get("size") != len(raw):
                raise ValueError(f"OSFI directory differs from the published size for {scope}/{lang}")
            fields = DIRECTORY_FIELDS[scope][lang]
            # The English institution export escapes a quote inside an insurance class with a backslash.
            escapechar = "\\" if (scope, lang) == ("institutions", "en") else None
            rows = csv_rows(raw, fields, escapechar=escapechar)
            id_field = fields[1] if scope == "pensionPlans" else fields[0]
            counts = Counter(row[id_field] for row in rows)
            result[scope][lang] = {"resourceId": resource["id"], "citationUrl": url, "publishedAt": publication_day(resource),
                                   "rows": [[row[field] for field in fields] for row in rows], "fields": list(fields),
                                   "rowCount": len(rows), "emptyIdentityRows": counts.get("", 0),
                                   "repeatedPublishedValues": {key: value for key, value in counts.items() if key and value > 1}}
        if result[scope]["en"]["publishedAt"] != result[scope]["fr"]["publishedAt"]:
            raise ValueError(f"OSFI directory {scope} language resources have different editions")
    return result


def latest_month(resource, acquire):
    identity = resource["id"]
    scope_url = datastore_url(identity, 1, sort=f'"{CALENDAR_DAY}" desc')
    scope = datastore(acquire(scope_url), identity)
    records = scope["records"]
    if len(records) != 1:
        raise ValueError("OSFI monthly return lacks a latest reporting date")
    period = date.fromisoformat(records[0][CALENDAR_DAY]).isoformat()
    expected_fields = {field["id"] for field in scope["fields"]}
    rows, ids = [], set()
    filters = json.dumps({CALENDAR_DAY: period}, separators=(",", ":"))
    expected = None
    for offset in range(0, 20_000, PAGE_SIZE):
        url = datastore_url(identity, PAGE_SIZE, filters=filters, sort="_id asc", offset=offset)
        page = datastore(acquire(url), identity)
        if expected is None:
            expected = page["total"]
        if not 0 < expected <= 20_000 or page["total"] != expected:
            raise ValueError("OSFI monthly return count is out of range or changed during pagination")
        actual = page["records"]
        if len(actual) != min(PAGE_SIZE, expected - offset):
            raise ValueError("OSFI monthly page length does not match the reported scoped inventory")
        for row in actual:
            if (row.keys() != expected_fields or row[CALENDAR_DAY] != period or row[CODE] != "M4"
                    or row["_id"] in ids or (ids and row["_id"] <= rows[-1]["_id"])):
                raise ValueError("OSFI monthly Datastore row differs from its request, schema or order")
            ids.add(row["_id"])
            rows.append(row)
        if len(rows) == expected:
            break
    return {"latestPeriod": period, "rows": rows, "fullResourceReportedRows": scope["total"], "scopedRows": expected}


def quarterly_csv(package, resource, acquire):
    identity = resource["id"]
    head = datastore(acquire(datastore_url(identity, 1)), identity)
    url = resource_url(package, resource)
    raw = acquire(url)
    if len(raw) != resource.get("size"):
        raise ValueError("OSFI quarterly download size differs from its official resource")
    fields = [field["id"] for field in head["fields"] if field["id"] != "_id"]
    rows = csv_rows(raw, [])
    source_fields = list(rows[0])
    # CKAN indexes the header names without diacritics. Match them by position before renaming the keys.
    normalized = [
        "".join(c for c in unicodedata.normalize("NFD", field) if not unicodedata.combining(c))
        for field in source_fields
    ]
    if normalized != fields:
        raise ValueError("OSFI quarterly CSV and Datastore headers differ")
    rows = [dict(zip(fields, row.values())) for row in rows]
    if len(rows) != head["total"] or any(row[CODE] != "LR" for row in rows):
        raise ValueError("OSFI quarterly CSV and Datastore denominator or return codes differ")
    periods = Counter(row[FISCAL_PERIOD] for row in rows)
    return {"rows": rows, "sourceFields": source_fields, "scopedRows": len(rows), "periodCounts": dict(periods)}


def collect(_scope, acquire):
    inventory = result(acquire(CATALOGUE))
    packages = inventory["results"]
    by_id = {package["id"]: package for package in packages}
    if len(packages) != len(by_id) or len(by_id) != inventory["count"] or not all(
            package["organization"]["name"] == "osfi-bsif" for package in packages):
        raise ValueError("OSFI CKAN package inventory is incomplete")
    directory = read_directory(by_id[REGISTER], acquire)
    returns = []
    release_inventory = []
    for package in packages:
        if package["id"] == REGISTER:
            continue
        for item in package["resources"]:
            if item["format"] != "CSV" or set(item.get("language", [])) != {"en", "fr"}:
                continue
            url = resource_url(package["id"], item)
            release_inventory.append({"packageId": package["id"], "resourceId": item["id"], "institutionClass": package["title"],
                                      "title": item["name"], "titleFr": item.get("name_translated", {}).get("fr"),
                                      "publishedAt": item.get("date_published"), "citationUrl": url,
                                      "bytes": item.get("size"), "datastoreActive": item.get("datastore_active", False)})
            code = "M4" if item["name"].startswith("M4 -") else "LR" if item["name"].startswith("LR -") else None
            if package["title"] not in INSTITUTION_CLASSES or not code:
                continue
            coverage = latest_month(item, acquire) if code == "M4" else quarterly_csv(package["id"], item, acquire)
            def identity(row):
                return (row[CALENDAR_DAY] if code == "M4" else row[FISCAL_PERIOD], row["Id"], row[POINT])
            keys = Counter(identity(row) for row in coverage["rows"])
            returns.append({"institutionClass": package["title"], "resourceId": item["id"], "code": code,
                            "publishedAt": publication_day(item), "citationUrl": url,
                            "repeatedSemanticKeys": sum(count > 1 for count in keys.values()), **coverage})
    expected = {(group, "M4") for group in INSTITUTION_CLASSES} | {
        (group, "LR") for group in INSTITUTION_CLASSES if group != "Foreign bank branches"}
    if len(returns) != len(expected) or {(value["institutionClass"], value["code"]) for value in returns} != expected:
        raise ValueError("OSFI FINDAT missing a monitored class and return")
    data = [{key: value for key, value in summary.items() if key != "rows"} for summary in returns]
    return {"collection": COLLECTION, "schemaVersion": 1, "observedAt": datetime.now(timezone.utc).isoformat(),
            "directory": directory, "returnCatalogue": release_inventory, "returns": returns,
            "coverage": {"complete": True, "scope": "OSFI directory, bilingual CSV catalogue, latest M4 and complete LR",
                         "publisherPackages": len(by_id), "cataloguedReturnResources": len(release_inventory),
                         "directoryRows": {kind: {lang: edition["rowCount"] for lang, edition in value.items()}
                                           for kind, value in directory.items()}, "reportCoverage": data}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    if args.output:
        value = archive_inventory(args.output, None, collect, fetch)
        print(json.dumps(value["coverage"], ensure_ascii=False))
    else:
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit), ensure_ascii=False))


if __name__ == "__main__":
    main()
