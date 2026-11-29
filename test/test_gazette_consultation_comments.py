import gzip
import importlib.util
import json
from pathlib import Path
import sys
import unittest


MODULE_PATH = Path(__file__).resolve().parents[1] / "scripts" / "gazette-consultation-comments.py"
sys.path.insert(0, str(MODULE_PATH.parent))
SPEC = importlib.util.spec_from_file_location("gazette_consultation_comments", MODULE_PATH)
gazette = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(gazette)


class GazetteCommentsTest(unittest.TestCase):
    def test_official_route_allowlist_is_bounded(self):
        self.assertEqual("index", gazette.allowed_url(gazette.INDEXES["en"]))
        self.assertEqual("proposal", gazette.allowed_url(
            "https://gazette.gc.ca/rp-pr/p1/2026/2026-06-20/html/reg4-eng.html"))
        self.assertEqual("comment-data", gazette.allowed_url(
            "https://gazette.gc.ca/rp-pr/p1/2026/2026-06-20/html/reg4-comment/manifest.json"))
        for url in ("https://example.com/a", "https://gazette.gc.ca/orcs/api.php",
                    "https://gazette.gc.ca/rp-pr/p1/2026/2026-06-20/html/reg4-comment/../x"):
            with self.assertRaises(ValueError):
                gazette.allowed_url(url)

    def test_published_client_files_replay_as_as_submitted_records(self):
        proposal_url = "https://gazette.gc.ca/rp-pr/p1/2026/2026-06-20/html/reg4-eng.html"
        row = {"url": proposal_url, "language": "en"}
        page = b'<html lang="en"><h1>Energy Efficiency Regulations</h1></html>'
        checked = gazette.inspect_proposal(page, row)
        base = "https://gazette.gc.ca/rp-pr/p1/2026/2026-06-20/html/reg4-comment/"
        bodies = {
            base + "manifest.json": json.dumps({"sectionList": ["section-1"]}).encode(),
            base + "section-1-meta.json.gz": gzip.compress(json.dumps({"p1": 2, "total": 2}).encode()),
            base + "section-1-p1.json.gz": gzip.compress(json.dumps([
                {"author": "Anonymous individual", "date": "2026-08-28", "comment": "Text as filed", "groupByCount": 0},
                {"author": "Public Association", "date": "2026-08-29", "comment": "Second submission", "groupByCount": 0},
            ]).encode()),
        }
        records, gaps, manifest = gazette.comments_for(page, checked | row, bodies.__getitem__)
        self.assertEqual(2, len(records))
        self.assertEqual([], gaps)
        self.assertEqual("en", records[0]["editionLanguage"])
        self.assertIsNone(records[0]["languageAsSubmitted"])
        self.assertEqual("Text as filed", records[0]["textAsSubmitted"])
        self.assertEqual("Anonymous individual", records[0]["authorAsPublished"])
        self.assertEqual("not-exposed-in-public-comment-record", records[0]["attachments"]["status"])
        self.assertNotIn("accountId", records[0])
        self.assertEqual(["section-1"], manifest["sectionList"])

    def test_page_and_record_bounds_report_incomplete_data(self):
        proposal_url = "https://gazette.gc.ca/rp-pr/p1/2026/2026-06-20/html/reg4-eng.html"
        row = {"url": proposal_url, "language": "en"}
        checked = gazette.inspect_proposal(b'<html lang="en"><h1>Proposal</h1></html>', row)
        base = "https://gazette.gc.ca/rp-pr/p1/2026/2026-06-20/html/reg4-comment/"
        bodies = {
            base + "manifest.json": json.dumps({"sectionList": ["section-1"]}).encode(),
            base + "section-1-meta.json.gz": gzip.compress(json.dumps({"p1": 251, "total": 251}).encode()),
        }
        records, gaps, _ = gazette.comments_for(b"", checked | row, bodies.__getitem__)
        self.assertEqual([], records)
        self.assertEqual("record-limit-exceeded", gaps[0]["reason"])


if __name__ == "__main__":
    unittest.main()
