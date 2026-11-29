import importlib.util
from pathlib import Path
import sys
import unittest


MODULE_PATH = Path(__file__).resolve().parents[1] / "scripts" / "crtc-proceedings.py"
sys.path.insert(0, str(MODULE_PATH.parent))
SPEC = importlib.util.spec_from_file_location("crtc_proceedings", MODULE_PATH)
crtc = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(crtc)


def feed(language, title, summary, href, updated="2026-11-27T09:00:00-05:00"):
    label = "CRTC News of the day" if language == "en" else "CRTC Nouvelles du jour"
    url = crtc.FEEDS[language]
    return f'''<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>{label}</title><updated>2026-11-27T20:00:00-05:00</updated>
<link href="{url}" rel="self"/><id>https://www.crtc.gc.ca/{language}/whatsnew.htm</id>
<entry><title>{title}</title><id>{href}</id><summary type="html">{summary}</summary>
<updated>{updated}</updated><link href="{href}"/></entry></feed>'''.encode()


class CRTCProceedingsTest(unittest.TestCase):
    def test_feed_identity_and_publication_number(self):
        raw = feed("en", "Telecom order 2026-309", "Summary", "http://www.crtc.gc.ca/eng/archive/2026/2026-309.htm")
        rows, updated = crtc.feed_rows(raw, "en")
        self.assertEqual("2026-309", rows[0]["publicationNumber"])
        self.assertEqual("https://www.crtc.gc.ca/eng/archive/2026/2026-309.htm", rows[0]["sourceUrl"])
        self.assertEqual("2026-11-27T20:00:00-05:00", updated)
        with self.assertRaises(ValueError):
            crtc.feed_rows(raw, "fr")

    def test_bilingual_feed_identity_and_access_gap(self):
        urls = {
            crtc.FEEDS["en"]: feed("en", "Telecom order 2026-309", "English summary", "http://www.crtc.gc.ca/eng/archive/2026/2026-309.htm"),
            crtc.FEEDS["fr"]: feed("fr", "Ordonnance de télécom 2026-309", "Résumé français", "http://www.crtc.gc.ca/fra/archive/2026/2026-309.htm"),
        }
        def acquire(url):
            if url in urls:
                return urls[url]
            raise crtc.SourceUnavailable(f"publisher denied anonymous request: {url}")
        packet = crtc.collect(None, acquire)
        self.assertEqual(1, len(packet["records"]))
        record = packet["records"][0]
        self.assertEqual("publication-2026-309", record["key"])
        self.assertEqual({"en", "fr"}, set(record["editions"]))
        self.assertEqual(0, packet["coverage"]["archivedPublicationEditions"])
        self.assertEqual(2, len(packet["coverage"]["gaps"]))
        self.assertTrue(packet["coverage"]["complete"])
        self.assertFalse(packet["coverage"]["originalsComplete"])

    def test_only_official_feed_and_archive_routes_are_eligible(self):
        self.assertEqual("application/atom+xml", crtc.source_policy(crtc.FEEDS["en"])[0])
        self.assertEqual("text/html", crtc.source_policy("https://www.crtc.gc.ca/eng/archive/2026/2026-309.htm")[0])
        for url in ("https://example.org/a/2026-309.htm", "https://www.crtc.gc.ca/orcs/api.php",
                    "https://www.crtc.gc.ca/eng/archive/2026/2026-309.htm?x=1"):
            with self.assertRaises(ValueError):
                crtc.source_policy(url)


if __name__ == "__main__":
    unittest.main()
