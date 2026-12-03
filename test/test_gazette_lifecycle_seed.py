"""REG-08 seed: checkpoint validity, idempotent rerun, and no rescanning."""
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

REPO = Path(__file__).resolve().parents[1]
SEED_SCRIPT = REPO / "scripts" / "bootstrap-gazette-lifecycle.py"
SERVICE = REPO / "services" / "gazette" / "lifecycle.py"


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


seed = _load("bootstrap_gazette_lifecycle", SEED_SCRIPT)
service = _load("gazette_lifecycle_service", SERVICE)
lifecycle_fixture = _load("test_gazette_lifecycle_fixture", REPO / "test" / "test_gazette_lifecycle.py")

FIRST, SECOND = "2026-11-25", "2026-12-02"
VERSION = 4


def fixture_files():
    return lifecycle_fixture.fixture((FIRST, 240, 74, None), (SECOND, 245, 75, None))


def _without_volatile(packet, volatile_key):
    return {key: value for key, value in packet.items() if key != volatile_key}


class GazetteLifecycleSeedTests(unittest.TestCase):
    def build(self, sandbox, files, **kwargs):
        root = Path(sandbox) / "seed"
        result = seed.build_seed(root, [FIRST, SECOND], fetch=files.__getitem__, version=VERSION, **kwargs)
        return root, result

    def test_checkpoint_is_valid_and_replays_offline(self):
        files = fixture_files()
        with TemporaryDirectory() as sandbox:
            root, result = self.build(sandbox, files)
            lifecycle_root = root / "lifecycle"
            checkpoint = json.loads((lifecycle_root / "checkpoint.json").read_bytes())

            self.assertEqual(checkpoint["schemaVersion"], 1)
            self.assertEqual(checkpoint["collection"], "gazette-regulatory-lifecycle-incremental")
            self.assertEqual(checkpoint["lastVerifiedIssue"], SECOND)  # newest verified issue
            self.assertEqual(checkpoint["issuesVerified"], 2)
            self.assertIsInstance(checkpoint["verifiedProposals"], int)
            self.assertGreaterEqual(checkpoint["verifiedProposals"], 0)
            self.assertEqual(checkpoint["verifiedProposals"], result["checkpoint"]["verifiedProposals"])

            manifest = lifecycle_root / SECOND / "latest.json"
            self.assertTrue(manifest.is_file())
            self.assertEqual(checkpoint["lastVerifiedManifestSha256"], sha256(manifest.read_bytes()).hexdigest())
            self.assertTrue((lifecycle_root / FIRST / "latest.json").is_file())
            self.assertTrue(any((lifecycle_root / SECOND / "sources" / "objects").rglob("*")))  # retained sources

            # Service-level validators accept the emitted checkpoint and every issue replays offline.
            self.assertEqual(service.read_checkpoint(lifecycle_root), checkpoint)
            for day in (FIRST, SECOND):
                receipt = service.verify_issue(lifecycle_root, day)
                self.assertIsNotNone(receipt)
                self.assertEqual(receipt["receipt"]["collection"], "gazette-regulatory-lifecycle")

            report = json.loads((lifecycle_root / "report.json").read_bytes())
            self.assertEqual(report["schemaVersion"], 1)
            self.assertEqual(report["collection"], "gazette-regulatory-lifecycle-incremental")
            self.assertEqual(report["checkpoint"]["lastVerifiedIssue"], SECOND)
            self.assertEqual(report["checkpoint"]["issuesVerified"], 2)
            self.assertEqual(report["checkpoint"]["lastVerifiedManifestSha256"], checkpoint["lastVerifiedManifestSha256"])
            self.assertEqual(report["checkpoint"]["verifiedProposals"], checkpoint["verifiedProposals"])
            self.assertEqual(report["coverage"]["issues"], 2)
            self.assertEqual([issue["issueDate"] for issue in report["issues"]], [FIRST, SECOND])
            self.assertEqual(len(report["records"]), 2)

            # bootstrap.json is a real snapshot manifest reference for the hosted restore.
            bootstrap = json.loads((root / "bootstrap.json").read_bytes())
            self.assertEqual(set(bootstrap), {"key", "sha256", "bytes"})
            self.assertEqual(bootstrap["key"], f"weekly/gazette/manifests/{bootstrap['sha256']}.json")
            packaged = root / "package" / "manifests" / (bootstrap["sha256"] + ".json")
            self.assertTrue(packaged.is_file())
            self.assertEqual(sha256(packaged.read_bytes()).hexdigest(), bootstrap["sha256"])
            manifest_body = json.loads(packaged.read_bytes())
            self.assertEqual(manifest_body["schemaVersion"], 1)
            self.assertTrue(manifest_body["chunks"])
            self.assertIn("archive", manifest_body["roots"])

    def test_idempotent_rerun_rebuilds_without_duplicating(self):
        files = fixture_files()
        with TemporaryDirectory() as sandbox:
            root, _ = self.build(sandbox, files)
            lifecycle_root = root / "lifecycle"
            checkpoint_before = json.loads((lifecycle_root / "checkpoint.json").read_bytes())
            report_before = json.loads((lifecycle_root / "report.json").read_bytes())
            manifest_before = (lifecycle_root / SECOND / "latest.json").read_bytes()

            second = seed.build_seed(root, [FIRST, SECOND], fetch=files.__getitem__, version=VERSION)

            checkpoint_after = json.loads((lifecycle_root / "checkpoint.json").read_bytes())
            report_after = json.loads((lifecycle_root / "report.json").read_bytes())
            self.assertEqual(_without_volatile(checkpoint_after, "updatedAt"), _without_volatile(checkpoint_before, "updatedAt"))
            self.assertEqual(_without_volatile(report_after, "generatedAt"), _without_volatile(report_before, "generatedAt"))
            self.assertEqual((lifecycle_root / SECOND / "latest.json").read_bytes(), manifest_before)
            self.assertEqual(checkpoint_after["issuesVerified"], 2)  # not incremented on rerun
            self.assertEqual(len(report_after["issues"]), 2)
            self.assertEqual(len(report_after["records"]), 2)
            # Re-validate.
            self.assertIsNotNone(service.read_checkpoint(lifecycle_root))

    def test_rerun_does_not_rescan_or_refetch_archived_issues(self):
        files = fixture_files()
        with TemporaryDirectory() as sandbox:
            root, _ = self.build(sandbox, files)
            lifecycle_root = root / "lifecycle"
            before = sorted(p.relative_to(lifecycle_root).as_posix() for p in lifecycle_root.rglob("*") if p.is_file())

            requested = []

            def offline(url):
                requested.append(url)
                raise AssertionError(f"rerun rescanned archived source: {url}")

            seed.build_seed(root, [FIRST, SECOND], fetch=offline, version=VERSION)

            self.assertEqual(requested, [])  # no network / no re-acquisition of verified issues
            after = sorted(p.relative_to(lifecycle_root).as_posix() for p in lifecycle_root.rglob("*") if p.is_file())
            self.assertEqual(len(after), len(before))  # no rescan, no duplicated retained sources
            self.assertEqual(service.read_checkpoint(lifecycle_root)["issuesVerified"], 2)

    def test_bounded_issue_set_is_required(self):
        with TemporaryDirectory() as sandbox:
            with self.assertRaisesRegex(ValueError, "No bounded regular Part II issues"):
                seed.build_seed(Path(sandbox) / "seed", [], fetch=lambda url: b"", version=VERSION)


if __name__ == "__main__":
    unittest.main()
