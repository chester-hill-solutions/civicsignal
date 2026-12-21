"""Exercise bilingual release identity, archive scope and replay of Statistics Canada's Daily."""

from html import escape
import importlib.util
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "statcan-daily.py"
SPEC = importlib.util.spec_from_file_location("statcan_daily", SCRIPT)
daily = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(daily)


def edition(day, suffix, language):
    code = daily.LANGUAGES[language]
    _, release_date, _, url = daily.article_identity(
        f"https://{daily.FEED_HOST}/daily-quotidien/{day}/dq{day}{suffix}-{code}.htm")
    return url, release_date


def fixture(*, omit=()):
    pages = {}
    for language, code in daily.LANGUAGES.items():
        entries = []
        for day, suffix in (("261127", "a"), ("261127", "b"), ("261125", "a"), ("261116", "a")):
            if (day, suffix, language) in omit:
                continue
            url, issued = edition(day, suffix, language)
            alias = url.replace(f"{daily.HOST}/n1/", f"{daily.FEED_HOST}/")
            subject = {"en": "Statistics & updates", "fr": "Statistiques & nouveautés"}[language]
            title = f"{escape(subject)}, {suffix.upper()}"
            entries.append(f'<entry><title type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">'
                           f'{escape(subject)}, <span>{suffix.upper()}</span></div></title>'
                           f'<id>{alias}</id><link href="{alias}"/>'
                           f'<updated>2026-11-28T08:30:00-05:00</updated></entry>')
            pages[url] = (f'<html lang="{language}"><head><link rel="canonical" href="{url}">'
                          f'<meta name="dcterms.issued" content="{issued}">'
                          f'<meta name="dcterms.modified" content="2026-11-28">'
                          f'<meta name="dcterms.language" content="{code}"></head>'
                          f'<main><h1 id="wb-cont">{title}</h1><p>Publisher content.</p></main></html>').encode()
        feed_id = f"https://{daily.FEED_HOST}/rss/dai-quo/0-{code}.atom"
        self_link = f"https://{daily.HOST}/n1/{language}/rss/dai-quo/0-{code}.atom"
        pages[daily.FEEDS[language]] = (f'<feed xmlns="http://www.w3.org/2005/Atom">'
                                        f'<title>{daily.FEED_TITLES[language]}</title><id>{feed_id}</id>'
                                        f'<link rel="self" href="{self_link}"/>'
                                        f'<updated>2026-11-28T08:30:00-05:00</updated>{"".join(entries)}</feed>').encode()
    return pages


class DailyTest(unittest.TestCase):
    def test_archive_preserves_corroborated_article_title_variant(self):
        pages = fixture()
        url, _ = edition("261127", "a", "en")
        body = pages[url].replace(b"Statistics &amp; updates, A", b"Expanded Daily title")
        row = daily.feed_rows(pages[daily.FEEDS["en"]], "en")[0]["dq261127a"]
        with self.assertRaisesRegex(ValueError, "without corroborating page metadata"):
            daily.verify_article(body, row)
        pages[url] = body.replace(b"</head>", '<meta name="dcterms.title" content="The Daily — Expanded Daily title"></head>'.encode())
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            packet = daily.archive_inventory(output, None, daily.collect, pages.__getitem__)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["articleTitleDifferences"], 1)
            item = packet["records"][0]["editions"]["en"]
            self.assertEqual((item["title"], item["article"]["title"]), ("Statistics & updates, A", "Expanded Daily title"))
            self.assertEqual(daily.verify_archive(output)["coverage"], packet["coverage"])

    def test_exact_replay_preserves_distinct_release_and_update_dates_with_bounded_content(self):
        pages = fixture()
        with tempfile.TemporaryDirectory() as directory, patch.object(daily, "MAX_ARTICLE_GROUPS", 2):
            output = Path(directory) / "latest.json"
            packet = daily.archive_inventory(output, None, daily.collect, pages.__getitem__)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["feedBilingualReleases"], 4)
            window = packet["coverage"]["articleWindow"]
            self.assertEqual((window["fromDate"], window["selectedReleases"], window["deferredByLimit"]), ("2026-11-21", 2, 1))
            release = packet["records"][0]["editions"]["fr"]
            self.assertEqual(release["title"], "Statistiques & nouveautés, A")
            self.assertEqual(release["feedUpdatedAt"], "2026-11-28T08:30:00-05:00")
            self.assertEqual(release["releaseDate"], "2026-11-27")
            self.assertEqual(release["article"]["issuedDate"], "2026-11-27")
            self.assertEqual(packet["records"][-1]["editions"]["en"]["article"], {"status": "metadata-only"})
            self.assertEqual(daily.verify_archive(output)["sourcesVerified"], 6)

    def test_missing_feed_editions_are_never_acquired_and_refusals_replay(self):
        pages = fixture(omit=(("261127", "a", "fr"),))
        refused, _ = edition("261127", "b", "fr")

        def fetch(url):
            if url == refused:
                raise OSError("Publisher returned HTTP 403")
            return pages[url]

        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            packet = daily.archive_inventory(output, None, daily.collect, fetch)
            records = {row["key"]: row for row in packet["records"]}
            self.assertEqual(set(records["dq261127a"]["editions"]), {"en"})
            self.assertEqual(records["dq261127b"]["editions"]["fr"]["article"], {"status": "unavailable"})
            self.assertFalse(packet["coverage"]["complete"])
            self.assertEqual([gap["reason"] for gap in packet["coverage"]["gaps"]],
                             ["feed-edition-unlisted", "article-unavailable"])
            self.assertEqual(daily.verify_archive(output)["coverage"], packet["coverage"])

    def test_mismatched_issuance_is_reported_and_corrupt_retained_bytes_are_rejected(self):
        pages = fixture()
        article_url, _ = edition("261127", "a", "fr")
        pages[article_url] = pages[article_url].replace(b'content="2026-11-27"', b'content="2026-11-26"', 1)
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            packet = daily.archive_inventory(output, None, daily.collect, pages.__getitem__)
            self.assertEqual(packet["coverage"]["gaps"][0]["reason"], "article-invalid")
            self.assertEqual(daily.verify_archive(output)["coverage"], packet["coverage"])
            item = next(row for row in packet["sources"] if row["url"] == article_url)
            digest = item["sha256"]
            archived = output.parent / "sources" / "objects" / digest[:2] / digest
            archived.write_bytes(pages[article_url].replace(b"Publisher", b"publisher"))
            with self.assertRaisesRegex(daily.ArchiveIntegrityError, "source hash differs"):
                daily.verify_archive(output)


class FetchRetryTests(unittest.TestCase):
    def test_one_curl_timeout_is_retried(self):
        url = "https://www150.statcan.gc.ca/n1/daily-quotidien/261218/dq261218a-eng.htm"
        responses = [SimpleNamespace(returncode=28, stdout=b"", stderr=b"curl: (28) timed out"),
                     SimpleNamespace(returncode=0, stdout=b"<html>ok</html>", stderr=b"\n200 text/html")]
        with patch.object(daily.subprocess, "run", side_effect=responses):
            self.assertEqual(daily.fetch_url(url), b"<html>ok</html>")


if __name__ == "__main__":
    unittest.main()
