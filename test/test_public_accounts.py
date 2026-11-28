"""Check verified Public Accounts volumes, supplements and historical catalogue replay."""

from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import ssl
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("public_accounts", SCRIPTS / "public-accounts.py")
pac = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(pac)
YEAR = 2027


def page(language, title, body):
    return (f'<html lang="{language}"><head><title>{pac.TITLE[language]} {YEAR}</title></head>'
            f'<body><main><h1>{title}</h1>{body}</main></body></html>').encode()


def pdf(label):
    prefix = f"%PDF-1.7\n% {label}\n1 0 obj\n<< >>\nendobj\n".encode()
    return prefix + f"xref\nstartxref\n{len(prefix)}\n%%EOF\n".encode()


def fixture():
    sources = {}
    history = []
    for language, code in pac.LANG.items():
        current = f"{pac.TITLE[language]} {YEAR}"
        fiscal_end = f"The fiscal year ended March 31, {YEAR}." if language == "en" else f"L’exercice clos le 31 mars {YEAR}."
        tabling = (f"The accounts were tabled in the House of Commons on November 8, {YEAR}." if language == "en"
                   else f"Les comptes ont été déposés à la Chambre des communes le 8 novembre {YEAR}.")
        release = pac.landing_url(language, YEAR)
        sources[pac.landing_url(language)] = page(language, pac.TITLE[language],
                                                 f'<h2><a href="{release}">{current}</a></h2><p>{fiscal_end}</p>')
        entries = [f"<p>{tabling}</p>"]
        for number in (1, 2, 3):
            title = f"Volume {'I' * number}: Contents"
            url = pac.receiver_url(YEAR, f"vol{number}/intro-{code}.html")
            release_pdf = pac.receiver_url(YEAR, f"pdf/{YEAR}-vol{number}-{code}.pdf")
            section = pac.receiver_url(YEAR, f"vol{number}/s1/index-{code}.html")
            entries.append(f'<a href="{url}">{title}</a>')
            sources[url] = page(language, title, f'<a href="{release_pdf}">{title} (PDF)</a>'
                                                  f'<a href="{section}">Section 1</a>')
            sources[release_pdf] = pdf(f"{language} {number}")
        supplemental = pac.receiver_url(YEAR, f"vol3/ds3/index-{code}.html")
        entries.append(f'<a href="{supplemental}">Section 3: Supplement</a>')
        sources[supplemental] = page(language, "Volume III, Section 3: Supplement", "<table></table>")
        sources[release] = page(language, current, "".join(entries))
        sources[pac.receiver_url(YEAR, f"index-{code}.html")] = sources[release]
        for year in (2024, YEAR):
            history.append({"name_translated": {lang: f"{name} {year}" for lang, name in pac.TITLE.items()},
                            "language": [language], "url": pac.landing_url(language, year)})
    sources[pac.CATALOGUE] = json.dumps({"success": True, "result": {"id": pac.CATALOGUE_ID,
                                                        "title_translated": pac.TITLE, "resources": history}}).encode()
    return sources


class PublicAccountsTests(unittest.TestCase):
    def test_receiver_issuer_still_requires_a_trusted_root_and_hostname(self):
        context = pac.receiver_tls_context()
        self.assertEqual(context.verify_mode, ssl.CERT_REQUIRED)
        self.assertTrue(context.check_hostname)
        self.assertFalse(context.verify_flags & ssl.VERIFY_X509_PARTIAL_CHAIN)

    def test_discovers_bilingual_release_and_replays_volumes_supplements_and_history(self):
        sources = fixture()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "latest.json"
            packet = pac.archive_inventory(path, None, pac.collect, sources.__getitem__)
            self.assertEqual(packet["release"], {"year": YEAR, "fiscalYearEnded": "2027-03-31", "tabledOn": "2027-11-08",
                                                 "urls": {lang: pac.landing_url(lang, YEAR) for lang in pac.LANG}})
            self.assertEqual([row["id"] for row in packet["records"]], ["2027-vol1", "2027-vol2", "2027-vol3"])
            self.assertEqual(packet["coverage"]["fr"]["volumePdfsArchived"], 3)
            self.assertEqual(packet["coverage"]["en"]["supplementIndexesArchived"], 1)
            self.assertEqual(packet["coverage"]["historicalYearsListed"], 2)
            self.assertEqual(packet["coverage"]["gaps"], [])
            self.assertEqual(len(packet["sources"]), 21)
            self.assertEqual(pac.verify_archive(path), packet)

            first_pdf = next(row for row in packet["sources"] if row["url"].endswith(".pdf"))
            digest = first_pdf["sha256"]
            original = path.parent / "sources" / "objects" / digest[:2] / digest
            content = original.read_bytes()
            damaged = content.replace(b"xref\n", b"bref\n", 1)
            original.write_bytes(damaged)
            self.assertNotEqual(sha256(damaged).hexdigest(), digest)
            with self.assertRaisesRegex(ValueError, "archived source hash differs"):
                pac.verify_archive(path)

    def test_holds_document_metadata_for_an_unavailable_or_bad_language_edition(self):
        sources = fixture()
        unavailable = pac.receiver_url(YEAR, "vol3/ds3/index-fra.html")
        invalid = pac.receiver_url(YEAR, f"pdf/{YEAR}-vol2-fra.pdf")
        sources[invalid] = b"%PDF-1.7\nignored corrupt trailer\nstartxref\n10\n%%EOF"

        def acquire(url):
            if url == unavailable:
                raise pac.SourceUnavailable("Publisher did not respond")
            return sources[url]

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "latest.json"
            result = pac.archive_inventory(path, None, pac.collect, acquire)
            self.assertEqual(result["coverage"]["fr"]["volumeHtmlArchived"], 3)
            self.assertEqual(result["coverage"]["fr"]["volumePdfsArchived"], 2)
            self.assertEqual([x["reason"] for x in result["coverage"]["gaps"]], ["volume-pdf-invalid", "supplement-unavailable"])
            self.assertEqual(pac.verify_archive(path), result)

    def test_fails_closed_when_authoritative_discovery_or_tabling_disagrees(self):
        sources = fixture()
        url = pac.landing_url("fr")
        mismatched = {**sources, url: sources[url].replace(b"2027", b"2028")}
        with self.assertRaisesRegex(ValueError, "different years"):
            pac.collect(None, mismatched.__getitem__)
        annual_index = pac.receiver_url(YEAR, "index-eng.html")
        sources[annual_index] = sources[annual_index].replace(b"November 8", b"November 9")
        with self.assertRaisesRegex(ValueError, "Receiver General en releases disagree"):
            pac.collect(None, sources.__getitem__)

    def test_platform_retry_applies_only_to_recognized_transport_failures(self):
        failures = (
            (pac.receiver_url(YEAR, "index-eng.html"), URLError(ssl.SSLCertVerificationError("untrusted certificate"))),
            (pac.landing_url("en"), TimeoutError("read timed out")),
            (pac.landing_url("fr"), URLError(ConnectionResetError("connection reset"))),
        )
        with patch.object(pac, "build_opener") as opener, patch.object(pac, "platform_curl", return_value=b"verified") as curl:
            for url, failure in failures:
                with self.subTest(url=url):
                    opener.return_value.open.side_effect = failure
                    self.assertEqual(pac.fetch(url), b"verified")
                    curl.assert_called_once_with(url, "text/html", pac.MAX_HTML_BYTES)
                    curl.reset_mock()
            opener.return_value.open.side_effect = HTTPError(url, 403, "Forbidden", {}, None)
            with self.assertRaisesRegex(pac.SourceUnavailable, "HTTP 403"):
                pac.fetch(url)
            curl.assert_not_called()

    def test_final_http_error_reports_status_and_the_first_transport_failure(self):
        url = pac.landing_url("en")
        result = SimpleNamespace(stdout="429 text/html", stderr="", returncode=0)
        with patch.object(pac, "build_opener") as opener, patch.object(pac.subprocess, "run", return_value=result) as curl:
            opener.return_value.open.side_effect = TimeoutError("read timed out")
            with self.assertRaisesRegex(pac.SourceUnavailable, "HTTP 429.*first request: TimeoutError: read timed out"):
                pac.fetch(url)
        argv = curl.call_args.args[0]
        self.assertEqual(argv[-1], url)
        self.assertNotIn("--insecure", argv)
        self.assertNotIn("--location", argv)


if __name__ == "__main__":
    unittest.main()
