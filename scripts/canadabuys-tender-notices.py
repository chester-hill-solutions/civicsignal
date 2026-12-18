#!/usr/bin/env python3
"""Archive CanadaBuys new and open tender notices from official CSV resources."""

import argparse
import csv
from datetime import date, datetime, timezone
from hashlib import sha256
import io
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urlsplit

from lib.parliament_intake import archive_inventory


COLLECTION = "canadabuys-tender-notices"
PACKAGE_ID = "6abd20d4-7a1c-4b38-baa2-9525d0bb2fd2"
API_URL = "https://open.canada.ca/data/api/action/package_show?id=" + PACKAGE_ID
PACKAGE_TITLE = "CanadaBuys tender notices"
PUBLISHER = "Public Services and Procurement Canada | Services publics et Approvisionnement Canada"
ORIGIN = "https://canadabuys.canada.ca"
RESOURCES = {
    "new": {"id": "05b804dd-11ec-4271-8d69-d6044e1a5481", "name": "New tender notices",
            "url": ORIGIN + "/opendata/pub/newTenderNotice-nouvelAvisAppelOffres.csv"},
    "open": {"id": "5870de7c-86fe-4d05-8d73-cd412e12fdeb", "name": "Open tender notices",
             "url": ORIGIN + "/opendata/pub/openTenderNotice-ouvertAvisAppelOffres.csv"},
}
MAX_METADATA_BYTES = 256 * 1024
MAX_NEW_BYTES = 16 * 1024**2
MAX_OPEN_BYTES = 96 * 1024**2
MAX_RUN_BYTES = 120 * 1024**2
MAX_ROWS = 100_000

FIELDS = {
    "titleEn": "title-titre-eng", "titleFr": "title-titre-fra",
    "referenceNumber": "referenceNumber-numeroReference",
    "amendmentNumber": "amendmentNumber-numeroModification",
    "solicitationNumber": "solicitationNumber-numeroSollicitation",
    "publishedAt": "publicationDate-datePublication",
    "closingAt": "tenderClosingDate-appelOffresDateCloture",
    "amendedAt": "amendmentDate-dateModification",
    "statusEn": "tenderStatus-appelOffresStatut-eng",
    "statusFr": "tenderStatus-appelOffresStatut-fra",
    "issuingOrganizationEn": "contractingEntityName-nomEntitContractante-eng",
    "issuingOrganizationFr": "contractingEntityName-nomEntitContractante-fra",
    "noticeUrlEn": "noticeURL-URLavis-eng", "noticeUrlFr": "noticeURL-URLavis-fra",
}
NOTICE_TYPES = {"noticeTypeEn": "noticeType-avisType-eng", "noticeTypeFr": "noticeType-avisType-fra"}
ENGAGEMENT_TYPES = {
    ("Request for Information", "Demande de renseignements"): "requestForInformation",
    ("Advance Contract Award Notice", "Préavis d’attribution du contrat"): "advanceContractAwardNotice",
}


class NoRedirect(Exception):
    """Refuse publisher redirects so the archived URL identity stays exact."""


def source_policy(url):
    if url == API_URL:
        return "application/json", MAX_METADATA_BYTES
    for name, resource in RESOURCES.items():
        if resource["url"] == url:
            return "text/csv", MAX_NEW_BYTES if name == "new" else MAX_OPEN_BYTES
    raise ValueError(f"Unrecognized CanadaBuys source URL: {url}")


def fetch_url(url):
    media, limit = source_policy(url)
    try:
        response = subprocess.run(
            ["curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https",
             "--connect-timeout", "8", "--max-time", "90", "--max-filesize", str(limit), "--fail",
             "--write-out", "%{stderr}\\n%{http_code} %{content_type} %{url_effective} %{size_download}", url],
            capture_output=True, timeout=100,
        )
        detail = response.stderr.decode("utf-8", errors="replace").strip().splitlines()
        parts = detail[-1].split() if detail else []
        status, media_type, effective = (parts + [""] * 3)[:3]
        kind = media_type.partition(";")[0].lower()
        if response.returncode or status != "200" or effective != url or kind not in {
                media, "application/octet-stream"} or not 0 < len(response.stdout) <= limit:
            # Name the observed values: a generic message cost a live probe to diagnose once.
            raise OSError(
                f"Unexpected CanadaBuys response: curl exit {response.returncode}, status {status or 'none'}, "
                f"content type {kind or 'none'}, effective URL {'unchanged' if effective == url else effective}, "
                f"{len(response.stdout)} bytes (limit {limit})")
        return response.stdout
    except (OSError, subprocess.TimeoutExpired) as error:
        raise OSError(f"Could not acquire CanadaBuys source {url}: {error}") from error


def parse_catalogue(raw):
    if not 0 < len(raw) <= MAX_METADATA_BYTES:
        raise ValueError("CanadaBuys CKAN metadata is empty or oversized")
    document = json.loads(raw)
    result = document.get("result", {})
    resources = result.get("resources", [])
    if (document.get("success") is not True or result.get("id") != PACKAGE_ID
            or result.get("title") != PACKAGE_TITLE
            or result.get("organization", {}).get("title") != PUBLISHER):
        raise ValueError("CanadaBuys CKAN package identity or publisher changed")
    by_id = {item.get("id"): item for item in resources}
    if len(by_id) != len(resources):
        raise ValueError("CanadaBuys CKAN metadata has duplicate resource IDs")
    for key, expected in RESOURCES.items():
        item = by_id.get(expected["id"])
        if (not item or item.get("name") != expected["name"] or item.get("format", "").upper() != "CSV"
                or item.get("url") != expected["url"]):
            raise ValueError(f"CanadaBuys CKAN resource identity changed: {key}")
    return result


def parse_time(value, field, ordinal):
    if not value:
        return None
    try:
        # The publisher's dates are intentionally retained verbatim; validate accepted forms.
        if "T" in value:
            datetime.fromisoformat(value)
        else:
            date.fromisoformat(value)
    except ValueError as error:
        raise ValueError(f"Invalid CanadaBuys {field} on row {ordinal}: {value}") from error
    return value


def parse_url(value, field, ordinal):
    if not value:
        return None
    parts = urlsplit(value)
    # Publisher rows include legacy http links to Ariba; retain these as external links only.
    if parts.scheme not in {"http", "https"} or not parts.netloc or any(ch.isspace() for ch in value):
        raise ValueError(f"Invalid CanadaBuys {field} on row {ordinal}")
    return value


def parse_csv(raw, name, *, schema_version, source_url=None, allow_missing_link_keys=False):
    source_url = source_url or RESOURCES[name]["url"]
    limit = MAX_NEW_BYTES if name == "new" else MAX_OPEN_BYTES
    if not 0 < len(raw) <= limit:
        raise ValueError(f"CanadaBuys {name} source is empty or exceeds its byte bound")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise ValueError(f"CanadaBuys {name} CSV is not UTF-8") from error
    reader = csv.DictReader(io.StringIO(text, newline=""), strict=True)
    headers = [value.strip() if value else "" for value in (reader.fieldnames or [])]
    fields_by_key = FIELDS if schema_version == 1 else FIELDS | NOTICE_TYPES
    if not headers or len(headers) != len(set(headers)) or not set(fields_by_key.values()) <= set(headers):
        raise ValueError(f"CanadaBuys {name} CSV schema is missing required fields")
    reader.fieldnames = headers
    records, identities = [], set()
    for ordinal, row in enumerate(reader, start=2):
        if ordinal > MAX_ROWS + 1 or None in row or any(value is None for value in row.values()):
            raise ValueError(f"CanadaBuys {name} CSV row {ordinal} has an invalid column count")
        row = {str(key).strip(): (value or "").strip() for key, value in row.items() if key is not None}
        def value(field):
            return row[fields_by_key[field]]
        solicitation = value("solicitationNumber")
        reference = value("referenceNumber")
        amendment = value("amendmentNumber")
        organization = value("issuingOrganizationEn")
        status_en, status_fr = value("statusEn"), value("statusFr")
        if (not all((reference, amendment, status_en, status_fr))
                or (not allow_missing_link_keys and not all((solicitation, organization)))):
            raise ValueError(f"CanadaBuys {name} row {ordinal} is missing a core identity, issuer, or status")
        identity = (reference, amendment)
        if identity in identities:
            raise ValueError(f"Duplicate CanadaBuys {name} reference/amendment identity: {identity}")
        identities.add(identity)
        fields = {key: value(key) or None for key in fields_by_key}
        fields["publishedAt"] = parse_time(value("publishedAt"), "publishedAt", ordinal)
        fields["amendedAt"] = parse_time(value("amendedAt"), "amendedAt", ordinal)
        fields["closingAt"] = parse_time(value("closingAt"), "closingAt", ordinal)
        fields["noticeUrlEn"] = parse_url(value("noticeUrlEn"), "noticeUrlEn", ordinal)
        fields["noticeUrlFr"] = parse_url(value("noticeUrlFr"), "noticeUrlFr", ordinal)
        records.append({"dataset": name, "sourceIdentity": f"{name}:{reference}:{amendment}",
                        "sourceUrl": source_url, "publisherUrl": source_url, **fields})
    if name == "open" and not records:
        raise ValueError("CanadaBuys open notices snapshot has no records")
    return records, headers


def notice_type_coverage(records):
    counts = {name: 0 for name in ENGAGEMENT_TYPES.values()}
    counts.update(untyped={"en": 0, "fr": 0})
    for record in records:
        en, fr = record["noticeTypeEn"], record["noticeTypeFr"]
        kind = ENGAGEMENT_TYPES.get((en, fr))
        if kind:
            counts[kind] += 1
        counts["untyped"]["en"] += en is None
        counts["untyped"]["fr"] += fr is None
    return counts


def collect(_unused, fetch, *, schema_version=2):
    if type(schema_version) is not int or schema_version not in (1, 2):
        raise ValueError("Unsupported CanadaBuys tender notice archive schema")
    total = 0

    def bounded(url):
        nonlocal total
        _, limit = source_policy(url)
        body = fetch(url)
        if not 0 < len(body) <= limit:
            raise ValueError(f"CanadaBuys source exceeds its declared acquisition bound: {url}")
        total += len(body)
        if total > MAX_RUN_BYTES:
            raise ValueError("CanadaBuys acquisition exceeded the run byte budget")
        return body

    metadata = bounded(API_URL)
    catalogue = parse_catalogue(metadata)
    sources, rows_by_kind, schemas = {}, {}, {}
    for name, resource in RESOURCES.items():
        raw = bounded(resource["url"])
        rows_by_kind[name], schemas[name] = parse_csv(raw, name, schema_version=schema_version)
        sources[name] = {"url": resource["url"], "resourceId": resource["id"],
                         "sha256": sha256(raw).hexdigest(), "bytes": len(raw), "columns": schemas[name]}
    if not rows_by_kind["open"]:
        raise ValueError("CanadaBuys archive requires open-notice records")
    records = [record for name in RESOURCES for record in rows_by_kind[name]]
    type_counts = {}
    if schema_version == 2:
        type_counts["publisherNoticeTypes"] = {name: notice_type_coverage(rows) for name, rows in rows_by_kind.items()}
    return {"schemaVersion": schema_version, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "dataset": {"id": PACKAGE_ID, "title": catalogue["title"],
                        "metadataModified": catalogue.get("metadata_modified"),
                        "catalogueSha256": sha256(metadata).hexdigest(), "catalogueBytes": len(metadata)},
            "resources": sources,
            "coverage": {"complete": True, "scope": "current publisher new and open tender notice CSV snapshots",
                         "newNoticeRows": len(rows_by_kind["new"]), "openNoticeRows": len(rows_by_kind["open"]),
                         "totalRows": len(records), "sourceBytes": total,
                         "uniqueReferenceAmendmentIdentities": {name: len(rows) for name, rows in rows_by_kind.items()},
                         "noticeUrlsPresent": sum(bool(row["noticeUrlEn"] or row["noticeUrlFr"]) for row in records),
                         "timestampPolicy": "publisher date strings preserved; dates may omit timezone",
                         "excluded": "No award, contract, or supplier outcome is inferred from tender notices.",
                         **type_counts},
            "records": records}


def verify_archive(output):
    raw = output.read_bytes()
    digest = sha256(raw).hexdigest()
    packet = json.loads(raw)
    root = output.parent / "sources"
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw:
        raise ValueError("CanadaBuys manifest differs from retained inventory")
    observed = datetime.fromisoformat(packet["observedAt"].replace("Z", "+00:00"))
    if observed.utcoffset() is None:
        raise ValueError("CanadaBuys observedAt must be timezone-aware")
    receipts = {source["url"]: source for source in packet["sources"]}
    if len(receipts) != len(packet["sources"]):
        raise ValueError("Duplicate CanadaBuys archive source URL")

    def replay(url):
        receipt = receipts.pop(url, None)
        _, limit = source_policy(url)
        if not receipt or not re.fullmatch(r"[a-f0-9]{64}", receipt["sha256"]):
            raise ValueError(f"Missing CanadaBuys source receipt: {url}")
        digest, size = receipt["sha256"], receipt["bytes"]
        path = root / "objects" / digest[:2] / digest
        if type(size) is not int or not 0 < size <= limit or path.stat().st_size != size:
            raise ValueError(f"Invalid retained CanadaBuys source size: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != digest:
            raise ValueError(f"Invalid retained CanadaBuys source hash: {url}")
        return body

    expected = collect(None, replay, schema_version=packet["schemaVersion"])
    expected["observedAt"] = packet["observedAt"]
    if receipts or expected != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("CanadaBuys manifest differs from replay of retained publisher evidence")
    return {"collection": COLLECTION, "manifestSha256": digest, "observedAt": packet["observedAt"],
            "coverage": packet["coverage"], "sourcesVerified": len(packet["sources"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    operations = parser.add_mutually_exclusive_group(required=True)
    operations.add_argument("--output", type=Path)
    operations.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        if args.verify_archive:
            print(json.dumps(verify_archive(args.verify_archive)))
        else:
            packet = archive_inventory(args.output, None, collect, fetch_url)
            print(json.dumps(packet["coverage"]))
    except (OSError, ValueError, KeyError, TypeError, csv.Error) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
