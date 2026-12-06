"""Refresh the bilingual Parliament catalogue in a private Cloudflare archive."""
from contextlib import closing
from datetime import date, datetime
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

REGISTRY = json.loads(Path(__file__).with_name("collections.json").read_text())
PHASES = {phase["id"]: phase for phase in REGISTRY["phases"]}
PREFIX = REGISTRY["prefix"]
WORKSPACE = Path("/parliament")
SESSION = REGISTRY["session"]
DATABASE = "catalogues.sqlite"
BILL_DETAILS_LIMIT = PHASES["billDetails"]["limit"]
BILL_DETAILS_SCRIPT = ROOT / "scripts" / PHASES["billDetails"]["script"]
BILL_DETAILS_ROOT = PHASES["billDetails"]["root"]
BILL_DETAILS_SCOPE = PHASES["billDetails"]["scope"]
SESSIONAL_PAPERS_SCRIPT = ROOT / "scripts" / PHASES["sessionalPapers"]["script"]
SESSIONAL_PAPERS_ROOT = PHASES["sessionalPapers"]["root"]
SESSIONAL_PAPERS_SCOPE = PHASES["sessionalPapers"]["scope"]
LIBRARY_SESSIONAL_PAPERS_SCRIPT = ROOT / "scripts" / PHASES["librarySessionalPapers"]["script"]
LIBRARY_SESSIONAL_PAPERS_ROOT = PHASES["librarySessionalPapers"]["root"]
LIBRARY_SESSIONAL_PAPERS_SCOPE = PHASES["librarySessionalPapers"]["scope"]
LIBRARY_SESSIONAL_PAPERS_SERIES = PHASES["librarySessionalPapers"]["series"]
LIBRARY_SESSIONAL_PAPERS_NUMBERS = tuple(
    f"{LIBRARY_SESSIONAL_PAPERS_SERIES}-0{index}" for index in range(1, 5))
LIBRARY_SESSIONAL_PAPERS_COVERAGE_SCOPE = (
    "Four identified 45-1 IRCC House sessional papers and related Senate citations")
HOUSE_SPEAKER_RULINGS_SCRIPT = ROOT / "scripts" / PHASES["houseSpeakerRulings"]["script"]
HOUSE_SPEAKER_RULINGS_ROOT = PHASES["houseSpeakerRulings"]["root"]
HOUSE_SPEAKER_RULINGS_SCOPE = PHASES["houseSpeakerRulings"]["scope"]
HOUSE_SPEAKER_RULINGS_CONTROLS = "house-speaker-rulings/citation-controls"
HOUSE_SPEAKER_RULINGS_LEDGER = f"{HOUSE_SPEAKER_RULINGS_CONTROLS}/full-citation-coverage.json"
HOUSE_SPEAKER_RULINGS_SEED_ROOT = f"archive/{HOUSE_SPEAKER_RULINGS_CONTROLS}"
HOUSE_SPEAKER_RULINGS_SEED = {
    "key": "weekly/parliament/manifests/ce8f1446b8424581e7a020c9aa97393547159009c381e66a79d66dc772fc22bb.json",
    "sha256": "ce8f1446b8424581e7a020c9aa97393547159009c381e66a79d66dc772fc22bb",
    "bytes": 386,
}
SENATE_RESPONSES_ROOT = PHASES["senateResponses"]["root"]
SENATE_RESPONSES_SCOPE = PHASES["senateResponses"]["scope"]
CHAMBERS = tuple(REGISTRY["chambers"])
INVENTORIES = tuple(
    (entry["script"], entry["output"], entry["collection"]) for entry in REGISTRY["inventories"])
COLLECTIONS = {name: collection for _, name, collection in INVENTORIES} | {
    entry["output"]: entry["collection"] for entry in REGISTRY["derivedCollections"]}
DERIVED_PRODUCERS = {entry["collection"]: entry["producer"] for entry in REGISTRY["derivedCollections"]}
PACKETS = COLLECTIONS | {
    entry["output"]: entry["collection"] for entry in REGISTRY["packetCollections"]}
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
        command("python3", "-B", f"scripts/{DERIVED_PRODUCERS['house-roll-calls']}", "--votes", str(archive / name),
                "--output", str(archive / f"{chamber}-roll-calls.json"))
    command("python3", "-B", f"scripts/{DERIVED_PRODUCERS['senate-roll-calls']}",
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
    report = {"scope": BILL_DETAILS_SCOPE, "limit": BILL_DETAILS_LIMIT, "catalogueSha256": None,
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


def library_sessional_paper_publication(raw):
    """Validate the fixed IRCC originals inventory and summarize its custody evidence."""
    packet = json.loads(raw)
    if (packet["schemaVersion"] != 1 or packet["session"] != SESSION
            or packet["collection"] != LIBRARY_SESSIONAL_PAPERS_ROOT
            or packet["series"] != LIBRARY_SESSIONAL_PAPERS_SERIES):
        raise ValueError("Invalid Library sessional-paper inventory identity")
    coverage = packet["coverage"]
    if coverage.get("complete") is not True or coverage.get("scope") != LIBRARY_SESSIONAL_PAPERS_COVERAGE_SCOPE:
        raise ValueError("Incomplete Library sessional-paper coverage")
    papers = packet["papers"]
    if not isinstance(papers, dict) or set(papers) != set(LIBRARY_SESSIONAL_PAPERS_NUMBERS):
        raise ValueError("Library sessional-paper scope differs from the fixed IRCC series")
    originals = set()
    for number in LIBRARY_SESSIONAL_PAPERS_NUMBERS:
        paper = papers[number]
        if paper["documentLanguages"] != ["en", "fr"]:
            raise ValueError(f"Library sessional paper lacks bilingual originals: {number}")
        editions = paper["originalByCatalogueLanguage"]
        if not isinstance(editions, dict) or set(editions) != {"en", "fr"}:
            raise ValueError(f"Library sessional paper lacks both catalogue editions: {number}")
        references = set()
        for language in ("en", "fr"):
            reference = editions[language]
            digest, size = reference["sha256"], reference["bytes"]
            if not re.fullmatch(r"[a-f0-9]{64}", digest) or type(size) is not int or size <= 0:
                raise ValueError(f"Invalid Library original receipt for {number}")
            references.add((digest, size))
        if len(references) != 1:
            raise ValueError(f"Library catalogue editions point to different originals for {number}")
        originals.add(next(iter(references)))
    sources = packet["sources"]
    if not isinstance(sources, list) or not sources:
        raise ValueError("Library sessional-paper inventory has no source receipts")
    objects = {}
    for source in sources:
        digest, size = source["sha256"], source["bytes"]
        if not re.fullmatch(r"[a-f0-9]{64}", digest) or type(size) is not int or size <= 0:
            raise ValueError("Invalid Library sessional-paper source receipt")
        if digest in objects and objects[digest] != size:
            raise ValueError(f"Conflicting Library sessional-paper source receipt: {digest}")
        objects[digest] = size
    if originals - set(objects.items()):
        raise ValueError("Library sessional-paper originals lack archived source receipts")
    for field in ("originalsByDocumentLanguage", "houseTablingsByLanguage", "senateTablingsByLanguage"):
        if coverage.get(field) != {"en": len(papers), "fr": len(papers)}:
            raise ValueError(f"Library sessional-paper coverage differs for {field}")
    if coverage.get("publicOriginals") != len(originals) or coverage.get("senateOriginalIdentityVerified") is not False:
        raise ValueError("Library sessional-paper coverage overstates its verified scope")
    digest = sha256(raw).hexdigest()
    return {
        "manifest": f"{LIBRARY_SESSIONAL_PAPERS_ROOT}/latest.json",
        "manifestSha256": digest,
        "series": packet["series"],
        "papers": len(papers),
        "originals": len(originals),
        "originalsByDocumentLanguage": {
            language: coverage["originalsByDocumentLanguage"][language] for language in ("en", "fr")},
        "houseTablings": {
            language: coverage["houseTablingsByLanguage"][language] for language in ("en", "fr")},
        "senateTablings": {
            language: coverage["senateTablingsByLanguage"][language] for language in ("en", "fr")},
        "senateOriginalIdentityVerified": False,
        "sourceReceipts": len(sources),
        "sourceObjects": len(objects),
        "sourceBytes": sum(objects.values()),
    }


def library_sessional_paper_fingerprint(raw):
    """Compare custody content independently of the collector's acquisition timestamp."""
    packet = json.loads(raw)
    packet.pop("observedAt", None)
    return json.dumps(packet, ensure_ascii=False, sort_keys=True).encode()


def replay_library_sessional_papers(manifest):
    """Replay the fixed Library inventory from retained publisher bytes only."""
    collector = runpy.run_path(str(LIBRARY_SESSIONAL_PAPERS_SCRIPT))
    return collector["replay_inventory"](Path(manifest), collector["COLLECTION"],
                                         collector["collect"], collector["byte_limit"])


def verify_library_sessional_papers(archive):
    """Independently verify a restored Library archive without network access."""
    latest = archive / LIBRARY_SESSIONAL_PAPERS_ROOT / "latest.json"
    raw = latest.read_bytes()
    publication = library_sessional_paper_publication(raw)
    receipt = replay_library_sessional_papers(latest)
    if (receipt["collection"] != LIBRARY_SESSIONAL_PAPERS_ROOT
            or receipt["manifestSha256"] != publication["manifestSha256"]
            or receipt["sourcesVerified"] != publication["sourceReceipts"]):
        raise ValueError("Library sessional-paper replay differs from the retained manifest")
    return {"scope": LIBRARY_SESSIONAL_PAPERS_SCOPE, "complete": True, "status": "verified",
            "publication": publication}


def library_sessional_papers(archive):
    target = archive / LIBRARY_SESSIONAL_PAPERS_ROOT
    latest = target / "latest.json"
    report = {"scope": LIBRARY_SESSIONAL_PAPERS_SCOPE}
    previous = None
    stage = "restore"
    try:
        if latest.exists():
            previous = library_sessional_paper_publication(latest.read_bytes())
        stage = "acquire"
        with TemporaryDirectory(prefix="parliament-library-sessional-papers-", dir=archive.parent) as scratch:
            candidate = Path(scratch) / "latest.json"
            command("python3", "-B", str(LIBRARY_SESSIONAL_PAPERS_SCRIPT), "--output", str(candidate), timeout=600)
            stage = "verify"
            body = candidate.read_bytes()
            publication = library_sessional_paper_publication(body)
            receipt = replay_library_sessional_papers(candidate)
            if (receipt["collection"] != LIBRARY_SESSIONAL_PAPERS_ROOT
                    or receipt["manifestSha256"] != publication["manifestSha256"]
                    or receipt["sourcesVerified"] != publication["sourceReceipts"]):
                raise ValueError("Library sessional-paper replay differs from the acquired manifest")
            if previous:
                if library_sessional_paper_fingerprint(latest.read_bytes()) == library_sessional_paper_fingerprint(body):
                    return {**report, "complete": True, "status": "unchanged", "publication": previous}
                for field in ("papers", "originals", "sourceReceipts", "sourceObjects"):
                    if publication[field] < previous[field]:
                        raise ValueError(f"Library sessional-paper custody would regress {field}")
            stage = "archive"
            for source in (candidate.parent / "sources").rglob("*"):
                if not source.is_file():
                    continue
                destination = target / source.relative_to(candidate.parent)
                destination.parent.mkdir(parents=True, exist_ok=True)
                if destination.exists():
                    if destination.read_bytes() != source.read_bytes():
                        raise ValueError("Retained Library sessional-paper source differs from the candidate")
                else:
                    source.rename(destination)
            retained = (target / "sources" / "inventories" / LIBRARY_SESSIONAL_PAPERS_ROOT
                        / f"{publication['manifestSha256']}.json")
            if not retained.is_file() or retained.read_bytes() != body:
                raise ValueError("The retained Library sessional-paper inventory differs from the candidate")
            atomic_write(latest, body)
            return {**report, "complete": True, "status": "verified", "publication": publication}
    except Exception as error:
        return {**report, "complete": False, "status": "degraded", "reason": f"{stage}: {error}"[-2200:],
                "lastVerified": previous}


def house_speaker_rulings_publication(raw, citations):
    """Validate a retained House Speaker catalogue and its citation replay summary."""
    packet = json.loads(raw)
    if (packet.get("schemaVersion") != 1 or packet.get("session") != SESSION
            or packet.get("collection") != HOUSE_SPEAKER_RULINGS_ROOT
            or packet.get("coverage", {}).get("complete") is not True):
        raise ValueError("Invalid House Speaker rulings catalogue identity")
    editions = packet.get("editions")
    if not isinstance(editions, dict) or set(editions) != {"en", "fr"}:
        raise ValueError("House Speaker rulings catalogue lacks both official editions")
    counts = {}
    publications = set()
    for language, records in editions.items():
        if not isinstance(records, dict) or not records:
            raise ValueError(f"Empty {language} House Speaker rulings catalogue")
        counts[language] = len(records)
        for record in records.values():
            if (record.get("speechInterventionId") in (None, "")
                    or record.get("publisherPublicationId") in (None, "")
                    or not record.get("citationUrl")):
                raise ValueError("Incomplete House Speaker ruling citation")
            publications.add(record["publisherPublicationId"])
    if counts["en"] != counts["fr"] or packet["coverage"].get("rulingsByLanguage") != counts:
        raise ValueError("House Speaker rulings editions or coverage disagree")
    if isinstance(citations, dict) and isinstance(citations.get("citationReplay"), dict):
        citations = citations["citationReplay"]
    if not isinstance(citations, dict) or any(
            type(citations.get(field)) is not int or citations[field] < 0
            for field in ("citedEditions", "originalsVerified", "sittingsVerified")):
        raise ValueError("Invalid House Speaker citation replay summary")
    cited, originals, sittings = (citations[field] for field in
                                  ("citedEditions", "originalsVerified", "sittingsVerified"))
    if (cited != sum(counts.values()) or originals != len(publications) * len(counts)
            or not 0 < sittings <= originals // 2):
        raise ValueError("House Speaker citation replay does not cover the retained catalogue")
    first, last = packet["coverage"].get("firstRuling"), packet["coverage"].get("lastRuling")
    if (not isinstance(first, str) or not isinstance(last, str)
            or date.fromisoformat(first).isoformat() != first
            or date.fromisoformat(last).isoformat() != last or first > last):
        raise ValueError("Invalid House Speaker rulings coverage dates")
    return {
        "manifest": f"{HOUSE_SPEAKER_RULINGS_ROOT}/latest.json",
        "manifestSha256": sha256(raw).hexdigest(),
        "rulingsByLanguage": counts,
        "firstRuling": first,
        "lastRuling": last,
        "citedEditions": cited,
        "originalsVerified": originals,
        "sittingsVerified": sittings,
    }


def house_speaker_rulings_fingerprint(raw):
    """Compare catalogue content independently of the acquisition timestamp."""
    packet = json.loads(raw)
    packet.pop("observedAt", None)
    return json.dumps(packet, ensure_ascii=False, sort_keys=True).encode()


def replay_house_speaker_rulings(manifest, controls=None):
    """Replay the retained catalogue and every cited publisher original offline."""
    manifest = Path(manifest)
    if controls is None:
        controls = manifest.parent / "citation-controls" / "full-citation-coverage.json"
    collector = runpy.run_path(str(HOUSE_SPEAKER_RULINGS_SCRIPT))
    receipt = collector["replay_inventory"](manifest, collector["COLLECTION"],
                                            collector["collect"], collector["source_limit"])
    citations = collector["verify_citations"](manifest, Path(controls))
    return {**receipt, "citationReplay": citations}


def retained_house_speaker_rulings(target, controls):
    """Read the last verified publication, rebuilding its summary from retained bytes if needed."""
    latest = target / "latest.json"
    pointer = target / "publication.json"
    if not latest.is_file():
        return None
    raw = latest.read_bytes()
    packet = json.loads(raw)
    if "editions" not in packet:
        if (packet.get("manifest") == f"{HOUSE_SPEAKER_RULINGS_ROOT}/latest.json"
                and re.fullmatch(r"[a-f0-9]{64}", packet.get("manifestSha256", ""))):
            return packet
        raise ValueError("Invalid retained House Speaker rulings publication")
    if pointer.is_file():
        publication = json.loads(pointer.read_bytes())
        if publication.get("manifestSha256") == sha256(raw).hexdigest():
            return publication
    citations = replay_house_speaker_rulings(latest, controls)["citationReplay"]
    return house_speaker_rulings_publication(raw, citations)


def verify_house_speaker_rulings(archive):
    """Independently replay a restored House Speaker catalogue and citation controls."""
    target = archive / HOUSE_SPEAKER_RULINGS_ROOT
    latest = target / "latest.json"
    controls = target / "citation-controls" / "full-citation-coverage.json"
    raw = latest.read_bytes()
    receipt = replay_house_speaker_rulings(latest, controls)
    publication = house_speaker_rulings_publication(raw, receipt["citationReplay"])
    if (receipt["collection"] != HOUSE_SPEAKER_RULINGS_ROOT
            or receipt["manifestSha256"] != publication["manifestSha256"]):
        raise ValueError("House Speaker rulings replay differs from the retained catalogue")
    return {"scope": HOUSE_SPEAKER_RULINGS_SCOPE, "complete": True, "status": "verified",
            "publication": publication}


def house_speaker_rulings(archive):
    target = archive / HOUSE_SPEAKER_RULINGS_ROOT
    latest = target / "latest.json"
    controls = target / "citation-controls" / "full-citation-coverage.json"
    report = {"scope": HOUSE_SPEAKER_RULINGS_SCOPE}
    previous = None
    stage = "restore"
    try:
        if latest.exists() or (target / "publication.json").exists():
            previous = retained_house_speaker_rulings(target, controls)
        stage = "acquire"
        with TemporaryDirectory(prefix="parliament-house-speaker-rulings-", dir=archive.parent) as scratch:
            candidate = Path(scratch) / "latest.json"
            command("python3", "-B", str(HOUSE_SPEAKER_RULINGS_SCRIPT), "--output", str(candidate), timeout=180)
            stage = "verify"
            body = candidate.read_bytes()
            receipt = replay_house_speaker_rulings(candidate, controls)
            if (receipt["collection"] != HOUSE_SPEAKER_RULINGS_ROOT
                    or receipt["manifestSha256"] != sha256(body).hexdigest()):
                raise ValueError("House Speaker rulings replay differs from the acquired catalogue")
            publication = house_speaker_rulings_publication(body, receipt["citationReplay"])
            if previous:
                if (latest.is_file()
                        and house_speaker_rulings_fingerprint(body)
                        == house_speaker_rulings_fingerprint(latest.read_bytes())):
                    return {**report, "complete": True, "status": "unchanged", "publication": previous}
                for field in ("citedEditions", "originalsVerified", "sittingsVerified"):
                    if publication[field] < previous[field]:
                        raise ValueError(f"House Speaker citation coverage would regress {field}")
            stage = "archive"
            for source in (candidate.parent / "sources").rglob("*"):
                if not source.is_file():
                    continue
                destination = target / source.relative_to(candidate.parent)
                if destination.exists():
                    if destination.read_bytes() != source.read_bytes():
                        raise ValueError("Retained House Speaker source differs from the candidate")
                else:
                    atomic_write(destination, source.read_bytes())
            retained = target / "sources" / "inventories" / HOUSE_SPEAKER_RULINGS_ROOT \
                / f"{publication['manifestSha256']}.json"
            if not retained.is_file() or retained.read_bytes() != body:
                raise ValueError("The retained House Speaker inventory differs from the candidate")
            atomic_write(target / "publication.json", json.dumps(publication, sort_keys=True).encode())
            atomic_write(latest, body)
            return {**report, "complete": True, "status": "verified", "publication": publication}
    except Exception as error:
        return {**report, "complete": False, "status": "degraded", "reason": f"{stage}: {error}"[-2200:],
                "lastVerified": previous}


def senate_response_publication(raw):
    packet = json.loads(raw)
    if (packet["session"] != SESSION or packet["collection"] != "senate-written-question-responses"
            or packet["coverage"]["scope"] != "response tabling entries in archived Senate Journals"):
        raise ValueError("Invalid Senate response-tabling metadata inventory identity")
    source = packet["source"]
    if source["collection"] != "senate-journals" or not re.fullmatch(r"[a-f0-9]{64}", source["sha256"]):
        raise ValueError("Invalid Senate Journals source receipt for response-tabling metadata")
    if datetime.fromisoformat(source["observedAt"].replace("Z", "+00:00")).utcoffset() is None:
        raise ValueError("Senate Journals observation must include a timezone")

    records = packet["records"]
    if not isinstance(records, list):
        raise ValueError("Invalid Senate response-tabling records")
    coverage = packet["coverage"]
    response_editions = coverage["responseEditions"]
    if not isinstance(response_editions, dict) or set(response_editions) != {"en", "fr"}:
        raise ValueError("Invalid Senate response-edition coverage")
    question_numbers = set()
    paired_tablings = 0
    edition_counts = {language: 0 for language in ("en", "fr")}
    for record in records:
        number = record["questionNumber"]
        editions = record["editions"]
        if type(number) is not int or number <= 0 or not isinstance(editions, dict) or not editions:
            raise ValueError("Invalid Senate response-tabling record")
        if not set(editions).issubset(edition_counts):
            raise ValueError("Invalid language in Senate response-tabling record")
        question_numbers.add(number)
        paired_tablings += int(set(editions) == set(edition_counts))
        for language in editions:
            edition_counts[language] += 1

    record_count = len(records)
    question_count = coverage["questionNumbers"]
    paired_count = coverage["pairedTablings"]
    if (type(question_count) is not int or question_count != len(question_numbers)
            or type(paired_count) is not int or paired_count != paired_tablings
            or response_editions != edition_counts):
        raise ValueError("Senate response-tabling coverage differs from its records")
    if paired_count > record_count or any(type(count) is not int or count > record_count
                                          for count in response_editions.values()):
        raise ValueError("Senate response-tabling coverage exceeds its records")

    latest_dates = coverage["latestJournalDate"]
    if not isinstance(latest_dates, dict) or set(latest_dates) != {"en", "fr"}:
        raise ValueError("Invalid latest Senate Journal dates")
    for day in latest_dates.values():
        if day is not None and date.fromisoformat(day).isoformat() != day:
            raise ValueError("Invalid latest Senate Journal date")

    digest = sha256(raw).hexdigest()
    return {"manifest": f"{SENATE_RESPONSES_ROOT}/manifests/{digest}.json", "manifestSha256": digest,
            "records": record_count, "questionNumbers": question_count, "pairedTablings": paired_count,
            "responseEditions": response_editions, "source": source}


def senate_responses(archive):
    target = archive / SENATE_RESPONSES_ROOT
    latest = target / "latest.json"
    report = {"scope": SENATE_RESPONSES_SCOPE}
    previous = None
    previous_packet = None
    stage = "restore"
    try:
        if latest.exists():
            pointer = json.loads(latest.read_bytes())
            digest = pointer["manifestSha256"]
            if not re.fullmatch(r"[a-f0-9]{64}", digest):
                raise ValueError("Invalid Senate response-tabling manifest hash")
            retained = (target / "manifests" / f"{digest}.json").read_bytes()
            if senate_response_publication(retained) != pointer:
                raise ValueError("The last verified Senate response-tabling pointer differs from its manifest")
            previous = pointer
            previous_packet = json.loads(retained)

        stage = "derive"
        senate = archive / "senate-journals.json"
        with TemporaryDirectory(prefix="parliament-senate-responses-", dir=archive.parent) as scratch:
            candidate = Path(scratch) / "metadata.json"
            command("python3", "-B", str(SESSIONAL_PAPERS_SCRIPT), "--senate-responses", "--senate-journals",
                    str(senate), "--session", SESSION, "--output", str(candidate), timeout=120)
            stage = "verify"
            body = candidate.read_bytes()
            derive = runpy.run_path(str(SESSIONAL_PAPERS_SCRIPT))["senate_written_question_responses"]
            if json.loads(body) != derive(senate, expected_session=SESSION):
                raise ValueError("The Senate response-tabling manifest differs from a replay of its pinned Journals")
            publication = senate_response_publication(body)
            if publication == previous:
                return {**report, "complete": True, "status": "unchanged", "publication": previous}
            if previous:
                for field in ("records", "questionNumbers", "pairedTablings"):
                    if publication[field] < previous[field]:
                        raise ValueError(f"Senate response-tabling coverage would regress {field}")
                for language in ("en", "fr"):
                    if publication["responseEditions"][language] < previous["responseEditions"][language]:
                        raise ValueError(f"Senate response-tabling coverage would regress {language} editions")
                    current_day = json.loads(body)["coverage"]["latestJournalDate"][language]
                    previous_day = previous_packet["coverage"]["latestJournalDate"][language]
                    if previous_day and (not current_day or current_day < previous_day):
                        raise ValueError(f"Senate Journals would regress {language} response-tabling coverage date")

            stage = "archive"
            retained = archive / publication["manifest"]
            if not retained.exists():
                atomic_write(retained, body)
            if retained.read_bytes() != body:
                raise ValueError("The retained Senate response-tabling manifest differs from the replay")
            atomic_write(latest, json.dumps(publication, sort_keys=True).encode())
            return {**report, "complete": True, "status": "verified", "publication": publication}
    except Exception as error:
        return {**report, "complete": False, "status": "degraded", "reason": f"{stage}: {error}"[-2200:],
                "lastVerified": previous}


def refresh(request):
    storage = Archive("http://archive.parliament.internal/", WORKSPACE, PREFIX)
    storage.restore(request["inputState"])
    if not (WORKSPACE / "archive" / HOUSE_SPEAKER_RULINGS_LEDGER).is_file():
        storage.restore(HOUSE_SPEAKER_RULINGS_SEED, allowed=(HOUSE_SPEAKER_RULINGS_SEED_ROOT,))
    archive = WORKSPACE / "archive"
    acquire(archive)
    collections, verified_sources = verify_archive(archive)
    checked = check_serving(archive / DATABASE, WORKSPACE / "parliament-vitest.json")
    report = {"complete": True, "session": SESSION, "scheduledTime": request["scheduledTime"],
              "servingTestsPassed": checked, "verifiedCollections": len(collections),
              "sourceObjectsVerified": verified_sources, "collections": collections,
              "billDetails": bill_details(archive, request["scheduledTime"]), "sessionalPapers": sessional_papers(archive),
              "senateResponses": senate_responses(archive),
              "librarySessionalPapers": library_sessional_papers(archive),
              "houseSpeakerRulings": house_speaker_rulings(archive)}
    return {"state": storage.snapshot(), "report": storage.document("reports", report)}


def identity(request):
    return f"parliament-{request['scheduledTime']}", PREFIX


if __name__ == "__main__":
    serve(refresh, identity)
