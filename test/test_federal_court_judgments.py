"""Focused tests for the bounded bilingual federal court decision archive."""
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "federal-court-judgments.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("federal_court_judgments", SCRIPT)
courts = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(courts)


def fixtures():
    pages = {}
    for lang in ("en", "fr"):
        pages[courts.SCC[lang]] = (f'<html lang="{lang}"><h1>Case in Brief</h1><table><tr><td>2026-11-20</td><td><a href="/judgments-jugements/cb/2026/42030/">R. v. Example</a></td><td>42030</td><td>2026 SCC 41</td></tr></table></html>').encode()
        heading = "News Bulletins" if lang == "en" else "Communiqués"
        decision_label = "Decision T-503-17" if lang == "en" else "Décision T-503-17"
        path = "T-503-17-MCI-et-al-v-Sosa_EN_(02-05-2026).pdf" if lang == "en" else "T-503-17-MCI-et-autres-c-Sosa_FR-(02-05-2026).pdf"
        page = (f'<html lang="{lang}"><h1>{heading}</h1><table><tr><td>102</td><td>2026</td><td data-sort="2026-02-05">Feb 5, 2026</td>'
                f'<td>File T-503-17 <a href="/Content/assets/pdf/base/{path}">{decision_label}</a> 2025 FC 1978</td></tr></table></html>').encode()
        pages[courts.FC[lang]] = page
        pages["https://www.fct-cf.ca/Content/assets/pdf/base/" + path] = b"%PDF-1.4\nfixture\n%%EOF"
        fca_heading = "Plain-language decision summaries" if lang == "en" else "Résumés des décisions en langage accessible"
        pages[courts.FCA[lang]] = (f'<html lang="{lang}"><h1>{fca_heading}</h1><table><tr><td>Nov 20, 2026</td><td><a href="/en/pages/decisions/sample">Example 2026 FCA 12</a><a href="https://decisions.fca-caf.gc.ca/fca-caf/decisions/en/item/1/index.do">Decision</a></td></tr></table></html>').encode()
    return pages


class FederalCourtJudgmentsTest(unittest.TestCase):
    def test_bilingual_indexes_paired_pdf_and_exact_replay(self):
        pages = fixtures()
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "latest.json"
            packet = courts.archive_inventory(output, None, courts.collect, pages.__getitem__)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["taxCourt"]["status"], "not-covered")
            originals = [r for r in packet["records"] if r["recordType"] == "federal-court-decision-original"]
            self.assertEqual({r["language"] for r in originals}, {"en", "fr"})
            self.assertEqual({r["docket"] for r in originals}, {"T-503-17"})
            self.assertEqual({r["neutralCitation"] for r in originals}, {"2025 FC 1978"})
            self.assertEqual(courts.verify_archive(output)["sourcesVerified"], 8)

    def test_rejects_empty_index_or_non_pdf_decision(self):
        self.assertRaises(ValueError, courts.scc_rows, b"<html><h1>other</h1></html>", "en")
        pages = fixtures()
        for url in list(pages):
            if "T-503-17" in url and url.endswith(".pdf"): pages[url] = b"not a PDF"
        packet = courts.collect(None, pages.__getitem__)
        self.assertFalse(packet["coverage"]["complete"])
        self.assertTrue(all(x["status"] == "unavailable" for x in packet["coverage"]["pairedFederalCourtDecisionOriginals"].values()))


if __name__ == "__main__": unittest.main()
