"""An unknown GC InfoBase resource is an empty named section, not a crash."""
import importlib.util
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
SPEC = importlib.util.spec_from_file_location("gc_infobase", ROOT / "scripts" / "gc-infobase-spending.py")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)

CSV = b"year,organization_id,authority,expenditure\n2025,123,10.5,20.5\n"


def registered_url(series):
    resource, filename, _ = MODULE.TABLES[series]
    return f"https://open.canada.ca/data/dataset/{MODULE.PACKAGE_ID}/resource/{resource}/download/{filename}"


def acquire(present):
    resources = [{"id": MODULE.TABLES[series][0], "url": registered_url(series), "format": "CSV"} for series in present]
    catalogue = {"success": True, "result": {"id": MODULE.PACKAGE_ID, "organization": {"name": "tbs-sct"},
                                             "resources": resources}}
    pages = {MODULE.API: json.dumps(catalogue).encode()}
    for series in present:
        pages[registered_url(series)] = CSV
    return lambda url: pages[url]


class GcInfobaseTest(unittest.TestCase):
    def test_complete_catalogue_publishes_every_table(self):
        packet = MODULE.collect(None, acquire(MODULE.TABLES))
        self.assertTrue(packet["coverage"]["complete"])
        self.assertEqual(len(packet["tables"]), len(MODULE.TABLES))

    def test_mixed_known_and_unknown_keeps_the_known_inventory(self):
        present = [series for series in MODULE.TABLES if series != "voted-lapse"]
        packet = MODULE.collect(None, acquire(present))
        self.assertFalse(packet["coverage"]["complete"])
        self.assertEqual(packet["coverage"]["emptyTables"], ["voted-lapse"])
        self.assertIn("voted-lapse", packet["coverage"]["reason"])
        self.assertEqual(packet["tables"]["voted-lapse"]["state"], "absent-from-catalogue")
        self.assertEqual(packet["tables"]["voted-lapse"]["rows"], 0)
        self.assertGreater(packet["coverage"]["sourceRows"], 0)
        self.assertTrue(all(not record["id"].startswith("voted-lapse/") for record in packet["records"]))

    def test_unknown_id_only_is_recorded_and_incomplete(self):
        packet = MODULE.collect(None, acquire([]))
        self.assertFalse(packet["coverage"]["complete"])
        self.assertEqual(sorted(packet["coverage"]["emptyTables"]), sorted(MODULE.TABLES))
        self.assertEqual(packet["coverage"]["sourceRows"], 0)
        self.assertEqual(packet["records"], [])


if __name__ == "__main__":
    unittest.main()
