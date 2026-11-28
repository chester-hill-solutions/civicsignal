"""Check Finance Canada's release identities and retained edition evidence."""

import importlib.util
import json
from pathlib import Path
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "finance-fiscal-releases.py"
SPEC = importlib.util.spec_from_file_location("finance_fiscal_releases", SCRIPT)
finance = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(finance)


def page(lang, heading, body):
    return f'<html lang="{lang}"><main><h1>{heading}</h1>{body}</main></html>'.encode()


def fixture():
    sources = {}
    for name, catalogue in finance.CATALOGUES.items():
        prefix = "/2026/" if name == "budget" else "/update-miseajour/2026/"
        pair = {"en": "Budget 2026", "fr": "Budget de 2026"} if name == "budget" else {
            "en": "Spring Economic Update 2026", "fr": "Mise à jour économique du printemps de 2026"}
        current = {"date": "2026/11/05" if name == "budget" else "2026/04/28",
                   "title": pair, "website": {}, "publications": {}}
        older = {"date": "2025/11/04", "title": {language: "Earlier release" for language in pair}, "publications": {}}
        for lang in pair:
            home = prefix + f"home-accueil-{lang}.html"
            toc = prefix + f"report-rapport/toc-tdm-{lang}.html"
            pdf = prefix + f"report-rapport/pdf/publisher-{lang}.pdf"
            current["website"][lang] = home
            current["publications"][lang] = [{"title": "Complete edition", "path": pdf}]
            older["publications"][lang] = [{"title": "Historical PDF", "path": f"/archives/{name}-2025-{lang}.pdf"}]
            heading = ("Budget 2026" if name == "budget" else pair[lang])
            sources[finance.ORIGIN + home] = page(lang, heading, f'<a class="btn-view" href="{toc}">Read</a>'
                                                 f'<a href="{pdf}">PDF</a>')
            sources[finance.ORIGIN + toc] = page(lang, "Table of contents" if lang == "en" else "Table des matières", "")
            sources[finance.ORIGIN + pdf] = b"%PDF-1.7\nplaceholder\n%%EOF\n"
        sources[catalogue] = json.dumps({"data": [older, current]}).encode()
    return sources


class FinanceReleasesTest(unittest.TestCase):
    def test_preserves_listed_history_and_verifies_latest_assets_in_both_languages(self):
        sources = fixture()
        with tempfile.TemporaryDirectory() as directory:
            manifest = Path(directory) / "latest.json"
            packet = finance.archive_inventory(manifest, None, finance.collect, sources.__getitem__)
            summary = finance.verify_archive(manifest)
            self.assertEqual(summary["sourcesVerified"], len(sources))
            self.assertEqual(summary["coverage"]["families"]["budget"]["latestReleaseDate"], "2026-11-05")
            self.assertEqual(summary["coverage"]["families"]["fiscal-update"]["latestReleaseDate"], "2026-04-28")
            older = packet["records"][1]
            self.assertEqual(older["key"], "budget:2025-11-04")
            self.assertIsNone(older["editions"]["fr"]["website"])
            self.assertNotIn("sha256", older["editions"]["fr"]["assets"][0])
            self.assertTrue(packet["records"][0]["editions"]["en"]["assets"][0]["sha256"])

    def test_invalid_latest_pdf_cannot_replace_verified_manifest(self):
        sources = fixture()
        url = finance.ORIGIN + "/2026/report-rapport/pdf/publisher-fr.pdf"
        with tempfile.TemporaryDirectory() as directory:
            manifest = Path(directory) / "latest.json"
            finance.archive_inventory(manifest, None, finance.collect, sources.__getitem__)
            previous = manifest.read_bytes()
            sources[url] = b"%PDF-1.7\ntruncated"
            with self.assertRaisesRegex(ValueError, "not a complete PDF"):
                finance.archive_inventory(manifest, None, finance.collect, sources.__getitem__)
            self.assertEqual(manifest.read_bytes(), previous)

    def test_known_catalogue_paths_do_not_authorize_unrelated_hosts(self):
        sources = fixture()
        budget = finance.CATALOGUES["budget"]
        sources[budget] = sources[budget].replace(b"/archives/budget-2025-en.pdf", b"https://example.net/object.pdf")
        with self.assertRaisesRegex(ValueError, "Unrecognized Finance Canada publication URL"):
            finance.collect(None, sources.__getitem__)


if __name__ == "__main__":
    unittest.main()
