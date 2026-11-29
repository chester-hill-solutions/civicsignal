"""Tests PMO bilingual First Ministers listing capture and exact replay."""
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "first-ministers-publications.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("first_ministers_publications", SCRIPT)
pmo = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(pmo)


def fixtures(matching=True):
    pages = {}
    taxonomy = {"readouts":"7", "statements":"8", "releases":"9"}
    for lang in pmo.LANGUAGES:
        pages[pmo.TAXONOMY[lang]] = __import__("json").dumps(taxonomy).encode()
        for cat, ident in taxonomy.items():
            title = (("Prime Minister chairs First Ministers meeting" if lang == "en" else "Le premier ministre préside la réunion des premiers ministres") if matching and cat == "readouts" else ("PM update" if lang == "en" else "Mise à jour du premier ministre"))
            slug = (("readouts" if lang == "en" else "comptes-rendus") if cat == "readouts" else (("statements" if lang == "en" else "declarations") if cat == "statements" else ("news-releases" if lang == "en" else "communiques")))
            route = f"/{'en/news' if lang == 'en' else 'fr/nouvelles'}/{slug}/2026/07/23/{'first-ministers-test' if matching and cat == 'readouts' else 'pmo-update'}-{lang}-{cat}"
            article_url = pmo.ORIGIN + route
            listing = (f'<div class="view-content"><ul><li class="news-row js-news-row published-yes nid-123">'
                       f'<div class="category">{"Readouts" if lang == "en" else "Comptes rendus"}</div>'
                       f'<div class="title"><a href="{article_url}">{title}</a></div>'
                       '<div class="location-date"><time datetime="2026-07-23T12:00:00Z">July 23, 2026</time></div></li></ul></div>')
            response = __import__("json").dumps([{"command":"insert","data":listing}]).encode()
            pages[pmo.query_url(lang, ident, 0)] = response
            for page_no in range(1, pmo.PAGES):
                pages[pmo.query_url(lang, ident, page_no)] = b'[{"command":"insert","data":"<div class=\\"view-content\\"><ul></ul></div>"}]'
        if matching:
            slug = "readouts" if lang == "en" else "comptes-rendus"
            route = f"/{'en/news' if lang == 'en' else 'fr/nouvelles'}/{slug}/2026/07/23/first-ministers-test-{lang}-readouts"
            pages[pmo.ORIGIN + route] = (f'<html lang="{lang}"><main><h4>{"Prime Minister chairs First Ministers meeting" if lang == "en" else "Le premier ministre préside la réunion des premiers ministres"}</h4><time datetime="2026-07-23T12:00:00Z">July 23, 2026</time></main></html>').encode()
    return pages


class FirstMinistersPublicationsTest(unittest.TestCase):
    def test_bilingual_listing_details_and_replay(self):
        pages=fixtures()
        with tempfile.TemporaryDirectory() as tmp:
            out=Path(tmp)/"latest.json"
            packet=pmo.archive_inventory(out,None,pmo.collect,pages.__getitem__)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["matchingListingEntries"],2)
            originals=[r for r in packet["records"] if r["recordType"].endswith("original")]
            self.assertEqual({r["language"] for r in originals},{"en","fr"})
            self.assertEqual({r["publisherId"] for r in originals},{"123"})
            self.assertEqual(pmo.verify_archive(out)["sourcesVerified"],16)

    def test_empty_match_window_is_a_typed_complete_observation(self):
        pages=fixtures(matching=False)
        with tempfile.TemporaryDirectory() as tmp:
            out=Path(tmp)/"latest.json"
            packet=pmo.archive_inventory(out,None,pmo.collect,pages.__getitem__)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["matchingListingEntries"],0)
            self.assertEqual({r["language"] for r in packet["records"] if r["recordType"]=="pmo-first-ministers-window-observation"},{"en","fr"})
            self.assertEqual(pmo.verify_archive(out)["sourcesVerified"],14)


if __name__=="__main__": unittest.main()
