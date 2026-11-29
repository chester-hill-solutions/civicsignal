from importlib import import_module
from pathlib import Path
import sys
import unittest
from unittest.mock import patch


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
cihr = import_module("cihr-investment-workbooks")
sshrc = import_module("sshrc-connection-awards")


class AgencyAwardWorkbooksTests(unittest.TestCase):
    def test_malformed_source_table_keeps_shifted_funding_and_separate_contacts(self):
        html = b"""<html lang="en"><main><table>
          <tr><th>Applicant</th><td>A. Applicant</td><td>First University</td></tr>
          <tr><th>Title</th><td>First project</td></tr>
          <tr><th>Years</th><td>1</td><tr></tr><th>Funding</th><td>$21,974.00</td></tr>
          <tr><th>Applicant Org. Contact</th><td>B. Contact</td><td>Second University</td></tr>
          <tr><th>Title</th><td>Second project</td></tr>
          <tr><th>Funding</th><td>$25,000</td></tr>
        </table></main></html>"""
        language, main = sshrc.page(html)
        first, second = sshrc.results(main, language, "2024-05", sshrc.INDEXES["en"], "")
        self.assertEqual(first["duration"], "1")
        self.assertEqual(first["amountCad"], "21974.00")
        self.assertEqual(second["applicantFields"], [])
        self.assertEqual(second["applicantOrganizationContactFields"], ["B. Contact", "Second University"])
        self.assertEqual(second["missingFields"], [])

    def test_comma_grouped_publisher_amounts_preserve_unrecognized_formats(self):
        self.assertEqual(sshrc.amount_cad("24,718 $"), "24718.00")
        self.assertEqual(sshrc.amount_cad("16,745,00 $"), "16745.00")
        self.assertIsNone(sshrc.amount_cad("37 805 $S"))

    def test_cihr_preserves_blank_quarter_payments_and_repeated_reference_rows(self):
        fields = sorted(cihr.PROJECT_FIELDS)
        headings = [(chr(65 + i), field) for i, field in enumerate(fields)]
        values = {cihr.FUNDING_REFERENCE: "123_4", cihr.YEAR: "202627", cihr.COMPETITION: "202509PJT",
                  cihr.AMOUNTS[2]: "12500.00"}
        workbook = [(cihr.PROJECTS, "1", [(column + "1", field) for column, field in headings])]
        workbook.extend((cihr.PROJECTS, row, [(column + row, values[field]) for column, field in headings if field in values])
                        for row in ("2", "3"))
        workbook.extend((sheet, "1", [("A1", "InstitutionCode_CodeEtablissement" if sheet == cihr.INSTITUTIONS
                                       else cihr.FUNDING_REFERENCE)]) for sheet in cihr.SHEETS - {cihr.PROJECTS})
        matches = []
        with patch.object(cihr, "read_xlsx_rows", return_value=iter(workbook)):
            report, references = cihr.summarize_workbook(b"", 2026, 2, {"id": "workbook", "url": "source"}, "123_4", matches)
        self.assertEqual(references, {"123_4"})
        self.assertEqual(report["reportedAmountRows"][cihr.AMOUNTS[0]], 0)
        self.assertEqual(report["reportedAmountRows"][cihr.AMOUNTS[2]], 2)
        self.assertEqual([row["row"] for row in matches], [2, 3])
        self.assertTrue(all(cihr.AMOUNTS[0] not in row["fields"] for row in matches))
