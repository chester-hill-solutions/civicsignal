import importlib.util
import json
from pathlib import Path
import sys
import unittest


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("health_canada_recalls", SCRIPTS / "health-canada-recalls.py")
recalls = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(recalls)


class HealthCanadaRecallsTests(unittest.TestCase):
    def test_keeps_published_language_archive_flag_and_missing_date(self):
        records, coverage = recalls.parse_export(json.dumps([
            {"NID": "7", "Titre": "Rappel", "URL": "https://recalls-rappels.canada.ca/en/alert-recall/example",
             "Catégorie": "Produit", "Classe de rappel": "", "Organization": "Santé Canada",
             "Dernière mise à jour": None, "Archivé": "1"},
            {"NID": "8", "Titre": "Avis", "URL": "https://recalls-rappels.canada.ca/fr/avis-rappel/exemple",
             "Catégorie": "Produit", "Classe de rappel": "", "Organization": "Santé Canada",
             "Dernière mise à jour": "2026-11-25", "Archivé": "0"},
        ]).encode(), "fr")
        self.assertEqual(coverage, {"records": 2, "archived": 1, "undated": 1,
                                   "oldestUpdated": "2026-11-25", "latestUpdated": "2026-11-25",
                                   "citationOtherLanguage": 1})
        self.assertEqual(records["7"]["id"], "7/fr")
        self.assertEqual(records["7"]["citationLanguage"], "en")
        self.assertTrue(records["7"]["archived"])
        self.assertIsNone(records["7"]["lastUpdated"])

    def test_rejects_duplicate_publisher_identity(self):
        row = {"NID": "7", "Title": "Recall", "URL": "https://recalls-rappels.canada.ca/en/alert-recall/example",
               "Category": "Product", "Recall class": "", "Organization": "Health Canada",
               "Last updated": "2026-11-25", "Archived": "0"}
        with self.assertRaisesRegex(ValueError, "duplicate en recall identity"):
            recalls.parse_export(json.dumps([row, row]).encode(), "en")

    def test_archive_flag_is_a_correction_and_an_absence_remains_unobserved(self):
        old = {"id": "1/en", "archived": False, "citationUrl": "https://recalls-rappels.canada.ca/en/old"}
        other = {"id": "2/fr", "archived": False, "citationUrl": "https://recalls-rappels.canada.ca/fr/old"}
        new = {**other, "id": "3/fr"}
        current = {**old, "archived": True}
        result = recalls.compare({"observedAt": "2026-11-25T15:30:00Z", "records": [old, other]},
                                 {"observedAt": "2026-11-26T15:30:00Z", "records": [new, current]})
        self.assertEqual(result["changes"], [
            {"kind": "corrected", "before": old, "after": current},
            {"kind": "added", "before": None, "after": new},
        ])
        self.assertEqual(result["unobservedEditions"], [{"id": "2/fr", "citationUrl": other["citationUrl"]}])
