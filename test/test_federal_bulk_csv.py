from io import StringIO
import json
from pathlib import Path
import tempfile
import unittest

from scripts.lib.federal_bulk_csv import scan
import importlib.util
import sys

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "federal-bulk.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("federal_bulk", SCRIPT)
federal_bulk = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(federal_bulk)

TRAVEL_DATASET = "009f9a49-c2d9-4d29-a6d4-1a228da335ce"
LEGACY_SCHEMA = "https://open.canada.ca/data/recombinant-published-schema/travelq.json"
CANONICAL_SCHEMA = "https://open.canada.ca/data/recombinant/published-schema/travelq.json"


def travel_opener(schema_url):
    """A CKAN package for proactive travel whose schema resource lists schema_url."""
    resources = [
        {"id": "8282db2a-878f-475c-af10-ad56aa8fa72c", "format": "CSV", "language": ["en", "fr"],
         "url": f"https://open.canada.ca/data/dataset/{TRAVEL_DATASET}/resource/8282db2a-878f-475c-af10-ad56aa8fa72c/download/travelq.csv"},
        {"id": "d3f883ce-4133-48da-bc76-c6b063d257a2", "format": "CSV", "language": ["en", "fr"],
         "url": f"https://open.canada.ca/data/dataset/{TRAVEL_DATASET}/resource/d3f883ce-4133-48da-bc76-c6b063d257a2/download/travelq-nil.csv"},
        {"id": "f663f17f-8833-4e8f-953f-143ccc3303e0", "format": "JSON", "language": ["en", "fr"],
         "url": schema_url},
    ]
    catalogue = json.dumps({"success": True, "result": {
        "id": TRAVEL_DATASET, "organization": {"name": "tbs-sct"},
        "resources": resources, "metadata_modified": "2026-12-20T00:00:00Z"}}).encode()
    schema = b'{"fields": []}'

    class Response:
        status = 200

        def __init__(self, body):
            self.body = body

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self, limit):
            return self.body[:limit]

    class Opener:
        @staticmethod
        def open(request, **kwargs):
            return Response(catalogue if "package_show" in request.full_url else schema)

    return Opener()


class DisclosureCatalogueSchemaTests(unittest.TestCase):
    def test_accepts_both_generations_of_the_publisher_schema_url(self):
        # The publisher moved the family (301) but its CKAN metadata still lists the
        # legacy URL; rejecting it failed every proactive source on 2026-12-19.
        for url in (LEGACY_SCHEMA, CANONICAL_SCHEMA):
            with tempfile.TemporaryDirectory() as root:
                updated, resources = federal_bulk.disclosure_catalogue(Path(root), travel_opener(url), "proactive-travel")
                self.assertEqual(updated, "2026-12-20T00:00:00Z")
                self.assertEqual([r["validationSeries"] for r in resources], ["travel-expenses", "expense-nil"])

    def test_refuses_a_schema_url_from_another_origin(self):
        with tempfile.TemporaryDirectory() as root:
            with self.assertRaisesRegex(ValueError, "lacks registered resources"):
                federal_bulk.disclosure_catalogue(Path(root), travel_opener("https://example.com/travelq.json"), "proactive-travel")
