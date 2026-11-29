import importlib.util
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("house_speaker_rulings", SCRIPTS / "house-speaker-rulings.py")
rulings = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(rulings)


def edition(lang, published, identity=10):
    heading = ("45th Parliament, 1st Session" if lang == "en" else
               "45<sup>e </sup>législature, 1<sup>re </sup>session")
    return f"""<div><h2>{heading}</h2><div class="panel-group">
      <div class="ruling-entry">
        <a class="ruling-link" href="https://www.ourcommons.ca/DocumentViewer/{lang}/123#Int-{identity}">Title</a>
        <span class="ruling-date">{published}</span>
      </div>
    </div></div>""".encode()


class HouseSpeakerRulingsTests(unittest.TestCase):
    def test_bilingual_archive_rejects_wrong_date_or_intervention_and_preserves_previous(self):
        en, fr = rulings.PAGES.values()
        pages = {en: edition("en", "June 1, 2026"), fr: edition("fr", "1<sup>er</sup> juin 2026")}
        with TemporaryDirectory() as folder:
            manifest = Path(folder) / "latest.json"
            rulings.archive_inventory(manifest, None, rulings.collect, pages.__getitem__)
            original = manifest.read_bytes()
            replay = rulings.replay_inventory(manifest, rulings.COLLECTION, rulings.collect, rulings.source_limit)
            self.assertEqual(replay["coverage"]["rulingsByLanguage"], {"en": 1, "fr": 1})
            for bad in (edition("fr", "2 juin 2026"), edition("fr", "1 juin 2026", identity=11)):
                pages[fr] = bad
                with self.assertRaisesRegex(ValueError, "disagree on source identity or date"):
                    rulings.archive_inventory(manifest, None, rulings.collect, pages.__getitem__)
                self.assertEqual(manifest.read_bytes(), original)
