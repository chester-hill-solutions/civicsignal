import importlib.util
from pathlib import Path
import sys
import unittest


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("special_warrants", SCRIPTS / "special-warrants.py")
warrants = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(warrants)


class SpecialWarrantsTests(unittest.TestCase):
    def test_reconciles_the_official_french_document_content(self):
        document = warrants.content(b'<title>Legacy Fran\xe7ais</title>' + (
            '<main><table><tr><th>Organisme</th><th>Budgétaire</th><th>Non budgétaire</th><th>Total</th></tr>'
            '<tr><td>Ministère</td><td>4\u00a0000</td><td>10</td><td>4\u00a0010</td></tr>'
            '<tr><td>Total</td><td>4\u00a0000</td><td>10</td><td>4\u00a0010</td></tr></table></main>'
        ).encode())
        self.assertEqual(warrants.schedule(document.find(lambda node: node.tag == "table")),
                         ({"Ministère": (4000, 10, 4010)}, (4000, 10, 4010)))

    def test_rejects_a_schedule_with_a_valid_total_row_but_missing_department(self):
        document = warrants.content(
            b'<main><table><tr><td>Department</td><td>400</td><td>0</td><td>400</td></tr>'
            b'<tr><td>Grand Total</td><td>500</td><td>0</td><td>500</td></tr></table></main>'
        )
        with self.assertRaisesRegex(ValueError, "does not reconcile"):
            warrants.schedule(document.find(lambda node: node.tag == "table"))
