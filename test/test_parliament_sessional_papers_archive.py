"""Keep the weekly base publication eligible when sessional-paper metadata fails."""

import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "services" / "parliament" / "run.py"
SPEC = importlib.util.spec_from_file_location("parliament_sessional_archive", SCRIPT)
parliament = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(parliament)


class SessionalPaperArchiveTest(unittest.TestCase):
    def test_failed_derivation_preserves_verified_metadata_and_keeps_base_eligible(self):
        with tempfile.TemporaryDirectory() as temporary:
            workspace = Path(temporary)
            archive = workspace / "archive"
            chamber = {"papers": 0, "bilingualObservations": 0, "unpairedObservations": 0,
                       "verifiedJournalEditions": {"en": 1, "fr": 1},
                       "latestVerifiedJournalDate": {"en": "2026-11-27", "fr": "2026-11-27"},
                       "journalGaps": [], "citationGaps": [], "journalDateMismatches": []}
            body = json.dumps({"collection": "sessional-papers", "coverageKind": "journal-tabling-metadata",
                               "session": "45-1", "records": [], "inputs": {key: {} for key in parliament.CHAMBERS},
                               "coverage": {key: chamber for key in parliament.CHAMBERS}}).encode()
            previous = parliament.sessional_paper_publication(body)
            manifest = archive / previous["manifest"]
            latest = archive / "sessional-papers/latest.json"
            previous_bytes = json.dumps(previous, sort_keys=True).encode()
            parliament.atomic_write(manifest, body)
            parliament.atomic_write(latest, previous_bytes)

            with (
                patch.object(parliament, "WORKSPACE", workspace),
                patch.object(parliament, "Archive") as archive_transport,
                patch.object(parliament, "acquire"),
                patch.object(parliament, "verify_archive", return_value=({key: {} for key in range(7)}, 2)),
                patch.object(parliament, "check_serving", return_value=2),
                patch.object(parliament, "bill_details", return_value={"status": "verified"}),
                patch.object(parliament, "command", side_effect=ValueError("invalid retained Journal edition")),
            ):
                result = parliament.refresh({"inputState": {"key": "seed"}, "scheduledTime": 1795739820000})
            self.assertEqual(latest.read_bytes(), previous_bytes)
            self.assertEqual(manifest.read_bytes(), body)
            self.assertEqual(result["state"], archive_transport.return_value.snapshot.return_value)
            report = archive_transport.return_value.document.call_args.args[1]
            self.assertEqual(report["verifiedCollections"], 7)
            self.assertEqual(report["billDetails"], {"status": "verified"})
            self.assertEqual(report["sessionalPapers"]["lastVerified"], previous)
            self.assertEqual(report["sessionalPapers"]["status"], "degraded")
            self.assertIn("invalid retained Journal edition", report["sessionalPapers"]["reason"])


if __name__ == "__main__":
    unittest.main()
