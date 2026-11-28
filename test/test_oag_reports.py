"""Verify bilingual Auditor General catalogue replay and source integrity."""

from pathlib import Path
import runpy
import sys
import tempfile
import unittest


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
OAG = runpy.run_path(str(SCRIPTS / "oag-reports.py"))


def pages():
    indexes = OAG["INDEXES"]
    reports = {language: url.removesuffix(".html") + "/example.html" for language, url in indexes.items()}
    output = {}
    for language, index in indexes.items():
        other = "fr" if language == "en" else "en"
        output[index] = (
            f'<html lang="{language}"><main><div class="reports-list">'
            '<div class="listing-card" data-wb-tags="2026">'
            '<span data-report-type="auditor-general-reports"></span>'
            f'<a class="stretched-link" href="{reports[language]}">Official report</a>'
            '</div></div></main></html>'
        ).encode()
        output[reports[language]] = (
            f'<html lang="{language}"><main><h1>Official report</h1>'
            f'<a hreflang="{other}" href="{reports[other]}">Alternate edition</a></main></html>'
        ).encode()
    return output


class OagReportsTests(unittest.TestCase):
    def test_replays_bilingual_links_and_rejects_a_corrupt_original(self):
        upstream = pages()
        with tempfile.TemporaryDirectory() as scratch:
            target = Path(scratch) / "latest.json"
            packet = OAG["archive_inventory"](target, None, OAG["collect"], upstream.__getitem__)
            receipt = OAG["verify_archive"](target)
            self.assertEqual(receipt["sources"], 4)
            for counts in receipt["coverage"].values():
                self.assertEqual(counts, {"indexed": 1, "archived": 1, "unavailable": 0, "verifiedLanguageLinks": 1})
            digest = next(row["sha256"] for row in packet["sources"] if row["url"].endswith("/example.html"))
            original = target.parent / "sources" / "objects" / digest[:2] / digest
            original.write_bytes(original.read_bytes().replace(b"Official", b"Modified"))
            with self.assertRaisesRegex(RuntimeError, "checksum differs"):
                OAG["verify_archive"](target)
