"""Tests the bilingual PM Cabinet and committee snapshot archive."""
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "federal-cabinet.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("federal_cabinet", SCRIPT)
cab = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(cab)


def fixtures():
    pages = {}
    for lang in ("en", "fr"):
        pages[cab.SOURCES[f"cabinet-{lang}"]] = (f'<!DOCTYPE html><html lang="{lang}"><body><main><article><a href="/{lang}/cabinet/example"><img alt="Image: Alex Example"></a>'
            f'<p>{"The Honourable Alex Example" if lang == "en" else "L’honorable Alex Example"}</p><p>{"Minister of Example" if lang == "en" else "Ministre de l’Exemple"}</p></article></main></body></html>').encode()
        pages[cab.SOURCES[f"committees-{lang}"]] = (f'<html lang="{lang}"><main><h2>{"Example Committee" if lang == "en" else "Comité exemple"}</h2>'
            f'<p>{"Coordinates public policy." if lang == "en" else "Coordonne les politiques publiques."}</p><p>{"Members:" if lang == "en" else "Membres :"}</p>'
            f'<ul><li>{"The Honourable Alex Example (Chair)" if lang == "en" else "L’honorable Alex Example (président)"}</li></ul></main></html>').encode()
    return pages


class FederalCabinetTest(unittest.TestCase):
    def test_bilingual_pages_archive_and_replay(self):
        pages = fixtures()
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "latest.json"
            packet = cab.archive_inventory(output, None, cab.collect, pages.__getitem__)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["languages"]["fr"]["committees"], 1)
            officeholder = next(r for r in packet["records"] if r["recordType"] == "officeholder")
            self.assertEqual(officeholder["name"], "Alex Example")
            self.assertTrue(officeholder["officeholderIdentifier"].endswith("/en/cabinet/example"))
            self.assertEqual(cab.verify_archive(output)["sourcesVerified"], 4)

    def test_unqualified_pages_do_not_claim_complete_coverage(self):
        pages = fixtures()
        pages[cab.SOURCES["committees-fr"]] = b"<html lang='fr'><main><h1>Comites</h1></main></html>"
        with self.assertRaises(ValueError): cab.collect(None, pages.__getitem__)


if __name__ == "__main__": unittest.main()
