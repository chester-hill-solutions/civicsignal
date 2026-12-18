"""Refresh current Gazette issues and annual coverage against one private snapshot."""
from contextlib import closing
import datetime as dt
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
from tempfile import NamedTemporaryFile, TemporaryDirectory
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "weekly-archive"))
from runtime import ROOT, Archive, canonical, command, run, serve  # noqa: E402
sys.path.insert(0, str(ROOT / "scripts"))
from lib.parliament_intake import atomic_write  # noqa: E402

REGISTRY = json.loads(Path(__file__).with_name("collections.json").read_text())
PHASES = {phase["id"]: phase for phase in REGISTRY["phases"]}
PREFIX = REGISTRY["prefix"]
WORKSPACE = Path("/gazette")
INTAKE = str(ROOT / PHASES["current"]["script"])
PART_THREE = str(ROOT / PHASES["partThree"]["script"])
PART_THREE_MANIFEST = PHASES["partThree"]["manifest"]
COMMENCEMENT_SCOPE = PHASES["commencementReferences"]["scope"]
COMMENCEMENT_CHECKPOINT = PHASES["commencementReferences"]["checkpoint"]
MAX_COMMENCEMENT_DOCUMENT_BYTES = 1024 * 1024
LIFECYCLE = PHASES["lifecycle"]["root"]
LIFECYCLE_SCRIPT = str(ROOT / PHASES["lifecycle"]["script"])
LIFECYCLE_COLLECTOR = str(ROOT / PHASES["lifecycle"]["collector"])
LIFECYCLE_COLLECTION = PHASES["lifecycle"]["collection"]
LIFECYCLE_LOOKBACK_DAYS = PHASES["lifecycle"]["lookbackDays"]
LIFECYCLE_MAX_ISSUES = PHASES["lifecycle"]["maxIssues"]
MAX_LIFECYCLE_REPORT_BYTES = 12 * 1024 * 1024
QUALIFICATION_SCOPE = {
    "type": "qualification", "sourceId": "gazette-part-ii", "jobId": "gazette.refresh",
    "partition": "regular", "language": "en",
}
QUALIFICATION_ID_PATTERN = re.compile(
    r"^gazette:pii:en:[0-9]{4}-[0-9]{2}-[0-9]{2}:v[1-9][0-9]*:n[1-9][0-9]*:[a-z0-9][a-z0-9-]*$")


def qualification_unavailable(reason):
    return {"schemaVersion": 1, "kind": "native-issue-observation", "complete": False,
            "scope": QUALIFICATION_SCOPE, "reason": str(reason)[-1000:]}


def qualification_observation(storage, database, report, request):
    """Pin the exact English Part II regular issue and its observed IDs to this occurrence."""
    try:
        current = report.get("current")
        if not isinstance(current, dict) or current.get("complete") is not True:
            return qualification_unavailable("current phase incomplete or unavailable.")
        editions = current.get("editions")
        if not isinstance(editions, list):
            return qualification_unavailable("current phase did not retain its edition window.")
        candidates = [item for item in editions if isinstance(item, dict)
                      and item.get("part") == "II" and item.get("language") == "en"]
        if len(candidates) != 1:
            return qualification_unavailable("expected exactly one English Part II current edition.")
        receipt = candidates[0]
        try:
            issue_date = str(receipt["issueDate"])
            volume = int(receipt["volume"])
            issue_number = int(receipt["issueNumber"])
            receipt_count = receipt["recordCount"]
        except (KeyError, TypeError, ValueError) as error:
            return qualification_unavailable(f"invalid current edition window: {error}")
        if (not isinstance(receipt_count, int) or receipt_count < 0
                or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", issue_date)
                or volume <= 0 or issue_number <= 0):
            return qualification_unavailable("invalid current edition window values.")
        scheduled = request.get("scheduledTime")
        instance_id = f"gazette-{scheduled}"
        if type(scheduled) is not int or scheduled <= 0 or request.get("instanceId") != instance_id:
            return qualification_unavailable("occurrence identity does not match the container request.")
        with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
            if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
                return qualification_unavailable("snapshot failed SQLite verification.")
            row = db.execute("""SELECT part, language, issue_date, volume, issue_number, record_count,
                  content_sha256, parser_version, imported_at FROM gazette_editions
                  WHERE part = 'II' AND language = 'en' AND issue_date = ? AND volume = ? AND issue_number = ?""",
                (issue_date, volume, issue_number)).fetchone()
            if row is None:
                return qualification_unavailable("exact Part II English edition row is missing from the snapshot.")
            observed_ids = [value[0] for value in db.execute(
                """SELECT id FROM gazette_instruments
                   WHERE part = 'II' AND language = 'en' AND issue_date = ? AND volume = ? AND issue_number = ?
                   ORDER BY id""", (issue_date, volume, issue_number))]
        part, language, stored_date, stored_volume, stored_number, record_count, content_sha256, parser_version, imported_at = row
        if (part, language, stored_date, stored_volume, stored_number) != ("II", "en", issue_date, volume, issue_number):
            return qualification_unavailable("snapshot edition row does not match the requested issue window.")
        if (not isinstance(record_count, int) or record_count != len(observed_ids)
                or record_count != receipt_count or len(set(observed_ids)) != len(observed_ids)):
            return qualification_unavailable("snapshot edition count does not reconcile with observed IDs.")
        prefix = f"gazette:pii:en:{issue_date}:v{volume}:n{issue_number}:"
        if (not isinstance(content_sha256, str) or not re.fullmatch(r"[a-f0-9]{64}", content_sha256)
                or not isinstance(parser_version, str) or not parser_version
                or not isinstance(imported_at, str) or not imported_at
                or any(not isinstance(value, str) or value != value.lower()
                       or not value.startswith(prefix) or not QUALIFICATION_ID_PATTERN.fullmatch(value)
                       for value in observed_ids)):
            return qualification_unavailable("snapshot edition row or observed IDs failed identity validation.")
        window = {"volume": volume, "issueNumber": issue_number, "issueDate": issue_date}
        edition = {"part": "II", "language": "en", "issueDate": issue_date, "volume": volume,
                   "issueNumber": issue_number, "recordCount": record_count,
                   "contentSha256": content_sha256, "parserVersion": parser_version, "importedAt": imported_at}
        observed = {
            "version": 1, "scope": QUALIFICATION_SCOPE, "window": window,
            "basis": "native-occurrence", "kind": "observed-id-export",
            "artifactId": f"gazette-part-ii-en-observed-{scheduled}", "runId": instance_id,
            "edition": edition, "recordIds": observed_ids,
        }
        reference = storage.document("reports", observed)
        if (not isinstance(reference, dict) or set(reference) != {"key", "sha256", "bytes"}
                or not isinstance(reference.get("sha256"), str)
                or reference.get("key") != f"{PREFIX}/reports/{reference['sha256']}.json"
                or type(reference.get("bytes")) is not int or reference["bytes"] <= 0):
            return qualification_unavailable("observed export reference is not a content-addressed report document.")
        return {"schemaVersion": 1, "kind": "native-issue-observation", "complete": True,
                "scope": QUALIFICATION_SCOPE, "window": window, "basis": "native-occurrence",
                "runId": instance_id, "observedExport": reference, "edition": edition}
    except Exception as error:
        return qualification_unavailable(f"qualification observation failed: {error}")


def store_status(database):
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
            raise ValueError("The Gazette store failed SQLite verification.")
        regular = dict(db.execute("SELECT part, count(*) FROM gazette_editions GROUP BY part"))
        extras = dict(db.execute("SELECT part, count(*) FROM gazette_extra_editions GROUP BY part"))
        journal = db.execute("SELECT journal_id FROM source_feed_identity").fetchone()
        feed = {lang: {"count": count, "highWater": high} for lang, count, high in db.execute(
            "SELECT language, count(*), max(seq) FROM source_feed_events WHERE source='gazette' GROUP BY language")}
    if not journal or set(feed) != {"en", "fr"}:
        raise ValueError("The Gazette change journal is incomplete.")
    return {"journal": journal[0], "regularLanguageEditions": regular, "extraLanguageEditions": extras, "feed": feed}


def check_serving(database, receipt, name, expected, env_var, pattern):
    result_path = WORKSPACE / f"{name}-vitest.json"
    command("bun", "run", "test", "test/endpoints.test.ts", "-t", pattern,
            "--reporter=json", f"--outputFile={result_path}",
            env={**os.environ, "CIVICSIGNAL_GAZETTE_SQLITE": str(database), env_var: str(receipt)}, timeout=180)
    result = json.loads(result_path.read_bytes())
    if result["numPassedTests"] != expected or result["numFailedTests"] != 0:
        raise ValueError(f"The Gazette {name} serving verification did not pass every selected test.")
    return expected


def current(archive, database, cutoff):
    result = json.loads(command("bun", INTAKE, "sync-current", str(database), cutoff, cwd=archive))
    receipt = Path(result["receiptPath"])
    checked = check_serving(database, receipt, "current", 1, "CIVICSIGNAL_GAZETTE_RECEIPT",
                            "reads the current bilingual records through the acquired Gazette database")
    return {"complete": result["complete"], "servingTestsPassed": checked,
            "receipt": str(receipt.relative_to(archive)), "editions": result["editions"]}


def annual(archive, database, cutoff):
    completed = run("bun", INTAKE, "sync-year-catchup", str(database), cutoff[:4], cutoff, cwd=archive, accepted=(0, 1))
    if not completed.stdout.strip() and completed.returncode:
        raise ValueError(completed.stderr.strip()[-2200:])
    result = json.loads(completed.stdout)
    receipt = Path(result["receiptPath"])
    counts = result["counts"]
    checked = 0
    if result["complete"] or counts["archiveVerifiedPairs"] + counts["newlyVerifiedIssues"]:
        checked = check_serving(database, receipt, "annual", 2, "CIVICSIGNAL_GAZETTE_CATCHUP_RECEIPT",
                                "serves a cited record from each verified annual Gazette edition|"
                                "serves separately numbered bilingual extras through search and exact lookup")
    return {"complete": completed.returncode == 0 and result["complete"], "servingTestsPassed": checked,
            "receipt": str(receipt.relative_to(archive)), "counts": counts}


def lifecycle_phase(archive, storage, cutoff):
    """Advance the incremental Part II lifecycle archive and verify its newest issue."""
    root = archive / LIFECYCLE
    checkpoint = root / "checkpoint.json"
    previous = None
    stage = "restore"
    try:
        if checkpoint.exists() or checkpoint.is_symlink():
            if (not checkpoint.is_file() or checkpoint.is_symlink()
                    or not 0 < checkpoint.stat().st_size <= MAX_COMMENCEMENT_DOCUMENT_BYTES):
                raise ValueError("The retained lifecycle checkpoint is not a valid regular file.")
            previous = json.loads(checkpoint.read_bytes())
            if (previous.get("schemaVersion") != 1 or previous.get("collection") != LIFECYCLE_COLLECTION
                    or not isinstance(previous.get("lastVerifiedIssue"), str)
                    or not isinstance(previous.get("issuesVerified"), int) or previous["issuesVerified"] < 1):
                raise ValueError("The retained lifecycle checkpoint is not the expected schema.")
        stage = "acquire"
        since = previous["lastVerifiedIssue"] if previous else (
            dt.date.fromisoformat(cutoff) - dt.timedelta(days=LIFECYCLE_LOOKBACK_DAYS)).isoformat()
        command("python3", "-B", LIFECYCLE_SCRIPT, "--root", str(root), "--since", since,
                "--through", cutoff, "--max-issues", str(LIFECYCLE_MAX_ISSUES), timeout=900)
        stage = "verify"
        report_path = root / "report.json"
        if (not report_path.is_file() or report_path.is_symlink()
                or not 0 < report_path.stat().st_size <= MAX_LIFECYCLE_REPORT_BYTES):
            raise ValueError("The lifecycle report is missing or exceeds its bound.")
        report = json.loads(report_path.read_bytes())
        if report.get("schemaVersion") != 1 or report.get("collection") != LIFECYCLE_COLLECTION:
            raise ValueError("The lifecycle report is not the expected schema.")
        publication = report["checkpoint"]
        latest = root / publication["lastVerifiedIssue"] / "latest.json"
        verified = json.loads(command("python3", "-B", LIFECYCLE_COLLECTOR, "--verify-archive",
                                      str(latest), timeout=120))
        if (verified.get("collection") != "gazette-regulatory-lifecycle"
                or verified.get("manifestSha256") != publication["lastVerifiedManifestSha256"]
                or sha256(latest.read_bytes()).hexdigest() != publication["lastVerifiedManifestSha256"]):
            raise ValueError("The lifecycle report checkpoint differs from its verified issue manifest.")
        advanced = previous is None or previous["lastVerifiedIssue"] != publication["lastVerifiedIssue"]
        # Publish the read model as its own immutable R2 document; the run report
        # keeps the ref so a reader never parses the whole records list twice.
        return {"complete": True, "status": "verified" if advanced else "unchanged",
                "report": storage.document("reports", report),
                "window": report["window"],
                "checkpoint": publication,
                "coverage": report["coverage"]}
    except Exception as error:
        return {"complete": False, "status": "degraded", "reason": f"{stage}: {error}"[-2200:],
                "lastVerified": previous}


def part_three_publication(manifest):
    if not manifest.is_file() or manifest.is_symlink():
        raise ValueError("The Part III manifest is missing or is not a regular file.")
    verified = json.loads(command("python3", "-B", PART_THREE, "--verify-archive", str(manifest), timeout=60))
    data = manifest.read_bytes()
    return {"manifest": PART_THREE_MANIFEST, "manifestSha256": sha256(data).hexdigest(),
            "records": json.loads(data)["records"], **verified}


def part_three(archive, cutoff):
    target = archive / PART_THREE_MANIFEST
    previous = None
    stage = "restore"
    try:
        if target.exists():
            previous = part_three_publication(target)
        stage = "acquire"
        with TemporaryDirectory(prefix="gazette-part-three-", dir=archive.parent) as scratch:
            staging = Path(scratch)
            candidate = staging / "candidate" / target.name
            command("python3", "-B", PART_THREE, "--output", str(candidate), timeout=210)
            stage = "verify"
            verified = part_three_publication(candidate)
            issue = verified["issue"]
            if issue["publicationDate"] > cutoff:
                raise ValueError(f"Part III issue publication {issue['publicationDate']} follows the cutoff {cutoff}.")
            if previous:
                prior = previous["issue"]
                if ((issue["volume"], issue["number"]) < (prior["volume"], prior["number"])
                        or issue["publicationDate"] < prior["publicationDate"]):
                    raise ValueError("The publisher returned an older Part III issue.")
                old_packet, new_packet = (json.loads(path.read_bytes()) for path in (target, candidate))
                old_packet.pop("observedAt")
                new_packet.pop("observedAt")
                if old_packet == new_packet:
                    return {"complete": True, "status": "unchanged", "publication": previous}
            stage = "archive"
            # Source files are content-addressed. Publish the manifest only after the
            # retained archive can replay it, leaving the previous manifest intact on failure.
            for source in (candidate.parent / "sources").rglob("*"):
                if not source.is_file():
                    continue
                destination = target.parent / source.relative_to(candidate.parent)
                destination.parent.mkdir(parents=True, exist_ok=True)
                if not destination.exists():
                    source.rename(destination)
            pending = target.with_name(f".{verified['manifestSha256']}.json")
            candidate.replace(pending)
            try:
                if part_three_publication(pending) != verified:
                    raise ValueError("The promoted Part III archive differs from the verified candidate.")
                pending.replace(target)
            finally:
                pending.unlink(missing_ok=True)
            return {"complete": True, "status": "verified", "publication": verified}
    except Exception as error:
        return {"complete": False, "status": "degraded", "reason": f"{stage}: {error}"[-2200:],
                "lastVerified": previous}


def verified_commencement(source_root, manifest_hash):
    if not re.fullmatch(r"[a-f0-9]{64}", manifest_hash):
        raise ValueError("Invalid Part III source manifest hash.")
    manifest = source_root / "sources" / "inventories" / "gazette-part-three" / f"{manifest_hash}.json"
    if (not manifest.is_file() or manifest.is_symlink()
            or not 0 < manifest.stat().st_size <= MAX_COMMENCEMENT_DOCUMENT_BYTES):
        raise ValueError("The archived Part III source manifest is missing or invalid.")
    contents = manifest.read_bytes()
    if sha256(contents).hexdigest() != manifest_hash:
        raise ValueError("The archived Part III source manifest hash differs.")
    # The verifier expects the selected manifest alongside the content-addressed sources.
    with NamedTemporaryFile(dir=source_root, prefix=".commencement-source-", suffix=".json") as replay:
        replay.write(contents)
        replay.flush()
        verified = json.loads(command("python3", "-B", PART_THREE, "--verify-archive", replay.name,
                                      "--commencement-references", timeout=120))
    return {"schemaVersion": 1, "scope": COMMENCEMENT_SCOPE, "sourceManifestSha256": manifest_hash,
            "issue": verified["issue"], **verified["commencementReferences"]}


def commencement_publication(checkpoint, expected):
    contents = checkpoint.read_bytes()
    if len(contents) > MAX_COMMENCEMENT_DOCUMENT_BYTES or contents != canonical(expected):
        raise ValueError("The commencement checkpoint differs from its verified Part III source.")
    return {"checkpoint": COMMENCEMENT_CHECKPOINT, "checkpointSha256": sha256(contents).hexdigest(),
            **{key: expected[key] for key in ("sourceManifestSha256", "issue", "referenceCount", "occurrencesPerLanguage")}}


def commencement(archive, part_three_outcome):
    target = archive / COMMENCEMENT_CHECKPOINT
    previous = None
    stage = "restore"
    try:
        if target.exists() or target.is_symlink():
            if (not target.is_file() or target.is_symlink()
                    or not 0 < target.stat().st_size <= MAX_COMMENCEMENT_DOCUMENT_BYTES):
                raise ValueError("The retained commencement checkpoint is not a valid regular file.")
            retained = json.loads(target.read_bytes())
            expected = verified_commencement(target.parent, retained["sourceManifestSha256"])
            previous = commencement_publication(target, expected)
        stage = "verify"
        source = part_three_outcome.get("publication" if part_three_outcome["complete"] else "lastVerified")
        if source is None:
            raise ValueError("No verified Part III publication is available.")
        manifest_hash = source["manifestSha256"]
        issue = source["issue"]
        if previous:
            prior = previous["issue"]
            if ((issue["volume"], issue["number"]) < (prior["volume"], prior["number"])
                    or issue["publicationDate"] < prior["publicationDate"]):
                raise ValueError("The Part III source is older than the retained commencement checkpoint.")
            if previous["sourceManifestSha256"] == manifest_hash:
                if issue != prior:
                    raise ValueError("The Part III issue differs from the retained commencement source.")
                return {"complete": True, "scope": COMMENCEMENT_SCOPE, "status": "unchanged", "publication": previous}
        verified = verified_commencement(target.parent, manifest_hash)
        if verified["issue"] != issue:
            raise ValueError("The Part III issue differs from the verified commencement source.")
        stage = "archive"
        with TemporaryDirectory(dir=target.parent, prefix=".commencement-checkpoint-") as scratch:
            pending = Path(scratch) / target.name
            atomic_write(pending, canonical(verified))
            publication = commencement_publication(pending, verified)
            pending.replace(target)
        return {"complete": True, "scope": COMMENCEMENT_SCOPE, "status": "verified", "publication": publication}
    except Exception as error:
        return {"complete": False, "scope": COMMENCEMENT_SCOPE, "status": "degraded",
                "reason": f"{stage}: {error}"[-2200:], "lastVerified": previous}


def refresh(request):
    storage = Archive("http://archive.gazette.internal/", WORKSPACE, PREFIX)
    storage.restore(request["inputState"])
    archive = WORKSPACE / "archive"
    database = archive / "gazette-preview.sqlite"
    cutoff = dt.datetime.fromtimestamp(request["scheduledTime"] / 1000, ZoneInfo("America/Toronto")).date().isoformat()
    before = store_status(database)
    report = {"cutoff": cutoff, "before": before}
    for phase in (current, annual):
        try:
            report[phase.__name__] = phase(archive, database, cutoff)
        except Exception as error:
            report[phase.__name__] = {"complete": False, "reason": str(error)[-2200:]}
    report["lifecycle"] = lifecycle_phase(archive, storage, cutoff)
    report["partThree"] = part_three(archive, cutoff)
    report["commencementReferences"] = commencement(archive, report["partThree"])
    report["after"] = after = store_status(database)
    if before["journal"] != after["journal"] or any(
            after["feed"][lang][field] < before["feed"][lang][field]
            for lang in ("en", "fr") for field in ("count", "highWater")):
        raise ValueError("The Gazette refresh regressed the change journal.")
    report["qualification"] = qualification_observation(storage, database, report, request)
    reference = storage.document("reports", report)
    incomplete = [name for name in ("current", "annual") if not report[name]["complete"]]
    if incomplete:
        return {"status": "failed", "report": reference, "reason": "Incomplete Gazette phase: " + ", ".join(incomplete)}
    return {"state": storage.snapshot(), "report": reference}


def identity(request):
    return f"gazette-{request['scheduledTime']}", PREFIX


if __name__ == "__main__":
    serve(refresh, identity)
