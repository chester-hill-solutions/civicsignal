import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("consultation_submissions", ROOT / "scripts/consultation-submissions.py")
intake = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(intake)


class ConsultationSubmissionIntakeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.output = Path(self.temp.name) / "archive" / "manifest.json"
        self.ids = ["58d185c6-b5d6-472f-bc2e-15a29bf5ce63", "32a8bf46-283d-438b-b23b-32a485fbd251"]
        self.pkg = {"id": intake.PACKAGE_ID, "title": "Pinned consultation", "metadata_modified": "2024-11-21",
                    "organization": {"id": intake.EXPECTED_PUBLISHER_ID, "title": "Treasury Board of Canada Secretariat"}, "resources": [
            {"id": self.ids[0], "url": intake.DOWNLOAD_PREFIX + self.ids[0] + "/download/sample.pdf", "format": "PDF", "language": "en", "created": "2023-06-01"},
            {"id": self.ids[1], "url": intake.DOWNLOAD_PREFIX + self.ids[1] + "/download/sample.rtf", "format": "RTF", "language": "en"}]}

    def fake_fetch(self, url, limit):
        if url == intake.API:
            return json.dumps({"success": True, "result": self.pkg}).encode(), "application/json"
        if url.endswith("sample.pdf"):
            return b"%PDF-1.4\nbody\n%%EOF", "application/pdf"
        return b"{\\rtf1 body}", "application/rtf"

    def test_archives_declared_originals_and_verifies_local_replay(self):
        result = intake.collect(self.output, fetcher=self.fake_fetch, observed_at="2026-11-28T18:00:00+00:00")
        self.assertEqual(result["coverage"]["resourceIds"], sorted(self.ids))
        self.assertEqual(result["coverage"]["verifiedOriginals"], 2)
        self.assertTrue(result["coverage"]["complete"])
        self.assertEqual(result["coverage"]["outcomeSubstantiveSubmissionCount"], 78)
        self.assertEqual(len(intake.verify_archive(self.output)["records"]), 2)

    def test_rejects_unpinned_package_publisher_and_unapproved_url(self):
        bad = dict(self.pkg, id="another-package")
        with self.assertRaisesRegex(ValueError, "identity"):
            intake.package_metadata(lambda *_: (json.dumps({"success": True, "result": bad}).encode(), "application/json"))
        wrong_publisher = dict(self.pkg, organization={"id": "00000000-0000-0000-0000-000000000000"})
        with self.assertRaisesRegex(ValueError, "publisher"):
            intake.package_metadata(lambda *_: (json.dumps({"success": True, "result": wrong_publisher}).encode(), "application/json"))
        resource = dict(self.pkg["resources"][0], url="https://example.com/file.pdf")
        with self.assertRaisesRegex(ValueError, "configured publisher"):
            intake.resource_url(resource)

    def test_format_magic_and_media_type_are_both_checked(self):
        with self.assertRaisesRegex(ValueError, "PDF"):
            intake.validate_original(b"{\\rtf1 nope}", "PDF", "application/pdf")
        with self.assertRaisesRegex(ValueError, "RTF"):
            intake.validate_original(b"%PDF-1.4\n%%EOF", "RTF", "application/rtf")

    def test_failed_originals_raise_aggregate_failure_without_publishing(self):
        def failing(url, limit):
            if url == intake.API:
                return json.dumps({"success": True, "result": self.pkg}).encode(), "application/json"
            return b"not a PDF", "application/pdf"
        with self.assertRaises(intake.AcquisitionFailure) as caught:
            intake.collect(self.output, fetcher=failing, observed_at="2026-11-28T18:00:00Z")
        self.assertEqual(len(caught.exception.failures), 2)
        self.assertEqual(caught.exception.status_counts, {"transport-or-validation": 2})
        self.assertFalse(self.output.exists())

    def test_reacquires_same_resource_id_when_publisher_bytes_change(self):
        first = intake.collect(self.output, fetcher=self.fake_fetch, observed_at="2026-11-28T18:00:00Z")
        old_digest = next(r["original"]["sha256"] for r in first["records"] if r["format"] == "PDF")
        def changed(url, limit):
            if url == intake.API:
                return json.dumps({"success": True, "result": self.pkg}).encode(), "application/json"
            if url.endswith("sample.pdf"):
                return b"%PDF-1.4\nreplacement\n%%EOF", "application/pdf"
            return b"{\\rtf1 body}", "application/rtf"
        second = intake.collect(self.output, fetcher=changed, observed_at="2026-11-28T19:00:00Z")
        new_digest = next(r["original"]["sha256"] for r in second["records"] if r["format"] == "PDF")
        self.assertNotEqual(old_digest, new_digest)

    def test_failed_refresh_leaves_previous_manifest_unchanged(self):
        intake.collect(self.output, fetcher=self.fake_fetch, observed_at="2026-11-28T18:00:00Z")
        previous = self.output.read_bytes()
        def failing(url, limit):
            if url == intake.API:
                return json.dumps({"success": True, "result": self.pkg}).encode(), "application/json"
            raise intake.PublisherResponseError(503)
        with self.assertRaises(intake.AcquisitionFailure) as caught:
            intake.collect(self.output, fetcher=failing, observed_at="2026-11-28T19:00:00Z")
        self.assertEqual(caught.exception.status_counts, {"503": 2})
        self.assertEqual(self.output.read_bytes(), previous)


if __name__ == "__main__":
    unittest.main()
