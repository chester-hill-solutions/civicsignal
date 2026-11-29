"""Finance Canada draft legislation archive intake tests."""
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "finance-draft-legislation.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("finance_draft_legislation", SCRIPT)
finance = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(finance)


def fixture():
    src = {}
    for lang, index in finance.INDEXES.items():
        code = "en" if lang == "en" else "fr"
        catalogue = finance.CATALOGUES[lang]
        slug = "notice-ways-means" if lang == "en" else "avis-voies-moyens"
        base = "https://www.canada.ca/en/department-finance/corporate/laws-regulations/draft-legislation/2026/" if lang == "en" else "https://www.canada.ca/fr/ministere-finances/organisation/lois-reglements/avant-projets-loi/2026/"
        landing = base + slug + ".html"
        pdf = "https://www.canada.ca/content/dam/fin/corporate/dr-leg/2026/test.pdf"
        src[index] = (f'<html lang="{code}"><main><h1>Draft legislation</h1></main></html>').encode()
        src[catalogue] = json.dumps([{"display_order": 1, "year": "2026", "publication_date": "November 2026",
                                      "title": "Notice of Ways and Means Motion" if lang == "en" else "Avis de motion de voies et moyens",
                                      "title_html": "Notice of Ways and Means Motion", "url": landing,
                                      "news_release_url": "", "archived": False},
                                     {"display_order": 0, "year": "2001", "publication_date": "2001",
                                      "title": "Historical proposal", "url": "https://webarchiveweb.wayback.bac-lac.canada.ca/archive/legacy.asp?x=1",
                                      "news_release_url": "", "archived": True},
                                     {"display_order": -1, "year": "2000", "publication_date": "2000",
                                      "title": "Unavailable legacy proposal", "url": "", "news_release_url": "", "archived": True}]).encode()
        src[landing] = (f'<html lang="{code}"><main><a class="gc-dwnld-lnk" href="{pdf}">Ways and Means Motion (PDF)</a></main></html>').encode()
        src[pdf] = b"%PDF-1.7\nfixture\n%%EOF\n"
    return src


class FinanceDraftLegislationTest(unittest.TestCase):
    def test_archives_bilingual_indexes_catalogues_and_originals_then_replays(self):
        sources = fixture()
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            original_limit = finance.MAX_RECORDS
            finance.MAX_RECORDS = 1
            try:
                packet = finance.archive_inventory(output, None, finance.collect, sources.__getitem__)
                self.assertEqual(finance.verify_archive(output)["sourcesVerified"], len(sources))
            finally:
                finance.MAX_RECORDS = original_limit
            self.assertEqual(len(packet["records"]), 6)
            self.assertTrue(packet["coverage"]["complete"])
            en_rows = [row for row in packet["records"] if row["language"] == "en"]
            self.assertTrue(en_rows[0]["key"].startswith("en:1"))
            self.assertIn("ways-and-means-motion", en_rows[0]["links"][0]["sourceType"])
            self.assertEqual(en_rows[1]["landingStatus"], "metadata-only")
            self.assertEqual(en_rows[1]["landingUrl"], "https://webarchiveweb.wayback.bac-lac.canada.ca/archive/legacy.asp?x=1")
            self.assertFalse(en_rows[1]["originalsArchived"])
            self.assertEqual(en_rows[2]["landingStatus"], "unavailable")
            self.assertEqual(en_rows[2]["key"], "en:-1")

    def test_unapproved_host_in_catalogue_is_rejected(self):
        sources = fixture()
        row = json.loads(sources[finance.CATALOGUES["en"]]); row[0]["url"] = "https://example.org/notice.html"
        sources[finance.CATALOGUES["en"]] = json.dumps(row).encode()
        with self.assertRaisesRegex(ValueError, "Unrecognized Finance Canada"):
            finance.collect(None, sources.__getitem__)


if __name__ == "__main__": unittest.main()
