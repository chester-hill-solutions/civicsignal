"""Verify official Estimates edition pairing and bounded organization CSV evidence."""

import importlib.util
from pathlib import Path
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "treasury-estimates.py"
SPEC = importlib.util.spec_from_file_location("treasury_estimates", SCRIPT)
estimates = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(estimates)


def html(language, title, body="", head=""):
    return f'<html lang="{language}"><head>{head}</head><main><h1 id="wb-cont">{title}</h1>{body}</main></html>'.encode()


def fixture():
    pages = {}
    for family, sources in estimates.SOURCES.items():
        names = {"en": "2026-27-estimates", "fr": "2026-27-budget-depenses"} if family == "main" else {
            "en": "supplementary-estimates-a-2026-27", "fr": "budget-supplementaire-depenses-a-2026-2027"}
        titles = {"en": "Main Estimates", "fr": "Budget principal des dépenses"} if family == "main" else {
            "en": "Supplementary Estimates", "fr": "Budgets supplémentaires"}
        editions = {language: url.removesuffix(".html") + "/" + names[language] + ".html" for language, url in sources.items()}
        for language, url in sources.items():
            published = editions[language]
            pages[url] = html(language, titles[language], f'<a href="{published}">Published edition</a>')
            other = "en" if language == "fr" else "fr"
            csv_prefix = estimates.ORIGIN + estimates.DATA
            name = estimates.CSV_NAMES[language]
            csv_url = csv_prefix + (f"main-estimates/2026-27/{name}.csv" if family == "main" else
                                    f"supplementary-estimates/{name}-a-2026-27.csv")
            heading = f"{titles[language]} 2026–27" if family == "main" else f"{titles[language]} (A), 2026–27"
            pages[published] = html(language, heading, f'<a href="{csv_url}">Organization spreadsheet</a>',
                                    f'<link rel="canonical" href="{published}">'
                                    f'<link rel="alternate" hreflang="{other}" href="{editions[other]}">')
            fields = "Organization,Vote,Description,Amounts" if language == "en" else "Organisation,Crédit,Description,Montants"
            pages[csv_url] = (fields + "\nCabinet,1,Expenses,10\n").encode("windows-1252")
    return pages


class EstimatesTest(unittest.TestCase):
    def test_current_main_and_supplementary_titles_and_csv_replay(self):
        pages = fixture()
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            packet = estimates.archive_inventory(output, None, estimates.collect, pages.__getitem__)
            self.assertEqual([row["key"] for row in packet["records"]], ["2026-27:main:main", "2026-27:supplementary:A"])
            self.assertEqual(packet["coverage"]["verifiedOrganizationCsv"], 4)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["records"][0]["editions"]["fr"]["organizationCsv"]["columns"][1], "Crédit")
            self.assertEqual(estimates.verify_archive(output)["sourcesVerified"], 12)

    def test_linked_csv_refusal_is_an_explicit_replayable_gap(self):
        pages = fixture()
        refused = estimates.ORIGIN + estimates.DATA + "supplementary-estimates/sommaire-organisation-a-2026-27.csv"

        def fetch(url):
            if url == refused:
                raise OSError("HTTP 403")
            return pages[url]

        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            packet = estimates.archive_inventory(output, None, estimates.collect, fetch)
            self.assertFalse(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["verifiedBilingualEditions"], 2)
            self.assertEqual(packet["coverage"]["gaps"], [{"family": "supplementary", "edition": "A", "language": "fr",
                                                        "asset": "organizationCsv", "status": "unavailable",
                                                        "url": refused, "reason": "HTTP 403"}])
            self.assertEqual(estimates.verify_archive(output)["coverage"], packet["coverage"])

    def test_inconsistent_fiscal_year_catalogues_preserve_prior_packet(self):
        pages = fixture()
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            estimates.archive_inventory(output, None, estimates.collect, pages.__getitem__)
            previous = output.read_bytes()
            source = estimates.SOURCES["main"]["fr"]
            pages[source] = pages[source].replace(b"2026-27-budget-depenses", b"2025-26-budget-depenses")
            with self.assertRaisesRegex(ValueError, "latest fiscal year"):
                estimates.archive_inventory(output, None, estimates.collect, pages.__getitem__)
            self.assertEqual(output.read_bytes(), previous)


if __name__ == "__main__":
    unittest.main()
