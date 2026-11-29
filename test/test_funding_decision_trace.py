import gzip
import hashlib
import importlib.util
import json
import sqlite3
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
SPEC = importlib.util.spec_from_file_location("funding_decision_trace", ROOT / "scripts/funding-decision-trace.py")
trace = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(trace)


class FundingDecisionTraceTest(unittest.TestCase):
    def test_requires_and_verifies_pinned_historical_report(self):
        program = {"id": trace.ARD_ID, "url": trace.ARD_URL,
                   "sections": [{"text": "Part of College and Community Innovation."}]}
        report = b"""<html><body>
        <gcds-heading tag="h2">College and Community Innovation Program (voted)</gcds-heading>
        <table><tr><th>Results achieved</th><td>In 2020-21, the program invested $24.1M in Applied Research and Development Grants.</td></tr></table>
        </body></html>"""
        self.assertIsNone(trace.cci_historical_results(program, None))
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "report.html"
            path.write_bytes(report)
            with patch.object(trace, "CCI_RESULTS_SHA256", hashlib.sha256(report).hexdigest()):
                history = trace.cci_historical_results(program, path)
                self.assertEqual(history["reportedInvestment"], "$24.1M")
                self.assertEqual(history["fiscalYear"], "2020-21")
                self.assertEqual(history["kind"], "historical-program-results")
                unrelated = {**program, "url": "https://www.canada.ca/en/example"}
                self.assertIsNone(trace.cci_historical_results(unrelated, path))
                path.write_bytes(report + b"changed")
                with self.assertRaisesRegex(ValueError, "pinned publisher original"):
                    trace.cci_historical_results(program, path)

    def test_explicit_shared_identifier_joins_synthetic_records(self):
        program = {"url": "https://nserc-crsng.canada.ca/en/funding-opportunity/example",
                   "title": "Example Program", "amount": "$5",
                   "program_code": "https://nserc-crsng.canada.ca/program/CSJ-2027"}
        award = {"prog_name_en": "Unrelated title", "agreement_value": "$500", "program_code": program["program_code"]}
        self.assertEqual(trace.shared_program_identifier(program, award, ["prog_name_en", "agreement_value", "program_code"]),
                         "program_code")

    def test_title_or_amount_similarity_does_not_join(self):
        program = {"url": "https://nserc-crsng.canada.ca/en/funding-opportunity/example",
                   "title": "Example Program", "amount": "$5"}
        award = {"prog_name_en": "Example Program", "agreement_value": "$5"}
        self.assertIsNone(trace.shared_program_identifier(program, award, ["prog_name_en", "agreement_value"]))

    def test_synthetic_archive_uses_exact_resource_shape(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "objects").mkdir()
            csv_raw = ("ref_number,prog_name_en,agreement_value,program_code,owner_org_title,agreement_number,"
                       "agreement_title_en,agreement_start_date,agreement_end_date\n"
                       "NSERC-001,Unrelated title,$500,https://nserc-crsng.canada.ca/program/CSJ-2027,"
                       "Natural Sciences and Engineering Research Council,AG-001,Demo award,2026-01-01,2026-12-31\n").encode()
            digest = hashlib.sha256(csv_raw).hexdigest()
            with gzip.open(root / "objects" / (digest + ".csv.gz"), "wb") as stream:
                stream.write(csv_raw)
            db = sqlite3.connect(root / "publications.sqlite")
            db.execute("CREATE TABLE publications(series TEXT, observed_at TEXT, catalogue_date TEXT, resources TEXT)")
            resource = {"format": "CSV", "id": "grant-resource", "url": "https://open.canada.ca/grants.csv",
                        "sha256": digest, "bytes": len(csv_raw), "rows": 1}
            db.execute("INSERT INTO publications VALUES (?,?,?,?)",
                       ("grant-awards", "2026-11-01T00:00:00Z", "2026-11-01T00:00:00Z", json.dumps([resource])))
            db.commit()
            db.close()
            archive = trace.grant_publication(root)
            self.assertEqual(archive["fields"][:3], ["ref_number", "prog_name_en", "agreement_value"])
            self.assertEqual(archive["resource"]["id"], "grant-resource")
            program = {"url": "https://nserc-crsng.canada.ca/en/funding-opportunity/example",
                       "program_code": "https://nserc-crsng.canada.ca/program/CSJ-2027"}
            links = trace.matching_awards(program, archive, "nserc")
            self.assertEqual(links["matchCount"], 1)
            self.assertEqual(links["records"][0]["ref_number"], "NSERC-001")
            funding = root / "funding.json"
            funding.write_text(json.dumps({"source": "nserc", "observedAt": "2026-11-01T00:00:00Z",
                                           "records": [{"id": "nserc-example", "language": "en",
                                                        "title": "Example Program", "status": "open",
                                                        "url": program["url"], **program}]}))
            replayed = trace.replay(funding, "nserc-example", root)
            self.assertEqual(replayed["grantAward"]["status"], "linked")
            self.assertEqual(replayed["grantAward"]["matches"][0]["ref_number"], "NSERC-001")
            self.assertIsNone(replayed["historicalProgramResults"])

            packet = json.loads(funding.read_text())
            del packet["records"][0]["program_code"]
            packet["records"][0]["title"] = "Unrelated title"
            packet["records"][0]["amount"] = "$500"
            funding.write_text(json.dumps(packet))
            unlinkable = trace.replay(funding, "nserc-example", root)["grantAward"]
            self.assertEqual(unlinkable["status"], "missing")
            self.assertEqual(unlinkable["matchCount"], 0)


if __name__ == "__main__":
    unittest.main()
