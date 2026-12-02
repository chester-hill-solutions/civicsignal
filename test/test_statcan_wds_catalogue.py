"""Reject empty Statistics Canada release inventories before archive publication."""

import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "statcan-wds-catalogue.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("statcan_wds_catalogue", SCRIPT)
catalogue = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(catalogue)


def catalogue_row():
    row = {field: "" for field in catalogue.FIELDS}
    row.update({
        "cansimId": "12345678",
        "releaseTime": "2026-11-29T12:00:00+00:00",
        "archived": "1",
        "corrections": [],
        "productId": 12345678,
    })
    return row


def acquire_with(changes):
    responses = {
        catalogue.CATALOGUE: json.dumps([catalogue_row()]).encode(),
        catalogue.CHANGES + "2026-11-29": json.dumps(changes).encode(),
    }
    return responses.__getitem__


class StatcanWdsCatalogueTests(unittest.TestCase):
    def test_empty_change_inventory_is_rejected_and_prior_archive_preserved(self):
        acquire = acquire_with({"status": "SUCCESS", "object": []})
        with self.assertRaises(ValueError):
            catalogue.collect(None, acquire, release_day="2026-11-29")

        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            output.write_bytes(b"previous")
            with self.assertRaises(ValueError):
                catalogue.archive_inventory(
                    output, None,
                    lambda scope, fetch: catalogue.collect(scope, fetch, release_day="2026-11-29"),
                    acquire,
                )
            self.assertEqual(output.read_bytes(), b"previous")

    def test_non_empty_change_for_requested_day_is_accepted(self):
        acquire = acquire_with({
            "status": "SUCCESS",
            "object": [{
                "responseStatusCode": 0,
                "productId": 12345678,
                "releaseTime": "2026-11-29T12:00:00+00:00",
            }],
        })
        packet = catalogue.collect(None, acquire, release_day="2026-11-29")
        self.assertEqual(packet["officialChanges"], [{
            "productId": 12345678,
            "releaseTime": "2026-11-29T12:00:00+00:00",
        }])


if __name__ == "__main__":
    unittest.main()
