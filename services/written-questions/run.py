"""Refresh a private snapshot of the House written-question archive on Linux."""
import argparse
from contextlib import closing
from hashlib import file_digest
import importlib.util
import json
import os
from pathlib import Path
import shutil
import sqlite3
import sys
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "weekly-archive"))
from runtime import ROOT, Archive, command, serve  # noqa: E402

PREFIX = "weekly/written-questions"
WORKSPACE = Path("/written-questions")
CORPUS_PATH = Path("data/corpus/written-questions")
D1_PATH = Path("v3/d1/miniflare-D1DatabaseObject")
SERVING_NAME = "serving.sqlite"
SCRATCH_NAME = "scratch"
GIB = 1024**3


def read_json(path):
    return json.loads(path.read_bytes())


def check_ledgers(serving):
    migrations = {
        "d1_migrations": ROOT / "migrations",
        "wq_preview_migrations": ROOT / "preview/written-questions/migrations",
    }
    with closing(sqlite3.connect(serving.resolve(strict=True).as_uri() + "?mode=ro", uri=True)) as db:
        for table, directory in migrations.items():
            expected = {file.name for file in directory.glob("*.sql")}
            installed = {row[0] for row in db.execute(f"SELECT name FROM {table}")}
            if not expected or expected - installed:
                raise ValueError(f"Written-question SQLite needs the migration ledger {table}: {sorted(expected - installed)}")


def archive_coverage(path):
    receipt = read_json(path)
    totals = receipt["catalogue"]
    verified = receipt["objectVerification"]
    if (totals["complete"] is not True or not totals["officialReported"]
            or totals["enumeratedEn"] != totals["officialReported"]
            or totals["enumeratedFr"] != totals["officialReported"]
            or not verified["referenced"] or verified["invalid"]):
        raise ValueError("Written-question archive lacks verified bilingual coverage or source objects.")
    return receipt


def acceptance_failure(result):
    """The failed assertion or suite error text, so the receipt names what broke."""
    messages = []
    for suite in result.get("testResults", []):
        assertions = suite.get("assertionResults", [])
        for assertion in assertions:
            if assertion.get("status") == "failed":
                messages.extend(assertion.get("failureMessages") or [assertion.get("title", "failed")])
        if not assertions:
            messages.append(suite.get("message") or suite.get("name") or "suite failed before its tests ran")
    detail = " | ".join(message.strip() for message in messages)
    counts = (f"total={result.get('numTotalTests')} passed={result.get('numPassedTests')} "
              f"failed={result.get('numFailedTests')} pending={result.get('numPendingTests')}")
    return (detail or counts)[-1500:]


def acceptance(serving, coverage, result_path, report=None):
    result_path.unlink(missing_ok=True)
    error = None
    try:
        command("bun", "run", "test", "test/endpoints.test.ts", "-t",
                "reads the materialized House session through authenticated HTTP",
                "--reporter=json", f"--outputFile={result_path}",
                env={**os.environ, "CIVICSIGNAL_WRITTEN_QUESTIONS_D1": str(serving),
                     "CIVICSIGNAL_WRITTEN_QUESTIONS_COVERAGE": str(coverage)}, timeout=180)
    except RuntimeError as exc:
        error = exc
    detail = ""
    if result_path.exists():
        result = read_json(result_path)
        if report is not None:
            report["servingResult"] = {"passed": result.get("numPassedTests"), "failed": result.get("numFailedTests")}
        if result.get("numPassedTests") == 1 and result.get("numFailedTests") == 0:
            return 1
        detail = acceptance_failure(result)
    raise ValueError("The authenticated written-question serving check did not pass: " + (detail or str(error)))


def materialization_requirement(serving):
    """Space the staged materialization needs: it writes a full second copy of
    the serving tables (wq_stage_*) inside the same SQLite file before the
    swap, so the peak is twice the serving size, with a 4 GiB floor."""
    size = serving.stat().st_size
    return max(4 * GIB, 2 * size), size


def materialize(archive, corpus, state, serving, report):
    """Run the staged materialization with a bounded SQLite scratch directory.
    The scratch is removed on success and on failure; the error carries the
    actual free and needed bytes."""
    free = shutil.disk_usage(archive).free
    needed, size = materialization_requirement(serving)
    report["freeBeforeMaterialization"] = free
    report["materializationSpace"] = {"free": free, "needed": needed, "servingBytes": size}
    if free < needed:
        raise ValueError(
            f"Written-question materialization needs {needed} bytes free "
            f"(max(4 GiB, 2 x serving {size})), only {free} available, short by {needed - free}.")
    scratch = WORKSPACE / SCRATCH_NAME
    scratch.mkdir(parents=True, exist_ok=True)
    try:
        return json.loads(command(
            "bun", str(ROOT / "scripts/materialize-written-questions.ts"), str(corpus / "questions.sqlite"),
            str(state), cwd=archive, timeout=2700, env={**os.environ, "SQLITE_TMPDIR": str(scratch)}))
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


def verify_archive(archive):
    """Independently reconcile restored originals, coverage and authenticated serving."""
    corpus = archive / CORPUS_PATH
    coverage = corpus / "coverage.json"
    stored = archive_coverage(coverage)
    catalogue = read_json(corpus / "catalogue.json")
    source = corpus / "questions.sqlite"
    serving = archive / "d1" / D1_PATH / SERVING_NAME
    intake_path = ROOT / "scripts/written-questions.py"
    sys.path.insert(0, str(intake_path.parent))
    try:
        spec = importlib.util.spec_from_file_location("written_questions_intake", intake_path)
        intake = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(intake)
    finally:
        sys.path.pop(0)

    with closing(sqlite3.connect(source.resolve(strict=True).as_uri() + "?mode=ro", uri=True)) as db:
        if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
            raise ValueError("The restored written-question acquisition database failed integrity verification.")
        db.row_factory = sqlite3.Row
        verified = intake.inventory(db, corpus, catalogue, verify=True)
    if any(stored.get(key) != value for key, value in verified.items() if key != "observedAt"):
        raise ValueError("The restored written-question originals or inventory differ from the acquisition receipt.")

    check_ledgers(serving)
    with source.open("rb") as stream:
        checksum = file_digest(stream, "sha256").hexdigest()
    with closing(sqlite3.connect(serving.resolve(strict=True).as_uri() + "?mode=ro", uri=True)) as db:
        if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
            raise ValueError("The restored written-question serving database failed integrity verification.")
        state = db.execute("SELECT source_sha256 FROM wq_materialization_state WHERE singleton=1").fetchone()
    if state != (checksum,):
        raise ValueError("The restored serving database names a different written-question acquisition.")

    with TemporaryDirectory(prefix="civicsignal-written-questions-acceptance-") as destination:
        passed = acceptance(serving, coverage, Path(destination) / "written-questions-vitest.json")
    return {"sourceSha256": checksum, "sourceCutoff": verified["sourceCutoff"], "catalogue": verified["catalogue"],
            "objectVerification": verified["objectVerification"], "responseCoverage": verified["responseCoverage"],
            "documents": verified["documents"], "gaps": verified["gaps"], "servingTestsPassed": passed}


def refresh(request):
    storage = Archive("http://archive.written-questions.internal/", WORKSPACE, PREFIX)
    archive = WORKSPACE / "archive"
    corpus = archive / CORPUS_PATH
    coverage = corpus / "coverage.json"
    state = archive / "d1"
    serving = state / D1_PATH / SERVING_NAME
    report = {"scheduledTime": request["scheduledTime"]}
    phase = "restore"
    try:
        WORKSPACE.mkdir(exist_ok=True)
        if archive.exists():
            # A restarted container may retain its disposable copy. Restore from the pinned R2 archive.
            shutil.rmtree(archive)
        report["freeBeforeRestore"] = shutil.disk_usage(WORKSPACE).free
        if report["freeBeforeRestore"] < 15 * GIB:
            raise ValueError("Written-question restore requires at least 15 GiB of free workspace.")
        storage.restore(request["inputState"])
        # The restored serving database is one migration generation behind
        # whenever the shared D1 ledger gains a migration: the materializer
        # applies the pending ledger before staging (applyLocalMigrations), so
        # checking for every repo migration here would fail every restore. The
        # completed archive is still checked by verify_archive.
        previous = archive_coverage(coverage)
        phase = "catalogue"
        command("python3", "-B", str(ROOT / "scripts/lib/wq_catalog.py"), "--output",
                str(corpus / "catalogue.json"), "--recheck-details", cwd=archive, timeout=2700)
        catalogue = read_json(corpus / "catalogue.json")
        report["catalogue"] = {**catalogue["totals"], "observedAt": catalogue["observedAt"]}
        if report["catalogue"]["observedAt"] <= previous["sourceCutoff"]:
            raise ValueError("The written-question catalogue did not advance its source cutoff.")
        phase = "acquisition"
        command("python3", "-B", str(ROOT / "scripts/written-questions.py"), "--root", str(corpus),
                "--recheck", "--verify-objects", cwd=archive, timeout=7200)
        report["acquisition"] = acquired = archive_coverage(coverage)
        if (acquired["sourceCutoff"] != catalogue["observedAt"]
                or acquired["editionsChecked"] != 2 * acquired["catalogue"]["officialReported"]
                or acquired["journalEvents"] < previous["journalEvents"]):
            raise ValueError("The written-question acquisition did not fully check the current catalogue.")
        previous_gaps = {(gap["number"], gap["language"]) for gap in previous["gaps"]}
        new_gaps = [gap for gap in acquired["gaps"] if (gap["number"], gap["language"]) not in previous_gaps]
        if new_gaps:
            report["newGaps"] = new_gaps
            raise ValueError(f"The official sources introduced {len(new_gaps)} new written-question acquisition gaps.")
        phase = "materialization"
        report["materialization"] = materialized = materialize(archive, corpus, state, serving, report)
        if (materialized["materialized"] is not True or materialized["sourceEquivalent"] is not True
                or materialized["questions"] != 2 * acquired["catalogue"]["officialReported"]):
            raise ValueError("The written-question preview differs from the acquired archive.")
        phase = "serving"
        report["servingTestsPassed"] = acceptance(serving, coverage, WORKSPACE / "written-questions-vitest.json", report)
        phase = "archive"
        result = storage.snapshot()
        report["complete"] = True
    except Exception as error:
        reason = f"{phase}: {error}"[-2600:]
        report.update({"complete": False, "failedPhase": phase, "reason": reason})
        document = storage.document("reports", report)
        # The archive is a disposable restore copy: drop it on failure so a
        # retained container does not carry it into the next attempt.
        shutil.rmtree(archive, ignore_errors=True)
        return {"status": "failed", "reason": reason, "report": document}
    return {"state": result, "report": storage.document("reports", report)}


def identity(request):
    return f"written-questions-{request['scheduledTime']}", PREFIX


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    if args.verify_archive is not None:
        print(json.dumps(verify_archive(args.verify_archive), ensure_ascii=False))
    else:
        serve(refresh, identity)
