#!/usr/bin/env python3
"""Archive a compact bilingual national hydrometric station projection.

CivicSignal keeps only the fields it can act on (number, bilingual name and
status, jurisdiction, real-time flag, point) so a monthly run does not carry the
publisher's full feature collection. The dated HYDAT SQLite release is a separate
bulk lane: it is only read when --include-hydat is passed, so a hosted catalogue
run cannot fetch it by accident.
"""

import argparse
from collections import Counter
from contextlib import closing
from datetime import datetime, timezone
from io import BytesIO
import json
from pathlib import Path
import re
import shutil
import sqlite3
import sys
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zipfile import ZipFile

from lib.html_tree import tree
from lib.http_retry import retry_http
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "federal-hydrometric-data"
DATASET_ID = "46763060-e859-4812-8da5-2361d99b4c34"
PACKAGE = "https://open.canada.ca/data/api/action/package_show?id=" + DATASET_ID
PRODUCT = "hydrometric-stations"
API = {"en": "https://api.weather.gc.ca", "fr": "https://api.meteo.gc.ca"}
DIRECTORY = "https://collaboration.cmc.ec.gc.ca/cmc/hydrometrics/www/"
RELEASE = re.compile(re.escape(DIRECTORY) + r"Hydat_sqlite3_(20\d{6})\.zip")
STATION = re.compile(r"\d{2}[A-Z]{2}[A-Z0-9]\d{2}")
METADATA = f"/collections/{PRODUCT}"
ITEMS = METADATA + "/items"
LIMIT = 1000
SCHEMA_CATALOGUE_FULL = 2
SCHEMA_CATALOGUE = 3
SCHEMA_HYDAT = 1
RETAINED = ("name", "jurisdiction", "statusEn", "statusFr", "realTime", "longitude", "latitude")


def catalogue_byte_limit(url):
    """Bound the station catalogue only: CKAN package metadata and its API pages."""
    if url == PACKAGE:
        return 2_000_000
    parsed = urlsplit(url)
    if (f"{parsed.scheme}://{parsed.netloc}" in API.values() and not parsed.fragment
            and (parsed.path in {METADATA, ITEMS} or
                 (parsed.path.startswith(ITEMS + "/") and STATION.fullmatch(parsed.path.removeprefix(ITEMS + "/"))))):
        parameters = parse_qs(parsed.query)
        offset = parameters.get("offset", ["0"])[0]
        if (parameters.get("f", ["json"]) == ["json"]
                and parameters.get("lang", ["en"]) in (["en"], ["fr"])
                and parameters.get("limit", [str(LIMIT)]) == [str(LIMIT)]
                and re.fullmatch(r"0|[1-9][0-9]*", offset) and int(offset) % LIMIT == 0
                and set(parameters) <= {"f", "lang", "offset", "limit"}):
            return 6_000_000
    raise ValueError(f"Unexpected hydrometric catalogue source: {url}")


def byte_limit(url):
    """Allow the catalogue plus the dated HYDAT bulk lane used by the historical path."""
    if url in {PACKAGE, DIRECTORY}:
        return 2_000_000
    if RELEASE.fullmatch(url):
        return 500_000_000
    return catalogue_byte_limit(url)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        return None


def read(url, cap):
    request = Request(url, headers={"User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
    with build_opener(NoRedirect()).open(request, timeout=120) as response:
        body = response.read(cap + 1)
        announced = response.headers.get("Content-Length")
        if (response.status != 200 or response.geturl() != url or not 0 < len(body) <= cap
                or (announced is not None and int(announced) != len(body))):
            raise ValueError(f"Partial or invalid official hydrometric response: {url}")
    return body


def fetch(url, limit=byte_limit):
    cap = limit(url)
    print(f"[hydrometric] GET {url}", file=sys.stderr, flush=True)
    return retry_http(url, lambda: read(url, cap))


STATION_API = tuple(origin + "/" for origin in API.values())


def stabilise(url, body):
    """Drop the publisher's per-request timestamp so an unchanged page keeps one hash."""
    if url.startswith(STATION_API) and body[:1] == b"{":
        value = json.loads(body)
        if isinstance(value, dict) and "timeStamp" in value:
            value.pop("timeStamp")
            return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()
    return body


def check_package(body):
    envelope = json.loads(body)
    result = envelope["result"]
    locations = {entry["url"].rstrip("/") for entry in result["resources"]}
    expected = {DIRECTORY.rstrip("/"), *(origin + METADATA for origin in API.values())}
    if not envelope["success"] or result["id"] != DATASET_ID or not expected <= locations:
        raise ValueError("Official hydrometric CKAN package differs from its published resources")
    return {"datasetId": DATASET_ID, "licence": result["license_id"], "modified": result["metadata_modified"]}


def feature(item):
    properties = item["properties"]
    key = item["id"]
    if (item.get("type") != "Feature" or not STATION.fullmatch(key) or key != properties["STATION_NUMBER"]
            or not properties["STATION_NAME"] or not isinstance(properties["STATUS_EN"], str)
            or not isinstance(properties["STATUS_FR"], str)
            or bool(properties["STATUS_EN"]) != bool(properties["STATUS_FR"])):
        raise ValueError(f"Invalid publisher station record: {key}")
    return key, {"properties": properties, "geometry": item["geometry"]}


def edge_stations(records):
    """Select the first and last station identities for the exact-URL lookups."""
    if not records:
        raise ValueError("Station inventory is empty")
    return sorted({min(records), max(records)})


def collection(edition, get):
    language = "&lang=fr" if edition == "fr" else ""
    origin = API[edition]
    metadata_url = origin + METADATA + "?f=json" + language
    metadata = json.loads(get(metadata_url))
    if metadata["id"] != PRODUCT or not metadata["title"]:
        raise ValueError(f"Unexpected station API collection: {metadata_url}")
    next_url = origin + ITEMS + f"?f=json&limit={LIMIT}" + language
    records = {}
    inspected = set()
    expected = None
    offsets = []
    while next_url is not None:
        parts = urlsplit(next_url)
        query = parse_qs(parts.query)
        catalogue_byte_limit(next_url)
        if (parts.path != ITEMS or next_url in inspected or query.get("limit") != [str(LIMIT)]
                or query.get("offset", ["0"]) != [str(len(records))]
                or query.get("lang", ["en"]) != [edition]):
            raise ValueError(f"Invalid station API pagination link: {next_url}")
        inspected.add(next_url)
        offsets.append(len(records))
        page = json.loads(get(next_url))
        count = page["numberMatched"]
        returned = page["numberReturned"]
        if expected is None:
            expected = count
        if (page.get("type") != "FeatureCollection" or type(count) is not int or count != expected
                or type(returned) is not int or not 0 < returned <= LIMIT or returned != len(page["features"])):
            raise ValueError(f"Inconsistent station API page: {next_url}")
        for item in page["features"]:
            key, value = feature(item)
            if key in records:
                raise ValueError(f"Repeated station identity during pagination: {key}")
            records[key] = value
        following = [item["href"] for item in page["links"] if item["rel"] == "next"]
        if len(records) > expected or len(following) != int(len(records) < expected):
            raise ValueError("Premature or ambiguous end of station pagination")
        next_url = following[0] if following else None
    exact = {}
    for key in edge_stations(records):
        url = origin + ITEMS + f"/{key}?f=json" + language
        found, row = feature(json.loads(get(url)))
        if found != key or row != records[key]:
            raise ValueError(f"Station lookup differs from paginated result: {key}, {edition}")
        exact[key] = url
    return records, {"title": metadata["title"], "metadataUrl": metadata_url,
                     "numberMatched": expected, "pageOffsets": offsets, "exactStationLookups": exact}


def latest_release(body):
    page = tree(body.decode("utf-8-sig"))
    entries = []
    for link in page.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
        url = urljoin(DIRECTORY, link.attrs["href"])
        if match := RELEASE.fullmatch(url):
            release = datetime.strptime(match[1], "%Y%m%d").date().isoformat()
            entries.append((release, url))
    if not entries:
        raise ValueError("Publisher directory has no dated HYDAT SQLite release")
    return max(entries)


def checked_database(connection, release):
    objects = set(connection.execute("SELECT name,type FROM sqlite_schema WHERE type IN ('table','view')"))
    required = {"STATIONS", "VERSION", "DLY_FLOWS", "DLY_LEVELS", "ANNUAL_STATISTICS", "ANNUAL_INSTANT_PEAKS"}
    if not all((name, "table") in objects for name in required):
        raise ValueError("HYDAT SQLite release has an unexpected schema")
    if connection.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
        raise ValueError("HYDAT SQLite integrity verification failed")
    versions = connection.execute("SELECT Version,Date FROM VERSION").fetchall()
    if len(versions) != 1 or not versions[0][1].startswith(release + " "):
        raise ValueError("HYDAT internal version date differs from its public release")
    stations = {}
    for key, name, jurisdiction, status in connection.execute(
            "SELECT STATION_NUMBER, STATION_NAME, PROV_TERR_STATE_LOC, HYD_STATUS FROM STATIONS"):
        if not STATION.fullmatch(key) or key in stations:
            raise ValueError(f"Invalid or duplicate HYDAT station: {key}")
        stations[key] = {"name": name, "jurisdiction": jurisdiction, "status": status}
    series = {}
    for table in sorted(required - {"STATIONS", "VERSION"}):
        rows, low, high, coverage = connection.execute(
            f'SELECT count(*), min(YEAR), max(YEAR), count(DISTINCT STATION_NUMBER) FROM "{table}"'
        ).fetchone()
        series[table] = {"storedRows": rows, "firstYear": low, "lastYear": high, "distinctStations": coverage}
    return stations, {"version": versions[0][0], "internalRelease": versions[0][1], "tableCount": len(objects),
                      "series": series}


def hydat(body, release):
    with ZipFile(BytesIO(body)) as zip_file:
        members = zip_file.infolist()
        if len(members) != 1 or members[0].filename != "Hydat.sqlite3" or not 0 < members[0].file_size <= 2_500_000_000:
            raise ValueError("Unexpected HYDAT release package")
        with TemporaryDirectory(prefix="civicsignal-verify-hydat-") as directory:
            database = Path(directory) / members[0].filename
            if shutil.disk_usage(directory).free < members[0].file_size + 256_000_000:
                raise ValueError("Insufficient space for the temporary HYDAT integrity check")
            with zip_file.open(members[0]) as source, database.open("wb") as target:
                shutil.copyfileobj(source, target, length=1024 * 1024)
            with closing(sqlite3.connect(database.as_uri() + "?mode=ro&immutable=1", uri=True)) as connection:
                connection.execute("PRAGMA trusted_schema=OFF")
                return checked_database(connection, release)


def inventory(get):
    """Read the CKAN package receipt and both language editions of the station catalogue."""
    package = check_package(get(PACKAGE))
    en, en_check = collection("en", get)
    fr, fr_check = collection("fr", get)
    if en != fr:
        raise ValueError("The two station API inventories disagree on stable IDs or station fields")
    return package, en, fr, en_check, fr_check


def station(properties, geometry):
    """Project a publisher station feature to the fields CivicSignal retains."""
    point = (geometry or {}).get("coordinates")
    located = (isinstance(point, list) and len(point) == 2
               and all(isinstance(value, (int, float)) and not isinstance(value, bool) for value in point))
    record = {"name": properties["STATION_NAME"],
              "jurisdiction": properties.get("PROV_TERR_STATE_LOC"),
              "statusEn": properties["STATUS_EN"],
              "statusFr": properties["STATUS_FR"],
              "realTime": properties.get("REAL_TIME")}
    if located:
        record.update(longitude=point[0], latitude=point[1])
    return record


def catalogue_coverage(records, en, fr):
    return {"complete": True,
            "scope": "National bilingual hydrometric station catalogue, compact projection; "
                     "dated HYDAT SQLite release excluded",
            "stationsPerLanguage": {"en": len(en), "fr": len(fr)},
            "retainedFields": list(RETAINED),
            "stationStatus": dict(Counter(record["statusEn"] or "Unspecified" for record in records.values())),
            "unspecifiedStatusIds": sorted(key for key, record in records.items() if not record["statusEn"]),
            "realTimeStations": sum(record["realTime"] == 1 for record in records.values()),
            "hydatIncluded": False}


def collect(_scope, get):
    """Archive the compact station projection; the dated HYDAT release is not fetched."""
    package, en, fr, en_check, fr_check = inventory(get)
    records = {key: station(en[key]["properties"], en[key]["geometry"]) for key in sorted(en)}
    return {"schemaVersion": SCHEMA_CATALOGUE, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat(), "catalogue": package,
            "stationChecks": {"en": en_check, "fr": fr_check},
            "records": [{"stationNumber": key, **records[key]} for key in records],
            "coverage": catalogue_coverage(records, en, fr)}


def collect_catalogue_full(_scope, get):
    """Reproduce the earlier full catalogue so retained schema-2 archives still replay."""
    package, en, fr, en_check, fr_check = inventory(get)
    return {"schemaVersion": SCHEMA_CATALOGUE_FULL, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat(), "catalogue": package,
            "stationChecks": {"en": en_check, "fr": fr_check},
            "records": [{"stationNumber": key, **en[key]} for key in sorted(en)],
            "coverage": {"complete": True,
                         "scope": "National bilingual hydrometric station catalogue; dated HYDAT SQLite release excluded",
                         "stationsPerLanguage": {"en": len(en), "fr": len(fr)},
                         "stationStatus": dict(Counter(x["properties"]["STATUS_EN"] or "Unspecified"
                                                       for x in en.values())),
                         "unspecifiedStatusIds": sorted(k for k, v in en.items() if not v["properties"]["STATUS_EN"]),
                         "realTimeStations": sum(x["properties"]["REAL_TIME"] == 1 for x in en.values()),
                         "hydatIncluded": False}}


def collect_hydat(_scope, get):
    """Historical bulk path: the catalogue cross-checked against the dated HYDAT release."""
    package, en, _fr, en_check, fr_check = inventory(get)
    date, url = latest_release(get(DIRECTORY))
    release_stations, snapshot = hydat(get(url), date)
    differences = []
    for key in sorted(en.keys() & release_stations.keys()):
        base = release_stations[key]
        p = en[key]["properties"]
        live = {"name": p["STATION_NAME"], "jurisdiction": p["PROV_TERR_STATE_LOC"], "status": p["STATUS_EN"]}
        expected = {**base, "status": {"A": "Active", "D": "Discontinued", None: ""}.get(base["status"], base["status"])}
        if expected != live:
            differences.append({"stationNumber": key, "hydat": base, "api": live})
    return {"schemaVersion": SCHEMA_HYDAT, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "catalogue": package, "stationChecks": {"en": en_check, "fr": fr_check},
            "hydat": {**snapshot, "url": url, "publishedReleaseDate": date},
            "stationCrosscheck": {"apiOnlyIds": sorted(en.keys() - release_stations.keys()),
                                  "hydatOnlyIds": sorted(release_stations.keys() - en.keys()),
                                  "differingSharedFields": differences},
            "stations": {key: en[key] for key in sorted(en)},
            "coverage": {"complete": True, "scope": "National bilingual monitoring station inventory and official HYDAT SQLite release",
                         "apiStationsPerLanguage": len(en), "hydatStations": len(release_stations),
                         "sharedStationIds": len(en.keys() & release_stations.keys()),
                         "apiStationStatus": dict(Counter(x["properties"]["STATUS_EN"] or "Unspecified"
                                                         for x in en.values())),
                         "apiUnspecifiedStatusIds": sorted(k for k, v in en.items() if not v["properties"]["STATUS_EN"]),
                         "apiRealTimeStations": sum(x["properties"]["REAL_TIME"] == 1 for x in en.values()),
                         "sharedStationsWithFieldDifferences": len(differences), "hydatDate": date}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--include-hydat", action="store_true",
                        help="Also download and cross-check the dated HYDAT SQLite bulk release (not hosted)")
    args = parser.parse_args()
    if args.output:
        if args.include_hydat:
            packet = archive_inventory(args.output, None, collect_hydat, fetch, retain_complete=True)
        else:
            packet = archive_inventory(args.output, None, collect,
                                       lambda url: stabilise(url, fetch(url, catalogue_byte_limit)),
                                       retain_complete=True)
        print(json.dumps(packet["coverage"], ensure_ascii=False))
    else:
        version = json.loads(args.verify_archive.read_bytes())["schemaVersion"]
        verifier = {SCHEMA_CATALOGUE: collect, SCHEMA_CATALOGUE_FULL: collect_catalogue_full,
                    SCHEMA_HYDAT: collect_hydat}.get(version)
        if verifier is None:
            raise ValueError(f"Unsupported hydrometric archive version: {version}")
        limit = byte_limit if version == SCHEMA_HYDAT else catalogue_byte_limit
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, verifier, limit),
                         ensure_ascii=False))


if __name__ == "__main__":
    main()
