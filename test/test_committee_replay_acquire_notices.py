"""PAR-14: committee-replay acquireNotices phase (notices-only, flag default off).

The proposed services/committee-replay patch adds an optional acquire phase that
runs scripts/committee-notices.py into a separate occurrence directory and then
independently replays it (--verify-archive). It is additive: the pinned 8.9 GB
linked-original replay, restore, and serving are untouched. No shared registry
(services/committee-replay has no publications registry / collections.json); no
R2; no network in tests.
"""
import importlib.util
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
        "paired": 1,
        "noticesPerLanguage": {"en": 1, "fr": 1},
        "linkedOriginals": "deferred",
        "bounded": True,
    },
}


class AcquireNoticesTests(unittest.TestCase):
    """acquire_notices: run collector cold, then independently replay retained bytes."""

    def _patch_command(self, receipt):
        calls = []

        def fake_command(*args, **options):
            calls.append({"args": list(args), "options": options})
            # --verify-archive prints exactly one JSON receipt on the last line
            if "--verify-archive" in args:
                return "noise before\n" + json.dumps(receipt) + "\n"
            return json.dumps({"collection": "committee-notices", "recordCount": 2})

        return calls, mock.patch.object(run, "command", fake_command)

    def test_runs_collector_then_verify_archive_bounded(self):
        calls, patcher = self._patch_command(VERIFY_RECEIPT)
        with tempfile.TemporaryDirectory() as tmp, patcher:
            workspace = Path(tmp)
            result = run.acquire_notices(workspace, OCCURRENCE, max_committees=1)

        self.assertEqual(len(calls), 2, calls)
        collect, verify = calls

        # cold collector invocation: python3 -B scripts/committee-notices.py --output .../latest.json
        self.assertEqual(collect["args"][:4], ["python3", "-B", str(run.ROOT / "scripts/committee-notices.py"), "--output"])
        out = workspace / "notices" / OCCURRENCE / "latest.json"
        self.assertEqual(collect["args"][4], str(out))
        # bounded slice forwarded; per-run <= 600 s
        self.assertEqual(collect["args"][5:], ["--max-committees", "1"])
        self.assertEqual(collect["options"].get("timeout"), 600)

        # independent replay from retained bytes; no network, no re-acquisition
        self.assertEqual(verify["args"], ["python3", "-B", str(run.ROOT / "scripts/committee-notices.py"), "--verify-archive", str(out)])
        self.assertEqual(verify["options"].get("timeout"), 600)

        # separate occurrence directory; pinned corpus + serving untouched
        self.assertTrue(str(out).startswith(str(workspace / "notices")))
        self.assertNotIn(str(workspace / run.SOURCE_DIR), str(out))
        self.assertNotIn(str(workspace / run.RESULT_DIR), str(out))

        self.assertEqual(result["noticesOccurrence"], OCCURRENCE)
        self.assertEqual(result["noticesScope"], "house-joint-meeting-notices")
        self.assertEqual(result["noticesPaired"], 1)
        self.assertEqual(result["noticesPerLanguage"], {"en": 1, "fr": 1})
        self.assertEqual(result["noticesVerification"], VERIFY_RECEIPT)
        self.assertEqual(result["noticesVerification"]["coverage"]["linkedOriginals"], "deferred")

    def test_max_committees_optional_unbounded_when_none(self):
        calls, patcher = self._patch_command(VERIFY_RECEIPT)
        with tempfile.TemporaryDirectory() as tmp, patcher:
            run.acquire_notices(Path(tmp), OCCURRENCE)
        collect = calls[0]["args"]
        self.assertNotIn("--max-committees", collect)

    def test_verify_must_return_committee_notices_collection(self):
        bad = {**VERIFY_RECEIPT, "collection": "something-else"}
        calls, patcher = self._patch_command(bad)
        with tempfile.TemporaryDirectory() as tmp, patcher:
            with self.assertRaises(ValueError):
                run.acquire_notices(Path(tmp), OCCURRENCE, max_committees=1)

    def test_verify_receipt_parsed_from_last_line(self):
        calls, patcher = self._patch_command(VERIFY_RECEIPT)
        with tempfile.TemporaryDirectory() as tmp, patcher:
            result = run.acquire_notices(Path(tmp), OCCURRENCE)
        self.assertEqual(result["noticesVerification"]["manifestSha256"], "a" * 64)


class AcquireNoticesFlagTests(unittest.TestCase):
    """acquireNotices request flag: default OFF; pinned replay always intact."""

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
        return response, storage, replay, workspace

    def _request(self, **extra):
        pinned = {"sha256": "x" * 64, "bytes": 1, "key": run.PREFIX + "/manifests/" + "x" * 64 + ".json"}
        base = {"scheduledTime": SCHEDULED, "instanceId": "committee-replay-" + str(SCHEDULED), "inputState": pinned}
        base.update(extra)
        return base

    def test_acquire_notices_default_off(self):
        acquire = mock.MagicMock(name="acquire_notices")
        response, storage, replay, _ = self._refresh(self._request(), acquire)
        acquire.assert_not_called()
        self.assertNotEqual(response.get("status"), "failed", response)
        replay.assert_called_once()
        # report carries no notices section when flag absent
        report = storage.document.call_args_list[-1].args[1]
        self.assertNotIn("notices", report)

    def test_acquire_notices_flag_off_explicitly(self):
        acquire = mock.MagicMock(name="acquire_notices")
        response, _, replay, _ = self._refresh(self._request(acquireNotices=False), acquire)
        acquire.assert_not_called()
        replay.assert_called_once()
        self.assertNotEqual(response.get("status"), "failed", response)

    def test_acquire_notices_flag_on_wires_committee_notices(self):
        acquire = mock.MagicMock(name="acquire_notices", return_value={"noticesOccurrence": OCCURRENCE})
        response, storage, replay, workspace = self._refresh(
            self._request(acquireNotices=True, noticesMaxCommittees=2), acquire
        )
        acquire.assert_called_once_with(workspace, OCCURRENCE, 2)
        self.assertNotEqual(response.get("status"), "failed", response)
        report = storage.document.call_args_list[-1].args[1]
        self.assertEqual(report["notices"], {"noticesOccurrence": OCCURRENCE})
        # replay phase still records acquire-notices then completes
        self.assertEqual(report["phase"], "complete")

    def test_acquire_notices_notices_max_committees_optional(self):
        acquire = mock.MagicMock(name="acquire_notices", return_value={})
        self._refresh(self._request(acquireNotices=True), acquire)
        args = acquire.call_args.args
        self.assertEqual(len(args), 3)
        self.assertIsNone(args[2])

    def test_pinned_replay_intact_when_acquire_on(self):
        acquire = mock.MagicMock(name="acquire_notices", return_value={})
        response, storage, replay, workspace = self._refresh(self._request(acquireNotices=True), acquire)
        # restore of pinned inputState still happens, before acquire + replay
        storage.restore.assert_called_once_with(self._request()["inputState"])
        # pinned 8.9 GB corpus + serving paths unchanged; acquire uses a separate notices dir
        corpus, output = replay.call_args.args[0], replay.call_args.args[1]
        self.assertEqual(corpus, workspace / run.SOURCE_DIR)
        self.assertEqual(output, workspace / run.RESULT_DIR)
        self.assertNotEqual(corpus, workspace / "notices")
        self.assertNotEqual(response.get("status"), "failed", response)

    def test_acquire_failure_fails_closed_and_skips_replay(self):
        acquire = mock.MagicMock(name="acquire_notices", side_effect=ValueError("boom"))
        response, _, replay, _ = self._refresh(self._request(acquireNotices=True), acquire)
        self.assertEqual(response["status"], "failed")
        self.assertIn("acquire-notices", response["reason"])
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
