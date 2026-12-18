"""Check the native Gazette Part II English observation producer."""
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

SOURCE = Path(__file__).resolve().parents[1] / "services/gazette/run.py"
SCHEMA = (Path(__file__).resolve().parents[1] / "preview/gazette/migrations/0001_gazette.sql").read_text()
spec = importlib.util.spec_from_file_location("gazette_refresh_native", SOURCE)
gazette = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gazette)

SCHEDULED = 1777129200000
INSTANCE = f"gazette-{SCHEDULED}"
SCOPE = {"type": "qualification", "sourceId": "gazette-part-ii", "jobId": "gazette.refresh",
         "partition": "regular", "language": "en"}
WINDOW = {"volume": 160, "issueNumber": 8, "issueDate": "2026-04-22"}
IDS = ["gazette:pii:en:2026-04-22:v160:n8:sor-65", "gazette:pii:en:2026-04-22:v160:n8:sor-66"]


class MemoryStorage:
    def __init__(self):
        self.documents = {}

    def document(self, folder, data):
        body = gazette.canonical(data)
        checksum = sha256(body).hexdigest()
        key = f"{gazette.PREFIX}/{folder}/{checksum}.json"
        self.documents[key] = body
        return {"key": key, "sha256": checksum, "bytes": len(body)}


def create_database(directory, ids=IDS, record_count=2, content_sha256="1" * 64):
    database = Path(directory) / "gazette-preview.sqlite"
    with sqlite3.connect(database) as db:
        db.executescript(SCHEMA)
        db.execute("""INSERT INTO gazette_editions
            (part, language, issue_date, volume, issue_number, record_count, content_sha256, parser_version, imported_at)
            VALUES ('II', 'en', '2026-04-22', 160, 8, ?, ?, 'gazette-metadata-v1', '2026-04-25 15:05:00')""",
                   (record_count, content_sha256))
        for record_id in ids:
            token = record_id.rsplit(":", 1)[-1]
            db.execute("""INSERT INTO gazette_instruments
                (id, part, language, issue_date, volume, issue_number, kind, title, citation_url, search_text)
                VALUES (?, 'II', 'en', '2026-04-22', 160, 8, 'instrument', ?, ?, ?)""",
                       (record_id, f"Instrument {token}",
                        f"https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/{token}-eng.html", token))
        # Sibling language/part rows must never enter the exact English regular export.
        db.execute("""INSERT INTO gazette_editions
            (part, language, issue_date, volume, issue_number, record_count, content_sha256, parser_version)
            VALUES ('II', 'fr', '2026-04-22', 160, 8, 1, ?, 'gazette-metadata-v1')""", ("2" * 64,))
        db.execute("""INSERT INTO gazette_instruments
            (id, part, language, issue_date, volume, issue_number, kind, title, citation_url, search_text)
            VALUES ('gazette:pii:fr:2026-04-22:v160:n8:sor-66', 'II', 'fr', '2026-04-22', 160, 8,
                    'instrument', 'Instrument', 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors66-fra.html', 'instrument')""")
    return database


def current_report(record_count=2):
    return {"current": {"complete": True, "servingTestsPassed": 1, "editions": [{
        "part": "II", "language": "en", "issueDate": "2026-04-22", "volume": 160, "issueNumber": 8,
        "status": "unchanged", "written": 0, "removed": 0, "recordCount": record_count,
    }]}}


class GazetteNativeQualificationProducerTests(unittest.TestCase):
    def test_exports_the_exact_issue_row_and_ordered_ids_from_the_snapshot(self):
        with tempfile.TemporaryDirectory() as directory:
            database = create_database(directory)
            storage = MemoryStorage()
            result = gazette.qualification_observation(
                storage, database, current_report(), {"scheduledTime": SCHEDULED, "instanceId": INSTANCE})
        self.assertTrue(result["complete"])
        self.assertEqual(result["kind"], "native-issue-observation")
        self.assertEqual(result["scope"], SCOPE)
        self.assertEqual(result["window"], WINDOW)
        self.assertEqual(result["basis"], "native-occurrence")
        self.assertEqual(result["runId"], INSTANCE)
        edition = {
            "part": "II", "language": "en", "issueDate": "2026-04-22", "volume": 160, "issueNumber": 8,
            "recordCount": 2, "contentSha256": "1" * 64, "parserVersion": "gazette-metadata-v1",
            "importedAt": "2026-04-25 15:05:00",
        }
        self.assertEqual(result["edition"], edition)
        ref = result["observedExport"]
        self.assertEqual(ref["key"], f"{gazette.PREFIX}/reports/{ref['sha256']}.json")
        body = storage.documents[ref["key"]]
        self.assertEqual(len(body), ref["bytes"])
        self.assertEqual(sha256(body).hexdigest(), ref["sha256"])
        observed = json.loads(body)
        self.assertEqual(observed, {
            "version": 1, "scope": SCOPE, "window": WINDOW, "basis": "native-occurrence",
            "kind": "observed-id-export", "artifactId": f"gazette-part-ii-en-observed-{SCHEDULED}",
            "runId": INSTANCE, "edition": edition, "recordIds": IDS,
        })

    def test_preserves_unavailable_when_counts_or_exact_identities_do_not_reconcile(self):
        scenarios = [
            ("stored count", lambda directory: create_database(directory, record_count=3), current_report(3)),
            ("receipt count", lambda directory: create_database(directory), current_report(3)),
            ("missing id row", lambda directory: create_database(directory, ids=IDS[:1], record_count=2), current_report(2)),
        ]
        for label, setup, report in scenarios:
            with self.subTest(label), tempfile.TemporaryDirectory() as directory:
                database = setup(directory)
                storage = MemoryStorage()
                result = gazette.qualification_observation(
                    storage, database, report, {"scheduledTime": SCHEDULED, "instanceId": INSTANCE})
                self.assertFalse(result["complete"])
                self.assertEqual(result["kind"], "native-issue-observation")
                self.assertEqual(result["scope"], SCOPE)
                self.assertTrue(result["reason"])
                self.assertEqual(storage.documents, {})

    def test_rejects_identity_or_occurrence_mismatches_without_retaining_an_export(self):
        with tempfile.TemporaryDirectory() as directory:
            database = create_database(directory, ids=["gazette:pii:fr:2026-04-22:v160:n8:sor-99",
                                                      "gazette:pii:en:2026-04-22:v160:n8:sor-65"])
            storage = MemoryStorage()
            result = gazette.qualification_observation(
                storage, database, current_report(), {"scheduledTime": SCHEDULED, "instanceId": INSTANCE})
            self.assertFalse(result["complete"])
            self.assertEqual(storage.documents, {})
        with tempfile.TemporaryDirectory() as directory:
            database = create_database(directory)
            storage = MemoryStorage()
            result = gazette.qualification_observation(
                storage, database, current_report(),
                {"scheduledTime": SCHEDULED, "instanceId": "gazette-other"})
            self.assertFalse(result["complete"])
            self.assertEqual(storage.documents, {})


if __name__ == "__main__":
    unittest.main()
