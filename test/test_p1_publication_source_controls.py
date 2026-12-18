"""Regression checks for publisher-specific identities and archived time intervals."""
import importlib.util
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))


def load(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


cihr = load("cihr-funding-opportunities")
cics = load("intergovernmental-conferences")
cra = load("cra-tax-technical-publications")
justice = load("justice-point-in-time")


class PublicationSourceControls(unittest.TestCase):
    def test_cihr_retries_transport_failure_and_one_http_denial(self):
        url = cihr.RN["fr"]
        timeout = subprocess.CompletedProcess([], 28, b"", b"curl: (28) timeout\n000 ")
        success = subprocess.CompletedProcess([], 0, b"<html></html>", b"200 text/html; charset=UTF-8")
        refused = subprocess.CompletedProcess([], 22, b"", b"curl: (22) HTTP error\n403 text/html")
        with patch.object(cihr.subprocess, "run", side_effect=[timeout, success]) as invoke:
            self.assertEqual(cihr.fetch(url), success.stdout)
            self.assertEqual(invoke.call_count, 2)
        # One bounded retry for a transient refusal (the 2026-12-10 occurrence was refused once and
        # served normally moments later), then report it. A permanent error is not retried.
        with patch.object(cihr.subprocess, "run", side_effect=[refused, refused]) as invoke, \
                patch.object(cihr.time, "sleep"):
            with self.assertRaisesRegex(OSError, "HTTP 403"):
                cihr.fetch(url)
            self.assertEqual(invoke.call_count, 2)
        not_found = subprocess.CompletedProcess([], 22, b"", b"curl: (22) HTTP error\n404 text/html")
        with patch.object(cihr.subprocess, "run", return_value=not_found) as invoke:
            with self.assertRaisesRegex(OSError, "HTTP 404"):
                cihr.fetch(url)
            self.assertEqual(invoke.call_count, 1)

    def test_cics_recovers_the_reference_and_reciprocal_edition_from_markup(self):
        en = "https://scics.ca/en/conference/test-conference/"
        fr = "https://scics.ca/fr/conference/conference-essai/"
        body = f'''<html lang="ENH"><head><link rel="alternate" hreflang="fr" href="{fr}"></head>
        <div class="conferenceIntro"><h2>Meeting <small class="confID">831-653</small></h2></div></html>'''.encode()
        item = cics.detail(body, {"url": en, "language": "en"})
        self.assertEqual(item["conferenceReference"], "831-653")
        self.assertEqual(item["translationUrl"], fr)

    def test_cics_sitemap_fallback_distinguishes_modification_and_meeting_dates(self):
        index = "https://scics.ca/en/sitemap_index.xml"
        partition = "https://scics.ca/en/conference-sitemap7.xml"
        recent = "https://scics.ca/en/conference/recent-meeting/"
        older = "https://scics.ca/en/conference/older-meeting/"
        fixtures = {
            index: f'''<sitemapindex xmlns="{cics.SITEMAP_NS['sm']}">
            <sitemap><loc>{partition}</loc></sitemap></sitemapindex>'''.encode(),
            partition: f'''\n<?xml version="1.0" encoding="UTF-8"?>
            <urlset xmlns="{cics.SITEMAP_NS['sm']}">
            <url><loc>{older}</loc><lastmod>2026-11-01T12:00:00+00:00</lastmod></url>
            <url><loc>{recent}</loc><lastmod>2026-11-20T12:00:00+00:00</lastmod></url>
            </urlset>'''.encode(),
        }
        rows = cics.sitemap_recent(fixtures.__getitem__, "en")
        self.assertEqual([row["url"] for row in rows], [recent, older])
        self.assertEqual(rows[0]["sitemapLastModified"], "2026-11-20T12:00:00+00:00")
        self.assertNotIn("postedDates", rows[0])

    def test_cra_folio_id_does_not_require_whitespace_after_the_number(self):
        url = cra.INDEXES["folio"]["fr"]
        path = cra.FOLIOS["fr"] + "/serie-2-employeurs-employes/folio-2-depenses-emploi.html"
        body = f'''<html lang="fr"><main><h2 id="S2">Série 2</h2>
        <ul><li><a href="{path}">Folio 2<strong>&nbsp;</strong>Dépenses</a></li></ul>
        </main></html>'''.encode()
        self.assertEqual(list(cra.index(body, url, "fr", "folio")), ["S2F2"])

    def test_justice_requires_the_full_text_and_index_to_agree_on_the_interval(self):
        root = justice.INSTRUMENTS["C-15.31"]["en"]
        index = b'''<html lang="en"><main><h1 class="HeadTitle">Example Act (S.C. 1999, c. 33)</h1>
        <h2 class="PITIndex">Previous versions</h2>
        <a href="20261023/P1TT3xt3.html">From 2026-10-23 to 2026-11-12</a></main></html>'''
        archive = b'''<html lang="en"><div class="info">Version of document from 2026-10-23 to 2026-11-12:</div>
        <h2 class="Title-of-Act">Example Act</h2></html>'''
        row = justice.read_index(index, root, "en", "C-15.31")["2026-10-23"]
        self.assertIn("2026-11-12", justice.qualify_original(archive, row))
        with self.assertRaisesRegex(ValueError, "disagrees"):
            justice.qualify_original(archive.replace(b"2026-11-12", b"2026-11-11"), row)


if __name__ == "__main__":
    unittest.main()
