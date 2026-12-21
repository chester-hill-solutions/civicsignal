"""Checks the NAP6 schema is fetched from whichever generation the catalogue lists."""
import importlib.util
import json
from pathlib import Path
import sys
import unittest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("open_government_action_plan", SCRIPTS / "open-government-action-plan.py")
ogap = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(ogap)


def catalogue(schema_url):
    resources = [
        {"id": ogap.RESOURCE, "url": ogap.DATA, "format": "CSV", "language": ["en", "fr"],
         "last_modified": "2026-12-01T00:00:00"},
        {"id": "tracker-en", "url": ogap.TRACKERS["en"].rstrip("/"), "format": "HTML", "language": ["en"]},
        {"id": "tracker-fr", "url": ogap.TRACKERS["fr"].rstrip("/"), "format": "HTML", "language": ["fr"]},
        {"id": "dictionary", "url": "https://open.canada.ca/data/recombinant-published-dictionary/nap6", "format": "XLSX"},
        {"id": "schema", "url": schema_url, "format": "JSON"},
    ]
    return json.dumps({"success": True, "result": {"id": ogap.PACKAGE, "organization": {"name": "tbs-sct"},
                                                  "license_id": "ca-ogl-lgo", "frequency": "P3M",
                                                  "resources": resources}}).encode()


class SchemaGenerationTest(unittest.TestCase):
    def test_uses_each_listed_generation(self):
        for url in ogap.SCHEMA_GENERATIONS:
            with self.subTest(url=url):
                _, _, schema = ogap.publisher_resources(catalogue(url))
                self.assertEqual(schema, url)
                self.assertEqual(ogap.byte_limit(url), 2_000_000)

    def test_refuses_a_catalogue_without_a_schema(self):
        with self.assertRaisesRegex(ValueError, "lacks the expected"):
            ogap.publisher_resources(catalogue("https://open.canada.ca/data/elsewhere/nap6.json"))


if __name__ == "__main__":
    unittest.main()
