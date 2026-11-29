"""Protect previously verified Orders in Council evidence across rolling searches."""

from datetime import datetime
import unittest

from services.publications.run import orders_search_options, preserve_orders_in_council, validate_candidate


def order(number, date_made, english="archived", french="archived"):
    editions = {language: {"dateMade": date_made, "attachment": {"status": status}}
                for language, status in (("en", english), ("fr", french)) if status is not None}
    return {"key": number, "editions": editions}


def window(first, last, *orders):
    return {"dateScope": {"fromDate": first, "toDate": last}, "records": orders}


class OrdersWindowTests(unittest.TestCase):
    def test_accepts_aged_out_orders_but_preserves_overlap(self):
        old = order("2026-1121", "2026-11-16")
        recent = order("2026-1162", "2026-11-25")
        previous = window("2026-11-14", "2026-11-27", old, recent)
        preserve_orders_in_council(window("2026-11-21", "2026-12-04", recent), previous)
        preserve_orders_in_council(window("2026-11-28", "2026-12-11"), previous)
        missing_language = order("2026-1162", "2026-11-25", french=None)
        missing_attachment = order("2026-1162", "2026-11-25", french="unavailable")
        for orders in ((), (missing_language,), (missing_attachment,)):
            with self.assertRaisesRegex(ValueError, r"2026-1162 \(fr\)"):
                preserve_orders_in_council(window("2026-11-21", "2026-12-04", *orders), previous)

    def test_rejects_backwards_cutoff(self):
        previous = window("2026-11-14", "2026-11-27")
        with self.assertRaisesRegex(ValueError, "cutoff moved backwards"):
            preserve_orders_in_council(window("2026-11-07", "2026-11-20"), previous)

    def test_uses_occurrence_date_and_extends_a_missed_week(self):
        scheduled = int(datetime.fromisoformat("2026-12-11T17:00:00+00:00").timestamp() * 1_000)
        for previous in (None, window("2026-11-28", "2026-12-11"), window("2026-11-21", "2026-12-04")):
            self.assertEqual(orders_search_options(scheduled, previous), ("--as-of", "2026-12-11", "--days", "14"))
        self.assertEqual(orders_search_options(scheduled, window("2026-11-14", "2026-11-27"))[-1], "21")
        with self.assertRaisesRegex(ValueError, "dated catch-up after 2026-11-20"):
            orders_search_options(scheduled, window("2026-11-07", "2026-11-20"))


class PublicationCandidateTests(unittest.TestCase):
    def test_house_status_preserves_newer_pdf_and_rejects_same_date_coverage_loss(self):
        def candidate(published, pages, bills):
            return {"publishedDate": published, "coverage": {"complete": True, "sourcePages": pages,
                                                            "en": {"billHeadings": bills}, "fr": {"billHeadings": bills}}}

        prior = candidate("2026-11-27", 312, 171)
        validate_candidate("house-business-status", prior, prior)
        validate_candidate("house-business-status", candidate("2026-11-30", 310, 170), prior)
        with self.assertRaisesRegex(ValueError, "older House Status"):
            validate_candidate("house-business-status", candidate("2026-11-26", 312, 171), prior)
        with self.assertRaisesRegex(ValueError, "lost verified coverage"):
            validate_candidate("house-business-status", candidate("2026-11-27", 312, 170), prior)

    def test_transport_rejects_loss_of_verified_cta_source(self):
        prior = {"coverage": {"complete": True, "ctaRecords": 38}}
        candidate = {"coverage": {"complete": True, "ctaRecords": None}}
        validate_candidate("transport-trade-proceedings", candidate, None)
        with self.assertRaisesRegex(ValueError, "lost previously verified CTA acquisition"):
            validate_candidate("transport-trade-proceedings", candidate, prior)

    def test_crtc_preserves_originals_in_the_overlap_and_compares_feed_instants(self):
        def candidate(updated, key, english, french):
            return {"coverage": {"complete": True}, "feeds": {language: {"updatedAt": updated} for language in ("en", "fr")},
                    "records": [{"key": key, "kind": "publication", "editions": {
                        language: {"originalStatus": status}
                        for language, status in (("en", english), ("fr", french)) if status is not None}}]}

        previous = candidate("2026-11-27T20:00:00-05:00", "publication-2026-309", "archived", "unavailable")
        validate_candidate("crtc-proceedings", candidate("2026-11-28T01:00:00Z", "publication-2026-309", "archived", "unavailable"), previous)
        validate_candidate("crtc-proceedings", candidate("2026-11-30T17:00:00Z", "publication-2026-310", "unavailable", "unavailable"), previous)
        with self.assertRaisesRegex(ValueError, "older publication feed"):
            validate_candidate("crtc-proceedings", candidate("2026-11-28T00:59:00Z", "publication-2026-309", "archived", "unavailable"), previous)
        for lost in ("unavailable", "invalid", None):
            with self.assertRaisesRegex(ValueError, "lost a verified original: publication-2026-309 en"):
                validate_candidate("crtc-proceedings",
                                   candidate("2026-11-28T01:01:00Z", "publication-2026-309", lost, "unavailable"), previous)

    def test_rejects_incomplete_publisher_evidence_before_advancing_publication(self):
        for collection in (
            "lobbying-disclosures", "gazette-consultation-comments", "finance-draft-legislation",
            "federal-announcements", "consultation-submissions",
        ):
            with self.subTest(collection=collection), self.assertRaisesRegex(ValueError, "incomplete publisher evidence"):
                validate_candidate(collection, {"coverage": {"complete": False}}, None)

    def test_lobbying_rejects_older_catalogues_and_smaller_file_inventories(self):
        def candidate(modified, files):
            return {
                "catalogues": [{"dataset": "communications", "metadataModified": modified}],
                "coverage": {"complete": True, "datasets": {"communications": {"csvFiles": files}}},
            }

        previous = candidate("2026-11-23T00:00:00.000000", 10)
        validate_candidate("lobbying-disclosures", candidate("2026-11-24T00:00:00.000000", 10), previous)
        with self.assertRaisesRegex(ValueError, "catalogue revision moved backwards"):
            validate_candidate("lobbying-disclosures", candidate("2026-11-22T00:00:00.000000", 10), previous)
        with self.assertRaisesRegex(ValueError, "fewer CSV files"):
            validate_candidate("lobbying-disclosures", candidate("2026-11-24T00:00:00.000000", 9), previous)
