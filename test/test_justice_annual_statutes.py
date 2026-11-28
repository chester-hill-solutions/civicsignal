"""Verify bilingual Justice Laws chapter discovery and archive replay."""

from functools import partial
import importlib.util
from pathlib import Path
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "justice-annual-statutes.py"
SPEC = importlib.util.spec_from_file_location("justice_annual_statutes", SCRIPT)
annual = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(annual)


def html(language, title, body):
    return f'<html lang="{language}"><main><h1 id="wb-cont">{title}</h1>{body}</main></html>'.encode()


def fixture():
    pages = {}
    for language, (base, name, fulltext, abbreviation, citation) in annual.LANGUAGES.items():
        root = annual.ORIGIN + base
        assent = "Assented to 2026-02-12" if language == "en" else "Sanctionnée le 2026-02-12"
        title = "Annual Public Act" if language == "en" else "Loi publique annuelle"
        pages[root] = html(language, name, '<a href="index2025.html">2025</a><a href="index2026.html">2026</a>')
        bill = '<span class="bill">(Bill C-19)</span>' if language == "en" else ""
        chapters = [f'<div class="annual"><div class="annualLeft">2026, {abbreviation} 1{bill}'
                    f'<p><a href="2026_1">{title}</a></p></div><div class="annualRight">{assent}</div></div>',
                    f'<div class="annual"><div class="annualLeft">2026, {abbreviation} 2'
                    '<p><a href="2026_2">Another Act</a></p></div></div>']
        pages[root + "index2026.html"] = html(language, f"2026 {name}", "".join(chapters))
        for number in (1, 2):
            chapter = root + f"2026_{number}/"
            canonical = f"{citation} 2026, {abbreviation} {number}"
            head = f"{title} ({canonical})"
            pages[chapter] = html(language, head, f'<div id="printAll"><a href="{fulltext}">HTML</a></div>')
            pages[chapter + fulltext] = html(language, head, f'<div id="docCont"><section class="intro">'
                                            f'<p class="ChapterNumber">{canonical}</p><p class="AssentedDate">{assent}</p>'
                                            f'<p class="LongTitle">{title}</p></section></div>')
    return pages


class AnnualStatutesTest(unittest.TestCase):
    def test_latest_catalogues_pair_and_verify_both_as_enacted_documents(self):
        pages = fixture()
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            packet = annual.archive_inventory(output, None, annual.collect, pages.__getitem__)
            self.assertEqual(packet["year"], 2026)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["verifiedBilingualActs"], 2)
            self.assertEqual(packet["records"][0]["billNumber"], "C-19")
            self.assertIsNone(packet["records"][0]["editions"]["fr"]["billNumber"])
            self.assertIsNone(packet["records"][1]["assentDate"])
            self.assertEqual(annual.verify_archive(output)["sourcesVerified"], 12)
            document = packet["records"][0]["editions"]["fr"]["document"]
            digest = document["sha256"]
            original = output.parent / "sources" / "objects" / digest[:2] / digest
            original.write_bytes(original.read_bytes().replace(b"<main>", b"<fail>"))
            with self.assertRaisesRegex(ValueError, "manifest differs"):
                annual.verify_archive(output)

    def test_access_failure_is_reported_and_unselected_is_explicit(self):
        pages = fixture()
        unavailable = annual.ORIGIN + "/fra/LoisAnnuelles/2026_1/TexteComplet.html"

        def fetch(url):
            if url == unavailable:
                raise OSError("HTTP 403")
            return pages[url]

        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            packet = annual.archive_inventory(output, None, partial(annual.collect, requested=[1]), fetch)
            coverage = packet["coverage"]
            self.assertFalse(coverage["complete"])
            self.assertEqual(coverage["unselectedChapters"], [2])
            self.assertEqual(coverage["documentGaps"], [{"chapter": 1, "language": "fr", "url": unavailable,
                                                         "status": "unavailable", "reason": "HTTP 403"}])
            self.assertEqual(annual.verify_archive(output)["coverage"], coverage)

    def test_catalogue_chapter_mismatch_preserves_the_last_manifest(self):
        pages = fixture()
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            annual.archive_inventory(output, None, annual.collect, pages.__getitem__)
            original = output.read_bytes()
            source = annual.ORIGIN + "/fra/LoisAnnuelles/index2026.html"
            pages[source] = pages[source].replace(b"2026, ch. 2", b"2026, ch. 3").replace(b"2026_2", b"2026_3")
            with self.assertRaisesRegex(ValueError, "chapter inventories disagree"):
                annual.archive_inventory(output, None, annual.collect, pages.__getitem__)
            self.assertEqual(output.read_bytes(), original)


if __name__ == "__main__":
    unittest.main()
