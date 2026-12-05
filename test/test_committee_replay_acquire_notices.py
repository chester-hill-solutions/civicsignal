"""PAR-14: committee-replay modes - notices-only skips the pinned replay.

The notices lane retains to R2 and replays from R2 bytes; it never restores or
replays the 8.9 GB linked-original corpus. The replay lane is unchanged.
"""
import importlib.util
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

SPEC = importlib.util.spec_from_file_location("committee_replay_run", ROOT / "services/committee-replay/run.py")
run = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(run)

SCHEDULED = 1796221800000
OCCURRENCE = f"committee-notices-{SCHEDULED}"
PINNED = {"sha256": "x" * 64, "bytes": 1, "key": run.PREFIX + "/manifests/" + "x" * 64 + ".json"}


class ModeTests(unittest.TestCase):
    def _refresh(self, request, notices_result=None):
        storage = mock.MagicMock(name="storage")
        storage.document.return_value = {"key": "k", "sha256": "s", "bytes": 1}
        archive_cls = mock.MagicMock(name="Archive", return_value=storage)
        acquire = mock.MagicMock(name="retain_and_verify", return_value=notices_result or {"occurrence": OCCURRENCE})
        replay = mock.MagicMock(name="replay")
        disk = mock.MagicMock(name="disk_usage", return_value=types.SimpleNamespace(free=100 * run.GIB))
        with mock.patch.object(run, "Archive", archive_cls), \
                mock.patch.object(run, "retain_and_verify", acquire), \
                mock.patch.object(run, "replay", replay), \
                mock.patch.object(run.shutil, "disk_usage", disk), \
                mock.patch.object(run, "WORKSPACE", Path(tempfile.mkdtemp())):
            response = run.refresh(request)
        return response, storage, acquire, replay, archive_cls

    def _request(self, **extra):
        base = {"scheduledTime": SCHEDULED, "instanceId": "committee-replay-" + str(SCHEDULED), "inputState": PINNED}
        base.update(extra)
        return base

    def test_notices_mode_skips_restore_and_replay(self):
        response, storage, acquire, replay, archive_cls = self._refresh(
            self._request(mode="notices", noticesMaxCommittees=2))
        acquire.assert_called_once_with(archive_cls.return_value, OCCURRENCE, 2)
        self.assertEqual(archive_cls.call_args_list[-1], mock.call(run.GATEWAY, mock.ANY, run.NOTICES_PREFIX))
        storage.restore.assert_not_called()
        replay.assert_not_called()
        self.assertNotEqual(response.get("status"), "failed", response)
        report = storage.document.call_args.args[1]
        self.assertEqual(report["scope"], "notices")
        self.assertTrue(report["complete"])
        self.assertIn("notices", report)

    def test_replay_mode_is_the_default_and_still_pins(self):
        response, storage, acquire, replay, _ = self._refresh(self._request())
        acquire.assert_not_called()
        storage.restore.assert_called_once_with(PINNED)
        replay.assert_called_once()
        self.assertNotEqual(response.get("status"), "failed", response)

    def test_explicit_replay_mode_still_pins(self):
        response, storage, acquire, replay, _ = self._refresh(self._request(mode="replay"))
        acquire.assert_not_called()
        storage.restore.assert_called_once_with(PINNED)
        replay.assert_called_once()

    def test_notices_failure_fails_closed_without_replay(self):
        storage = mock.MagicMock(name="storage")
        storage.document.return_value = {"key": "k", "sha256": "s", "bytes": 1}
        acquire = mock.MagicMock(name="retain_and_verify", side_effect=ValueError("boom"))
        replay = mock.MagicMock(name="replay")
        with mock.patch.object(run, "Archive", mock.MagicMock(return_value=storage)), \
                mock.patch.object(run, "retain_and_verify", acquire), \
                mock.patch.object(run, "replay", replay), \
                mock.patch.object(run, "WORKSPACE", Path(tempfile.mkdtemp())):
            response = run.refresh(self._request(mode="notices"))
        self.assertEqual(response["status"], "failed")
        self.assertIn("acquire-notices", response["reason"])
        replay.assert_not_called()


if __name__ == "__main__":
    unittest.main()
