#!/usr/bin/env python3
"""Archive and validate the Office of the Commissioner of Lobbying's open data."""

import argparse
import csv
from datetime import datetime, timezone
from hashlib import sha256
import io
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import zipfile

from lib.parliament_intake import archive_inventory


COLLECTION = "lobbying-disclosures"
ORIGIN = "https://lobbycanada.gc.ca"
DATASETS = {
    "registrations": {
        "id": "70ef2117-1095-4d77-80eb-b87f2bada2a4",
        "title": "Lobbying Registrations",
        "zip": ORIGIN + "/media/zwcjycef/registrations_enregistrements_ocl_cal.zip",
        "dictionary": ORIGIN + "/media/hcvmsu4e/dictionary_registrations_dictionnaire_enregistrements.xlsx",
        "zipId": "ab35c449-ef35-40cf-bf96-0b0589c1eba5",
        "dictionaryId": "fe95e450-aa7a-4972-87af-af77d8996b94",
        "fromDate": "1996-01-31",
    },
    "communications": {
        "id": "a34eb330-7136-4f5e-9f5f-3ba41df58b06",
        "title": "Monthly Communication Reports",
        "zip": ORIGIN + "/media/mqbbmaqk/communications_ocl_cal.zip",
        "dictionary": ORIGIN + "/media/ilifarxv/communications_dictionary_dictionnaire_communication.xlsx",
        "zipId": "fb2843fb-f5a7-4e4c-92ea-004e65313fe9",
        "dictionaryId": "4c698020-ba76-4609-a020-28d87db5c487",
        "fromDate": "2008-07-02",
    },
}
CKAN_ORIGIN = "https://open.canada.ca/data/en/api/3/action/package_show?id="
CATALOGUES = {name: CKAN_ORIGIN + config["id"] for name, config in DATASETS.items()}
EXPECTED_ORGANIZATION = "Office of the Commissioner of Lobbying of Canada | Commissariat au lobbying du Canada"
MAX_ZIP_BYTES = 384 * 1024**2
MAX_DICTIONARY_BYTES = 12 * 1024**2
MAX_DICTIONARY_EXPANDED_BYTES = 64 * 1024**2
MAX_EXPANDED_BYTES = 1536 * 1024**2
MAX_CSV_ROWS = 8_000_000
MAX_MEMBERS = 128


def source_policy(url):
    if url in CATALOGUES.values():
        return "application/json", 128 * 1024
    if url in {row["zip"] for row in DATASETS.values()}:
        return "application/x-zip-compressed", MAX_ZIP_BYTES
    if url in {row["dictionary"] for row in DATASETS.values()}:
        return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", MAX_DICTIONARY_BYTES
    raise ValueError(f"Unrecognized Lobbying open data URL: {url}")


def fetch_url(url):
    media, limit = source_policy(url)
    try:
        response = subprocess.run(
            ["curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https",
             "--connect-timeout", "10", "--max-time", "90", "--max-filesize", str(limit), "--fail",
             "--write-out", "%{stderr}\\n%{http_code} %{content_type}", url],
            capture_output=True, timeout=100,
        )
        details = response.stderr.decode("utf-8", errors="replace").strip().splitlines()
        status, _, content_type = (details[-1] if details else "").partition(" ")
        media_type = content_type.partition(";")[0].strip().lower()
        accepted = {media, "application/zip", "application/octet-stream"} if media != "application/json" else {media}
        if response.returncode or status != "200" or media_type not in accepted or not 0 < len(response.stdout) <= limit:
            raise OSError(f"Unexpected response (HTTP {status if status.isdecimal() else 'unavailable'}, "
                          f"curl exit {response.returncode})")
        return response.stdout
    except (OSError, subprocess.TimeoutExpired) as error:
        raise OSError(f"Could not acquire Lobbying source {url}: {error}") from error


def validate_xlsx(raw, url):
    if not 0 < len(raw) <= MAX_DICTIONARY_BYTES:
        raise ValueError(f"Lobbying data dictionary is empty or oversized: {url}")
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            members = archive.infolist()
            names = {item.filename for item in members}
            if (len(names) != len(members) or len(members) > MAX_MEMBERS
                    or sum(item.file_size for item in members) > MAX_DICTIONARY_EXPANDED_BYTES):
                raise ValueError(f"Lobbying dictionary exceeds its package limits: {url}")
            if not {"[Content_Types].xml", "xl/workbook.xml", "xl/_rels/workbook.xml.rels"} <= names:
                raise ValueError(f"Lobbying dictionary is not a complete XLSX package: {url}")
            if archive.testzip() is not None:
                raise ValueError(f"Lobbying dictionary has a corrupt package member: {url}")
    except zipfile.BadZipFile as error:
        raise ValueError(f"Lobbying dictionary is not a valid XLSX package: {url}") from error
    return {"url": url, "sha256": sha256(raw).hexdigest(), "bytes": len(raw), "format": "xlsx"}


def inspect_bundle(raw, dataset, url):
    if not 0 < len(raw) <= MAX_ZIP_BYTES:
        raise ValueError(f"Lobbying {dataset} bundle is empty or oversized")
    try:
        archive = zipfile.ZipFile(io.BytesIO(raw))
    except zipfile.BadZipFile as error:
        raise ValueError(f"Lobbying {dataset} source is not a ZIP bundle") from error
    with archive:
        members = [item for item in archive.infolist() if not item.is_dir()]
        if not members or len(members) > MAX_MEMBERS:
            raise ValueError(f"Lobbying {dataset} bundle has no files or too many members")
        total = 0
        csv_files = []
        for item in members:
            path = PurePosixPath(item.filename)
            if path.is_absolute() or ".." in path.parts or item.flag_bits & 1 or item.file_size > MAX_EXPANDED_BYTES:
                raise ValueError(f"Unsafe or oversized Lobbying bundle member: {item.filename}")
            total += item.file_size
            if total > MAX_EXPANDED_BYTES:
                raise ValueError(f"Lobbying {dataset} expanded bundle exceeds its byte budget")
            if path.suffix.lower() != ".csv":
                raise ValueError(f"Unexpected non-CSV file in Lobbying bundle: {item.filename}")
            if item.file_size and item.file_size / max(1, item.compress_size) > 500:
                raise ValueError(f"Suspicious compression ratio in Lobbying bundle: {item.filename}")
            csv_files.append(item)
        if archive.testzip() is not None:
            raise ValueError(f"Lobbying {dataset} bundle has a corrupt ZIP member")
        records = []
        seen_names = set()
        for item in sorted(csv_files, key=lambda row: row.filename.casefold()):
            folded = item.filename.casefold()
            if folded in seen_names:
                raise ValueError(f"Duplicate case-insensitive Lobbying member path: {item.filename}")
            seen_names.add(folded)
            with archive.open(item) as stream:
                text = io.TextIOWrapper(stream, encoding="utf-8-sig", newline="")
                reader = csv.reader(text)
                try:
                    headers = next(reader)
                except StopIteration as error:
                    raise ValueError(f"Empty Lobbying CSV member: {item.filename}") from error
                headers = [value.strip() for value in headers]
                if not headers or any(not value for value in headers) or len(set(headers)) != len(headers):
                    raise ValueError(f"Invalid or duplicate headers in Lobbying CSV: {item.filename}")
                row_count = 0
                for row in reader:
                    row_count += 1
                    if row_count > MAX_CSV_ROWS or len(row) != len(headers):
                        raise ValueError(f"Malformed or overlong Lobbying CSV: {item.filename}")
                if row_count == 0:
                    raise ValueError(f"Lobbying CSV contains no data rows: {item.filename}")
                member_hash = sha256()
                with archive.open(item) as member_stream:
                    for chunk in iter(lambda: member_stream.read(1024 * 1024), b""):
                        member_hash.update(chunk)
                records.append({"dataset": dataset, "member": item.filename, "rows": row_count,
                                "columns": headers, "sha256": member_hash.hexdigest(),
                                "bytes": item.file_size})
        if not records:
            raise ValueError(f"Lobbying {dataset} bundle contains no CSV files")
        # Preserve the exact archive receipt alongside member-level structure for replay.
        return {"dataset": dataset, "sourceUrl": url, "sha256": sha256(raw).hexdigest(), "bytes": len(raw),
                "members": records, "rows": sum(row["rows"] for row in records), "expandedBytes": total}


def catalogue_receipt(name, raw):
    config = DATASETS[name]
    if len(raw) > 128 * 1024:
        raise ValueError(f"Lobbying CKAN catalogue exceeds its byte bound: {name}")
    catalogue = json.loads(raw)
    result = catalogue.get("result", {})
    resources = result.get("resources", [])
    by_id = {row.get("id"): (row.get("format"), row.get("url")) for row in resources}
    if (catalogue.get("success") is not True or result.get("id") != config["id"]
            or result.get("title") != config["title"]
            or result.get("organization", {}).get("title") != EXPECTED_ORGANIZATION
            or len(resources) != len(by_id)
            or by_id.get(config["zipId"]) != ("CSV", config["zip"])
            or by_id.get(config["dictionaryId"]) != ("XLS", config["dictionary"])):
        raise ValueError(f"Official CKAN metadata does not corroborate Lobbying {name} resources")
    revision = datetime.fromisoformat(result["metadata_modified"])
    return {"dataset": name, "datasetId": config["id"], "title": config["title"],
            "metadataModified": revision.isoformat(timespec="microseconds"), "resourceCount": len(resources),
            "sha256": sha256(raw).hexdigest(), "bytes": len(raw)}


def collect(_unused, fetch):
    bundles = []
    dictionaries = []
    catalogues = []
    for name, config in DATASETS.items():
        catalogues.append(catalogue_receipt(name, fetch(CATALOGUES[name])))
        raw_zip = fetch(config["zip"])
        bundles.append(inspect_bundle(raw_zip, name, config["zip"]))
        raw_dict = fetch(config["dictionary"])
        dictionaries.append(validate_xlsx(raw_dict, config["dictionary"]))
    records = [{"dataset": name, "officialCoverageFrom": DATASETS[name]["fromDate"],
                "bundleSha256": next(row["sha256"] for row in bundles if row["dataset"] == name),
                "members": next(row["members"] for row in bundles if row["dataset"] == name)}
               for name in DATASETS]
    return {"schemaVersion": 1, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "coverage": {"complete": True, "declaredScope": "publisher's complete open data bundles",
                         "datasets": {row["dataset"]: {"officialCoverageFrom": DATASETS[row["dataset"]]["fromDate"],
                             "csvFiles": len(row["members"]), "csvRows": row["rows"], "expandedBytes": row["expandedBytes"]}
                             for row in bundles},
                         "limitations": ["Publisher bundle membership and CSV structure are validated; dictionary semantics and relational joins are not interpreted."]},
            "catalogues": catalogues, "bundles": bundles, "dictionaries": dictionaries, "records": records}


def verify_archive(output):
    raw = output.read_bytes()
    digest = sha256(raw).hexdigest()
    packet = json.loads(raw)
    root = output.parent / "sources"
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw:
        raise ValueError("Lobbying manifest differs from its retained inventory")
    if datetime.fromisoformat(packet["observedAt"].replace("Z", "+00:00")).utcoffset() is None:
        raise ValueError("Lobbying observation must include a timezone")
    receipts = {row["url"]: row for row in packet["sources"]}
    if len(receipts) != len(packet["sources"]):
        raise ValueError("Duplicate Lobbying source URL")

    def replay(url):
        row = receipts.pop(url, None)
        _, limit = source_policy(url)
        if not row or not re.fullmatch(r"[a-f0-9]{64}", row["sha256"]):
            raise ValueError(f"Missing Lobbying source receipt: {url}")
        key, count = row["sha256"], row["bytes"]
        path = root / "objects" / key[:2] / key
        if type(count) is not int or not 0 < count <= limit or path.stat().st_size != count:
            raise ValueError(f"Invalid retained Lobbying source size: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != key:
            raise ValueError(f"Invalid retained Lobbying source hash: {url}")
        return body

    expected = collect(None, replay)
    expected["observedAt"] = packet["observedAt"]
    if receipts or expected != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("Lobbying manifest differs from a replay of archived publisher evidence")
    return {"collection": COLLECTION, "manifestSha256": digest, "observedAt": packet["observedAt"],
            "coverage": packet["coverage"], "sourcesVerified": len(packet["sources"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    operation = parser.add_mutually_exclusive_group(required=True)
    operation.add_argument("--output", type=Path)
    operation.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        if args.verify_archive:
            print(json.dumps(verify_archive(args.verify_archive)))
        else:
            packet = archive_inventory(args.output, None, collect, fetch_url)
            print(json.dumps(packet["coverage"]))
    except (OSError, ValueError, KeyError, TypeError, zipfile.BadZipFile, csv.Error) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
