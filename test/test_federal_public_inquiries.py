"""Checks the PCO register accepts both published column layouts."""
import importlib.util
from pathlib import Path
import sys
import unittest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("federal_public_inquiries", SCRIPTS / "federal-public-inquiries.py")
fpi = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(fpi)


def page(rows, headers, lang="en", endnote=None):
    other = fpi.PCO["fr" if lang == "en" else "en"]
    body = "".join("<tr>" + "".join(f"<td>{cell}</td>" for cell in row) + "</tr>" for row in rows)
    if endnote:
        body += f'<tr><td colspan="{len(headers)}">{endnote}</td></tr>'
    return (f'<html lang="{lang}"><head><link rel="alternate" hreflang="{"fr" if lang == "en" else "en"}" '
            f'href="{other}"></head><body><h1>Commissions of Inquiry</h1>'
            f'<table class="wb-tables"><thead><tr>' + "".join(f"<th>{header}</th>" for header in headers)
            + f'</tr></thead><tbody>{body}</tbody></table></body></html>').encode()


ROW = ("Commission A", "Report A", "2025", "Chair A", "Commissioner A", "English", "Original A", "Note A")
CURRENT_ROW = ("Commission A", "Report A", "2025", "Chair A", "English", "Note A")


class RegisterLayoutTest(unittest.TestCase):
    def test_reads_the_eight_column_register(self):
        records, absent = fpi.catalogue(lambda _: page([ROW], fpi.LAYOUTS["en"][0][0]), "en")
        self.assertEqual(absent, ())
        self.assertEqual(records[0]["commissioners"], "Commissioner A")
        self.assertEqual(records[0]["originalCommissionName"], "Original A")

    def test_reads_the_current_six_column_register_without_inventing_fields(self):
        records, absent = fpi.catalogue(lambda _: page([CURRENT_ROW], fpi.LAYOUTS["en"][1][0]), "en")
        self.assertEqual(absent, ("commissioners", "originalCommissionName"))
        self.assertEqual(records[0]["commission"], "Commission A")
        self.assertEqual(records[0]["printedLanguage"], "English")
        self.assertEqual(records[0]["commissioners"], "")
        self.assertEqual(records[0]["originalCommissionName"], "")

    def test_skips_the_table_wide_endnote_row(self):
        markup = page([CURRENT_ROW], fpi.LAYOUTS["en"][1][0], endnote="Endnote 1 The Commission did not publish a report.")
        records, absent = fpi.catalogue(lambda _: markup, "en")
        self.assertEqual(len(records), 1)
        self.assertEqual(absent, ("commissioners", "originalCommissionName"))

    def test_rejects_an_unknown_register_layout(self):
        with self.assertRaisesRegex(ValueError, "PCO index layout changed"):
            fpi.catalogue(lambda _: page([ROW], ("Unknown",)), "en")


if __name__ == "__main__":
    unittest.main()
