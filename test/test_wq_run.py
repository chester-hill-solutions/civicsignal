import importlib.util
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
RUN = Path(__file__).resolve().parents[1] / "services" / "written-questions" / "run.py"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("written_questions_run", RUN)
run = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(run)

GIB = 1024**3


def usage(free):
    return shutil._ntuple_diskusage if False else type("Usage", (), {"total": free, "used": 0, "free": free})()


class MaterializationGuardTest(unittest.TestCase):
    def test_requirement_is_the_floor_or_twice_the_serving_size(self):
        with tempfile.TemporaryDirectory() as directory:
            serving = Path(directory) / "serving.sqlite"
            serving.write_bytes(b"x" * 1024)
            self.assertEqual(run.materialization_requirement(serving), (4 * GIB, 1024))
            with serving.open("wb") as stream:
                stream.truncate(3 * GIB)
            self.assertEqual(run.materialization_requirement(serving), (6 * GIB, 3 * GIB))

    def test_guard_reports_the_actual_free_and_needed_bytes_and_removes_scratch(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = Path(directory)
            archive = workspace / "archive"
            archive.mkdir()
            serving = workspace / "serving.sqlite"
            with serving.open("wb") as stream:
                stream.truncate(3 * GIB)
            report = {}
            with patch.object(run, "WORKSPACE", workspace), \
                 patch.object(run.shutil, "disk_usage", lambda path: usage(5 * GIB)):
                with self.assertRaises(ValueError) as caught:
                    run.materialize(archive, workspace / "corpus", workspace / "state", serving, report)
            self.assertIn("needs 6442450944 bytes free", str(caught.exception))
            self.assertIn("only 5368709120 available", str(caught.exception))
            self.assertIn("short by 1073741824", str(caught.exception))
            self.assertEqual(report["materializationSpace"], {"free": 5 * GIB, "needed": 6 * GIB, "servingBytes": 3 * GIB})
            self.assertFalse((workspace / "scratch").exists())

    def test_scratch_is_bounded_and_removed_when_materialization_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = Path(directory)
            archive = workspace / "archive"
            archive.mkdir()
            serving = workspace / "serving.sqlite"
            serving.write_bytes(b"x" * 1024)
            seen = {}
            def failing_command(name, *args, **kwargs):
                seen["env"] = kwargs["env"]
                seen["scratch"] = Path(kwargs["env"]["SQLITE_TMPDIR"])
                seen["exists"] = seen["scratch"].is_dir()
                raise RuntimeError("materializer failed")
            with patch.object(run, "WORKSPACE", workspace), \
                 patch.object(run.shutil, "disk_usage", lambda path: usage(10 * GIB)), \
                 patch.object(run, "command", failing_command):
                with self.assertRaisesRegex(RuntimeError, "materializer failed"):
                    run.materialize(archive, workspace / "corpus", workspace / "state", serving, {})
            self.assertEqual(seen["scratch"], workspace / "scratch")
            self.assertTrue(seen["exists"])
            self.assertFalse((workspace / "scratch").exists())


class RefreshCleanupTest(unittest.TestCase):
    def test_failed_refresh_removes_the_restored_archive(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = Path(directory)
            archive = workspace / "archive"

            class FakeArchive:
                def __init__(self, *args, **kwargs):
                    pass

                def restore(self, state):
                    corpus = archive / "data" / "corpus" / "written-questions"
                    corpus.mkdir(parents=True)
                    (corpus / "coverage.json").write_text("{}")
                    # A serving database archived before the shared D1 ledger
                    # gained its latest migrations. The materializer applies
                    # them; restore must not demand them up front.
                    serving = archive / "d1" / "v3" / "d1" / "miniflare-D1DatabaseObject"
                    serving.mkdir(parents=True)
                    import sqlite3
                    with sqlite3.connect(serving / "serving.sqlite") as db:
                        db.execute("CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE)")
                        db.execute("INSERT INTO d1_migrations(name) VALUES('0001_run_ledger.sql')")

                def document(self, kind, report):
                    return {"kind": kind, "report": report}

            with patch.object(run, "WORKSPACE", workspace), patch.object(run, "Archive", FakeArchive), \
                 patch.object(run, "archive_coverage", lambda path: {"sourceCutoff": "a", "journalEvents": 0, "gaps": [], "catalogue": {}}), \
                 patch.object(run.shutil, "disk_usage", lambda path: usage(100 * GIB)), \
                 patch.object(run, "command", lambda *args, **kwargs: (_ for _ in ()).throw(RuntimeError("catalogue died"))):
                result = run.refresh({"scheduledTime": 1, "inputState": "state"})
            self.assertEqual(result["status"], "failed")
            self.assertIn("catalogue: catalogue died", result["reason"])
            self.assertFalse(archive.exists())


if __name__ == "__main__":
    unittest.main()
