"""Check the official Charter Statements catalogue, attribution and offline verification."""

from hashlib import sha256
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("justice_charter_statements", SCRIPTS / "justice-charter-statements.py")
charter = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(charter)
SESSION = "45-1"


def page(language, title, content):
    return (f'<html lang="{language}"><main id="main-content"><h1 id="wb-cont">{title}</h1>'
            f'{content}</main></html>').encode()


def row(language, number, title, path, effects, *, current=True):
    label = f"{'Bill' if language == 'en' else 'Projet de loi'} {number}: {title}"
    content = f'<a href="{path}">{label}</a>' if path else label
    parliament = 45 if current else 44
    session = f"{parliament}th Parliament, 1st Session" if language == "en" else f"{parliament}e législature, 1er session"
    return f"<tr><td>{content}</td><td>{session}</td><td>{effects}</td></tr>"


def table(language, *rows):
    headers = "".join(f"<th>{header}</th>" for header in charter.TABLE_HEADERS[language])
    return page(language, charter.CATALOGUE_HEADING[language], '<table id="dataset-filter">'
                f'<thead><tr>{headers}</tr></thead><tbody id="feedContent">{"".join(rows)}</tbody></table>')


def sample_pages():
    pages = {}
    for language in charter.PATHS:
        en = language == "en"
        bill_type = "Bill" if en else "Projet de loi"
        titles = ("Current budget" if en else "Budget actuel", "Supply" if en else "Crédits")
        markers = ("Yes", "No") if en else ("Oui", "Non")
        tabled = "Tabled in the House of Commons, May 09, 2026" if en else "Déposé à la Chambre des communes le 9 mai, 2026"
        rows = []
        for n, title, marker in zip((31, 30), titles, markers):
            path = charter.PATHS[language] + f"c{n}_1.html"
            pages[charter.ORIGIN + path] = page(language, f"{bill_type} C‑{n}: {title}",
                                               f"<p><strong>{tabled}</strong></p><h2>{charter.EXPLANATORY_NOTE[language]}</h2>")
            rows.append(row(language, f"C-{n}", title, path, marker))
        rows.append(row(language, "C-31", "Historical", charter.PATHS[language] + "c31_2.html", markers[0], current=False))
        pages[charter.CATALOGUES[language]] = table(language, *rows)
    return pages


class CharterStatementsTests(unittest.TestCase):
    def test_archives_selected_bill_editions_and_verifies_visible_tabling(self):
        pages = sample_pages()
        with tempfile.TemporaryDirectory() as scratch:
            target = Path(scratch) / "latest.json"
            packet = charter.archive_inventory(target, SESSION, charter.collect, pages.__getitem__)
            self.assertEqual(packet["collection"], "charter-statements")
            self.assertEqual(packet["coverage"], {"listedBills": 2, "catalogueCounts": {"en": 2, "fr": 2},
                                                  "verifiedLanguageEditions": {"en": 2, "fr": 2},
                                                  "bilingualVerifiedBills": 2, "gaps": []})
            c30, c31 = packet["records"]
            self.assertFalse(c30["potentialEffectsIdentified"])
            self.assertEqual(c30["editions"]["en"]["status"], "verified")
            self.assertTrue(c31["potentialEffectsIdentified"])
            self.assertEqual(c31["tabling"], {"chamber": "house", "date": "2026-05-09"})
            self.assertEqual(len(packet["sources"]), 6)
            self.assertTrue(all(not row["url"].endswith("c31_2.html") for row in packet["sources"]))
            self.assertEqual(charter.verify_archive(target), packet)
            retained = packet["sources"][0]["sha256"]
            source = target.parent / "sources" / "objects" / retained[:2] / retained
            body = source.read_bytes()
            source.write_bytes(body.replace(b"<html", b"<xxx ", 1))
            self.assertNotEqual(sha256(source.read_bytes()).hexdigest(), retained)
            with self.assertRaisesRegex(ValueError, "archived source hash"):
                charter.verify_archive(target)

    def test_reports_unavailable_and_misidentified_publications_as_explicit_gaps(self):
        pages = sample_pages()
        fr_c31 = charter.ORIGIN + charter.PATHS["fr"] + "c31_1.html"
        en_c31 = charter.ORIGIN + charter.PATHS["en"] + "c31_1.html"
        pages[fr_c31] = pages[fr_c31].replace(b"Budget actuel", b"Budget historique")

        def fetch(url):
            if url == en_c31:
                raise charter.SourceUnavailable("Publisher refused the anonymous request")
            return pages[url]

        with tempfile.TemporaryDirectory() as scratch:
            target = Path(scratch) / "latest.json"
            packet = charter.archive_inventory(target, SESSION, charter.collect, fetch)
            self.assertEqual(charter.verify_archive(target), packet)
            self.assertEqual(packet["coverage"]["bilingualVerifiedBills"], 1)
            self.assertEqual(packet["coverage"]["gaps"], [
                {"billNumber": "C-31", "language": "en", "reason": "publisher-unavailable"},
                {"billNumber": "C-31", "language": "fr", "reason": "publication-identity-invalid"},
            ])
            self.assertEqual(len(packet["sources"]), 5)

    def test_never_follows_an_unsupported_link_and_does_not_infer_bilingual_metadata(self):
        pages = sample_pages()
        en_url = charter.CATALOGUES["en"]
        fr_url = charter.CATALOGUES["fr"]
        path = (charter.PATHS["en"] + "c31_1.html").encode()
        pages[en_url] = pages[en_url].replace(path, b"https://unsupported.example/c31_1.html", 1)
        pages[fr_url] = pages[fr_url].replace("45e législature, 1er session</td><td>Oui".encode(),
                                             "45e législature, 1er session</td><td>Non".encode(), 1)
        packet = charter.collect(SESSION, pages.__getitem__)
        self.assertIsNone(packet["records"][1]["potentialEffectsIdentified"])
        self.assertIsNone(packet["records"][1]["tabling"])
        self.assertEqual([gap["reason"] for gap in packet["coverage"]["gaps"]],
                         ["unsupported-publication-link", "potential-effects-disagree"])

    def test_rejects_a_missing_or_wrong_language_catalogue(self):
        pages = sample_pages()
        pages[charter.CATALOGUES["fr"]] = pages[charter.CATALOGUES["en"]]
        with self.assertRaisesRegex(ValueError, "wrong-language"):
            charter.collect(SESSION, pages.__getitem__)

    def test_preserves_documents_with_conflicting_tabling_dates(self):
        pages = sample_pages()
        fr_c31 = charter.ORIGIN + charter.PATHS["fr"] + "c31_1.html"
        pages[fr_c31] = pages[fr_c31].replace(b"9 mai", b"10 mai")
        result = charter.collect(SESSION, pages.__getitem__)
        record = result["records"][1]
        self.assertEqual(result["coverage"]["bilingualVerifiedBills"], 2)
        self.assertEqual(record["editions"]["fr"]["tabling"]["date"], "2026-05-10")
        self.assertIsNone(record["tabling"])
        self.assertEqual(result["coverage"]["gaps"], [
            {"billNumber": "C-31", "language": None, "reason": "tabling-date-or-chamber-disagree"},
        ])


class FetchRetryTests(unittest.TestCase):
    def test_one_transport_failure_is_retried(self):
        calls = []

        def once(url):
            calls.append(url)
            if len(calls) == 1:
                raise charter.SourceUnavailable("Publisher refused the anonymous request")
            return b"ok"

        with patch.object(charter, "fetch_once", side_effect=once):
            self.assertEqual(charter.fetch(charter.CATALOGUES["en"]), b"ok")
        self.assertEqual(len(calls), 2)


if __name__ == "__main__":
    unittest.main()
