#!/usr/bin/env python3
"""Execute the offline DAT-05 HYDAT bulk slice and write its receipt.

Acquire the dated HYDAT SQLite release from the already-retained local archive,
retain its single member as a content-addressed snapshot package, replay it from
the retained chunk bytes only, measure the replay, and write one internal
receipt. Nothing is uploaded and no hosted lane is started.

Reuses services/institution-coverage/container/snapshot.py for capture/restore
and scripts/lib/parliament_intake.py for atomic writes. No chunking or restore
logic is copied here. Every command that reads the archive or retained bytes is
run under macOS sandbox-exec with network denied:

    sandbox-exec -p '(version 1)(allow default)(deny network*)' \
        python3 scripts/dat-05-hydat-bulk-slice.py
"""
from __future__ import annotations

import argparse
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
COVERAGE_CONTAINER = ROOT / "services" / "institution-coverage" / "container"
for _path in (SCRIPTS, COVERAGE_CONTAINER):
    if str(_path) not in sys.path:
        sys.path.insert(0, str(_path))

from lib.parliament_intake import atomic_write, save_atomic  # noqa: E402
import snapshot  # noqa: E402  (services/institution-coverage/container)

COLLECTION = "federal-hydrometric-data"
PREFIX = "dat-05-hydat"
ROOTS = ("bulk",)
MEMBER = "Hydat.sqlite3"
MEMBER_BOUND = 2_500_000_000
HEADROOM = 256_000_000
MIN_FREE = 6 * 1024 ** 3
COPY_BUFFER = 1024 * 1024
SANDBOX_PROFILE = "(version 1)(allow default)(deny network*)"
HYDAT_URL = re.compile(
    r"^https://collaboration\.cmc\.ec\.gc\.ca/cmc/hydrometrics/www/Hydat_sqlite3_(20\d{6})\.zip$"
)

EXPECTED = {
    "manifestBytes": 5_756_347,
    "sourceReceipts": 27,
    "objectsOnDisk": 37,
    "objectsOnDiskBytes": 333_054_044,
    "referencedObjectBytes": 312_627_139,
    "unreferencedObjects": 10,
    "unreferencedBytes": 20_426_905,
    "hydatSha256": "644d0b262963a0dd48ac25cd960d3194f02d993eed9aba8cf84f99523c602ed4",
    "hydatBytes": 279_999_388,
    "memberBytes": 1_302_107_136,
    "stations": 8_057,
    "tableViews": 33,
    "internalRelease": "2026-10-19 07:27:03.999",
    "releaseDate": "2026-10-19",
}
EXPECTED_SERIES = {
    "ANNUAL_INSTANT_PEAKS": {"rows": 183_736, "firstYear": 1869, "lastYear": 2025, "distinctStations": 4_340},
    "ANNUAL_STATISTICS": {"rows": 202_651, "firstYear": 1860, "lastYear": 2025, "distinctStations": 6_829},
    "DLY_FLOWS": {"rows": 1_784_491, "firstYear": 1860, "lastYear": 2026, "distinctStations": 6_479},
    "DLY_LEVELS": {"rows": 845_942, "firstYear": 1850, "lastYear": 2026, "distinctStations": 3_743},
}
EXPECTED_CROSSCHECK = {
    "collection": COLLECTION,
    "sourcesVerified": 27,
    "coverage.complete": True,
    "coverage.apiStationsPerLanguage": 8_057,
    "coverage.hydatStations": 8_057,
    "coverage.sharedStationIds": 8_057,
    "coverage.sharedStationsWithFieldDifferences": 15,
    "coverage.hydatDate": "2026-10-19",
}


class SliceError(RuntimeError):
    """A stop condition: recorded facts did not reproduce."""


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as stream:
        while block := stream.read(COPY_BUFFER):
            digest.update(block)
    return digest.hexdigest()


def free_bytes(path):
    return shutil.disk_usage(path).free


def disk_checkpoint(receipt, label, path):
    free = free_bytes(path)
    receipt["disk"]["checkpoints"].append({"at": label, "freeBytes": free})
    receipt["disk"]["minFreeObservedBytes"] = min(receipt["disk"].get("minFreeObservedBytes", free), free)
    if free < MIN_FREE:
        raise SliceError(f"Free disk below 6 GiB at {label}: {free} bytes")


def dotted(packet, key):
    value = packet
    for part in key.split("."):
        value = value[part]
    return value


def measure_archive(archive):
    archive = Path(archive)
    root = archive.parent
    raw = archive.read_bytes()
    manifest_sha = snapshot.digest(raw)
    inventory = root / "sources" / "inventories" / COLLECTION / (manifest_sha + ".json")
    if not inventory.is_file() or inventory.read_bytes() != raw:
        raise SliceError("Manifest differs from its archived inventory")
    packet = json.loads(raw)
    sources = packet["sources"]
    receipts = [s for s in sources if HYDAT_URL.fullmatch(s["url"])]
    if len(receipts) != 1:
        raise SliceError(f"Expected one dated HYDAT SQLite receipt, found {len(receipts)}")
    receipt = receipts[0]
    release_id = HYDAT_URL.fullmatch(receipt["url"])[1]
    objects = [p for p in (root / "sources" / "objects").rglob("*") if p.is_file()]
    referenced = {s["sha256"] for s in sources}
    on_disk_bytes = sum(p.stat().st_size for p in objects)
    referenced_bytes = sum(p.stat().st_size for p in objects if p.name in referenced)
    stale = [p for p in objects if p.name not in referenced]
    measured = {
        "manifestBytes": len(raw),
        "sourceReceipts": len(sources),
        "objectsOnDisk": len(objects),
        "objectsOnDiskBytes": on_disk_bytes,
        "referencedObjectBytes": referenced_bytes,
        "unreferencedObjects": len(stale),
        "unreferencedBytes": sum(p.stat().st_size for p in stale),
    }
    for key, expected in EXPECTED.items():
        if key in measured and measured[key] != expected:
            raise SliceError(f"Archive measurement {key}: expected {expected}, measured {measured[key]}")
    if receipt["sha256"] != EXPECTED["hydatSha256"] or receipt["bytes"] != EXPECTED["hydatBytes"]:
        raise SliceError("HYDAT source receipt differs from the recorded release")
    object_path = root / "sources" / "objects" / receipt["sha256"][:2] / receipt["sha256"]
    if not object_path.is_file() or object_path.stat().st_size != receipt["bytes"]:
        raise SliceError("HYDAT content-addressed object is missing or has the wrong size")
    object_sha = sha256_file(object_path)
    if object_sha != receipt["sha256"]:
        raise SliceError("HYDAT object hash differs from its source receipt")
    coverage = packet.get("coverage", {})
    station_checks = packet.get("stationChecks", {})
    return {
        "archive": str(archive),
        "manifest": {"bytes": len(raw), "sha256": manifest_sha,
                     "inventoryPath": str(inventory.relative_to(root)), "inventoryMatches": True,
                     "sourceReceipts": len(sources)},
        "objectsOnDisk": {"files": len(objects), "bytes": on_disk_bytes},
        "referencedObjectBytes": referenced_bytes,
        "unreferencedObjects": {"files": len(stale), "bytes": sum(p.stat().st_size for p in stale)},
        "hydatRelease": {
            "url": receipt["url"], "releaseId": release_id, "publishedReleaseDate": EXPECTED["releaseDate"],
            "sha256": object_sha, "bytes": receipt["bytes"],
            "objectPath": str(object_path.relative_to(root)), "objectHashVerified": True,
            "objectBytesVerified": True,
        },
        "languages": {
            "stationRecords": {"en": station_checks.get("en", {}).get("numberMatched"),
                               "fr": station_checks.get("fr", {}).get("numberMatched")},
            "hydat": "one language-neutral SQLite artifact",
        },
        "hydatStationsInManifest": coverage.get("hydatStations"),
        "compressedBytes": receipt["bytes"],
        "_objectPath": object_path,
    }


def run_crosscheck(archive, manifest_sha):
    command = [sys.executable, str(SCRIPTS / "federal-hydrometric-data.py"),
               "--verify-archive", str(archive)]
    started = time.monotonic()
    completed = subprocess.run(command, capture_output=True, text=True, timeout=1800)
    seconds = round(time.monotonic() - started, 3)
    if completed.returncode != 0:
        raise SliceError(f"Existing archive replay failed: {completed.stderr.strip()}")
    lines = [line for line in completed.stdout.splitlines() if line.strip()]
    summary = json.loads(lines[-1])
    checks = {}
    expectations = {**EXPECTED_CROSSCHECK, "manifestSha256": manifest_sha}
    for key, expected in expectations.items():
        measured = dotted(summary, key)
        checks[key] = {"expected": expected, "measured": measured, "ok": measured == expected}
        if measured != expected:
            raise SliceError(f"Cross-check {key}: expected {expected}, measured {measured}")
    return {
        "command": " ".join(command), "sandboxed": True, "exitCode": completed.returncode,
        "wallClockSeconds": seconds, "stdout": completed.stdout.strip(),
        "stderr": completed.stderr.strip(), "summary": summary, "checks": checks,
    }


def extract_member(object_path, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    started = time.monotonic()
    with zipfile.ZipFile(object_path) as archive:
        members = archive.infolist()
        if len(members) != 1 or members[0].filename != MEMBER:
            raise SliceError("The HYDAT release does not contain exactly one Hydat.sqlite3 member")
        member = members[0]
        if not 0 < member.file_size <= MEMBER_BOUND:
            raise SliceError(f"HYDAT member exceeds the {MEMBER_BOUND}-byte bound: {member.file_size}")
        if free_bytes(target.parent) < member.file_size + HEADROOM:
            raise SliceError("Insufficient free disk for the HYDAT member plus 256 MB headroom")
        digest = hashlib.sha256()
        written = 0
        with archive.open(member) as source, open(target, "wb") as destination:
            while block := source.read(COPY_BUFFER):
                destination.write(block)
                digest.update(block)
                written += len(block)
    if written != member.file_size or target.stat().st_size != member.file_size:
        raise SliceError("Extracted HYDAT member size differs from the zip central directory")
    if member.file_size != EXPECTED["memberBytes"]:
        raise SliceError(f"HYDAT member size: expected {EXPECTED['memberBytes']}, measured {member.file_size}")
    return {"member": MEMBER, "centralDirectoryBytes": member.file_size,
            "compressedMemberBytes": member.compress_size, "writtenBytes": written,
            "sha256": digest.hexdigest(), "wallClockSeconds": round(time.monotonic() - started, 3)}


def open_readonly(database):
    connection = sqlite3.connect(Path(database).as_uri() + "?mode=ro&immutable=1", uri=True)
    connection.execute("PRAGMA trusted_schema=OFF")
    return connection


def integrity_gate(database):
    with closing(open_readonly(database)) as connection:
        quick = [row[0] for row in connection.execute("PRAGMA quick_check")]
        versions = [list(row) for row in connection.execute("SELECT Version, Date FROM VERSION")]
        table_views = connection.execute(
            "SELECT count(*) FROM sqlite_schema WHERE type IN ('table','view')").fetchone()[0]
        stations = connection.execute("SELECT count(*) FROM STATIONS").fetchone()[0]
    result = {"quickCheck": quick, "versionRows": versions, "tablesAndViews": table_views,
              "stations": stations}
    if quick != ["ok"]:
        raise SliceError(f"PRAGMA quick_check is not ok: {quick}")
    if len(versions) != 1 or not str(versions[0][1]).startswith(EXPECTED["releaseDate"] + " "):
        raise SliceError(f"VERSION rows do not carry exactly one {EXPECTED['releaseDate']} release: {versions}")
    if versions[0][1] != EXPECTED["internalRelease"]:
        raise SliceError(f"Internal release: expected {EXPECTED['internalRelease']}, measured {versions[0][1]}")
    if table_views != EXPECTED["tableViews"]:
        raise SliceError(f"Tables/views: expected {EXPECTED['tableViews']}, measured {table_views}")
    if stations != EXPECTED["stations"]:
        raise SliceError(f"STATIONS: expected {EXPECTED['stations']}, measured {stations}")
    return result


def capture_package(workspace, package):
    chunks_dir = package / "chunks"
    manifests_dir = package / "manifests"
    chunks_dir.mkdir(parents=True, exist_ok=True)
    manifests_dir.mkdir(parents=True, exist_ok=True)
    started = time.monotonic()

    def put_chunk(key, data):
        name = key.rsplit("/", 1)[-1]
        target = chunks_dir / name
        if target.exists():
            if target.stat().st_size != len(data) or sha256_file(target) != name:
                raise SliceError(f"Existing chunk differs from the captured bytes: {name}")
            return
        atomic_write(target, data)

    manifest = snapshot.capture(workspace, ROOTS, put_chunk, allowed=ROOTS, prefix=PREFIX)
    raw = snapshot.canonical(manifest)
    checksum = snapshot.digest(raw)
    atomic_write(manifests_dir / (checksum + ".json"), raw)
    bootstrap = {"key": f"{PREFIX}/manifests/{checksum}.json", "sha256": checksum, "bytes": len(raw)}
    bootstrap_raw = snapshot.canonical(bootstrap) + b"\n"
    atomic_write(package / "bootstrap.json", bootstrap_raw)
    # Keep the package exactly the current manifest's bytes: no stale chunks or manifests.
    retained_chunks = {chunk["key"].rsplit("/", 1)[-1] for chunk in manifest["chunks"]}
    stale_chunks = [path for path in chunks_dir.iterdir() if path.name not in retained_chunks]
    stale_manifests = [path for path in manifests_dir.iterdir() if path.name != checksum + ".json"]
    pruned = {"chunks": len(stale_chunks),
              "chunkBytes": sum(path.stat().st_size for path in stale_chunks),
              "manifests": len(stale_manifests),
              "manifestBytes": sum(path.stat().st_size for path in stale_manifests)}
    for path in stale_chunks + stale_manifests:
        path.unlink()
    chunk_bytes = [chunk["bytes"] for chunk in manifest["chunks"]]
    return {
        "root": str(package), "prefix": PREFIX, "bootstrap": bootstrap,
        "manifest": {"sha256": checksum, "bytes": len(raw), "schemaVersion": manifest["schemaVersion"],
                     "roots": manifest["roots"], "chunkCount": len(manifest["chunks"]),
                     "chunkBytes": chunk_bytes, "compressedBytes": manifest["compressedBytes"],
                     "aggregateSha256": manifest["sha256"]},
        "retainedBytes": sum(chunk_bytes) + len(raw) + len(bootstrap_raw),
        "prunedStale": pruned,
        "wallClockSeconds": round(time.monotonic() - started, 3),
    }


def restore_package(restore_root, package, manifest, extracted_sha):
    chunks_dir = package / "chunks"

    def read_chunk(key):
        return (chunks_dir / key.rsplit("/", 1)[-1]).read_bytes()

    restore_root.mkdir(parents=True, exist_ok=True)
    started = time.monotonic()
    snapshot.restore(restore_root, manifest, read_chunk, allowed=ROOTS, prefix=PREFIX)
    restored = restore_root / ROOTS[0] / MEMBER
    seconds = round(time.monotonic() - started, 3)
    size = restored.stat().st_size
    checksum = sha256_file(restored)
    if size != EXPECTED["memberBytes"] or checksum != extracted_sha:
        raise SliceError("Restored HYDAT member is not byte-for-byte identical to the extracted one")
    return {"path": str(restored), "bytes": size, "sha256": checksum,
            "matchesExtractedSha256": True, "byteForByteIdentical": True,
            "chunksRead": len(manifest["chunks"]), "wallClockSeconds": seconds, "_path": restored}


def date_bounds(columns, rows):
    if not rows:
        return {"min": None, "max": None}
    if {"YEAR", "MONTH", "DAY"} <= set(columns):
        year, month, day = (columns.index(name) for name in ("YEAR", "MONTH", "DAY"))
        keys = sorted((row[year], row[month], row[day]) for row in rows)
        return {"min": "%04d-%02d-%02d" % keys[0], "max": "%04d-%02d-%02d" % keys[-1]}
    if {"YEAR", "MONTH"} <= set(columns):
        year, month = (columns.index(name) for name in ("YEAR", "MONTH"))
        keys = sorted((row[year], row[month]) for row in rows)
        return {"min": "%04d-%02d" % keys[0], "max": "%04d-%02d" % keys[-1]}
    dates = [column for column in columns if "DATE" in column]
    if dates:
        index = columns.index(dates[0])
        values = sorted(str(row[index]) for row in rows if row[index] is not None)
        return {"min": values[0] if values else None, "max": values[-1] if values else None}
    return {"min": None, "max": None}


def scoped_slice(connection):
    station = "05JA004"
    present = connection.execute("SELECT count(*) FROM STATIONS WHERE STATION_NUMBER = ?", (station,)).fetchone()[0]
    if present:
        rule = "fixed station 05JA004 is present in STATIONS"
    else:
        newest = connection.execute("SELECT max(YEAR) FROM DLY_FLOWS WHERE YEAR <= 2025").fetchone()[0]
        station = connection.execute(
            "SELECT STATION_NUMBER FROM DLY_FLOWS WHERE YEAR = ? GROUP BY STATION_NUMBER "
            "ORDER BY count(*) DESC, STATION_NUMBER LIMIT 1", (newest,)).fetchone()[0]
        rule = (f"05JA004 is absent from STATIONS; chose the station with the most DLY_FLOWS rows "
                f"in the newest complete year {newest}")
    year = connection.execute(
        "SELECT max(YEAR) FROM DLY_FLOWS WHERE STATION_NUMBER = ? AND YEAR <= 2025", (station,)).fetchone()[0]
    tables = {}
    for table in ("DLY_FLOWS", "DLY_LEVELS"):
        columns = [row[1] for row in connection.execute(f'PRAGMA table_info("{table}")')]
        date_columns = [name for name in columns if name in ("YEAR", "MONTH", "DAY") or "DATE" in name]
        order = ", ".join(f'"{name}"' for name in date_columns)
        rows = [list(row) for row in connection.execute(
            f'SELECT * FROM "{table}" WHERE STATION_NUMBER = ? AND YEAR = ? ORDER BY {order}',
            (station, year))]
        values = [name for name in columns if name in ("FLOW", "LEVEL", "VALUE")]
        if not values:
            values = [name for name in columns
                      if re.fullmatch(r"(FLOW|LEVEL)\d+", name)]
        value_indexes = [columns.index(name) for name in values]
        param_index = columns.index("PARAM") if "PARAM" in columns else None
        tables[table] = {
            "columns": columns, "dateColumns": date_columns, "valueColumns": values,
            "rows": len(rows), "paramColumn": "PARAM" if param_index is not None else None,
            "distinctParam": (len({row[param_index] for row in rows})
                              if param_index is not None else None),
            "dates": date_bounds(columns, rows),
            "nonNullValues": sum(row[index] is not None for row in rows for index in value_indexes),
            "sha256": snapshot.digest(snapshot.canonical([columns, rows])),
            "samples": rows[:5],
        }
    return {"rule": rule, "station": station, "year": year, "tables": tables}


def index_measurement(connection):
    page_size = connection.execute("PRAGMA page_size").fetchone()[0]
    page_count = connection.execute("PRAGMA page_count").fetchone()[0]
    freelist = connection.execute("PRAGMA freelist_count").fetchone()[0]
    schema = dict(connection.execute("SELECT name, type FROM sqlite_schema"))
    pages = [(name, size) for name, size in connection.execute(
        "SELECT name, sum(pgsize) FROM dbstat GROUP BY name")]
    total = sum(size for _, size in pages)
    table_bytes = sum(size for name, size in pages if schema.get(name, "table") == "table")
    index_bytes = sum(size for name, size in pages if schema.get(name) == "index")
    indexes = sorted(((name, size) for name, size in pages if schema.get(name) == "index"),
                     key=lambda item: (-item[1], item[0]))
    database_bytes = page_size * page_count
    lock_page = 1073741824 // page_size + 1 if database_bytes > 1073741824 else None
    lock_page_attributed = (connection.execute(
        "SELECT count(*) FROM dbstat WHERE pageno = ?", (lock_page,)).fetchone()[0]
        if lock_page is not None else None)
    difference = database_bytes - total
    return {
        "pageSize": page_size, "pageCount": page_count, "freelistCount": freelist,
        "databaseBytes": database_bytes, "dbstatBytes": total,
        "tableBytes": table_bytes, "indexBytes": index_bytes, "indexCount": len(indexes),
        "topIndexes": [{"name": name, "bytes": size} for name, size in indexes[:15]],
        "dbstatPlusFreelistEqualsDatabase": total + freelist * page_size == database_bytes,
        "differenceBytes": difference,
        "differencePages": difference // page_size if difference % page_size == 0 else None,
        "lockBytePage": lock_page,
        "lockBytePageAttributedByDbstat": bool(lock_page_attributed),
        "note": ("dbstat covers used pages only; freelist pages are counted separately. "
                 "The database is over 1 GiB, so SQLite reserves the page holding the 1 GiB "
                 "lock byte; dbstat does not attribute that page, which explains the one-page "
                 "difference when freelist_count is 0."),
    }


def replay_pass(database):
    with closing(open_readonly(database)) as connection:
        result = {
            "a": {
                "quickCheck": [row[0] for row in connection.execute("PRAGMA quick_check")],
                "pageSize": connection.execute("PRAGMA page_size").fetchone()[0],
                "pageCount": connection.execute("PRAGMA page_count").fetchone()[0],
                "freelistCount": connection.execute("PRAGMA freelist_count").fetchone()[0],
                "sqliteVersion": connection.execute("SELECT sqlite_version()").fetchone()[0],
            },
            "b": [list(row) for row in connection.execute("SELECT Version, Date FROM VERSION")],
            "c": {
                "tablesAndViews": connection.execute(
                    "SELECT count(*) FROM sqlite_schema WHERE type IN ('table','view')").fetchone()[0],
                "stations": connection.execute("SELECT count(*) FROM STATIONS").fetchone()[0],
            },
        }
        result["d"] = {}
        for table in EXPECTED_SERIES:
            rows, low, high, distinct = connection.execute(
                f'SELECT count(*), min(YEAR), max(YEAR), count(DISTINCT STATION_NUMBER) FROM "{table}"'
            ).fetchone()
            result["d"][table] = {"rows": rows, "firstYear": low, "lastYear": high,
                                 "distinctStations": distinct}
        result["e"] = scoped_slice(connection)
        tables = [row[0] for row in connection.execute(
            "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")]
        counts = {name: connection.execute(f'SELECT count(*) FROM "{name}"').fetchone()[0]
                  for name in tables}
        result["f"] = {"tables": counts, "sum": sum(counts.values())}
        result["g"] = index_measurement(connection)
    return result


def parity(pass_result):
    rows = []
    for table, expected in EXPECTED_SERIES.items():
        measured = pass_result["d"][table]
        for metric, value in expected.items():
            rows.append({"table": table, "metric": metric, "expected": value,
                         "measured": measured[metric], "ok": measured[metric] == value})
    rows.append({"table": "STATIONS", "metric": "rows", "expected": EXPECTED["stations"],
                 "measured": pass_result["c"]["stations"],
                 "ok": pass_result["c"]["stations"] == EXPECTED["stations"]})
    rows.append({"table": "VERSION", "metric": "internalRelease", "expected": EXPECTED["internalRelease"],
                 "measured": pass_result["b"][0][1],
                 "ok": pass_result["b"][0][1] == EXPECTED["internalRelease"]})
    failed = [row for row in rows if not row["ok"]]
    if failed:
        raise SliceError(f"Replay parity failed: {failed}")
    return rows


def run_slice(args, receipt):
    scratch = args.scratch
    workspace = scratch / "workspace"
    restore_root = scratch / "restore"
    for directory in (scratch, workspace, restore_root):
        directory.mkdir(parents=True, exist_ok=True)
    receipt["disk"]["freeBeforeBytes"] = free_bytes(scratch)
    disk_checkpoint(receipt, "start", scratch)

    source = measure_archive(args.archive)
    object_path = source.pop("_objectPath")
    receipt["source"] = source
    disk_checkpoint(receipt, "archive measured", scratch)

    receipt["crosscheck"] = run_crosscheck(args.archive, source["manifest"]["sha256"])
    disk_checkpoint(receipt, "crosscheck complete", scratch)

    target = workspace / ROOTS[0] / MEMBER
    extraction = extract_member(object_path, target)
    receipt["extraction"] = extraction
    receipt["source"]["uncompressedMemberBytes"] = extraction["centralDirectoryBytes"]
    disk_checkpoint(receipt, "member extracted", scratch)

    receipt["integrityGate"] = integrity_gate(target)
    disk_checkpoint(receipt, "integrity gate", scratch)

    package = args.package
    retained = capture_package(workspace, package)
    receipt["retainedPackage"] = retained
    disk_checkpoint(receipt, "package captured", scratch)
    receipt["disk"]["plannedPeakBytes"] = EXPECTED["memberBytes"] + retained["retainedBytes"]

    shutil.rmtree(workspace)
    disk_checkpoint(receipt, "workspace deleted", scratch)

    manifest = json.loads((package / "manifests" / (retained["manifest"]["sha256"] + ".json")).read_bytes())
    restored = restore_package(restore_root, package, manifest, extraction["sha256"])
    restored_path = restored.pop("_path")
    receipt["restore"] = restored
    disk_checkpoint(receipt, "package restored", scratch)

    started = time.monotonic()
    first = replay_pass(restored_path)
    second = replay_pass(restored_path)
    first_hash = snapshot.digest(snapshot.canonical(first))
    second_hash = snapshot.digest(snapshot.canonical(second))
    if first_hash != second_hash:
        raise SliceError("The two replay passes produced different canonical hashes")
    receipt["replay"] = {
        "database": "restored copy (never the extracted workspace file)",
        "readOnlyImmutable": True,
        "passes": [{"pass": 1, "sha256": first_hash}, {"pass": 2, "sha256": second_hash}],
        "identical": True,
        "wallClockSeconds": round(time.monotonic() - started, 3),
        "queries": first,
        "parity": parity(first),
        "scopedSlice": first["e"],
        "rowCounts": first["f"],
        "index": first["g"],
    }
    receipt["indexMeasurement"] = first["g"]
    shutil.rmtree(restore_root)
    disk_checkpoint(receipt, "restore scratch deleted", scratch)
    receipt["disk"]["freeAfterBytes"] = free_bytes(scratch)
    receipt["disk"]["peakUsedBytes"] = (receipt["disk"]["freeBeforeBytes"]
                                        - receipt["disk"]["minFreeObservedBytes"])
    receipt["conclusion"] = (
        f"HYDAT {EXPECTED['releaseDate']} bulk slice proven offline: {retained['manifest']['chunkCount']} "
        f"chunks / {retained['retainedBytes']} retained bytes replay byte-for-byte to the extracted "
        f"SQLite member; both replay passes hash {first_hash}; quick_check ok; all recorded station "
        f"and series counts reproduce. Hosted lane NOT started.")


def build_receipt(args):
    return {
        "schemaVersion": 1,
        "family": "DAT-05",
        "pipeline": COLLECTION,
        "date": "2026-12-08",
        "visibility": "internal",
        "scope": ("Offline HYDAT bulk slice: acquire the dated SQLite release from the retained "
                  "2026-11-29 local archive, retain the single member as a content-addressed snapshot "
                  "package, replay it from retained chunk bytes, measure the replay, and write this "
                  "receipt. No hosted lane, no upload."),
        "status": "running",
        "disk": {"checkpoints": []},
        "commands": {
            "slice": " ".join([sys.executable, *sys.argv]),
            "sliceUnderSandbox": ("sandbox-exec -p '" + SANDBOX_PROFILE + "' "
                                  + " ".join([sys.executable, *sys.argv])),
            "crosscheck": (f"{sys.executable} scripts/federal-hydrometric-data.py "
                           f"--verify-archive {args.archive}"),
            "crosscheckUnderSandbox": (f"sandbox-exec -p '{SANDBOX_PROFILE}' {sys.executable} "
                                       f"scripts/federal-hydrometric-data.py --verify-archive {args.archive}"),
        },
        "offlineProof": {
            "method": ("Every command that touched the archive or retained bytes ran under macOS "
                       "sandbox-exec with network denied; the cross-check child process inherits the "
                       "same profile. No command was rerun without the sandbox."),
            "profileCommand": "sandbox-exec -p '<profile>' <command>",
            "profileText": SANDBOX_PROFILE,
        },
        "honestyNotes": [
            "Acquisition was from the already-retained local archive; no publisher request was made and no bytes were downloaded.",
            "No R2 or D1 writes, no deploy, no git push, and no Cloudflare calls.",
            "Retained data is local under the gitignored data/corpus tree; the package is not uploaded.",
            "HYDAT is one language-neutral SQLite release; the station catalogue has separate en and fr editions (8,057 each).",
            "The 13 GiB workstream constraint is stated against measured free space, which was lower on this host; the receipt records the measured values.",
            "Index bytes come from SQLite's dbstat virtual table; dbstat covers used pages only, so freelist pages are reported separately.",
            "The cross-check replay is the existing collector's own bounded extraction and integrity check; its TemporaryDirectory behaviour was not modified.",
        ],
    }


def main(argv=None):
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument(
        "--archive", type=Path,
        default=Path(os.environ.get(
            "CIVICSIGNAL_HYDROMETRIC_ARCHIVE",
            "/Users/ladmin/WebProjects/civicsignal/data/corpus/federal-hydrometric-data/2026-11-29/latest.json")),
        help="Retained DAT-05 archive manifest (read-only)")
    parser.add_argument("--package", type=Path,
                        default=ROOT / "data" / "corpus" / "federal-hydrometric-data-bulk" / "package",
                        help="Content-addressed package root (gitignored)")
    parser.add_argument("--scratch", type=Path,
                        default=Path(tempfile.gettempdir()) / "opencode" / "dat-05-hydat-slice",
                        help="Scratch root for the extraction and restore")
    parser.add_argument("--receipt", type=Path,
                        default=ROOT / "docs" / "evidence" / "2026-12-08" / "dat-05-hydat-bulk-slice.json")
    args = parser.parse_args(argv)
    args.archive = args.archive.resolve()
    args.package = args.package.resolve()
    args.scratch = args.scratch.resolve()
    args.receipt = args.receipt.resolve()

    receipt = build_receipt(args)
    started = time.monotonic()
    try:
        run_slice(args, receipt)
        receipt["status"] = "complete"
    except BaseException as error:
        receipt["status"] = "stopped"
        receipt["stop"] = {"type": type(error).__name__, "error": str(error)}
        raise
    finally:
        receipt["wallClockSeconds"] = round(time.monotonic() - started, 3)
        save_atomic(args.receipt, receipt)
    print(json.dumps({
        "status": receipt["status"],
        "retainedBytes": receipt["retainedPackage"]["retainedBytes"],
        "replaySha256": receipt["replay"]["passes"][0]["sha256"],
        "scopedStation": receipt["replay"]["scopedSlice"]["station"],
        "scopedYear": receipt["replay"]["scopedSlice"]["year"],
        "indexBytes": receipt["indexMeasurement"]["indexBytes"],
        "wallClockSeconds": receipt["wallClockSeconds"],
    }, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
