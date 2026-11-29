"""Tests for the bilingual Copyright Board active-case archive and replay."""
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "copyright-board-cases.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("copyright_board_cases", SCRIPT)
cb = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(cb)


def fixtures():
    pages = {}
    for lang, url in cb.INDEXES.items():
        title = "Active cases | Copyright Board of Canada" if lang == "en" else "Dossiers actifs | Commission du droit d'auteur du Canada"
        rows = ("<tr><td headers='case-id'>PT25-12</td><td headers='matter'><a href='https://decisions.cb-cda.gc.ca/cb-cda/case-details/en/item/522231/index.do'>SOCAN Tariff 22.G – Internet – Game Services (2020-2026)</a></td><td headers='initiated'>2025-10-02</td></tr>"
                "<tr><td headers='case-id'>PT25-12</td><td headers='matter'><a href='https://decisions.cb-cda.gc.ca/cb-cda/case-details/en/item/522232/index.do'>SOCAN Tariff 22.H – Internet (2021-2026)</a></td><td headers='initiated'>2025-10-03</td></tr>"
                if lang == "en" else
                "<tr><td headers='case-id'>PT25-12</td><td headers='matter'><a href='https://decisions.cb-cda.gc.ca/cb-cda/case-details/fr/item/522231/index.do'>Tarif 22.G de la SOCAN – Internet – Services de jeux (2020-2026)</a></td><td headers='initiated'>2025-10-02</td></tr>")
        pages[url] = f"<html lang='{lang}'><head><title>{title}</title></head><body><table><thead><tr><th id='case-id'>Case Number</th><th id='matter'>Matter / Proceeding Name</th><th id='initiated'>Date Proceeding Commenced</th></tr></thead><tbody>{rows}</tbody></table></body></html>".encode()
    for item, lang in (("522231", "en"), ("522232", "en"), ("522231", "fr")):
        url = f"https://decisions.cb-cda.gc.ca/cb-cda/case-details/{lang}/item/{item}/index.do"
        pages[url] = f"<html lang='{lang}'><head><title>PT25-12 – Tariff title (2020-2029)</title></head><body><main><p>Notice issued on January 12, 2026.</p><a href='/cb-cda/documents/notice.pdf'>Notice PDF</a></main></body></html>".encode()
    pages["https://decisions.cb-cda.gc.ca/cb-cda/documents/notice.pdf"] = b"%PDF-1.4\nboard document\n%%EOF"
    return pages


class CopyrightBoardCasesTest(unittest.TestCase):
    def test_bilingual_rows_documents_and_byte_replay(self):
        pages = fixtures()
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "latest.json"
            packet = cb.archive_inventory(output, None, cb.collect, pages.__getitem__)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["caseRecords"], 1)
            self.assertEqual(packet["coverage"]["distinctPendingRows"], 3)
            rows = packet["records"][0]["editions"]["en"]
            self.assertEqual(len(rows), 2)
            self.assertEqual(rows[0]["proceduralDatesAsPublished"], [{"fieldAsPublished": "Date Proceeding Commenced", "valueAsPublished": "2025-10-02"}])
            self.assertEqual(rows[0]["titlePeriodsAsPublished"], ["2020-2026"])
            self.assertEqual(rows[0]["linkedSources"][0]["titlePeriodsAsPublished"], ["2020-2029"])
            self.assertEqual(rows[0]["linkedSources"][0]["explicitDatesAsPublished"], ["January 12, 2026"])
            self.assertEqual(cb.verify_archive(output)["sourcesVerified"], len(packet["sources"]))

    def test_unavailable_case_document_is_explicit_and_replays(self):
        pages = fixtures()
        unavailable = "https://decisions.cb-cda.gc.ca/cb-cda/case-details/en/item/522231/index.do"
        def acquire(url):
            if url == unavailable:
                raise OSError("HTTP 403")
            return pages[url]
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "latest.json"
            packet = cb.archive_inventory(output, None, cb.collect, acquire)
            self.assertGreater(packet["coverage"]["linkedDocumentGaps"], 0)
            self.assertEqual(cb.verify_archive(output)["coverage"], packet["coverage"])

    def test_unknown_source_and_empty_index_are_rejected(self):
        with self.assertRaises(ValueError):
            cb.policy("https://evil.example/case.pdf")
        with self.assertRaises(ValueError):
            cb.index_rows(b"<html><body>No cases</body></html>", "en")


if __name__ == "__main__":
    unittest.main()
