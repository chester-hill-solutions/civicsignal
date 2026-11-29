"""Tests bounded bilingual House and Senate directory snapshots."""
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "parliamentarian-directories.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("parliamentarian_directories", SCRIPT)
directory = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(directory)


def fixtures():
    pages = {}
    for lang in ("en", "fr"):
        constituency = "Ottawa Centre" if lang == "en" else "Ottawa-Centre"
        party = "Liberal" if lang == "en" else "Libéral"
        route = "Members/en" if lang == "en" else "deputes/fr"
        pages[directory.HOUSE[lang]] = (f'<!DOCTYPE html><html lang="{lang}"><body><strong id="ce-mip-results-length">1</strong><div class="ce-mip-mp-tile-container" id="mp-tile-person-id-123">'
            f'<a class="ce-mip-mp-tile-link" href="/{route}/alex-example(123)"></a><div class="ce-mip-mp-name">Alex Example</div>'
            f'<div class="ce-mip-mp-party">{party}</div><div class="ce-mip-mp-constituency">{constituency}</div>'
            f'<div class="ce-mip-mp-province">Ontario</div></div></body></html>').encode()
        base = f'<html lang="{lang}"><table id="senator-list-view-table"><thead><tr><th>Name</th><th>Affiliation</th><th>Province (Designation)</th><th>Date of nomination</th><th>Date of retirement</th><th>Appointed on the advice of</th></tr></thead><tbody>'
        sen_route = "en/senators" if lang == "en" else "fr/senateurs"
        senator_name = "Example, Alex" if lang == "en" else "Exemple, Alex"
        pages[directory.SENATE[lang]] = (base + f'<tr><td><a href="/{sen_route}/example-alex/">{senator_name}</a></td><td>ISG</td><td>Ontario</td>'
            '<td>2020-01-01</td><td>2030-01-01</td><td>Prime Minister</td></tr></tbody></table></html>').encode()
    return pages


class ParliamentarianDirectoriesTest(unittest.TestCase):
    def test_bilingual_rosters_archive_and_replay(self):
        pages = fixtures()
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "latest.json"
            packet = directory.archive_inventory(output, None, directory.collect, pages.__getitem__)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["languages"]["fr"], {"house": 1, "senate": 1})
            self.assertEqual(directory.verify_archive(output)["sourcesVerified"], 4)

    def test_rejects_duplicate_native_ids(self):
        card = '<div class="ce-mip-mp-tile-container" id="mp-tile-person-id-123"><div class="ce-mip-mp-name">Alex Example</div><div class="ce-mip-mp-party">Liberal</div><div class="ce-mip-mp-constituency">Ottawa</div><div class="ce-mip-mp-province">Ontario</div><a class="ce-mip-mp-tile-link" href="/Members/en/example(123)"></a></div>'
        html = f'<html>{card}{card}</html>'.encode()
        with self.assertRaises(ValueError): directory.house_records(html, "en")


if __name__ == "__main__": unittest.main()
