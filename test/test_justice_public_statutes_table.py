"""Check separate language table identities, published revisions and intact replay."""

import importlib.util
from pathlib import Path
from string import ascii_uppercase
import sys
import tempfile
import unittest


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("justice_public_statutes_table", SCRIPTS / "justice-public-statutes-table.py")
tops = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(tops)


def pdf(language):
    header = f"%PDF-1.7\n% {language}\n1 0 obj\n<< >>\nendobj\n".encode()
    return header + f"xref\nstartxref\n{len(header)}\n%%EOF\n".encode()


def page(language, *, full=False, chapter=23):
    revision = (f"Updated to include chapter {chapter} of the Statutes of 2027 and Vol. 161, No. 19 of the Canada Gazette, Part II"
                if language == "en" else
                f"Mis à jour pour inclure le chapitre {chapter} des lois de 2027 et le Vol. 161, nº 19 de la Gazette du Canada, Partie II")
    nav = '<div id="alphaList">' + "".join(f'<a href="{label}.html">{label}</a>' if label == "A" else
                                             f'<a href="#" class="disabled">{label}</a>' for label in ascii_uppercase) + "</div>"
    toc = ""
    body = '<a href="TOPS.html">HTML</a>'
    if full:
        toc = '<div class="tops wb-txthl"><section><h2 class="Heading3" id="2027, c. 1">Example Act</h2>'
        toc += '<span class="topsChapNum">2027, c. 1</span><p class="ActTranslation">(Publisher translation)</p>'
        toc += '<p class="ActTranslation">(Alternate publisher label)</p><p class="Minister">First minister (SI/2027-1)</p>'
        toc += '<p class="Minister">Second minister</p></section>'
        if language == "fr":
            toc += '<section><h2 class="Heading3" id="alias-2">Other publisher entry</h2></section>'
        toc += "</div>"
        body = ""
    date = "2027-11-18" if full else "2027-11-26"
    return (f'<html lang="{language}"><body><main><h1 id="wb-cont">{tops.TITLES[language]}</h1>'
            f'<p>{revision}</p>{nav}{body}<a href="{tops.PDFS[language]}">PDF</a>{toc}'
            f'<time property="dateModified">\ufeff{date}</time></main></body></html>').encode()


def fixture():
    sources = {}
    for language in ("en", "fr"):
        sources[tops.INDEXES[language]] = page(language)
        sources[tops.TABLES[language]] = page(language, full=True)
        sources[tops.PDFS[language]] = pdf(language)
    return sources


class JusticePublicStatutesTests(unittest.TestCase):
    def test_replays_both_editions_and_keeps_source_ids_and_minister_paragraphs(self):
        sources = fixture()
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "latest.json"
            checked = tops.archive_inventory(target, None, tops.collect, sources.__getitem__)
            self.assertEqual(len(checked["sources"]), 6)
            self.assertEqual(checked["coverage"]["en"]["publisherEntries"], 1)
            self.assertEqual(checked["coverage"]["fr"]["publisherEntries"], 2)
            self.assertEqual(checked["coverage"]["fr"]["entriesWithMinisterText"], 1)
            self.assertEqual(checked["coverage"]["gaps"], [])
            self.assertEqual(checked["editions"]["en"]["indexModifiedOn"], "2027-11-26")
            self.assertEqual(checked["editions"]["en"]["htmlModifiedOn"], "2027-11-18")
            self.assertEqual(checked["records"][0]["id"], "en:2027, c. 1")
            self.assertEqual(checked["records"][1]["id"], "fr:2027, c. 1")
            self.assertTrue(checked["records"][0]["citationUrl"].endswith("#2027%2C%20c.%201"))
            self.assertEqual(checked["records"][0]["responsibleMinisterText"], ["First minister (SI/2027-1)", "Second minister"])
            self.assertEqual(len(checked["records"][0]["publisherOtherLanguageTitles"]), 2)
            self.assertEqual(tops.verify_archive(target), checked)

            original = next(row for row in checked["sources"] if row["url"] == tops.TABLES["en"])
            digest = original["sha256"]
            blob = target.parent / "sources" / "objects" / digest[:2] / digest
            blob.write_bytes(blob.read_bytes().replace(b"First minister", b"Other minister"))
            with self.assertRaisesRegex(ValueError, "source hash differs"):
                tops.verify_archive(target)

    def test_preserves_language_revisions_when_publisher_has_an_edition_gap(self):
        sources = fixture()
        sources[tops.INDEXES["fr"]] = page("fr", chapter=22)
        sources[tops.TABLES["fr"]] = page("fr", chapter=22, full=True)

        def acquire(url):
            if url == tops.PDFS["fr"]:
                raise tops.SourceUnavailable("Publisher returned HTTP 503")
            return sources[url]

        result = tops.collect(None, acquire)
        self.assertFalse(result["coverage"]["bilingualRevisionAligned"])
        self.assertTrue(result["coverage"]["fr"]["htmlArchived"])
        self.assertFalse(result["coverage"]["fr"]["pdfArchived"])
        self.assertEqual([gap["reason"] for gap in result["coverage"]["gaps"]], ["pdf-unavailable", "bilingual-revision-disagrees"])

    def test_rejects_stale_full_table_against_its_index(self):
        sources = fixture()
        sources[tops.TABLES["fr"]] = page("fr", chapter=22, full=True)
        with self.assertRaisesRegex(ValueError, "index and complete table disagree"):
            tops.collect(None, sources.__getitem__)

    def test_never_accepts_truncated_table_or_publisher_redirect(self):
        sources = fixture()
        sources[tops.TABLES["en"]] = sources[tops.TABLES["en"]].removesuffix(b"</html>")
        with self.assertRaisesRegex(ValueError, "Incomplete or oversized"):
            tops.collect(None, sources.__getitem__)
        with self.assertRaisesRegex(ValueError, "Unexpected Justice Laws"):
            tops.source_type(tops.TABLES["en"] + "?alternate=1")
        self.assertIsNone(tops.NoRedirect().redirect_request(None, None, 302, "Found", {}, "https://example.invalid/"))


if __name__ == "__main__":
    unittest.main()
