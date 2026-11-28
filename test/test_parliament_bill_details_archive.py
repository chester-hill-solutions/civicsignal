"""Check that the private detail phase cannot hold a verified base publication."""

import importlib.util
from functools import partial
from hashlib import sha256
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from test_parliament_bill_details import fixture


SCRIPT = Path(__file__).resolve().parents[1] / "services" / "parliament" / "run.py"
SPEC = importlib.util.spec_from_file_location("parliament_archive", SCRIPT)
parliament = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(parliament)


def seed_catalogue(archive, count):
    rows = []
    for number in range(1, count + 1):
        for language, route in (("en", "bill"), ("fr", "projet-de-loi")):
            key = f"c-{number}"
            rows.append({"key": key, "language": language, "details": {"legisInfoId": number, "status": "published"},
                         "url": f"https://www.parl.ca/legisinfo/{language}/{route}/45-1/{key}"})
    body = json.dumps({"session": "45-1", "collection": "bills", "records": rows, "sources": [{}]}).encode()
    digest = sha256(body).hexdigest()
    parliament.atomic_write(archive / "sources" / "inventories" / "bills" / f"{digest}.json", body)
    parliament.atomic_write(archive / "bills.json", body)
    return digest


class ParliamentBillDetailArchiveTest(unittest.TestCase):
    def test_large_html_bound_applies_only_to_official_bill_versions(self):
        collector = parliament.runpy.run_path(str(parliament.BILL_DETAILS_SCRIPT))
        sources = fixture()
        version = "https://www.parl.ca/documentviewer/en/45-1/bill/C-5/first-reading"
        metadata = "https://www.parl.ca/legisinfo/en/bill/45-1/c-5/json"
        metadata_limit = 4 * 1024**2
        self.assertEqual(collector["source_policy"](version), (("text/html",), 16 * 1024**2))
        self.assertEqual(collector["source_policy"](metadata), (("application/json", "text/json"), metadata_limit))
        with self.assertRaisesRegex(ValueError, "Invalid LEGISinfo acquisition URL"):
            collector["source_policy"](version.replace("www.parl.ca", "www.example.com"))
        sources[version] += b" " * metadata_limit
        collect = partial(collector["collect"], bills=("C-5",))
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "bill.json"
            packet = collector["archive_inventory"](output, parliament.SESSION, collect, sources.__getitem__)
            digest = sha256(output.read_bytes()).hexdigest()
            self.assertEqual(parliament.verify_bill_details(output.parent, digest, ("C-5",), collector), packet)
            sources[metadata] += b" " * metadata_limit
            collector["archive_inventory"](output, parliament.SESSION, collect, sources.__getitem__)
            digest = sha256(output.read_bytes()).hexdigest()
            with self.assertRaisesRegex(ValueError, "Invalid retained bill detail source size"):
                parliament.verify_bill_details(output.parent, digest, ("C-5",), collector)

    def test_bounded_batch_advances_past_failed_bill_and_retains_verified_records(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = Path(directory) / "archive"
            seed_catalogue(archive, 12)
            failed = {"c-2"}

            def attempt(_archive, _target, key, identity, _catalogue, previous, _collect):
                if key in failed:
                    return {"billNumber": key.upper(), "status": "degraded", "reason": "HTTP 503", "lastVerified": previous}
                publication = {"billNumber": key.upper(), "catalogueFingerprint": identity["fingerprint"]}
                return {"billNumber": key.upper(), "status": "verified", "publication": publication}

            with patch.object(parliament, "refresh_bill", side_effect=attempt):
                first = parliament.bill_details(archive, 1)
                self.assertEqual([result["billNumber"] for result in first["selected"]], [f"C-{n}" for n in range(1, 9)])
                self.assertEqual(first["coverage"], {"discovered": 12, "verified": 7, "pending": 4, "failed": 1, "retained": 7})
                self.assertEqual(first["status"], "degraded")
                failed.clear()
                failed.add("c-1")
                second = parliament.bill_details(archive, 2)
            self.assertEqual([result["billNumber"] for result in second["selected"][:5]],
                             ["C-2", *(f"C-{n}" for n in range(9, 13))])
            self.assertEqual(len(second["selected"]), 8)
            self.assertEqual(second["coverage"], {"discovered": 12, "verified": 12, "pending": 0, "failed": 0, "retained": 12})
            self.assertEqual(second["selected"][5]["lastVerified"], first["selected"][0]["publication"])
            state = json.loads((archive / parliament.BILL_DETAILS_ROOT / "latest.json").read_bytes())
            self.assertEqual(state["attempts"]["c-1"]["checkedAt"], 2)
            self.assertEqual(state["attempts"]["c-1"]["lastVerified"], first["selected"][0]["publication"])

    def test_catalogue_changes_get_priority_without_starving_unattempted_bills(self):
        identities = {f"c-{n}": {"fingerprint": "fresh"} for n in range(1, 21)}
        attempts = {f"c-{n}": {"fingerprint": "old", "checkedAt": 1} for n in range(10, 20)}
        self.assertEqual(parliament.select_bills(identities, attempts),
                         ["c-10", "c-11", "c-12", "c-13", "c-1", "c-2", "c-3", "c-4"])
        attempts["c-10"]["status"] = "degraded"
        attempts["c-19"] = {"fingerprint": "fresh", "checkedAt": 2, "status": "degraded"}
        attempts["c-20"] = {"fingerprint": "fresh", "checkedAt": 3, "status": "degraded"}
        self.assertEqual(parliament.select_bills(identities, attempts),
                         ["c-19", "c-10", "c-11", "c-12", "c-1", "c-2", "c-3", "c-4"])

    def test_detail_failure_preserves_previous_pointer_and_base_eligibility(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = Path(directory)
            archive = workspace / "archive"
            latest = archive / parliament.BILL_DETAILS_ROOT / "latest.json"
            digest = seed_catalogue(archive, 1)
            identity = parliament.bill_identities(archive, digest)["c-1"]
            previous = {"manifestSha256": "a" * 64, "catalogueFingerprint": identity["fingerprint"]}
            state = {"schemaVersion": 2, "session": "45-1", "attempts": {"c-1": {
                "checkedAt": 1, "fingerprint": identity["fingerprint"], "status": "verified", "lastVerified": previous,
            }}}
            parliament.atomic_write(latest, json.dumps(state).encode())
            with (
                patch.object(parliament, "WORKSPACE", workspace),
                patch.object(parliament, "Archive") as archive_transport,
                patch.object(parliament, "acquire"),
                patch.object(parliament, "verify_archive", return_value=({name: {} for name in range(7)}, 12)),
                patch.object(parliament, "check_serving", return_value=2),
                patch.object(parliament, "command", side_effect=RuntimeError("publisher returned HTTP 503")),
            ):
                result = parliament.refresh({"inputState": {"key": "seed"}, "scheduledTime": 1795739820000})
            restored = json.loads(latest.read_bytes())
            self.assertEqual(restored["attempts"]["c-1"]["lastVerified"], previous)
            self.assertEqual(result["state"], archive_transport.return_value.snapshot.return_value)
            report = archive_transport.return_value.document.call_args.args[1]
            self.assertEqual(report["verifiedCollections"], 7)
            self.assertTrue(report["complete"])
            self.assertEqual(report["billDetails"]["selected"][0]["lastVerified"], previous)
            self.assertEqual(report["billDetails"]["status"], "degraded")
            self.assertIn("HTTP 503", report["billDetails"]["selected"][0]["reason"])


if __name__ == "__main__":
    unittest.main()
