import importlib.util
import gzip
import json
from pathlib import Path
import shutil
import tempfile
import unittest
import sys
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "parliament-bills.py"
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
SPEC = importlib.util.spec_from_file_location("parliament_bills", SCRIPT)
bills = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bills)


def item(number="C-1", en="An Act", fr="Loi", status_en="Introduced", status_fr="Présenté", **extra):
    record = {
        "NumberCode": number,
        "Id": 27,
        "ParliamentNumber": 45,
        "SessionNumber": 1,
        "LongTitleEn": en,
        "LongTitleFr": fr,
        "StatusNameEn": status_en,
        "StatusNameFr": status_fr,
    }
    record.update(extra)
    return record


def listing(session, results):
    return (f'<input name="parlsession" value="{session}">'
            f'<a data-input="parlsession" data-value="{session}">Session</a><span>{results}</span>').encode()


class ParliamentBillsTest(unittest.TestCase):
    def test_builds_bilingual_records_with_lowercase_keys_and_official_urls(self):
        record = item(PassedHouseFirstReadingDateTime="2025-06-02T12:00:00-04:00")
        rows = bills.build_records("45-1", {"en": [record], "fr": [record]})
        self.assertEqual([(r["key"], r["language"]) for r in rows], [("c-1", "en"), ("c-1", "fr")])
        self.assertEqual(rows[0]["title"], "An Act")
        self.assertEqual(rows[0]["summary"], "Introduced")
        self.assertEqual(rows[1]["title"], "Loi")
        self.assertEqual(rows[1]["summary"], "Présenté")
        self.assertEqual(rows[0]["date"], "2025-06-02")
        self.assertEqual(rows[0]["url"], "https://www.parl.ca/legisinfo/en/bill/45-1/c-1")
        self.assertEqual(rows[1]["url"], "https://www.parl.ca/legisinfo/fr/projet-de-loi/45-1/c-1")

    def test_date_is_null_when_no_first_reading_date_is_published(self):
        self.assertIsNone(bills.first_reading_date(item()))

    def test_date_uses_utc_calendar_date_for_official_timestamp(self):
        self.assertEqual(
            bills.first_reading_date(item(PassedSenateFirstReadingDateTime="2025-05-26T20:00:00-04:00")),
            "2025-05-27",
        )

    def test_reads_french_catalogue_total(self):
        with patch.object(bills, "fetch", return_value=listing("45-1", "Résultats 1-60 de 201")):
            self.assertEqual(bills.page_total("45-1", "fr"), 201)

    def test_historical_session_requests_filtered_edition_and_replays(self):
        sources = {
            'https://www.parl.ca/legisinfo/en/bills?parlsession=44-1': listing('44-1', 'Results 1-1 of 1'),
            'https://www.parl.ca/legisinfo/fr/projets-de-loi?parlsession=44-1': listing('44-1', 'Résultats 1-1 de 1'),
            'https://www.parl.ca/legisinfo/en/bills/json?parlsession=44-1': json.dumps([item(ParliamentNumber=44)]).encode(),
            'https://www.parl.ca/legisinfo/fr/projets-de-loi/json?parlsession=44-1': json.dumps([item(ParliamentNumber=44)]).encode(),
        }
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / 'catalogue.json'
            bills.archive_inventory(output, '44-1', bills.acquire_compressed, lambda url: gzip.compress(sources[url]))
            self.assertEqual(bills.verify_archive(output)['coverage']['billsByLanguage'], {'en': 1, 'fr': 1})
        with self.assertRaisesRegex(ValueError, 'different selected session'):
            bills.page_total('44-1', 'en', lambda _: listing('45-1', 'Results 1-1 of 1'))

    def test_rejects_duplicate_and_wrong_session_rows(self):
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            bills.validate_inventory_rows("45-1", "en", [item(), item()])

    def test_keeps_distinct_suffixed_bill_numbers(self):
        data = [item(number, Id=identifier, ParliamentNumber=37, SessionNumber=2)
                for identifier, number in enumerate(('C-10B', 'C-10', 'C-10A'), 1)]
        inventory = bills.validate_inventory_rows('37-2', 'en', data)
        records = bills.build_records('37-2', {'en': inventory, 'fr': inventory})
        self.assertEqual([r['key'] for r in records if r['language'] == 'en'], ['c-10', 'c-10a', 'c-10b'])
        self.assertEqual(len({r['details']['legisInfoId'] for r in records}), 3)

    def test_rejects_mismatched_language_inventories(self):
        with self.assertRaisesRegex(ValueError, "different bill inventories"):
            bills.build_records("45-1", {"en": [item()], "fr": [item("S-1")]})

    def test_rejects_incomplete_export_against_catalogue_result_total(self):
        data = [item()]
        with patch.object(bills, "source_inventory", side_effect=[data, data]), patch.object(
            bills, "page_total", side_effect=[2, 2]
        ):
            with self.assertRaisesRegex(ValueError, "do not match"):
                bills.acquire("45-1")

    def test_rejects_different_cutoffs_even_with_matching_bill_numbers(self):
        with self.assertRaisesRegex(ValueError, "Conflicting"):
            bills.build_records("45-1", {"en": [item()], "fr": [item(status_en="Royal assent")]})
        with self.assertRaisesRegex(ValueError, "Unexpected session"):
            bills.validate_inventory_rows("45-1", "en", [item(SessionNumber=2)])

    def test_atomic_save_writes_valid_json(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "catalogue.json"
            payload = {"session": "45-1", "collection": "bills", "records": []}
            bills.save_atomic(output, payload)
            self.assertEqual(json.loads(output.read_text()), payload)
            self.assertEqual(list(Path(directory).glob("*.tmp")), [])


def minimal_pdf(text):
    """Build a one-page PDF so the Poppler path is exercised without a fixture."""
    content = ("BT /F1 14 Tf 72 720 Td (" + text + ") Tj ET").encode("cp1252")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
        b"/Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n" % len(content) + content + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    ]
    out, offsets = bytearray(b"%PDF-1.4\n"), []
    for number, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % number + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n" % (len(objects) + 1) + b"0000000000 65535 f \n"
    for offset in offsets:
        out += b"%010d 00000 n \n" % offset
    out += (b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n"
            % (len(objects) + 1, xref))
    return bytes(out)


class BillIdentityTest(unittest.TestCase):
    def test_identity_is_canonical_across_number_case_and_legisinfo_routes(self):
        expected = bills.bill_identity("45-1", "C-5")
        self.assertEqual(expected["key"], "45-1/c-5")
        self.assertEqual(expected["billNumber"], "C-5")
        self.assertEqual(expected["chamber"], "house")
        self.assertEqual(expected["amendmentPrefix"], "45-1/C-5")
        self.assertEqual(expected["urls"], {
            "en": "https://www.parl.ca/legisinfo/en/bill/45-1/c-5",
            "fr": "https://www.parl.ca/legisinfo/fr/projet-de-loi/45-1/c-5",
        })
        for number in ("c-5", "C-5"):
            self.assertEqual(bills.bill_identity("45-1", number), expected)
        with self.assertRaises(ValueError):
            bills.bill_identity("45-1", " c-5 ")
        for url in expected["urls"].values():
            self.assertEqual(bills.bill_identity_from_url(url), expected)

    def test_senate_bills_and_suffixes_keep_their_own_identity(self):
        senate = bills.bill_identity("45-1", "s-5")
        self.assertEqual(senate["chamber"], "senate")
        self.assertEqual(senate["key"], "45-1/s-5")
        self.assertNotEqual(senate["key"], bills.bill_identity("45-1", "C-5")["key"])
        self.assertEqual(bills.bill_identity("37-2", "C-10A")["key"], "37-2/c-10a")
        self.assertNotEqual(bills.bill_identity("37-2", "C-10A")["key"],
                            bills.bill_identity("37-2", "C-10")["key"])

    def test_session_is_part_of_identity_so_reused_numbers_do_not_merge(self):
        # The 44-1 decision replay cites the 42-1 C-48 ID as the publisher's own
        # wrong target; session-scoped keys keep the two bills apart.
        self.assertEqual(bills.bill_identity_from_url("https://www.parl.ca/legisinfo/en/bill/44-1/c-48")["key"],
                         "44-1/c-48")
        self.assertEqual(bills.bill_identity_from_url("https://www.parl.ca/legisinfo/en/bill/42-1/c-48")["key"],
                         "42-1/c-48")

    def test_rejects_invalid_identity_inputs(self):
        with self.assertRaises(ValueError):
            bills.bill_identity("45", "C-5")
        with self.assertRaises(ValueError):
            bills.bill_identity("45-1", "C-0")
        with self.assertRaises(ValueError):
            bills.bill_identity("45-1", "C-5", legisinfo_id=0)
        with self.assertRaises(ValueError):
            bills.bill_identity_from_url("https://www.parl.ca/legisinfo/en/bill/45-1/c-5?x=1")
        with self.assertRaises(ValueError):
            bills.bill_identity_from_url("https://example.com/legisinfo/en/bill/45-1/c-5")

    def test_record_identity_groups_stage_records_under_the_bill_key(self):
        self.assertEqual(bills.amendment_identity([
            {"id": "45-1/C-5/house-report/1"},
            {"id": "45-1/C-5/TRAN/report-1/1"},
            {"id": "45-1/C-5/senate-third/1"},
            {"id": "45-1/C-5/house-report/2"},
        ]), [{"key": "45-1/c-5", "stages": ["TRAN", "house-report", "senate-third"]}])
        # A stage record must spell the bill prefix exactly as the publisher does.
        with self.assertRaises(ValueError):
            bills.record_identity("45-1/c-5/house-report/1")
        with self.assertRaises(ValueError):
            bills.record_identity("C-5/house-report/1")

    def test_identity_index_pairs_bilingual_rows_and_detects_collisions(self):
        rows = bills.build_records("45-1", {"en": [item("C-5", Id=11)], "fr": [item("C-5", Id=11)]})
        index = bills.identity_index("45-1", rows)
        self.assertEqual(list(index["byKey"]), ["45-1/c-5"])
        self.assertEqual(index["byKey"]["45-1/c-5"]["languages"], ["en", "fr"])
        self.assertEqual(bills.identity_coverage(index), {
            "bills": 1, "legisInfoIds": 1, "byChamber": {"house": 1, "senate": 0}, "collisions": 0})

        conflicting = rows + [dict(rows[0], details={"legisInfoId": 12})]
        collisions = bills.identity_index("45-1", conflicting)["collisions"]
        self.assertEqual(collisions[0]["kind"], "multiple-legisinfo-ids")
        self.assertEqual(collisions[0]["legisInfoIds"], [11, 12])

    def test_decision_links_verify_against_the_session_scoped_index(self):
        rows = bills.build_records("44-1", {"en": [item("C-48", Id=12426046, ParliamentNumber=44)],
                                            "fr": [item("C-48", Id=12426046, ParliamentNumber=44)]})
        index = bills.identity_index("44-1", rows)
        links = {
            "house": [{"bill": "c-48", "legisInfoId": 12426046,
                       "billUrl": "https://www.parl.ca/legisinfo/en/bill/44-1/c-48"}],
            "senate": [{"bill": "c-48", "legisInfoId": 12426046,
                        "billUrl": "https://www.parl.ca/legisinfo/fr/projet-de-loi/44-1/c-48"}],
        }
        self.assertEqual(bills.verify_decision_links("44-1", links, index),
                         {"houseDistinctBills": 1, "senateDistinctBills": 1,
                          "billsWithDecisionsInBothChambers": ["44-1/c-48"]})
        with self.assertRaisesRegex(ValueError, "does not identify"):
            bills.verify_decision_links("44-1", {"house": [dict(links["house"][0],
                                                                billUrl="https://www.parl.ca/legisinfo/en/bill/42-1/c-48")]})
        with self.assertRaisesRegex(ValueError, "differs from the catalogue"):
            bills.verify_decision_links("44-1", {"house": [dict(links["house"][0], legisInfoId=8936657)]}, index)

    def test_recorded_both_chamber_bills_keep_separate_house_and_senate_keys(self):
        evidence = (Path(__file__).resolve().parents[1] / "docs" / "evidence" / "2026-11-29"
                    / "parliament-44-1-bill-decision-links-replay.json")
        if not evidence.is_file():
            self.skipTest("decision-link evidence is not present")
        report = json.loads(evidence.read_text())
        keys = {bills.bill_identity("44-1", number)["key"]
                for number in report["billsWithRecordedDecisionsInBothChambers"]}
        self.assertEqual(len(keys), len(report["billsWithRecordedDecisionsInBothChambers"]))
        self.assertIn("44-1/c-5", keys)
        self.assertIn("44-1/s-5", keys)
        self.assertEqual({row["billUrl"] for row in report["recoveredPublisherLinkConflicts"]},
                         {"https://www.parl.ca/legisinfo/en/bill/44-1/c-48",
                          "https://www.parl.ca/legisinfo/fr/projet-de-loi/44-1/c-48"})
        for language, target in report["wrongPublishedTargetsByLanguage"].items():
            identity = bills.bill_identity_from_url(target["url"])
            self.assertEqual(identity["key"], "42-1/c-48")
            self.assertNotEqual(identity["key"], bills.bill_identity_from_url(
                f"https://www.parl.ca/legisinfo/{'en/bill' if language == 'en' else 'fr/projet-de-loi'}/44-1/c-48")["key"])


class BillPdfTest(unittest.TestCase):
    def setUp(self):
        if not shutil.which("pdftotext"):
            self.skipTest("Poppler pdftotext is not installed")

    def test_extracts_the_retained_first_reading_original_in_both_languages(self):
        body = minimal_pdf("BILL C-5 FIRST READING PROJET DE LOI C-5 PREMIÈRE LECTURE")
        receipt = bills.extract_bill_original("45-1", "C-5", body)
        self.assertEqual(receipt["kind"], "bill-original")
        self.assertEqual(receipt["bill"], "45-1/c-5")
        self.assertEqual(receipt["url"], "https://www.parl.ca/Content/Bills/451/Government/C-5/C-5_1/C-5_1.PDF")
        self.assertEqual(receipt["pages"], 1)
        self.assertGreater(receipt["characters"], 20)
        self.assertEqual(receipt["markers"], {"en": True, "fr": True})

    def test_accepts_the_publishers_split_french_heading(self):
        # The real C-5_1.PDF prints "PR OJET D E LOI C- 5"; whitespace is not identity.
        body = minimal_pdf("BILL C-5 FIRST READING PR OJET D E LOI C- 5 PREMIÈRE LECTURE")
        self.assertTrue(all(bills.extract_bill_original("45-1", "C-5", body)["markers"].values()))

    def test_rejects_an_original_without_both_language_editions(self):
        with self.assertRaisesRegex(ValueError, "both languages"):
            bills.extract_bill_original("45-1", "C-5", minimal_pdf("BILL C-5 FIRST READING"))

    def test_extracts_the_retained_amendment_package(self):
        body = minimal_pdf("MOTION NO. 1 That Bill C-5 be amended by deleting clause 4")
        receipt = bills.extract_amendment_package(body, "45-1", "C-5", 26)
        self.assertEqual(receipt["kind"], "amendment-package")
        self.assertEqual(receipt["publication"], "house-notices-20")
        self.assertEqual(receipt["noticesPerLanguage"], 26)
        self.assertEqual(receipt["pages"], 1)
        with self.assertRaisesRegex(ValueError, "motions"):
            bills.extract_amendment_package(minimal_pdf("A page with no numbered motions"), "45-1", "C-5", 26)

    def test_rejects_a_body_that_is_not_a_pdf(self):
        with self.assertRaisesRegex(ValueError, "PDF envelope"):
            bills.pdf_text(b"<html>Not a PDF</html>")
        with self.assertRaisesRegex(ValueError, "PDF envelope"):
            bills.pdf_text(minimal_pdf("BILL C-5")[:-4])


if __name__ == "__main__":
    unittest.main()
