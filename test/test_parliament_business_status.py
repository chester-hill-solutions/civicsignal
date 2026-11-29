"""Validate current chamber status identities and checksum-pinned replay."""

import importlib.util
from functools import partial
import json
from pathlib import Path
import sys
import tempfile
import unittest


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("parliament_business_status", SCRIPTS / "parliament-business-status.py")
status = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(status)


def house_page(language, number=1, *, wrong_session=False):
    title = status.HOUSE_TITLES[language]
    session = "44th Parliament, 1st Session" if wrong_session else (
        "45th Parliament, 1st Session" if language == "en" else "45e législature, 1re session")
    bill = "C-5" if language == "en" else "C-31"
    next_link = (f'<a href="/documentviewer/{language}/45-1/house/status-business/page-2">Next Page</a>'
                 if language == "en" else
                 '<a href="/documentviewer/fr/45-1/chambre/etat-travaux/page-2">Page suivante</a>') if number == 1 else ""
    return (f'<html lang="{language}"><body><h1>{title}</h1><p>{session}</p>'
            f'<section><h2>Government bills</h2><p>{bill} — Sample Act</p></section>{next_link}</body></html>').encode()


def senate_page(language):
    if language == "en":
        heading, title, session, bill = "Debates of the Senate (Hansard)", "PROGRESS OF LEGISLATION", "1st Session, 45th Parliament", "S-2"
    else:
        heading, title, session, bill = "Débats du Sénat (Hansard)", "PROGRÈS DE LA LÉGISLATION", "1re Session, 45e Législature", "S-3"
    return (f'<html lang="{language}"><body><h1>{heading}</h1><h2>{title}</h2>'
            f'<p>({session})</p><table><tr><td>{bill}</td><td>Bill text</td></tr></table></body></html>').encode()


def fixture():
    values = {}
    for language in ("en", "fr"):
        base = status.HOUSE_URLS[language]
        values[base] = house_page(language, 1)
        values[base.replace("/page-1", "/page-2")] = house_page(language, 2)
        values[status.SENATE_URLS[language]] = senate_page(language)
    return values


class ParliamentBusinessStatusTests(unittest.TestCase):
    def test_archives_all_four_bilingual_publications_and_replays_originals(self):
        sources = fixture()
        with tempfile.TemporaryDirectory() as tmp:
            manifest = Path(tmp) / "latest.json"
            packet = status.archive_inventory(manifest, "both", status.collect, sources.__getitem__)
            self.assertEqual(len(packet["sources"]), 6)
            self.assertEqual(set(packet["editions"]), {"house.en", "house.fr", "senate.en", "senate.fr"})
            self.assertEqual(packet["editions"]["house.en"]["pageCount"], 2)
            self.assertEqual(packet["editions"]["house.en"]["billIds"], ["C-5"])
            self.assertEqual(packet["editions"]["senate.fr"]["billIds"], ["S-3"])
            self.assertEqual(len(packet["records"]), 6)
            self.assertEqual(status.verify_archive(manifest), packet)

            source = next(row for row in packet["sources"] if "/page-2" in row["url"] and "/en/" in row["url"])
            digest = source["sha256"]
            blob = manifest.parent / "sources" / "objects" / digest[:2] / digest
            blob.write_bytes(blob.read_bytes().replace(b"C-5", b"C-6"))
            with self.assertRaisesRegex(ValueError, "source hash differs"):
                status.verify_archive(manifest)

    def test_senate_only_is_a_complete_two_edition_replay_scope(self):
        sources = fixture()
        senate = {url: body for url, body in sources.items() if "sencanada.ca" in url}
        with tempfile.TemporaryDirectory() as tmp:
            manifest = Path(tmp) / "senate.json"
            packet = status.archive_inventory(manifest, "senate", status.collect, senate.__getitem__)
            self.assertEqual(packet["scope"], status.SENATE_SCOPE)
            self.assertEqual(packet["chamber"], "senate")
            self.assertEqual(packet["coverage"], {"chamber": "senate", "requiredEditions": 2,
                                                   "archivedEditions": 2, "complete": True,
                                                   "editionKeys": ["senate.en", "senate.fr"]})
            self.assertEqual(set(packet["editions"]), {"senate.en", "senate.fr"})
            self.assertEqual(status.verify_archive(manifest), packet)
            tampered = json.loads(manifest.read_text())
            tampered["chamber"] = "both"
            manifest.write_text(json.dumps(tampered))
            with self.assertRaisesRegex(ValueError, "inconsistent.*scope"):
                status.verify_archive(manifest)

    def test_rejects_senate_sources_swapped_between_languages(self):
        sources = fixture()
        sources[status.SENATE_URLS["en"]], sources[status.SENATE_URLS["fr"]] = (
            sources[status.SENATE_URLS["fr"]], sources[status.SENATE_URLS["en"]])
        with self.assertRaisesRegex(ValueError, "language identity"):
            status.collect("senate", sources.__getitem__)

    def test_current_senate_keeps_four_digit_ids_and_replays_previously_published_manifest(self):
        sources = fixture()
        url = status.SENATE_URLS["en"]
        sources[url] = sources[url].replace(b"</table>", b"<tr><td>S-1001</td><td>Private bill</td></tr></table>")
        with tempfile.TemporaryDirectory() as tmp:
            manifest = Path(tmp) / "latest.json"
            old = status.archive_inventory(manifest, "senate", partial(status.collect, schema_version=1),
                                           sources.__getitem__)
            self.assertEqual(old["editions"]["senate.en"]["billIds"], ["S-2"])
            self.assertEqual(status.verify_archive(manifest), old)

            new = status.archive_inventory(manifest, "senate", status.collect, sources.__getitem__)
            self.assertEqual(new["editions"]["senate.en"]["billIds"], ["S-1001", "S-2"])
            self.assertEqual(status.verify_archive(manifest), new)

    def test_follows_duplicate_publisher_next_buttons_once(self):
        first = house_page("en").replace(b"page-2", b"page-7")
        first = first.replace(b"</body>", b'<a href="/documentviewer/en/45-1/house/status-business/page-7">Next Page</a></body>')
        requested = []
        def acquire(url):
            requested.append(url)
            if url == status.HOUSE_URLS["en"]:
                return first
            raise status.SourceUnavailable("Publisher page temporarily unavailable")
        with self.assertRaises(status.SourceUnavailable):
            status.house_pages("en", acquire)
        self.assertEqual(requested, [status.HOUSE_URLS["en"],
                                     "https://www.ourcommons.ca/documentviewer/en/45-1/house/status-business/page-7"])

    def test_rejects_wrong_publisher_identity_and_session(self):
        with self.assertRaisesRegex(ValueError, "session 45-1"):
            status.house_pages("en", lambda url: house_page("en", wrong_session=True))
        with self.assertRaisesRegex(ValueError, "Wrong Senate progress publication heading"):
            status.normalized_page(senate_page("en").replace(b"Debates of the Senate", b"Other Page"), "senate", "en", status.SENATE_URLS["en"])

    def test_rejects_truncation_unexpected_url_and_publisher_page_failure(self):
        with self.assertRaisesRegex(ValueError, "Incomplete or oversized"):
            status.normalized_page(house_page("en").removesuffix(b"</html>"), "house", "en", status.HOUSE_URLS["en"])
        with self.assertRaisesRegex(ValueError, "Unexpected parliamentary"):
            status.source_identity(status.HOUSE_URLS["en"] + "&other=1")
        sources = fixture()
        page2 = status.HOUSE_URLS["en"].replace("/page-1", "/page-2")
        del sources[page2]
        def acquire(url):
            if url not in sources:
                raise status.SourceUnavailable("Publisher returned HTTP 503")
            return sources[url]
        with self.assertRaisesRegex(status.SourceUnavailable, "HTTP 503"):
            status.collect("both", acquire)


if __name__ == "__main__":
    unittest.main()
