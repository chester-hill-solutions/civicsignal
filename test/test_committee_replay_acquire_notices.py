"""PAR-14: committee-replay acquireNotices phase (notices-only, flag default off).

The proposed services/committee-replay patch adds an optional acquire phase that
runs scripts/committee-notices.py into a separate occurrence directory and then
independently replays it (--verify-archive). It is additive: the pinned 8.9 GB
linked-original replay, restore, and serving are untouched. No shared registry
(services/committee-replay has no publications registry / collections.json); no
R2; no network in tests.
"""
import importlib.util
from hashlib import sha256
import json
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services/committee-replay"))
sys.path.insert(0, str(ROOT / "services/weekly-archive"))
sys.path.insert(0, str(ROOT / "scripts"))

SPEC = importlib.util.spec_from_file_location(
    "committee_replay_run", ROOT / "services/committee-replay/run.py"
)
run = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(run)

SCHEDULED = 1796221800000
OCCURRENCE = f"committee-notices-{SCHEDULED}"
VERIFY_RECEIPT = {
    "collection": "committee-notices",
    "manifestSha256": "a" * 64,
    "sourcesVerified": 9,
    "coverage": {
        "scope": "house-joint-meeting-notices",
        "session": "45-1",
        "committeeCodesScanned": ["ACVA", "AGRI"],
        "paired": 105,
        "noticesPerLanguage": {"en": 105, "fr": 105},
        "linkedOriginals": "deferred",
        "bounded": True,
    },
}


class AcquireNoticesTests(unittest.TestCase):
    """acquire_notices: cold-acquire, snapshot, restore, and independently replay retained bytes."""

    def _patch_command(self, receipt):
        calls = []
        latest = json.dumps({"collection": "committee-notices", "records": []}).encode()
        source = b"retained publisher source"
        source_digest = sha256(source).hexdigest()
        inventory = b"retained inventory bytes"

        def verify_files(path):
            self.assertEqual(path.read_bytes(), latest)
            root = path.parent / "sources"
            self.assertTrue((root / "inventories/committee-notices/inventory.json").is_file())
            self.assertEqual((root / f"objects/{source_digest[:2]}/{source_digest}").read_bytes(), source)

        def fake_command(*args, **options):
            calls.append({"args": list(args), "options": options})
            if "--verify-archive" in args:
                path = Path(args[-1])
                verify_files(path)
                return "noise before\n" + json.dumps(receipt) + "\n"
            if "--output" in args:
                path = Path(args[args.index("--output") + 1])
                (path.parent / "sources/inventories/committee-notices").mkdir(parents=True)
                (path.parent / f"sources/objects/{source_digest[:2]}").mkdir(parents=True)
                path.write_bytes(latest)
                (path.parent / "sources/inventories/committee-notices/inventory.json").write_bytes(inventory)
                (path.parent / f"sources/objects/{source_digest[:2]}/{source_digest}").write_bytes(source)
            return json.dumps({"collection": "committee-notices", "recordCount": 2})

        return calls, mock.patch.object(run, "command", fake_command)

    def _patch_archive(self, *, corrupt=False):
        objects = {}

        def put(archive, key, data):
            if key in objects and objects[key] != bytes(data):
                raise ValueError("immutable object conflict")
            objects[key] = bytes(data)

        def read(archive, key):
            data = objects[key]
            if corrupt and "/chunks/" in key:
                return bytes([data[0] ^ 1]) + data[1:]
            return data

        return objects, mock.patch.object(run.Archive, "put", put), mock.patch.object(run.Archive, "read", read)

    def test_runs_collector_then_snapshots_restores_and_verifies_bounded(self):
        calls, patcher = self._patch_command(VERIFY_RECEIPT)
        objects, putter, reader = self._patch_archive()
        with tempfile.TemporaryDirectory() as tmp, patcher, putter, reader:
            workspace = Path(tmp)
            (workspace / "notices/committee-notices-other/sentinel").parent.mkdir(parents=True)
            (workspace / "notices/committee-notices-other/sentinel").write_text("outside this occurrence")
            result = run.acquire_notices(workspace, OCCURRENCE, max_committees=2)

        self.assertEqual(len(calls), 3, calls)
        collect, local_verify, restored_verify = calls

        # cold collector invocation: python3 -B scripts/committee-notices.py --output .../latest.json
        self.assertEqual(collect["args"][:4], ["python3", "-B", str(run.ROOT / "scripts/committee-notices.py"), "--output"])
        out = workspace / "notices" / OCCURRENCE / "latest.json"
        self.assertEqual(collect["args"][4], str(out))
        # bounded slice forwarded; per-run <= 600 s
        self.assertEqual(collect["args"][5:], ["--max-committees", "2"])
        self.assertEqual(collect["options"].get("timeout"), 600)

        verify_prefix = ["python3", "-B", str(run.ROOT / "scripts/committee-notices.py"), "--verify-archive"]
        self.assertEqual(local_verify["args"], verify_prefix + [str(out)])
        self.assertEqual(restored_verify["args"][:4], verify_prefix)
        self.assertNotEqual(restored_verify["args"][4], str(out))
        self.assertIn("committee-notices-restore-", restored_verify["args"][4])
        self.assertEqual(local_verify["options"].get("timeout"), 600)
        self.assertEqual(restored_verify["options"].get("timeout"), 600)
        self.assertTrue(objects)
        self.assertTrue(all(key.startswith(run.NOTICES_PREFIX + "/") for key in objects))
        manifest_ref = result["noticesArchive"]
        manifest_body = objects[manifest_ref["key"]]
        self.assertEqual(len(manifest_body), manifest_ref["bytes"])
        self.assertEqual(sha256(manifest_body).hexdigest(), manifest_ref["sha256"])
        manifest = json.loads(manifest_body)
        self.assertEqual(manifest["roots"], [f"notices/{OCCURRENCE}"])
        for chunk in manifest["chunks"]:
            chunk_body = objects[chunk["key"]]
            self.assertEqual(sha256(chunk_body).hexdigest(), chunk["sha256"])

        # separate occurrence directory; pinned corpus + serving untouched
        self.assertTrue(str(out).startswith(str(workspace / "notices")))
        self.assertNotIn(str(workspace / run.SOURCE_DIR), str(out))
        self.assertNotIn(str(workspace / run.RESULT_DIR), str(out))

        self.assertEqual(result["noticesOccurrence"], OCCURRENCE)
        self.assertEqual(result["noticesScope"], "house-joint-meeting-notices")
        self.assertEqual(result["noticesPaired"], 105)
        self.assertEqual(result["noticesPerLanguage"], {"en": 105, "fr": 105})
        self.assertEqual(result["noticesVerification"], VERIFY_RECEIPT)
        self.assertEqual(result["noticesVerification"]["coverage"]["linkedOriginals"], "deferred")
        self.assertEqual(result["noticesArchive"]["key"].split("/")[:2], ["weekly", "committee-replay-notices"])

    def test_requires_bounded_two_committee_occurrence(self):
        calls, patcher = self._patch_command(VERIFY_RECEIPT)
        with tempfile.TemporaryDirectory() as tmp, patcher:
            with self.assertRaisesRegex(ValueError, "bounded two-committee"):
                run.acquire_notices(Path(tmp), OCCURRENCE)
        self.assertEqual(calls, [])

    def test_restore_rejects_corrupt_chunk(self):
        calls, patcher = self._patch_command(VERIFY_RECEIPT)
        _, putter, reader = self._patch_archive(corrupt=True)
        with tempfile.TemporaryDirectory() as tmp, patcher, putter, reader:
            with self.assertRaises(Exception):
                run.acquire_notices(Path(tmp), OCCURRENCE, max_committees=2)
        self.assertEqual(len([call for call in calls if "--verify-archive" in call["args"]]), 1)

    def test_verify_must_return_committee_notices_collection(self):
        bad = {**VERIFY_RECEIPT, "collection": "something-else"}
        calls, patcher = self._patch_command(bad)
        with tempfile.TemporaryDirectory() as tmp, patcher:
            with self.assertRaises(ValueError):
                run.acquire_notices(Path(tmp), OCCURRENCE, max_committees=2)

    def test_verify_requires_exact_acva_agri_scope_from_evidence(self):
        bad_coverage = {**VERIFY_RECEIPT["coverage"], "committeeCodesScanned": ["ACVA", "FAAE"]}
        bad = {**VERIFY_RECEIPT, "coverage": bad_coverage}
        calls, patcher = self._patch_command(bad)
        with tempfile.TemporaryDirectory() as tmp, patcher:
            with self.assertRaises(ValueError):
                run.acquire_notices(Path(tmp), OCCURRENCE, max_committees=2)
        self.assertEqual(len(calls), 2)

    def test_verify_receipt_parsed_from_last_line(self):
        calls, patcher = self._patch_command(VERIFY_RECEIPT)
        _, putter, reader = self._patch_archive()
        with tempfile.TemporaryDirectory() as tmp, patcher, putter, reader:
            result = run.acquire_notices(Path(tmp), OCCURRENCE, max_committees=2)
        self.assertEqual(result["noticesVerification"]["manifestSha256"], "a" * 64)


class AcquireNoticesFlagTests(unittest.TestCase):
    """acquireNotices selects an isolated notices-only run; legacy replay stays unchanged."""

    def _refresh(self, request, acquire_mock):
        workspace = Path(tempfile.mkdtemp())
        storage = mock.MagicMock(name="storage")
        storage.document.return_value = {"key": "k", "sha256": "s", "bytes": 1}
        archive_cls = mock.MagicMock(name="Archive", return_value=storage)
        archive_cls.return_value.snapshot.return_value = {
            "key": run.PREFIX + "/manifests/" + "x" * 64 + ".json", "sha256": "x" * 64, "bytes": 1,
        }
        replay = mock.MagicMock(name="replay")
        disk = mock.MagicMock(name="disk_usage", return_value=types.SimpleNamespace(free=100 * run.GIB))
        with mock.patch.object(run, "Archive", archive_cls), \
                mock.patch.object(run, "replay", replay), \
                mock.patch.object(run, "acquire_notices", acquire_mock), \
                mock.patch.object(run.shutil, "disk_usage", disk), \
                mock.patch.object(run, "WORKSPACE", workspace):
            response = run.refresh(request)
        return response, storage, replay, workspace, archive_cls

    def _request(self, **extra):
        pinned = {"sha256": "x" * 64, "bytes": 1, "key": run.PREFIX + "/manifests/" + "x" * 64 + ".json"}
        base = {"scheduledTime": SCHEDULED, "instanceId": "committee-replay-" + str(SCHEDULED), "inputState": pinned}
        base.update(extra)
        return base

    def test_acquire_notices_default_off(self):
        acquire = mock.MagicMock(name="acquire_notices")
        response, storage, replay, _, _ = self._refresh(self._request(), acquire)
        acquire.assert_not_called()
        self.assertNotEqual(response.get("status"), "failed", response)
        replay.assert_called_once()
        # report carries no notices section when flag absent
        report = storage.document.call_args_list[-1].args[1]
        self.assertNotIn("notices", report)

    def test_acquire_notices_flag_off_explicitly(self):
        acquire = mock.MagicMock(name="acquire_notices")
        response, _, replay, _, _ = self._refresh(self._request(acquireNotices=False), acquire)
        acquire.assert_not_called()
        replay.assert_called_once()
        self.assertNotEqual(response.get("status"), "failed", response)

    def test_acquire_notices_flag_on_wires_committee_notices(self):
        notices_ref = {"key": f"{run.NOTICES_PREFIX}/manifests/{'b' * 64}.json", "sha256": "b" * 64, "bytes": 256}
        summary = {"noticesOccurrence": OCCURRENCE, "noticesArchive": notices_ref,
                   "noticesVerification": VERIFY_RECEIPT}
        acquire = mock.MagicMock(name="acquire_notices", return_value=summary)
        response, storage, replay, workspace, archive_cls = self._refresh(
            self._request(acquireNotices=True, noticesMaxCommittees=2), acquire
        )
        acquire.assert_called_once_with(workspace, OCCURRENCE, 2)
        self.assertNotEqual(response.get("status"), "failed", response)
        self.assertEqual(response["state"], notices_ref)
        replay.assert_not_called()
        storage.restore.assert_not_called()
        storage.snapshot.assert_not_called()
        archive_cls.assert_called_once_with(run.GATEWAY, workspace, run.NOTICES_PREFIX)
        report = storage.document.call_args_list[-1].args[1]
        self.assertEqual(report, {"scheduledTime": SCHEDULED, "scope": "notices-preflight", "phase": "complete",
                                  "complete": True, "notices": summary, "workspace": notices_ref})
        self.assertEqual(storage.document.call_args_list[-1].args[0], "reports")
        # The result and report are in the notices prefix and use the legacy instance identity.
        self.assertEqual(run.identity(self._request(acquireNotices=True, noticesMaxCommittees=2)),
                         (f"committee-replay-{SCHEDULED}", run.NOTICES_PREFIX))
        self.assertEqual(run.identity(self._request()), (f"committee-replay-{SCHEDULED}", run.PREFIX))

    def test_acquire_notices_missing_bound_fails_closed(self):
        acquire = mock.MagicMock(name="acquire_notices", return_value={})
        response, storage, replay, _, _ = self._refresh(self._request(acquireNotices=True), acquire)
        self.assertEqual(response["status"], "failed")
        self.assertIn("bounded two-committee", response["reason"])
        acquire.assert_not_called()
        replay.assert_not_called()
        storage.restore.assert_not_called()
        storage.snapshot.assert_not_called()
        self.assertEqual(storage.document.call_args.args[0], "reports")
        self.assertEqual(storage.document.call_args.args[1]["scope"], "notices-preflight")

    def test_notices_only_never_touches_legacy_replay_archive(self):
        notices_ref = {"key": f"{run.NOTICES_PREFIX}/manifests/{'c' * 64}.json", "sha256": "c" * 64, "bytes": 100}
        acquire = mock.MagicMock(name="acquire_notices", return_value={"noticesArchive": notices_ref})
        response, storage, replay, workspace, archive_cls = self._refresh(
            self._request(acquireNotices=True, noticesMaxCommittees=2), acquire
        )
        self.assertEqual(response["state"], notices_ref)
        self.assertEqual(archive_cls.call_args.args[2], run.NOTICES_PREFIX)
        storage.restore.assert_not_called()
        storage.snapshot.assert_not_called()
        replay.assert_not_called()
        self.assertFalse((workspace / run.SOURCE_DIR).exists())
        self.assertFalse((workspace / run.RESULT_DIR).exists())

    def test_acquire_failure_fails_closed_and_skips_replay(self):
        acquire = mock.MagicMock(name="acquire_notices", side_effect=ValueError("boom"))
        response, storage, replay, _, archive_cls = self._refresh(
            self._request(acquireNotices=True, noticesMaxCommittees=2), acquire
        )
        self.assertEqual(response["status"], "failed")
        self.assertIn("acquire-notices", response["reason"])
        self.assertNotIn("state", response)
        self.assertEqual(archive_cls.call_args.args[2], run.NOTICES_PREFIX)
        self.assertEqual(storage.document.call_args.args[0], "reports")
        self.assertEqual(storage.document.call_args.args[1]["scope"], "notices-preflight")
        self.assertFalse(storage.restore.called)
        replay.assert_not_called()


class NoRegistryTests(unittest.TestCase):
    """committee-replay has no publications registry; it does not read collections.json."""

    def test_committee_replay_does_not_read_collections_json(self):
        src = (ROOT / "services/committee-replay/run.py").read_text()
        self.assertNotIn("collections.json", src)
        self.assertNotIn("services/publications", src)

    def test_no_registry_file_in_committee_replay(self):
        service = ROOT / "services/committee-replay"
        names = {p.name for p in service.iterdir()}
        self.assertNotIn("collections.json", names)


if __name__ == "__main__":
    unittest.main()
