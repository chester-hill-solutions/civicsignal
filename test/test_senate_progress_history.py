"""Verify Senate table dates, LEGISinfo timestamp normalization, and archive recovery."""

from importlib import import_module
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
history = import_module("senate-progress-history")


class SenateProgressHistoryTests(unittest.TestCase):
    def test_legisinfo_comparison_uses_utc_and_keeps_original_timestamp(self):
        bill = dict.fromkeys(history.READING_FIELDS.values())
        bill.update(NumberCode="S-5", ParliamentNumber=44, SessionNumber=1, Id=11558854,
                    PassedSenateFirstReadingDateTime="2022-02-08T19:00:00-05:00")
        registry = history.legisinfo_registry(json.dumps([bill]), "44-1")
        self.assertEqual(registry["S-5"]["stageTimestamps"]["firstReading"], "2022-02-08T19:00:00-05:00")
        edition = {"bills": [{"billNumber": "S-5", "stageReadings": {"firstReading": {"date": "2022-02-09"}}}]}
        self.assertEqual(history.compare(edition, registry)["stageCounts"], {"match": 1})
        self.assertEqual(edition["bills"][0]["legisInfoId"], 11558854)

    def test_historical_table_preserves_withdrawal_note_without_inventing_a_reading(self):
        source = '''<html lang="fr"><head><title>Sénat - 36-2</title></head><body>
            <h2>Progrès de la législation</h2><p>Le vendredi 20 octobre 2000</p><table>
            <tr><th>No</th><th>Titre</th><th>1</th><th>2</th><th>Comité</th><th>5</th>
            <th>6</th><th>3</th><th>8</th><th>9</th></tr>
            <tr><td>C-10A</td><td>Titre A</td><td>99/12/01</td><td>00/01/02</td><td></td><td></td>
            <td></td><td>3e lecture 00/10/04</td><td>00/10/06</td><td>Lois</td></tr>
            <tr><td>S-6</td><td>Titre B</td><td colspan="7">Retiré 00/09/13</td><td></td></tr>
            </table></body></html>'''.encode()
        choice = {"url": history.SENATE + history.ROUTES["fr"] + "36-2", "startYear": 1999}
        edition = history.senate_edition(history.source_tree(source, "fr"), "fr", "36-2", choice)
        self.assertEqual(edition["publisherEditionDate"], "2000-10-20")
        first, withdrawn = edition["bills"]
        self.assertEqual(first["billNumber"], "C-10A")
        self.assertEqual(first["stageReadings"]["thirdReading"]["date"], "2000-10-04")
        self.assertEqual(withdrawn["printedCells"][2], "Retiré 00/09/13")
        self.assertTrue(all(stage["date"] is None for stage in withdrawn["stageReadings"].values()))

    def test_incomplete_refresh_preserves_last_verified_archive(self):
        sources = {}
        for lang, route in history.ROUTES.items():
            title, absence = history.TITLES[lang], history.ABSENCE[lang]
            sources[history.SENATE + route + history.INDEX_SESSION] = f'''<html lang="{lang}">
                <head><title>Senate - {history.INDEX_SESSION}</title></head><body>
                <h2>{title}</h2><ul><li class="session-dropdown-session"><a href="{route}{history.INDEX_SESSION}"
                data-hash-href="#?Session={history.INDEX_SESSION}">2025</a></li></ul>
                <h3>{absence}</h3></body></html>'''.encode()
        registry = dict.fromkeys(history.READING_FIELDS.values())
        registry.update(NumberCode="S-1001", ParliamentNumber=45, SessionNumber=1, Id=13545922)
        catalog = history.LEGISINFO + history.INDEX_SESSION
        sources[catalog] = json.dumps([registry]).encode()
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "latest.json"
            history.archive_inventory(path, None, history.collect, sources.__getitem__, retain_complete=True)
            prior = path.read_bytes()
            verified = history.replay_inventory(path, history.COLLECTION, history.collect, lambda url: 10_000)
            self.assertEqual(verified["coverage"]["publisherDeclaredNoEdition"], 2)

            sources[catalog] = b"[]"
            with self.assertRaisesRegex(ValueError, "Empty LEGISinfo session export"):
                history.archive_inventory(path, None, history.collect, sources.__getitem__, retain_complete=True)
            self.assertEqual(path.read_bytes(), prior)
            self.assertEqual(history.replay_inventory(path, history.COLLECTION, history.collect, lambda url: 10_000), verified)
