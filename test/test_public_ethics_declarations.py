"""Tests for bounded metadata-only Ethics Commissioner public source archives."""
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "public-ethics-declarations.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("public_ethics_declarations", SCRIPT)
ethics = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(ethics)


def fixtures():
    pages = {}
    for language, url in ethics.REGISTRY.items():
        if language == "en":
            date, office, institution, status, regime = "Modified on November 27, 2026", "President", "Farm Credit Canada", "Initial Compliance Completed", "Conflict of Interest Act"
            title, form = "Search - Ethics Canada", "/en/public-registry"
            card_link, total = "/en/client?clientId=4E59D1A8-6F88-ED11-8160-001DD8B7242D", "1,250 Result(s) — page 1 of 42"
        else:
            date, office, institution, status, regime = "Modifié le 27 novembre 2026", "Président", "Financement agricole Canada", "Conformité initiale complétée", "Loi sur les conflits d'intérêts"
            title, form = "Rechercher - Ethique Canada", "/fr/registre-public"
            card_link, total = "/fr/client?clientId=4E59D1A8-6F88-ED11-8160-001DD8B7242D", "1 250 Résultats — page 1 de 42"
        pages[url] = f"""<html><head><title>{title}</title></head><body>
        <form id='filterForm' data-index-url='{form}'></form><p role='status'>{total}</p>
        <div class='card'><div class='card-header'><a href='{card_link}'>Private Name Excluded</a><span class='badge'>{status}</span></div>
        <div class='card-body'><div><p>{office}</p><p>{institution}</p><p>{office}</p></div><div>{regime}</div></div>
        <div class='card-footer'>{date}</div></div></body></html>""".encode()
    pages[ethics.REPORT_INDEX] = """<html><body><form id='filterForm' data-index-url='/en/report'>
    <select name='type'><option value='inv'>Investigation report</option></select></form>
    <p role='status'>73 Result(s) — page 1 of 3</p>
    <div class='card'><div class='card-header'><a href='/en/report/5e6f17bf2fb64790efe89041bea4e333'>Personal report title omitted</a></div>
    <div class='card-body'>Sensitive report text omitted from extraction</div>
    <div class='card-footer'>Published on September 2, 2026 | Category: Investigation report</div></div></body></html>""".encode()
    return pages


class PublicEthicsDeclarationsTest(unittest.TestCase):
    def test_metadata_only_archive_and_exact_replay(self):
        pages = fixtures()
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "latest.json"
            packet = ethics.archive_inventory(output, None, ethics.collect, pages.__getitem__)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["registryCards"], {"en": 1, "fr": 1})
            self.assertEqual(packet["coverage"]["registryProfiles"], 1)
            self.assertEqual(packet["coverage"]["investigationReports"], 1)
            registry = next(record for record in packet["records"] if record["recordType"] == "registry")
            report = next(record for record in packet["records"] if record["recordType"] == "investigation-report")
            self.assertEqual(registry["recordId"], "registry-4e59d1a8-6f88-ed11-8160-001dd8b7242d")
            self.assertEqual(len(registry["editions"]), 2)
            self.assertEqual(registry["editions"]["fr"][0]["modifiedDate"], "2026-11-27")
            self.assertEqual(report["publishedDate"], "2026-09-02")
            serialized = output.read_text()
            self.assertNotIn("Private Name Excluded", serialized)
            self.assertNotIn("Sensitive report text", serialized)
            self.assertNotIn("Personal report title omitted", serialized)
            self.assertEqual(ethics.verify_archive(output)["sourcesVerified"], 3)

    def test_source_allowlist_and_empty_pages(self):
        with self.assertRaises(ValueError):
            ethics.policy("https://evil.example/en/public-registry/")
        with self.assertRaises(ValueError):
            ethics.registry_index(b"<html></html>", "en")
        with self.assertRaises(ValueError):
            ethics.report_index(b"<html></html>")


SCREEN_CARD = (b"<div class='card'><div class='card-header'><a href='/en/client?clientId=5497A8A3-952A-F011-8195-001DD8B72449'>Name</a></div>"
               b"<div class='card-body'><p>A conflict of interest screen description.</p><div>Conflict of Interest Act</div></div>"
               b"<div class='card-footer'>Modified on November 27, 2026</div></div>")


class UnparsableCardTests(unittest.TestCase):
    def test_screen_card_is_named_unparsable_and_does_not_fail_the_index(self):
        pages = fixtures()
        english = ethics.REGISTRY["en"]
        pages[english] = pages[english].replace(b"</body>", SCREEN_CARD + b"</body>")
        packet = ethics.collect(None, lambda url: pages[url])
        self.assertFalse(packet["coverage"]["complete"])
        self.assertEqual(len(packet["coverage"]["registryGaps"]), 1)
        self.assertIn("public office", packet["coverage"]["registryGaps"][0]["reason"])
        self.assertIn("5497a8a3-952a-f011-8195-001dd8b72449", packet["coverage"]["registryGaps"][0]["sourceUrl"].lower())
        self.assertTrue(packet["records"])

    def test_index_without_odd_cards_stays_complete(self):
        pages = fixtures()
        packet = ethics.collect(None, lambda url: pages[url])
        self.assertTrue(packet["coverage"]["complete"])
        self.assertEqual(packet["coverage"]["registryGaps"], [])


if __name__ == "__main__":
    unittest.main()
