"""Check official HillNotes identity, bilingual links and exact-source replay."""

from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from xml.etree import ElementTree


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("library_hillnotes", SCRIPTS / "library-hillnotes.py")
hillnotes = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(hillnotes)
DATE = "2026-11-27T13:50:59"


def build_feed(language, number, url, title):
    root = ElementTree.Element("rss", {"version": "2.0"})
    channel = ElementTree.SubElement(root, "channel")
    for key, value in (("title", hillnotes.FEED_TITLES[language]), ("link", hillnotes.ORIGINS[language] + "/"),
                       ("language", language + "-CA")):
        ElementTree.SubElement(channel, key).text = value
    ElementTree.SubElement(channel, hillnotes.ATOM_LINK, {"rel": "self", "href": hillnotes.FEEDS[language]})
    item = ElementTree.SubElement(channel, "item")
    fields = {"title": title, "link": url, "guid": hillnotes.publisher_id(language, number), hillnotes.WP_POST_ID: str(number),
              "pubDate": "Fri, 27 Nov 2026 13:50:59 +0000"}
    for key, value in fields.items():
        ElementTree.SubElement(item, key).text = value
    return ElementTree.tostring(root, encoding="utf-8", xml_declaration=True)


def fixture():
    sources = {}
    articles = {"en": (101, "A & B", hillnotes.ORIGINS["en"] + "/2026/11/27/article/"),
                "fr": (201, "A et B", hillnotes.ORIGINS["fr"] + "/2026/11/27/article-francais/")}
    for language, (number, title, url) in articles.items():
        other = "fr" if language == "en" else "en"
        alternate = articles[other][2]
        label = "Disponible en français" if language == "en" else "Available in English"
        sources[hillnotes.FEEDS[language]] = build_feed(language, number, url, title)
        sources[hillnotes.catalogue_url(language, 1)] = json.dumps([
            {"id": number, "title": {"rendered": title.replace("&", "&amp;")}, "link": url, "date_gmt": DATE, "modified_gmt": DATE},
            {"id": number - 1, "title": {"rendered": "Historical"}, "date_gmt": "2020-01-01T00:00:00",
             "link": hillnotes.ORIGINS[language] + "/2020/01/01/more/", "modified_gmt": "2020-01-01T00:00:00"},
        ]).encode()
        sources[url] = (f'<html lang="{language}"><head><link rel="canonical" href="{url}">'
                        f'<meta property="article:published_time" content="{DATE}Z"></head>'
                        f'<body><article id="post-{number}"><h1 class="posttitle">{title}</h1>'
                        f'<section class="entry"><p><a href="{alternate}">{label}</a></p><p>Official article.</p>'
                        '</section></article></body></html>').encode()
    return sources, articles


class HillNotesTests(unittest.TestCase):
    def test_archives_two_source_windows_with_explicit_reciprocal_pairs(self):
        sources, articles = fixture()
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "latest.json"
            packet = hillnotes.archive_inventory(output, None, hillnotes.collect, sources.__getitem__)
            self.assertEqual(packet["scope"], hillnotes.SCOPE)
            self.assertEqual(len(packet["records"]), 2)
            self.assertEqual(len(packet["catalogueRecords"]), 4)
            self.assertEqual(len(packet["sources"]), 6)
            self.assertEqual(packet["coverage"]["gaps"], [])
            self.assertEqual(packet["translationPairs"], [
                {language: hillnotes.publisher_id(language, article[0]) for language, article in articles.items()},
            ])
            self.assertEqual(packet["records"][0]["publishedAt"], DATE + "Z")
            self.assertEqual(packet["records"][0]["title"], "A & B")
            self.assertEqual(hillnotes.verify_archive(output), packet)

            api = next(row for row in packet["sources"] if "wp-json" in row["url"])
            checksum = api["sha256"]
            path = output.parent / "sources" / "objects" / checksum[:2] / checksum
            data = path.read_bytes()
            damaged = data.replace(b"Historical", b"Corruption", 1)
            self.assertEqual(len(damaged), len(data))
            self.assertNotEqual(sha256(damaged).hexdigest(), checksum)
            path.write_bytes(damaged)
            with self.assertRaisesRegex(ValueError, "archive source hash differs"):
                hillnotes.verify_archive(output)

    def test_missing_html_keeps_feed_row_and_no_inferred_pair(self):
        sources, articles = fixture()

        def acquire(url):
            if url == articles["fr"][2]:
                raise hillnotes.SourceUnavailable("Publisher returned HTTP 403")
            return sources[url]

        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "latest.json"
            result = hillnotes.archive_inventory(output, None, hillnotes.collect, acquire)
            french = next(row for row in result["records"] if row["language"] == "fr")
            self.assertEqual(french["status"], "feed-only")
            self.assertEqual(result["translationPairs"], [])
            self.assertEqual([gap["reason"] for gap in result["coverage"]["gaps"]],
                             ["article-unavailable", "translation-link-not-reciprocal"])
            self.assertEqual(hillnotes.verify_archive(output), result)

    def test_same_date_and_an_ordinary_link_are_insufficient_translation_evidence(self):
        sources, articles = fixture()
        french = articles["fr"][2]
        sources[french] = sources[french].replace(b"Available in English", b"Related publication")
        result = hillnotes.collect(None, sources.__getitem__)
        self.assertEqual(result["translationPairs"], [])
        self.assertEqual(result["coverage"]["fr"]["archived"], 1)
        self.assertEqual([gap["reason"] for gap in result["coverage"]["gaps"]],
                         ["translation-link-missing", "translation-link-not-reciprocal"])

    def test_pagination_detects_repeated_pages_but_retains_verified_rss_window(self):
        with patch.object(hillnotes, "PAGE_SIZE", 2):
            sources, _ = fixture()
            en, fr = (hillnotes.catalogue_url(language, 2) for language in ("en", "fr"))
            sources[en] = sources[hillnotes.catalogue_url("en", 1)]
            sources[fr] = b'{"code":"rest_post_invalid_page_number","data":{"status":400}}'
            result = hillnotes.collect(None, sources.__getitem__)
        self.assertEqual(result["coverage"]["en"]["cataloguePages"], 1)
        self.assertFalse(result["coverage"]["en"]["catalogueComplete"])
        self.assertTrue(result["coverage"]["fr"]["catalogueComplete"])
        self.assertEqual(result["coverage"]["bilingualPairs"], 1)
        self.assertEqual(result["coverage"]["gaps"], [{"language": "en", "reason": "catalogue-pagination-conflict"}])

    def test_rejects_mismatched_feed_and_blocks_unapproved_catalogue_target(self):
        sources, _ = fixture()
        with self.assertRaisesRegex(ValueError, "feed identity"):
            hillnotes.feed_rows(sources[hillnotes.FEEDS["en"]], "fr")
        with self.assertRaisesRegex(ValueError, "XML declaration"):
            hillnotes.feed_rows(b'<!DOCTYPE rss [<!ENTITY sample "value">]><rss></rss>', "en")
        with self.assertRaisesRegex(ValueError, "Unrecognized"):
            hillnotes.source_kind(hillnotes.catalogue_url("en", hillnotes.MAX_PAGES + 1))


if __name__ == "__main__":
    unittest.main()
