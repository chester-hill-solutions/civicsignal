"""Rebuild and verify a private committee preview from retained official originals."""
from contextlib import closing
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import sys
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "weekly-archive"))
from runtime import ROOT, Archive, capture, command, serve  # noqa: E402
sys.path.insert(0, str(ROOT / "scripts"))
from lib.committee_files import read_object  # noqa: E402

PREFIX = "weekly/committee-replay"
NOTICES_PREFIX = "weekly/committee-replay-notices"
GATEWAY = "http://archive.committee-replay.internal/"
WORKSPACE = Path("/committee-replay")
SOURCE_DIR = Path("archive/committees")
RESULT_DIR = Path("result/archive")
D1_PATH = Path("v3/d1/miniflare-D1DatabaseObject/serving.sqlite")
SESSION = "45-1"
GIB = 1024**3
MAX_INPUT_BYTES = 10 * GIB
MAX_INPUT_FILES = 80_000
MIGRATION = ROOT / "preview/committees/migrations/0001_committee_preview.sql"


def check_input(corpus):
    size = count = 0
    for path in corpus.rglob("*"):
        if path.is_symlink():
            raise ValueError("The committee replay archive must not contain symbolic links.")
        if path.is_file():
            size += path.stat().st_size
            count += 1
            if size > MAX_INPUT_BYTES or count > MAX_INPUT_FILES:
                raise ValueError("The committee replay archive exceeds its file or byte limit.")
    return {"files": count, "bytes": size}


def corpus_status(corpus):
    archive = json.loads((corpus / "catalogue.json").read_bytes())
    if archive.get("completed") is not True or archive["session"] != SESSION:
        raise ValueError("The committee replay requires a completed session 45-1 catalogue.")
    if not (corpus / "publication-parts.json").is_file():
        raise ValueError("The committee replay requires the retained publication parts.")
    source = (corpus / "committee.sqlite").resolve(strict=True)
    with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as db:
        snapshot = db.execute("SELECT cutoff FROM cc_snapshot WHERE session=?", (SESSION,)).fetchone()
        languages = dict(db.execute("SELECT language,count(*) FROM cc_records WHERE session=? GROUP BY language", (SESSION,)))
        tables = {table: db.execute(f"SELECT count(*) FROM {table} WHERE session=?", (SESSION,)).fetchone()[0]
                  for table in ("cc_links", "cc_passages", "cc_changes", "cc_link_changes")}
    if snapshot != (archive["observedAt"],) or set(languages) != {"en", "fr"} or not all(tables.values()):
        raise ValueError("The retained committee SQLite source and catalogue disagree or have incomplete coverage.")
    return {"session": SESSION, "cutoff": snapshot[0], "recordsByLanguage": languages, **tables}


def verify_originals(corpus):
    receipt = command("python3", "-B", str(ROOT / "scripts/committee-download.py"), "--root", str(corpus),
                      "--verify-only", timeout=3600).strip()
    label = "Verified original objects: "
    if not receipt.startswith(label) or not receipt[len(label):].isdigit() or int(receipt[len(label):]) <= 0:
        raise ValueError("The original committee archive did not return a positive verification count.")
    return int(receipt[len(label):])


def pin_publication_parts(corpus, cutoff):
    parts = json.loads((corpus / "publication-parts.json").read_bytes())
    if parts["session"] != SESSION or parts["cutoff"] != cutoff or not parts["sourceDigests"]:
        raise ValueError("The retained publication-parts edition does not match the committee catalogue.")
    restored = []
    with closing(sqlite3.connect(corpus / "downloads.sqlite")) as db, db:
        for url, archived in sorted(parts["sourceDigests"].items()):
            row = db.execute("SELECT digest,media FROM files WHERE url=?", (url,)).fetchone()
            if not row or not re.fullmatch("[0-9a-f]{64}", archived):
                raise ValueError(f"The historical committee page is absent from the download index: {url}")
            current, media = row
            if current == archived:
                continue
            if not media or "html" not in media:
                raise ValueError(f"The archived committee page has no HTML download index entry: {url}")
            # The saved publication parts pin the exact older original. Do not attach the newer fetch metadata to it.
            body = read_object(corpus, archived)
            db.execute("UPDATE files SET digest=?,size=?,error=NULL,checked=NULL,final_url=NULL WHERE url=?",
                       (archived, len(body), url))
            restored.append({"url": url, "archivedSha256": archived, "downloadIndexSha256": current})
    return {"pages": len(parts["sourceDigests"]), "restored": restored}


def new_local_candidate(path):
    path.parent.mkdir(parents=True)
    with closing(sqlite3.connect(path)) as db:
        db.executescript(MIGRATION.read_text())
        with db:
            db.execute("CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE)")
            db.execute("INSERT INTO d1_migrations(name) VALUES(?)", (MIGRATION.name,))


def acceptance(serving, source, receipt):
    receipt.unlink(missing_ok=True)
    command("bun", "run", "test", "test/endpoints.test.ts", "-t",
            "traverses real bilingual committee publications with a workspace key",
            "--reporter=json", f"--outputFile={receipt}",
            env={**os.environ, "CIVICSIGNAL_COMMITTEES_D1": str(serving),
                 "CIVICSIGNAL_COMMITTEES_SOURCE_SQLITE": str(source)}, timeout=180)
    result = json.loads(receipt.read_bytes())
    if result["numPassedTests"] != 1 or result["numFailedTests"] != 0:
        raise ValueError("The authenticated bilingual committee API check did not pass.")
    return 1


def replay(corpus, output, report):
    report["phase"] = "verify-originals"
    report["input"] = check_input(corpus)
    report["baseline"] = baseline = corpus_status(corpus)
    report["originalsVerified"] = verify_originals(corpus)
    report["phase"] = "pin-publication-parts"
    report["publicationParts"] = pin_publication_parts(corpus, baseline["cutoff"])
    report["phase"] = "rebuild"
    command("python3", "-B", str(ROOT / "scripts/committee-corpus.py"), "--root", str(corpus), "--workers", "2", timeout=7200)
    report["rebuild"] = rebuilt = corpus_status(corpus)
    if (baseline["cutoff"] != rebuilt["cutoff"]
            or any(rebuilt[table] < baseline[table] for table in ("cc_changes", "cc_link_changes"))):
        raise ValueError("The archive replay regressed the committee cutoff or change journal.")
    report["phase"] = "materialize"
    report["freeBeforeMaterialization"] = shutil.disk_usage(corpus).free
    source = corpus / "committee.sqlite"
    if report["freeBeforeMaterialization"] < max(5 * GIB, 2 * source.stat().st_size):
        raise ValueError("The committee replay lacks space for a new preview and SQLite scratch files.")
    state = output / "d1"
    serving = state / D1_PATH
    new_local_candidate(serving)
    report["materialization"] = materialized = json.loads(command(
        "python3", "-B", str(ROOT / "scripts/materialize-committee-corpus.py"),
        "--source", str(source), "--persist-to", str(state), "--timeout-seconds", "30", timeout=7200))
    if (materialized["materialized"] is not True or materialized["sourceEquivalent"] is not True
            or materialized["cutoff"] != rebuilt["cutoff"]):
        raise ValueError("The committee preview is not equivalent to the rebuilt archive.")
    report["phase"] = "authenticate"
    report["servingTestsPassed"] = acceptance(serving, source, output.parent / "committees-vitest.json")
    report["servingBytes"] = serving.stat().st_size


def acquire_notices(workspace, occurrence, max_committees=None):
    """PAR-14 first hosted step (notices-only): acquire + independently replay a
    bounded House + joint 45-1 meeting-notice slice.

    Runs scripts/committee-notices.py into a separate occurrence directory. Does
    NOT touch the pinned 8.9 GB linked-original corpus, the committee.sqlite
    replay inputs, legacy R2 prefix or pointers. Stores only the selected notice
    occurrence under the isolated notices prefix. No linked originals, minutes,
    evidence, briefs, reports, responses or Senate scope; no serving. Bounded
    URLs, per-URL byte cap, exact-URL handler, shared UA, timeout, one request
    per host, retry_http; total <= 1 GB, <= 600 s; fail closed.
    """
    if max_committees != 2 or not re.fullmatch(r"committee-notices-[1-9][0-9]{0,15}", occurrence):
        raise ValueError("PAR-14 hosted notices require the bounded two-committee occurrence.")
    root = Path("notices") / occurrence
    out = workspace / root
    args = ["python3", "-B", str(ROOT / "scripts/committee-notices.py"), "--output", str(out / "latest.json")]
    args += ["--max-committees", str(max_committees)]
    command(*args, timeout=600)
    receipt = command("python3", "-B", str(ROOT / "scripts/committee-notices.py"),
                      "--verify-archive", str(out / "latest.json"), timeout=600)
    verified = json.loads(receipt.strip().splitlines()[-1])
    coverage = verified.get("coverage") or {}
    if (verified.get("collection") != "committee-notices"
            or coverage.get("scope") != "house-joint-meeting-notices"
            or coverage.get("session") != SESSION
            or coverage.get("committeeCodesScanned") != ["ACVA", "AGRI"]
            or coverage.get("bounded") is not True):
        raise ValueError("PAR-14 notices acquisition did not produce a verified committee-notices manifest.")
    archive = Archive(GATEWAY, workspace, NOTICES_PREFIX)
    manifest = capture(workspace, (root.as_posix(),), archive.put,
                       allowed=(root.as_posix(),), prefix=NOTICES_PREFIX)
    manifest_ref = archive.document("manifests", manifest)
    # Verify from an isolated restore so acceptance depends on the immutable archived bytes.
    with TemporaryDirectory(prefix="committee-notices-restore-") as temporary:
        restored = Path(temporary)
        restored_archive = Archive(GATEWAY, restored, NOTICES_PREFIX)
        restored_archive.restore(manifest_ref, allowed=(root.as_posix(),))
        restored_latest = restored / root / "latest.json"
        receipt = command("python3", "-B", str(ROOT / "scripts/committee-notices.py"),
                          "--verify-archive", str(restored_latest), timeout=600)
        replayed = json.loads(receipt.strip().splitlines()[-1])
    if (replayed.get("collection") != "committee-notices"
            or replayed.get("manifestSha256") != verified.get("manifestSha256")
            or replayed.get("coverage") != coverage):
        raise ValueError("PAR-14 restored notice archive differs from its verified acquisition.")
    return {"noticesOccurrence": occurrence, "noticesVerification": replayed,
            "noticesArchive": manifest_ref,
            "noticesScope": coverage["scope"], "noticesPaired": coverage.get("paired"),
            "noticesPerLanguage": coverage.get("noticesPerLanguage")}


def refresh_notices(request, storage):
    report = {"scheduledTime": request["scheduledTime"], "scope": "notices-preflight", "phase": "acquire-notices"}
    try:
        if request.get("noticesMaxCommittees") != 2:
            raise ValueError("PAR-14 hosted notices require the bounded two-committee occurrence.")
        WORKSPACE.mkdir(exist_ok=True)
        occurrence = f"committee-notices-{request['scheduledTime']}"
        report["notices"] = notices = acquire_notices(WORKSPACE, occurrence, 2)
        report.update(workspace=notices["noticesArchive"], complete=True, phase="complete")
    except Exception as error:
        reason = f"{report['phase']}: {error}"[-2600:]
        report.update(complete=False, reason=reason)
        return {"status": "failed", "reason": reason, "report": storage.document("reports", report)}
    return {"state": report["workspace"], "report": storage.document("reports", report)}


def refresh(request):
    notices_only = request.get("acquireNotices") is True
    storage = Archive(GATEWAY, WORKSPACE, NOTICES_PREFIX if notices_only else PREFIX)
    if notices_only:
        return refresh_notices(request, storage)
    report = {"scheduledTime": request["scheduledTime"], "scope": "offline-replay", "phase": "restore"}
    try:
        WORKSPACE.mkdir(exist_ok=True)
        for path in (WORKSPACE / "archive", WORKSPACE / "result"):
            if path.exists():
                shutil.rmtree(path)
        report["freeBeforeRestore"] = shutil.disk_usage(WORKSPACE).free
        if report["freeBeforeRestore"] < 15 * GIB:
            raise ValueError("The committee replay requires at least 15 GiB free before restore.")
        storage.restore(request["inputState"])
        replay(WORKSPACE / SOURCE_DIR, WORKSPACE / RESULT_DIR, report)
        report["phase"] = "archive-preview"
        report["servingState"] = Archive(GATEWAY, WORKSPACE / "result", PREFIX).snapshot()
        report.update(complete=True, phase="complete")
    except Exception as error:
        reason = f"{report['phase']}: {error}"[-2600:]
        report.update(complete=False, reason=reason)
        return {"status": "failed", "reason": reason, "report": storage.document("reports", report)}
    # Each replay starts from the same immutable acquisition archive. The report pins the distinct verified preview.
    return {"state": request["inputState"], "report": storage.document("reports", report)}


def identity(request):
    prefix = NOTICES_PREFIX if request.get("acquireNotices") is True else PREFIX
    return f"committee-replay-{request['scheduledTime']}", prefix


if __name__ == "__main__":
    if sys.argv[1:2] == ["carry-forward"]:
        from carry_forward import main

        main(sys.argv[2:])
    else:
        serve(refresh, identity)
