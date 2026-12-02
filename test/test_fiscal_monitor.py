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


def workbook_bytes():
    archive = BytesIO()
    with ZipFile(archive, "w") as bundle:
        bundle.writestr(
            "xl/workbook.xml",
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            '<sheets><sheet name="Sheet1" r:id="rId1"/></sheets></workbook>',
        )
        bundle.writestr(
            "xl/_rels/workbook.xml.rels",
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
        )
        bundle.writestr(
            "xl/worksheets/sheet1.xml",
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>value</t></is></c></row>'
            "</sheetData></worksheet>",
        )
    return archive.getvalue()


class FiscalMonitorTests(unittest.TestCase):
    def _valid_zip(self):
        archive = BytesIO()
        with ZipFile(archive, "w") as bundle:
            bundle.writestr("table1.csv", "category,value\na,1\n")
        return archive.getvalue()

    def test_accepts_a_workbook_member_in_a_bundle(self):
        archive = BytesIO()
        with ZipFile(archive, "w") as bundle:
            bundle.writestr("table1.csv", "category,value\na,1\n")
            bundle.writestr("2025-01.xlsx", workbook_bytes())
        self.assertEqual(
            fiscal.verify_zip(archive.getvalue()),
            {"table1.csv": 2, "2025-01.xlsx": 1},
        )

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
                "id": fiscal.DATASET, "title": "The Fiscal Monitor: 2026",
                "organization": {"name": "fin"}, "resources": [],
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
        rolled = fiscal.collect(None, sources.__getitem__, year="2027")
        self.assertEqual(rolled["publicationYear"], 2026)
        self.assertEqual(rolled["coverage"]["latestPeriod"], "2026-09")
        record = packet["records"][0]
        self.assertIsNone(record["dataBundle"])
        french = record["editions"]["fr"]["tables"]["1"]
        self.assertEqual(french["caption"], "Tableau 1 Balance")
        self.assertEqual(french["rows"][0][0]["colspan"], "2")

    def test_2027_year_option_selects_period_and_bundle_pattern(self):
        urls = {language: f"{root}/2027/09.html" for language, root in fiscal.HTML_ROOT.items()}
        issued = "2027-11-27"
        titles = {"en": "The Fiscal Monitor", "fr": "La revue financière"}
        resource_id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
        dataset_id = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
        zip_root = f"https://open.canada.ca/data/dataset/{dataset_id}/resource/"
        bundle_url = f"{zip_root}{resource_id}/download/2027-09.zip"
        old_bundle_url = f"{zip_root}{resource_id}/download/2026-09.zip"
        sources = {
            fiscal.PUBLICATIONS: json.dumps({"data": [{
                "pub-type": "Fiscal Monitor", "frequency": "Monthly", "pub-date": issued,
                "link": urls["en"], "link-fr": urls["fr"], "title": titles["en"], "title-fr": titles["fr"],
            }]}).encode(),
            fiscal.search_url("2027"): json.dumps({"success": True, "result": {"results": [{
                "id": dataset_id, "title": "The Fiscal Monitor: 2027",
                "organization": {"name": "fin"},
            }]}}).encode(),
            fiscal.package_url(dataset_id): json.dumps({"success": True, "result": {
                "id": dataset_id, "title": "The Fiscal Monitor: 2027",
                "organization": {"name": "fin"}, "resources": [
                    {"id": resource_id, "format": "ZIP", "url": bundle_url, "language": ["en", "fr"]},
                    {"id": resource_id, "format": "ZIP", "url": old_bundle_url, "language": ["en", "fr"]},
                ],
            }}).encode(),
        }
        for language, heading in (("en", "Table 1"), ("fr", "Tableau 1")):
            sources[urls[language]] = (
                f'<meta name="dcterms.issued" content="{issued}"><h1>{titles[language]}</h1>'
                f'<table><caption>{heading}<br>Balance</caption>'
                '<tr><th colspan="2">Total</th></tr><tr><td>4</td><td>5</td></tr></table>'
            ).encode()
        sources[bundle_url] = self._valid_zip()

        packet = fiscal.collect(None, sources.__getitem__, year="2027")
        self.assertEqual(packet["publicationYear"], 2027)
        self.assertEqual(packet["coverage"]["latestPeriod"], "2027-09")
        self.assertEqual(packet["records"][0]["dataBundle"]["url"], bundle_url)

    def test_reports_survive_when_the_annual_dataset_is_not_published_yet(self):
        urls = {language: f"{root}/2027/09.html" for language, root in fiscal.HTML_ROOT.items()}
        issued = "2027-11-27"
        titles = {"en": "The Fiscal Monitor", "fr": "La revue financière"}
        sources = {
            fiscal.PUBLICATIONS: json.dumps({"data": [{
                "pub-type": "Fiscal Monitor", "frequency": "Monthly", "pub-date": issued,
                "link": urls["en"], "link-fr": urls["fr"], "title": titles["en"], "title-fr": titles["fr"],
            }]}).encode(),
            fiscal.search_url("2027"): json.dumps({
                "success": True, "result": {"results": []},
            }).encode(),
        }
        for language, heading in (("en", "Table 1"), ("fr", "Tableau 1")):
            sources[urls[language]] = (
                f'<meta name="dcterms.issued" content="{issued}"><h1>{titles[language]}</h1>'
                f'<table><caption>{heading}<br>Balance</caption>'
                '<tr><th colspan="2">Total</th></tr><tr><td>4</td><td>5</td></tr></table>'
            ).encode()
        packet = fiscal.collect(None, sources.__getitem__, year="2027")
        self.assertEqual(packet["publicationYear"], 2027)
        self.assertIsNone(packet["records"][0]["dataBundle"])
        self.assertEqual(packet["coverage"]["periodsWithoutListedBundle"], ["2027-09"])

    def test_validate_candidate_accepts_publication_year_change(self):
        candidate = {"publicationYear": 2027, "coverage": {"complete": True}, "records": []}
        previous = {"publicationYear": 2026, "coverage": {"complete": True}, "records": []}
        validate_candidate("fiscal-monitor", candidate, previous)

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
