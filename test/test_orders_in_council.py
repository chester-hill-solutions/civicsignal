"""Verify the Orders in Council collector against public portal response shapes."""

from functools import partial
from hashlib import sha256
from html import escape
import importlib.util
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "orders-in-council.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("orders_in_council", SCRIPT)
oic = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(oic)

START, FINISH = "2026-11-14", "2026-11-28"


def page(language, url, content, head=""):
    return (f'<html lang="{language}"><head><link rel="canonical" href="{escape(url)}">'
            f'{head}</head><body><main id="wb-cont">{content}</main></body></html>').encode()


def search(language):
    url = oic.search_url(language)
    inputs = "".join(f'<input name="{name}">' for name in oic.search_fields(language, START, FINISH))
    return page(language, url, f'<form method="post">{inputs}</form>')


def attachment_url(language, number, attachment_id):
    return f"{oic.SITES[language]}/attachment.php?attach={attachment_id}&lang={language}&pc-number={number}"


def result(language, number, active, *, made="2026-11-25", href=None, window=(1, 2), next_page="auto"):
    url = oic.results_url(language, active)
    headers = "".join(f"<th>{label}</th>" for label in oic.TABLE_HEADERS[language])
    link_url = href or attachment_url(language, number, 400 + active)
    ref = f'<a href="{escape(link_url)}">{number}</a>'
    body = "".join(f"<td>{value}</td>" for value in [ref, made, "", "", "", "Dept", "Act", "Subject", "Precis", "N/A"])
    pagination = []
    if active - 1 in window:
        previous = "Previous" if language == "en" else "Précédent"
        pagination.append(f'<li><a href="results.php?pageNum={active - 1}&amp;lang={language}">{previous}</a></li>')
    for number in window:
        state = ' class="active"' if number == active else ""
        pagination.append(f'<li{state}><a href="results.php?pageNum={number}&amp;lang={language}">{number}</a></li>')
    if next_page == "auto":
        next_page = active + 1 if active + 1 in window else None
    if next_page is not None and next_page is not False:
        following = "Next" if language == "en" else "Suivant"
        pagination.append(f'<li><a href="results.php?pageNum={next_page}&amp;lang={language}">{following}</a></li>')
    nav = f'<ul class="pagination">{"".join(pagination)}</ul>'
    return page(language, url, f'<h1>{oic.RESULTS_LABELS[language]}</h1>{nav}'
                f'<table id="results"><tr>{headers}</tr><tr>{body}</tr></table>{nav}')


def authority(language, number, attachment_id, date="2026-11-25"):
    url = attachment_url(language, number, attachment_id)
    descriptor = {"@type": "DigitalDocument", "mainEntityOfPage": url,
                  "identifier": [{"propertyID": "PCNumber", "value": number}]}
    label = "PC Number" if language == "en" else "Numéro C.P."
    content = f"<p><strong>{label}: </strong>{number}</p><p><strong>Date: </strong>{date}</p><hr><p>Public authority copy.</p>"
    return page(language, url, content, f'<script type="application/ld+json">{json.dumps(descriptor)}</script>')


def replies():
    packed = {}
    for lang in oic.SITES:
        packed[oic.search_url(lang)] = search(lang)
        packed[oic.results_url(lang, 1)] = result(lang, "2026-1162", 1)
        packed[oic.results_url(lang, 2)] = result(lang, "2026-1106", 2)
        packed[attachment_url(lang, "2026-1162", 401)] = authority(lang, "2026-1162", 401)
        packed[attachment_url(lang, "2026-1106", 402)] = authority(lang, "2026-1106", 402)
    return packed


class OrdersInCouncilTest(unittest.TestCase):
    def test_attachment_budget_covers_the_record_bound(self):
        self.assertGreaterEqual(oic.MAX_ATTACHMENTS, oic.MAX_ROWS * 2)

    def test_archives_bilingual_pagination_and_classifies_attachment_gaps(self):
        packed = replies()
        missing = attachment_url("fr", "2026-1162", 401)
        misdated = attachment_url("en", "2026-1106", 402)
        packed[misdated] = authority("en", "2026-1106", 402, "2026-11-24")

        def fetch(url):
            if url == missing:
                raise oic.AttachmentGap("publisher-http", 404)
            return packed[url]

        with TemporaryDirectory() as directory:
            output = Path(directory) / "orders-in-council.json"
            collect = partial(oic.collect, start=START, finish=FINISH)
            packet = oic.archive_inventory(output, None, collect, fetch)
            proof = oic.verify_archive(output)
            self.assertEqual(proof["manifestSha256"], sha256(output.read_bytes()).hexdigest())
            self.assertEqual(proof["records"], 2)
            self.assertEqual(proof["bilingualRecords"], 2)
            self.assertEqual(proof["pages"], {"en": 2, "fr": 2})
            self.assertEqual(proof["attachments"], {"archived": 2, "identity-gap": 1, "unavailable": 1})
            self.assertEqual(proof["sources"], 9)
            self.assertEqual(packet["records"][0]["editions"]["fr"]["attachment"]["httpStatus"], 404)
            self.assertEqual(packet["records"][1]["editions"]["en"]["attachment"]["status"], "identity-gap")
            digest = packet["records"][0]["editions"]["en"]["attachment"]["sha256"]
            original = output.parent / "sources" / "objects" / digest[:2] / digest
            original.write_bytes(b"!" * original.stat().st_size)
            with self.assertRaisesRegex(ValueError, "failed its hash"):
                oic.verify_archive(output)

    def test_distinguishes_verified_empty_from_unrelated_or_broken_pages(self):
        packed = replies()
        for lang, messages in oic.EMPTY_MESSAGES.items():
            message = sorted(messages)[0]
            url = oic.results_url(lang)
            packed[url] = page(lang, url, f'<h1>{oic.RESULTS_LABELS[lang]}</h1>'
                               f'<form action="{oic.search_url(lang)}"><p>{message}</p></form>')
        result = oic.collect(None, packed.__getitem__, start=FINISH, finish=FINISH)
        self.assertEqual(result["records"], [])
        self.assertTrue(result["coverage"]["verifiedNoResults"])
        url = oic.results_url("fr")
        packed[url] = page("fr", url, '<h1>Résultats</h1><p>Access portal unavailable</p>')
        with self.assertRaisesRegex(ValueError, "explicit no-results"):
            oic.collect(None, packed.__getitem__, start=FINISH, finish=FINISH)

    def test_accepts_sliding_pagination_windows(self):
        packed = replies()
        packed[oic.results_url("en", 1)] = result("en", "2026-1162", 1, window=(1, 2))
        packed[oic.results_url("en", 2)] = result("en", "2026-1106", 2, window=(1, 2, 3))
        packed[oic.results_url("en", 3)] = result("en", "2026-1107", 3, window=(2, 3))
        packed[attachment_url("en", "2026-1107", 403)] = authority("en", "2026-1107", 403)
        output = oic.collect(None, packed.__getitem__, start=START, finish=FINISH)
        self.assertIn("2026-1107", {record["key"] for record in output["records"]})
        self.assertEqual(output["coverage"]["pages"]["en"], 3)

    def test_follows_next_links_outside_the_numbered_window(self):
        packed = replies()
        packed[oic.results_url("en", 1)] = result("en", "2026-1162", 1, window=(1,), next_page=2)
        packed[oic.results_url("en", 2)] = result("en", "2026-1106", 2, window=(2,), next_page=3)
        packed[oic.results_url("en", 3)] = result("en", "2026-1107", 3, window=(3,))
        packed[attachment_url("en", "2026-1107", 403)] = authority("en", "2026-1107", 403)
        output = oic.collect(None, packed.__getitem__, start=START, finish=FINISH)
        self.assertEqual(output["coverage"]["pages"]["en"], 3)
        self.assertIn("2026-1107", {record["key"] for record in output["records"]})

    def test_continues_when_the_numbered_window_has_more_pages_without_next(self):
        packed = replies()
        packed[oic.results_url("en", 1)] = result("en", "2026-1162", 1, window=(1, 2), next_page=False)
        packed[oic.results_url("en", 2)] = result("en", "2026-1106", 2, window=(1, 2))
        output = oic.collect(None, packed.__getitem__, start=START, finish=FINISH)
        self.assertEqual(output["coverage"]["pages"]["en"], 2)
        self.assertEqual(len(output["records"]), 2)

    def test_rejects_out_of_window_rows_and_repeated_pages(self):
        packed = replies()
        packed[oic.results_url("en", 2)] = result("en", "2026-1106", 2, made="2026-11-13")
        with self.assertRaisesRegex(ValueError, "verified search scope"):
            oic.collect(None, packed.__getitem__, start=START, finish=FINISH)
        packed[oic.results_url("en", 2)] = result("en", "2026-1162", 2)
        with self.assertRaisesRegex(ValueError, "repeated across pages"):
            oic.collect(None, packed.__getitem__, start=START, finish=FINISH)

    def test_attachment_needs_public_content_as_well_as_its_metadata(self):
        url = attachment_url("en", "2026-1162", 401)
        body = authority("en", "2026-1162", 401).replace(b"<p>Public authority copy.</p>", b"")
        with self.assertRaisesRegex(ValueError, "no public document content"):
            oic.verify_attachment(body, "en", url, "2026-1162", "2026-11-25")

    def test_rejects_external_attachment_and_keeps_source_language_gap(self):
        packed = replies()
        packed[oic.results_url("en", 1)] = result("en", "2026-1162", 1, href="https://example.invalid/file.html")
        with self.assertRaisesRegex(ValueError, "outside the official"):
            oic.collect(None, packed.__getitem__, start=START, finish=FINISH)
        packed = replies()
        previous = "2026-1106"
        replacement = "2026-1105"
        packed[oic.results_url("fr", 2)] = result("fr", replacement, 2)
        packed[attachment_url("fr", replacement, 402)] = authority("fr", replacement, 402)
        output = oic.collect(None, packed.__getitem__, start=START, finish=FINISH)
        states = {row["key"]: row["status"] for row in output["records"]}
        self.assertEqual(states[previous], "edition-gap")
        self.assertEqual(states[replacement], "edition-gap")
        self.assertEqual(output["coverage"]["bilingualRecords"], 1)


if __name__ == "__main__":
    unittest.main()
