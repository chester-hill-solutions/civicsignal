"""Exercise Part III volume discovery, chapter reconciliation and archive replay."""

from functools import partial
from hashlib import sha256
import importlib.util
from pathlib import Path
from subprocess import CompletedProcess
import sys
import tempfile
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "gazette-part-three.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("gazette_part_three", SCRIPT)
gazette = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(gazette)
HISTORY_SPEC = importlib.util.spec_from_file_location("gazette_part_three_history", SCRIPT.with_name("gazette-part-three-history.py"))
history = importlib.util.module_from_spec(HISTORY_SPEC)
HISTORY_SPEC.loader.exec_module(history)
references = importlib.import_module("lib.gazette_part_three_references")

VOLUME = "/rp-pr/p3/2025/"
PDF_PATH = VOLUME + "g3-04801.pdf"
PDF_URL = gazette.GAZETTE + PDF_PATH
PDF = b"%PDF-1.7\nfixture\n%%EOF\n"
COVER = ("Vol. 48  Vol. 48  Part III  Partie III\n"
         "OTTAWA, Friday, April 10, 2026  OTTAWA, LE vendredi 10\ufeffavril 2026\n"
         "Statutes of Canada, 2025  Lois du Canada (2025)\nChapters 1 to 2  Chapitres 1 à 2\n")


def page(language, body):
    return f'<html lang="{language}"><head><title>Gazette</title></head><body><main>{body}</main></body></html>'.encode()


def volume_fixture(language, *, path=PDF_PATH):
    part = gazette.PART[language]
    titles = {"en": ("First Act", "Second Act"), "fr": ("Première loi", "Deuxième loi")}
    citations = {"en": "S.C. 2025, c.", "fr": "L.C. 2025, ch."}
    items = (f'<li><a href="https://{gazette.JUSTICE}{gazette.ANNUAL_PATH[language]}2025_{chapter}">'
             f'{title} ({citations[language]}{chapter})</a></li>'
             for chapter, title in enumerate(titles[language], start=1))
    return page(language, f'<h1>Gazette, {part}: Volume 48</h1><table><caption id="a01">{part}: Acts</caption>'
                '<tbody><tr><td data-order="2026-04-10">Published</td>'
                f'<td><ul>{"".join(items)}</ul></td><td><a href="{path}">PDF</a></td></tr></tbody></table>')


def fixture():
    urls = {PDF_URL: PDF}
    for language, code in gazette.LANGUAGES.items():
        part = gazette.PART[language]
        current = f"{VOLUME}index-{code}.html"
        previous = f"/rp-pr/p3/2024/index-{code}.html"
        urls[gazette.CATALOGUE[language]] = page(language, f'<details><summary><h2 id="a3">{part}</h2></summary>'
                                                 f'<a href="{previous}">2024: Gazette, {part}: Volume 47</a>'
                                                 f'<a href="{current}">2025: Gazette, {part}: Volume 48</a></details>')
        urls[gazette.GAZETTE + current] = volume_fixture(language)
    return urls


def commencement_fixture():
    sequence = list(range(1, 23)) + [2, 2, 4, 12]
    pages = ["CHAPTER 6\nSCHEDULE 2\nOrders and proclamations mentioned in a chapter appendix"]
    for language, numbers in (("en", sequence), ("fr", sequence[::-1])):
        if language == "en":
            title = "ORDERS AND PROCLAMATIONS RELATING TO THE COMING INTO FORCE OF ACTS —"
            period, conclusion = "1 JANUARY, 2025 TO 31 DECEMBER, 2025", " — Concluded"
            label, part, prefix = "Canada Gazette", "Part II", "SI"
        else:
            title = "DÉCRETS ET PROCLAMATIONS AYANT TRAIT À L’ENTRÉE EN VIGUEUR DES LOIS :"
            period, conclusion = "1er JANVIER 2025 — 31 DÉCEMBRE 2025", " — Fin"
            label, part, prefix = "Gazette du Canada", "Partie II", "TR"
        for printed, items in enumerate((numbers[:16], numbers[16:]), 1):
            lines = [title, period + (conclusion if printed == 2 else ""), " " * 100 + label, " " * 100 + part]
            for number in items:
                lines.append(" " * 102 + f"{prefix}/2025-{number}")
                lines.append(f"{'Some provisions     1 Jan. 2026':100}Vol. 159, p. {number + 440}")
            lines.append(f"   {printed}")
            pages.append("\n".join(lines))
    return 159, pages


class GazettePartThreeTests(unittest.TestCase):
    def test_archives_one_pdf_and_keeps_publication_date_separate_from_statute_year(self):
        urls = fixture()
        with tempfile.TemporaryDirectory() as scratch:
            manifest = Path(scratch) / "latest.json"

            def extract(_):
                return COVER

            result = gazette.archive_inventory(manifest, None, partial(gazette.collect, extract=extract), urls.__getitem__)
            issue = result["issue"]
            self.assertEqual((issue["volume"], issue["number"], issue["nominalVolumeYear"], issue["publicationDate"]),
                             (48, 1, 2025, "2026-04-10"))
            self.assertEqual([(row["statuteYear"], row["chapter"]) for row in result["records"]], [(2025, 1), (2025, 2)])
            self.assertEqual(result["records"][0]["editions"]["fr"]["justiceUrl"],
                             "https://laws-lois.justice.gc.ca/fra/LoisAnnuelles/2025_1")
            self.assertEqual(len(result["sources"]), 5)
            self.assertEqual(issue["pdfSha256"], sha256(PDF).hexdigest())
            self.assertEqual(gazette.verify_archive(manifest, extract=extract), result)
            pdf_object = manifest.parent / "sources" / "objects" / issue["pdfSha256"][:2] / issue["pdfSha256"]
            pdf_object.write_bytes(PDF.replace(b"fixture", b"corrupt"))
            with self.assertRaisesRegex(ValueError, "source hash"):
                gazette.verify_archive(manifest, extract=extract)

    def test_rejects_mismatched_bilingual_issue_before_fetching_pdf(self):
        urls = fixture()
        fr = gazette.GAZETTE + VOLUME + "index-fra.html"
        urls[fr] = urls[fr].replace(b'2026-04-10', b'2026-04-11')
        with patch.object(gazette, "verify_cover") as cover:
            with self.assertRaisesRegex(ValueError, "issue dates"):
                gazette.collect(None, urls.__getitem__)
            cover.assert_not_called()

    def test_rejects_secondary_hosts_and_mismatched_justice_chapter_urls(self):
        urls = fixture()
        en = gazette.GAZETTE + VOLUME + "index-eng.html"
        urls[en] = volume_fixture("en", path=f"https://gazetteXgcXca{PDF_PATH}")
        with self.assertRaisesRegex(ValueError, "PDF link"):
            gazette.collect(None, urls.__getitem__)
        urls[en] = volume_fixture("en").replace(b"2025_2", b"2025_3")
        with self.assertRaisesRegex(ValueError, "Justice Laws chapter citation"):
            gazette.collect(None, urls.__getitem__)

    def test_rejects_truncation_wrong_cover_date_and_wrong_chapter_range(self):
        urls = fixture()
        urls[PDF_URL] = PDF.removesuffix(b"%%EOF\n")
        with self.assertRaisesRegex(ValueError, "truncated"):
            gazette.collect(None, urls.__getitem__, extract=lambda _: COVER)
        urls[PDF_URL] = PDF
        with self.assertRaisesRegex(ValueError, "publication date"):
            gazette.collect(None, urls.__getitem__, extract=lambda _: COVER.replace("April 10", "April 11"))
        with self.assertRaisesRegex(ValueError, "chapter citations disagree"):
            gazette.collect(None, urls.__getitem__, extract=lambda _: COVER.replace("à 2", "à 3"))

    def test_distinguishes_a_printed_chapter_pair_from_a_range(self):
        issue = {"volume": 48, "publicationDate": "2026-04-10"}
        pair = COVER.replace("to 2", "and 3").replace("à 2", "et 3")
        gazette.verify_cover(PDF, issue, {(2025, 1), (2025, 3)}, extract=lambda _: pair)
        with self.assertRaisesRegex(ValueError, "chapter citations disagree"):
            gazette.verify_cover(PDF, issue, {(2025, 1), (2025, 2), (2025, 3)}, extract=lambda _: pair)

    def test_history_checks_the_official_mirror_and_preserves_the_indexed_url(self):
        issue = {"volume": 44, "number": 2, "pdfUrl": "https://gazette.gc.ca/rp-pr/p3/2021/g3-04402.pdf"}
        official_path = "/collections/collection_2022/gazette/SP2-11-44-2.pdf"
        official_copy = "https://publications.gc.ca" + official_path
        archive = page("en", f'<a href="{official_path}">Issue 2</a>')
        mirrored = history.mirror_issue_pdf(archive, issue)
        self.assertEqual((mirrored["pdfUrl"], mirrored["indexedPdfUrl"]), (official_copy, issue["pdfUrl"]))
        self.assertEqual(history.source_kind(official_copy)[0], "application/pdf")
        with self.assertRaisesRegex(ValueError, "exactly one matching"):
            history.mirror_issue_pdf(page("en", f'<a href="https://example.org{official_path}">Issue 2</a>'), issue)

    def test_reconciles_reordered_bilingual_references_and_retains_printed_coordinates(self):
        result = references.parse_references(*commencement_fixture())
        self.assertEqual((result["referenceCount"], result["occurrencesPerLanguage"]), (22, 26))
        self.assertEqual(result["references"][1], {
            "registrationNumber": "SI/2025-2", "partTwoVolume": 159, "partTwoPage": 442,
            "physicalPages": {"en": [160, 161], "fr": [162, 163]}, "occurrencesPerLanguage": 3,
        })

    def test_rejects_unknown_incomplete_and_disagreeing_reference_tables(self):
        first_page, pages = commencement_fixture()
        markup = "\f".join(pages)
        tests = [
            ("\f".join(pages[-2:]), "No supported bilingual"),
            (markup.replace(" — Concluded", "", 1), "table continuation on PDF page 161"),
            (markup.replace("SI/2025-1\n", "SI/2025-x\n", 1), "Unrecognized Part II reference column"),
            (markup.replace("Vol. 159, p. 441", "", 1), "Unpaired or invalid en Part II registration"),
            (markup.replace("Vol. 159, p. 441", "Vol. 158, p. 441", 1), "counts or coordinates disagree for SI/2025-1"),
            (markup.replace("31 DÉCEMBRE 2025", "30 DÉCEMBRE 2025", 1), "reporting period changes"),
            (markup.replace("\fDÉCRETS", "\f\fDÉCRETS", 1), "pages are incomplete or out of order"),
        ]
        for modified, message in tests:
            with self.subTest(message=message), self.assertRaisesRegex(ValueError, message):
                references.parse_references(first_page, modified.split("\f"))

    def test_reference_verification_is_opt_in_and_leaves_archive_bytes_unchanged(self):
        with tempfile.TemporaryDirectory() as scratch:
            manifest = Path(scratch) / "latest.json"
            source = fixture()

            def extract(_):
                return COVER

            saved = gazette.archive_inventory(manifest, None, partial(gazette.collect, extract=extract), source.__getitem__)
            archived_bytes = manifest.read_bytes()
            with patch("lib.gazette_part_three_references.reference_pages", return_value=commencement_fixture()) as pages:
                self.assertEqual(gazette.verify_archive(manifest, extract=extract), saved)
                pages.assert_not_called()
                checked = gazette.verify_archive(manifest, extract=extract, include_commencement_references=True)
                pages.assert_called_once_with(PDF)
            refs = checked.pop("commencementReferences")
            self.assertEqual(refs["pdfSha256"], sha256(PDF).hexdigest())
            self.assertEqual(refs["referenceCount"], 22)
            self.assertEqual(refs["pdfUrl"], PDF_URL)
            self.assertEqual(checked, saved)
            self.assertEqual(manifest.read_bytes(), archived_bytes)

    def test_accepts_a_different_year_volume_and_single_page_per_language(self):
        _, pages = commencement_fixture()
        en, fr = pages[1], pages[3]
        en = en.replace("1 JANUARY, 2025 TO 31 DECEMBER, 2025", "1 JANUARY, 2024 TO DECEMBER 31, 2024")
        fr = fr.replace("1er JANVIER 2025 — 31 DÉCEMBRE 2025", "1er JANVIER 2024 — 31 DÉCEMBRE 2024")
        en_lines, fr_lines = en.splitlines()[:4], fr.splitlines()[:4]
        en_lines += [" " * 102 + "SI/2024-46", " " * 100 + "Vol. 158, p. 3588", " " * 102 + "as amended by",
                     " " * 102 + "SI/2024-53", " " * 100 + "Vol. 158, p. 3940", "1"]
        fr_lines += [" " * 102 + "TR/2024-46", " " * 100 + "Vol. 158, p. 3588", " " * 102 + "modifié par",
                     " " * 102 + "TR/2024-53", " " * 100 + "Vol. 158, p. 3940", "1"]
        result = references.parse_references(400, ["\n".join(en_lines), "\n".join(fr_lines)])
        self.assertEqual(result["referenceCount"], 2)
        self.assertEqual(result["references"][0], {"registrationNumber": "SI/2024-46", "partTwoVolume": 158,
                                                   "partTwoPage": 3588, "physicalPages": {"en": [400], "fr": [401]},
                                                   "occurrencesPerLanguage": 1})

    def test_pdf_scan_covers_a_bounded_trailing_window(self):
        metadata = CompletedProcess([], 0, stdout=b"Title: Gazette\nPages: 1567\n")
        text = CompletedProcess([], 0, stdout=b"Page\f" * 16)
        with patch.object(references.subprocess, "run", side_effect=[metadata, text]) as run:
            first_page, pages = references.reference_pages(PDF)
        self.assertEqual((first_page, len(pages)), (1552, 16))
        self.assertEqual(run.call_args.args[0], ["pdftotext", "-f", "1552", "-l", "1567", "-layout", "-", "-"])


if __name__ == "__main__":
    unittest.main()
