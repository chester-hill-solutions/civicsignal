import http.client
import importlib.util
import json
from pathlib import Path
import sys
import unittest
from unittest import mock


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("health_canada_recalls", SCRIPTS / "health-canada-recalls.py")
recalls = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(recalls)

EN_EXPORT = recalls.EXPORTS["en"][1]


class FakeResponse:
    def __init__(self, body=b"", declared=None, status=200, error=None):
        self.status = status
        self.headers = {} if declared is None else {"Content-Length": str(declared)}
        self._body = body
        self._error = error

    def read(self, amount):
        if self._error is not None:
            raise self._error
        return self._body[:amount]

    def __enter__(self):
        return self

    def __exit__(self, *exc_info):
        return False


class FakeOpener:
    def __init__(self, response):
        self._response = response

    def open(self, request, timeout=None):
        return self._response


class HealthCanadaRecallsTests(unittest.TestCase):
    def fetch(self, response):
        with mock.patch.object(recalls, "build_opener", return_value=FakeOpener(response)):
            return recalls.fetch(EN_EXPORT)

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

    def test_export_cut_mid_string_is_a_named_transport_truncation(self):
        body = b'[{"NID": "7", "Title": "cut mid string'
        declared = len(body) + 512
        with self.assertRaises(recalls.TruncatedPublisherExport) as raised:
            self.fetch(FakeResponse(body, declared=declared))
        message = str(raised.exception)
        self.assertIn(EN_EXPORT, message)
        self.assertIn(str(len(body)), message)
        self.assertIn(str(declared), message)

    def test_incomplete_read_is_a_named_transport_truncation(self):
        error = http.client.IncompleteRead(b"partial", 100)
        with self.assertRaises(recalls.TruncatedPublisherExport) as raised:
            self.fetch(FakeResponse(error=error))
        message = str(raised.exception)
        self.assertIn(EN_EXPORT, message)
        self.assertIn("received 7 of 107 declared bytes", message)

    def test_complete_malformed_json_is_a_parse_error_not_truncation(self):
        body = b'[{"NID": "7"'
        fetched = self.fetch(FakeResponse(body, declared=len(body)))
        with self.assertRaises(recalls.PublisherExportParseError) as raised:
            recalls.parse_export(fetched, "en")
        self.assertNotIsInstance(raised.exception, recalls.TruncatedPublisherExport)
        message = str(raised.exception)
        self.assertIn("parse error", message)
        self.assertIn("not a transport truncation", message)

    def test_oversized_export_is_still_rejected_and_the_cap_is_unchanged(self):
        self.assertEqual(recalls.MAX_EXPORT, 64 * 1024**2)
        oversized = b"x" * (recalls.MAX_EXPORT + 1)
        with self.assertRaises(ValueError) as raised:
            self.fetch(FakeResponse(oversized, declared=len(oversized)))
        self.assertNotIsInstance(raised.exception, recalls.TruncatedPublisherExport)
        self.assertIn("Incomplete or oversized Health Canada source", str(raised.exception))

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
