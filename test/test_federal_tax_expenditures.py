import importlib.util
from pathlib import Path
import sys
import unittest
from unittest.mock import patch


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("federal_tax_expenditures", SCRIPTS / "federal-tax-expenditures.py")
tax = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(tax)


class TaxExpendituresTests(unittest.TestCase):
    def test_french_rows_keep_publisher_markers_and_worksheet_coordinates(self):
        columns = "ABCDEFGH"
        title = "Données - FR"
        rows = [
            (title, "1", [(f"{ref}1", value) for ref, value in
                          zip(columns, (*tax.HEADERS["fr"], "2025", "2026"), strict=True)]),
            (title, "2", [(f"{ref}2", value) for ref, value in zip(columns,
                ("Mesure d'essai", "Dépenses fiscales", "Santé", "S/O", "IRP", "Total", "F", "-10"),
                strict=True)]),
        ]
        with patch.object(tax, "worksheet", return_value=rows):
            years, records = tax.parse_tables(b"", "fr", "https://open.canada.ca/workbook")
        self.assertEqual(years, ["2025", "2026"])
        self.assertEqual(records[0]["id"], "2026/fr/2")
        self.assertEqual(records[0]["sourceLocation"], {"worksheet": title, "row": 2})
        self.assertEqual(records[0]["group"], "tax-expenditure")
        self.assertEqual(records[0]["amountBasis"], "publisher-estimate-or-projection")
        self.assertEqual(records[0]["years"], {
            "2025": {"status": "below-reporting-threshold", "publishedValue": "F"},
            "2026": {"status": "reported", "publishedValue": "-10"},
        })

    def test_unknown_marker_fails_instead_of_becoming_zero(self):
        with self.assertRaisesRegex(ValueError, "Unrecognized tax expenditure amount"):
            tax.amounts(["?"], ["2026"])
