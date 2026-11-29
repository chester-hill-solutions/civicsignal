import importlib.util
from pathlib import Path
import sys
import unittest


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("crown_corporation_reports", SCRIPTS / "crown-corporation-reports.py")
crown = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(crown)


class CrownCorporationReportsTests(unittest.TestCase):
    def test_mislabelled_quarter_preserves_publisher_wording_and_original_cells(self):
        english = crown.DIRECTORIES["en"] + "2024-2025-q3.html"
        french = crown.DIRECTORIES["fr"] + "2024-2025-t3.html"
        index = f'''<html lang="en"><main><h1>Financial data</h1>
            <a href="{english}">Consolidated Financial Data – Second Quarter (Q3)</a>
            </main></html>'''.encode()
        record = crown.report_index(index, "en")["2024-2025/Q3"]
        self.assertEqual(record["wordedIndexRelease"], "Q2")
        self.assertTrue(record["indexLabelDisagrees"])
        report = f'''<html lang="en"><a href="{french}">Français</a><main>
            <h1>Consolidated finance, Third Quarter 2024-2025 (in thousands of dollars)</h1>
            <table><tr><th>Issuer</th><th>Amount</th></tr>
            <tr><td>Example</td><td>47,</td></tr></table></main></html>'''.encode()
        result = crown.financial_report(report, "en", english, "2024-2025/Q3", french)
        self.assertEqual(result["wordedReportRelease"], "Q3")
        self.assertEqual(result["printedTables"][0][1], ["Example", "47,"])
        with self.assertRaisesRegex(ValueError, "paired language edition"):
            crown.financial_report(report, "en", english, "2024-2025/Q3", french + "?different")
