"""Refresh the bilingual Parliament catalogue in a private Cloudflare archive."""
from contextlib import closing
from datetime import datetime
from hashlib import file_digest, sha256
import json
import os
from pathlib import Path
import re
import runpy
import sqlite3
import sys
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "weekly-archive"))
from runtime import ROOT, Archive, command, serve  # noqa: E402

sys.path.insert(0, str(ROOT / "scripts"))
from lib.parliament_intake import atomic_write  # noqa: E402

PREFIX = "weekly/parliament"
WORKSPACE = Path("/parliament")
SESSION = "45-1"
DATABASE = "catalogues.sqlite"
BILL_DETAILS_LIMIT = 8
BILL_DETAILS_SCRIPT = ROOT / "scripts/parliament-bill-details.py"
BILL_DETAILS_ROOT = "bill-details"
SESSIONAL_PAPERS_SCRIPT = ROOT / "scripts/parliament-sessional-papers.py"
SESSIONAL_PAPERS_ROOT = "sessional-papers"
SESSIONAL_PAPERS_SCOPE = "journal-tabling-metadata"
CHAMBERS = ("house", "senate")
INVENTORIES = (
    ("parliament-bills.py", "bills.json", "bills"),
    ("parliament-votes.py", "votes.json", "house-votes"),
    ("parliament-senate-votes.py", "senate-votes.json", "senate-votes"),
    ("parliament-house-journals.py", "house-journals.json", "house-journals"),
    ("parliament-senate-journals.py", "senate-journals.json", "senate-journals"),
)
COLLECTIONS = {name: collection for _, name, collection in INVENTORIES} | {
    "house-roll-calls.json": "house-roll-calls",
    "senate-roll-calls-complete.json": "senate-roll-calls",
}
PACKETS = COLLECTIONS | {"senate-roll-calls.json": "senate-roll-calls"}
SERVING_TESTS = (
    "serves the materialized official inventories in both languages|"
    "retrieves a cited decision and an individual vote from each official chamber edition"
)


def verify_archive(archive):
    """Check the retained official bytes and the corresponding bilingual SQLite editions."""
    source_store = archive / "sources"
    roots = (source_store, source_store / "house-roll-calls", source_store / "senate-roll-calls")
    verified_sources = {}
    catalogue = {}
    database = archive / DATABASE
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
            raise ValueError("The Parliament store failed SQLite verification.")
        for name, collection in PACKETS.items():
            packet = json.loads((archive / name).read_bytes())
            if packet["collection"] != collection or packet["session"] != SESSION or not packet["sources"]:
                raise ValueError(f"Unexpected or incomplete Parliament inventory: {name}.")
            for source in packet["sources"]:
                digest, size = source["sha256"], source["bytes"]
                if not re.fullmatch(r"[a-f0-9]{64}", digest) or type(size) is not int or size <= 0:
                    raise ValueError(f"Invalid official source receipt in {name}.")
                if digest in verified_sources:
                    if verified_sources[digest] != size:
                        raise ValueError(f"Conflicting official source receipt in {name}: {digest}.")
                    continue
                matches = [root / "objects" / digest[:2] / digest for root in roots]
                paths = [path for path in matches if path.is_file()]
                if not paths:
                    raise ValueError(f"Missing official source in {name}: {digest}.")
                for path in paths:
                    with path.open("rb") as stream:
                        if path.stat().st_size != size or file_digest(stream, "sha256").hexdigest() != digest:
                            raise ValueError(f"Corrupt official source in {name}: {digest}.")
                verified_sources[digest] = size
            if name not in COLLECTIONS:
                continue
            observed_at = datetime.fromisoformat(packet["observedAt"]).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            row = db.execute("""SELECT observed_at, revision, records_per_language
                FROM parliament_catalogues WHERE collection=? AND session=?""", (collection, SESSION)).fetchone()
            counts = dict(db.execute("""SELECT language, count(*) FROM parliament_editions
                WHERE collection=? AND session=? GROUP BY language""", (collection, SESSION)))
            total = len(packet["records"])
            if (not row or row[0] != observed_at or row[2] <= 0 or total != 2 * row[2]
                    or counts != {"en": row[2], "fr": row[2]}):
                raise ValueError(f"SQLite editions differ from the acquired Parliament inventory: {name}.")
            catalogue[collection] = {"observedAt": row[0], "revision": row[1], "recordsPerLanguage": row[2]}
    return catalogue, len(verified_sources)


def acquire(archive):
    for script, name, _ in INVENTORIES:
        command("python3", "-B", f"scripts/{script}", "--session", SESSION, "--output", str(archive / name))
    for chamber, name in (("house", "votes.json"), ("senate", "senate-votes.json")):
        command("python3", "-B", "scripts/parliament-roll-calls.py", "--votes", str(archive / name),
                "--output", str(archive / f"{chamber}-roll-calls.json"))
    command("python3", "-B", "scripts/parliament-journal-roll-calls.py",
            "--journals", str(archive / "senate-journals.json"), "--votes", str(archive / "senate-votes.json"),
            "--roll-calls", str(archive / "senate-roll-calls.json"), "--output", str(archive / "senate-roll-calls-complete.json"))
    command("bun", "scripts/materialize-parliament.ts", str(archive / DATABASE),
            *(str(archive / name) for name in COLLECTIONS))


def check_serving(database, result_path):
    env = {**os.environ, "CIVICSIGNAL_PARLIAMENT_SQLITE": str(database), "CIVICSIGNAL_CHAMBERS_SQLITE": str(database)}
    command("bun", "run", "test", "test/endpoints.test.ts", "-t", SERVING_TESTS,
            "--reporter=json", f"--outputFile={result_path}", env=env, timeout=180)
    result = json.loads(result_path.read_bytes())
    if result["numPassedTests"] != 2 or result["numFailedTests"] != 0:
        raise ValueError("Parliament serving verification did not pass both selected tests.")
    return 2


def bill_inventory(directory, collection, digest):
    if not re.fullmatch(r"[a-f0-9]{64}", digest):
        raise ValueError("Invalid Parliament inventory hash")
    path = directory / "sources" / "inventories" / collection / f"{digest}.json"
    body = path.read_bytes()
    if sha256(body).hexdigest() != digest:
        raise ValueError(f"Corrupt retained Parliament inventory: {collection}")
    return json.loads(body)


def bill_identities(archive, catalogue_hash):
    catalogue = bill_inventory(archive, "bills", catalogue_hash)
    if catalogue["session"] != SESSION or catalogue["collection"] != "bills" or not catalogue["sources"]:
        raise ValueError("Invalid official bill catalogue identity")
    rows = {}
    for row in catalogue["records"]:
        key, language = row["key"], row["language"]
        editions = rows.setdefault(key, {})
        if not re.fullmatch(r"[cs]-[1-9][0-9]*", key) or language not in ("en", "fr") or language in editions:
            raise ValueError("Invalid or duplicate bill catalogue edition")
        editions[language] = row
    if not rows:
        raise ValueError("The official bill catalogue is empty")
    identities = {}
    for key, editions in rows.items():
        ids = {row["details"]["legisInfoId"] for row in editions.values()}
        if set(editions) != {"en", "fr"} or len(ids) != 1 or any(type(item) is not int or item <= 0 for item in ids):
            raise ValueError(f"Unpaired official bill catalogue identity: {key}")
        fields = {"legisInfoId": next(iter(ids)), "urls": {lang: row["url"] for lang, row in editions.items()},
                  "status": {lang: row["details"]["status"] for lang, row in editions.items()}}
        identities[key] = {**fields, "fingerprint": sha256(json.dumps(fields, sort_keys=True).encode()).hexdigest()}
    return identities


def verify_bill_details(root, inventory_hash, bills, collector):
    packet = bill_inventory(root, "bill-details", inventory_hash)
    if datetime.fromisoformat(packet["observedAt"]).utcoffset() is None:
        raise ValueError("Invalid bill detail inventory observation time")
    sources = {row["url"]: row for row in packet["sources"]}
    if len(sources) != len(packet["sources"]):
        raise ValueError("Duplicate LEGISinfo detail source URL")

    def replay(url):
        ref = sources.pop(url, None)
        if not ref or not re.fullmatch(r"[a-f0-9]{64}", ref["sha256"]):
            raise ValueError(f"Missing retained bill detail source: {url}")
        digest, size = ref["sha256"], ref["bytes"]
        path = root / "sources" / "objects" / digest[:2] / digest
        _, limit = collector["source_policy"](url)
        if type(size) is not int or not 0 < size <= limit or path.stat().st_size != size:
            raise ValueError(f"Invalid retained bill detail source size: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != digest:
            raise ValueError(f"Invalid retained bill detail source hash: {url}")
        return body

    expected = collector["collect"](SESSION, replay, bills=bills)
    expected["observedAt"] = packet["observedAt"]
    if sources or expected != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("The detail inventory does not match the replay of its original sources")

    return packet


def verified_bill(packet, key, identity, inventory_hash, catalogue_hash):
    bill = next((row for row in packet["records"] if row["key"] == key), None)
    if not bill or bill["legisInfoId"] != identity["legisInfoId"] or bill["htmlUrls"] != identity["urls"]:
        raise ValueError(f"Bill detail identity conflicts with the pinned official catalogue: {key.upper()}")
    if {language: status.strip() for language, status in bill["status"].items()} != identity["status"]:
        raise ValueError(f"Bill detail status conflicts with the pinned official catalogue: {key.upper()}")
    publication_status = {}
    if not bill["publications"]:
        if bill["currentPublicationId"] is not None or bill.get("publicationStatus") != "publisher-text-unavailable":
            raise ValueError(f"An empty bill publication list has no verified publisher evidence: {key.upper()}")
        publication_status["publicationStatus"] = bill["publicationStatus"]
    return {"manifest": f"{BILL_DETAILS_ROOT}/sources/inventories/bill-details/{inventory_hash}.json",
            "manifestSha256": inventory_hash, "catalogueSha256": catalogue_hash,
            "catalogueFingerprint": identity["fingerprint"], "manifestBills": [row["billNumber"] for row in packet["records"]],
            "sourcesVerified": len(packet["sources"]), "billNumber": bill["billNumber"], "legisInfoId": bill["legisInfoId"],
            "publications": len(bill["publications"]), "stageEvents": bill["stageEventCount"],
            "amendmentEvidence": len(bill["amendmentEvidence"]), **publication_status}


def read_bill_attempts(archive, target, collector):
    latest = target / "latest.json"
    if not latest.exists():
        return {}
    state = json.loads(latest.read_bytes())
    if state.get("schemaVersion") == 2 and state.get("session") == SESSION:
        return state["attempts"]
    # The first private slice used one manifest for its explicit acceptance cohort.
    bills = [bill["billNumber"] for bill in state["bills"]]
    digest, catalogue_hash = state["manifestSha256"], state["catalogueSha256"]
    identities = bill_identities(archive, catalogue_hash)
    packet = verify_bill_details(target, digest, bills, collector)
    attempts = {}
    for number in bills:
        key = number.lower()
        publication = verified_bill(packet, key, identities[key], digest, catalogue_hash)
        attempts[key] = {"checkedAt": 0, "fingerprint": identities[key]["fingerprint"],
                         "status": "verified", "lastVerified": publication}
    return attempts


def select_bills(identities, attempts):
    def order(key):
        return attempts.get(key, {}).get("checkedAt", -1), key[0], int(key[2:])

    oldest = sorted(identities, key=order)
    changed = [key for key in oldest if key in attempts and attempts[key]["fingerprint"] != identities[key]["fingerprint"]]
    retry = next((key for key in oldest if key in attempts and attempts[key].get("status") == "degraded"
                  and attempts[key]["fingerprint"] == identities[key]["fingerprint"]), None)
    # Keep one retry in the priority budget and leave half the batch for general rotation.
    prioritized = [retry] if retry else []
    prioritized.extend(changed[:BILL_DETAILS_LIMIT // 2 - len(prioritized)])
    return (prioritized + [key for key in oldest if key not in prioritized])[:BILL_DETAILS_LIMIT]


def bill_coverage(identities, attempts):
    counts = {"discovered": len(identities), "verified": 0, "failed": 0, "pending": 0, "retained": 0}
    for key, identity in identities.items():
        attempt = attempts.get(key) or {}
        last = attempt.get("lastVerified") or {}
        counts["retained"] += bool(last)
        if last.get("catalogueFingerprint") == identity["fingerprint"]:
            counts["verified"] += 1
        elif attempt.get("status") == "degraded" and attempt.get("fingerprint") == identity["fingerprint"]:
            counts["failed"] += 1
        else:
            counts["pending"] += 1
    return counts


def refresh_bill(archive, target, key, identity, catalogue_hash, previous, collector):
    number = key.upper()
    stage = "acquire"
    try:
        with TemporaryDirectory(prefix="parliament-bill-detail-", dir=archive.parent) as scratch:
            candidate = Path(scratch) / "bill.json"
            command("python3", "-B", str(BILL_DETAILS_SCRIPT), "--session", SESSION,
                    "--bill", number, "--output", str(candidate), timeout=150)
            stage = "verify"
            inventory_hash = sha256(candidate.read_bytes()).hexdigest()
            packet = verify_bill_details(candidate.parent, inventory_hash, (number,), collector)
            summary = verified_bill(packet, key, identity, inventory_hash, catalogue_hash)
            if previous and previous["catalogueFingerprint"] == identity["fingerprint"]:
                retained = verify_bill_details(target, previous["manifestSha256"], previous["manifestBills"], collector)
                if all(packet[field] == retained[field] for field in ("records", "sources")):
                    return {"billNumber": number, "status": "unchanged", "publication": previous}
            stage = "archive"
            for source in (candidate.parent / "sources").rglob("*"):
                if not source.is_file():
                    continue
                destination = target / source.relative_to(candidate.parent)
                destination.parent.mkdir(parents=True, exist_ok=True)
                if not destination.exists():
                    source.rename(destination)
            restored = verify_bill_details(target, inventory_hash, (number,), collector)
            if restored != packet:
                raise ValueError("The retained bill detail summary differs from the verified candidate")
            return {"billNumber": number, "status": "verified", "publication": summary}
    except Exception as error:
        return {"billNumber": number, "status": "degraded", "reason": f"{stage}: {error}"[-2200:], "lastVerified": previous}


def bill_details(archive, scheduled_time):
    target = archive / BILL_DETAILS_ROOT
    report = {"scope": "current-session-catalogue", "limit": BILL_DETAILS_LIMIT, "catalogueSha256": None,
              "coverage": None, "selected": []}
    try:
        collector = runpy.run_path(str(BILL_DETAILS_SCRIPT))
        catalogue_hash = sha256((archive / "bills.json").read_bytes()).hexdigest()
        report["catalogueSha256"] = catalogue_hash
        identities = bill_identities(archive, catalogue_hash)
        attempts = read_bill_attempts(archive, target, collector)
        for key in select_bills(identities, attempts):
            identity = identities[key]
            previous = attempts.get(key, {}).get("lastVerified")
            outcome = refresh_bill(archive, target, key, identity, catalogue_hash, previous, collector)
            attempts[key] = {"checkedAt": scheduled_time, "fingerprint": identity["fingerprint"], "status": outcome["status"],
                             "lastVerified": outcome.get("publication", previous)}
            report["selected"].append(outcome)
        report["coverage"] = bill_coverage(identities, attempts)
        state = {"schemaVersion": 2, "session": SESSION, "attempts": attempts}
        state_bytes = json.dumps(state, sort_keys=True).encode()
        atomic_write(target / "latest.json", state_bytes)
        report["stateSha256"] = sha256(state_bytes).hexdigest()
    except Exception as error:
        return {**report, "complete": False, "status": "degraded", "reason": str(error)[-2200:]}
    complete = all(outcome["status"] != "degraded" for outcome in report["selected"])
    return {**report, "complete": complete, "status": "verified" if complete else "degraded"}


def sessional_paper_publication(raw):
    packet = json.loads(raw)
    if (packet["session"] != SESSION or packet["collection"] != SESSIONAL_PAPERS_ROOT
            or packet["coverageKind"] != SESSIONAL_PAPERS_SCOPE):
        raise ValueError("Invalid sessional-paper metadata inventory identity")
    digest = sha256(raw).hexdigest()
    coverage = {}
    for chamber in CHAMBERS:
        source = packet["coverage"][chamber]
        coverage[chamber] = {key: source[key] for key in ("papers", "bilingualObservations", "unpairedObservations",
                                                         "verifiedJournalEditions", "latestVerifiedJournalDate")}
        coverage[chamber].update({key: len(source[key]) for key in ("journalGaps", "citationGaps", "journalDateMismatches")})
    records = len(packet["records"])
    if sum(chamber["papers"] for chamber in coverage.values()) != records:
        raise ValueError("Sessional-paper coverage does not match the metadata records")
    return {"manifest": f"{SESSIONAL_PAPERS_ROOT}/manifests/{digest}.json", "manifestSha256": digest,
            "metadataRecords": records, "inputs": {chamber: packet["inputs"][chamber] for chamber in CHAMBERS},
            "coverage": coverage}


def sessional_papers(archive):
    target = archive / SESSIONAL_PAPERS_ROOT
    latest = target / "latest.json"
    report = {"scope": SESSIONAL_PAPERS_SCOPE}
    previous = None
    stage = "restore"
    try:
        if latest.exists():
            pointer = json.loads(latest.read_bytes())
            digest = pointer["manifestSha256"]
            if not re.fullmatch(r"[a-f0-9]{64}", digest):
                raise ValueError("Invalid sessional-paper manifest hash")
            retained = (target / "manifests" / f"{digest}.json").read_bytes()
            if sessional_paper_publication(retained) != pointer:
                raise ValueError("The last verified sessional-paper pointer differs from its manifest")
            previous = pointer
        stage = "derive"
        house, senate = (archive / f"{chamber}-journals.json" for chamber in CHAMBERS)
        with TemporaryDirectory(prefix="parliament-sessional-papers-", dir=archive.parent) as scratch:
            candidate = Path(scratch) / "metadata.json"
            command("python3", "-B", str(SESSIONAL_PAPERS_SCRIPT), "--house-journals", str(house),
                    "--senate-journals", str(senate), "--session", SESSION, "--output", str(candidate), timeout=120)
            stage = "verify"
            body = candidate.read_bytes()
            discover = runpy.run_path(str(SESSIONAL_PAPERS_SCRIPT))["discover"]
            if json.loads(body) != discover(house, senate, expected_session=SESSION):
                raise ValueError("The sessional-paper manifest differs from a replay of its pinned Journals")
            publication = sessional_paper_publication(body)
            if publication == previous:
                return {**report, "complete": True, "status": "unchanged", "publication": previous}
            if previous:
                for chamber in CHAMBERS:
                    dates = publication["coverage"][chamber]["latestVerifiedJournalDate"]
                    prior_dates = previous["coverage"][chamber]["latestVerifiedJournalDate"]
                    if any(day and (not dates[language] or dates[language] < day) for language, day in prior_dates.items()):
                        raise ValueError(f"The {chamber} Journals would regress sessional-paper coverage")
            stage = "archive"
            retained = archive / publication["manifest"]
            if not retained.exists():
                atomic_write(retained, body)
            if retained.read_bytes() != body:
                raise ValueError("The retained sessional-paper manifest differs from the replay")
            atomic_write(latest, json.dumps(publication, sort_keys=True).encode())
            return {**report, "complete": True, "status": "verified", "publication": publication}
    except Exception as error:
        return {**report, "complete": False, "status": "degraded", "reason": f"{stage}: {error}"[-2200:],
                "lastVerified": previous}


def refresh(request):
    storage = Archive("http://archive.parliament.internal/", WORKSPACE, PREFIX)
    storage.restore(request["inputState"])
    archive = WORKSPACE / "archive"
    acquire(archive)
    collections, verified_sources = verify_archive(archive)
    checked = check_serving(archive / DATABASE, WORKSPACE / "parliament-vitest.json")
    report = {"complete": True, "session": SESSION, "scheduledTime": request["scheduledTime"],
              "servingTestsPassed": checked, "verifiedCollections": len(collections),
              "sourceObjectsVerified": verified_sources, "collections": collections,
              "billDetails": bill_details(archive, request["scheduledTime"]), "sessionalPapers": sessional_papers(archive)}
    return {"state": storage.snapshot(), "report": storage.document("reports", report)}


def identity(request):
    return f"parliament-{request['scheduledTime']}", PREFIX


if __name__ == "__main__":
    serve(refresh, identity)
