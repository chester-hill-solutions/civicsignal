import importlib.util
from io import BytesIO
import json
from pathlib import Path
import sys
import unittest
from zipfile import ZipFile

from services.publications.run import validate_candidate


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("fiscal_monitor", SCRIPTS / "fiscal-monitor.py")
fiscal = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(fiscal)


class FiscalMonitorTests(unittest.TestCase):
    def test_collects_reports_before_their_data_bundle_is_listed(self):
        urls = {language: f"{root}/2026/09.html" for language, root in fiscal.HTML_ROOT.items()}
        issued = "2026-11-27"
        titles = {"en": "The Fiscal Monitor", "fr": "La revue financière"}
        sources = {
            fiscal.PUBLICATIONS: json.dumps({"data": [{
                "pub-type": "Fiscal Monitor", "frequency": "Monthly", "pub-date": issued,
                "link": urls["en"], "link-fr": urls["fr"], "title": titles["en"], "title-fr": titles["fr"],
            }]}).encode(),
            fiscal.DATA: json.dumps({"success": True, "result": {
                "id": fiscal.DATASET, "organization": {"name": "fin"}, "resources": [],
            }}).encode(),
        }
        for language, heading in (("en", "Table 1"), ("fr", "Tableau 1")):
            sources[urls[language]] = (
                f'<meta name="dcterms.issued" content="{issued}"><h1>{titles[language]}</h1>'
                f'<table><caption>{heading}<br>Balance</caption>'
                '<tr><th colspan="2">Total</th></tr><tr><td>4</td><td>5</td></tr></table>'
            ).encode()

        packet = fiscal.collect(None, sources.__getitem__)
        self.assertEqual(packet["coverage"]["periodsWithoutListedBundle"], ["2026-09"])
        self.assertEqual(packet["coverage"]["editionsPerLanguage"], 1)
        record = packet["records"][0]
        self.assertIsNone(record["dataBundle"])
        french = record["editions"]["fr"]["tables"]["1"]
        self.assertEqual(french["caption"], "Tableau 1 Balance")
        self.assertEqual(french["rows"][0][0]["colspan"], "2")

    def test_rejects_a_bundle_with_an_unexpected_member(self):
        archive = BytesIO()
        with ZipFile(archive, "w") as bundle:
            bundle.writestr("subfolder/table.csv", "category,value\na,1\n")
        with self.assertRaisesRegex(ValueError, "unexpected member inventory"):
            fiscal.verify_zip(archive.getvalue())

    def test_retains_prior_publication_if_a_verified_bundle_is_lost(self):
        candidate = {"publicationYear": 2026, "coverage": {"complete": True},
                     "records": [{"id": "2026-08", "dataBundle": None}]}
        previous = {**candidate, "records": [{"id": "2026-08", "dataBundle": {"url": "official"}}]}
        with self.assertRaisesRegex(ValueError, "previously verified data bundle is missing"):
            validate_candidate("fiscal-monitor", candidate, previous)
