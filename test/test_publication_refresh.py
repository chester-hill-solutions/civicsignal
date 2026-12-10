"""Protect previously verified Orders in Council evidence across rolling searches."""

from datetime import date, datetime
from hashlib import sha256
import json
from pathlib import Path
from subprocess import TimeoutExpired
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from services.publications.run import (
    hydrometric_changes, orders_search_options, preserve_orders_in_council, record_count, refresh,
    statcan_release_day, validate_candidate, verify,
)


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


class HydrometricChangeTests(unittest.TestCase):
    def station(self, number, status="Active"):
        return {"stationNumber": number, "name": "RIVER", "jurisdiction": "ON",
                "statusEn": status, "statusFr": status, "realTime": 0}

    def test_reports_status_and_membership_changes(self):
        previous = {"schemaVersion": 3, "records": [self.station("01AA001"), self.station("01AA002")]}
        current = {"schemaVersion": 3, "records": [self.station("01AA001", "Discontinued"),
                                                   self.station("01AA003")]}
        report = hydrometric_changes(previous, current)
        self.assertEqual(report["count"], 4)
        self.assertFalse(report["truncated"])
        self.assertIn({"stationNumber": "01AA001", "change": "statusEn", "from": "Active",
                       "to": "Discontinued"}, report["changes"])
        self.assertEqual([change["change"] for change in report["changes"]
                          if change["stationNumber"] == "01AA003"], ["added"])

    def test_returns_an_empty_baseline_without_a_matching_previous_run(self):
        self.assertEqual(hydrometric_changes(None, {"schemaVersion": 3, "records": []})["count"], 0)
        self.assertEqual(hydrometric_changes({"schemaVersion": 2, "records": []},
                                             {"schemaVersion": 3, "records": []})["count"], 0)


class PublicationCandidateTests(unittest.TestCase):
    def test_hydrometric_timeout_retains_flushed_active_request(self):
        scheduled = int(datetime.fromisoformat("2026-12-06T23:00:00+00:00").timestamp() * 1_000)
        active_url = "https://api.weather.gc.ca/collections/hydrometric-stations/items?offset=4000&limit=1000"
        with TemporaryDirectory() as directory:
            with (
                patch("services.publications.run.WORKSPACE", Path(directory)),
                patch("services.publications.run.Archive") as archive,
                patch("services.publications.run.command", side_effect=TimeoutExpired(
                    "python3", 900, stderr=f"[hydrometric] GET {active_url}\n".encode())),
            ):
                archive.return_value.document.side_effect = lambda _folder, report: report
                result = refresh({"collection": "federal-hydrometric-data", "scheduledTime": scheduled,
                                  "inputState": None})

        self.assertEqual(result["status"], "failed")
        self.assertIn("federal-hydrometric-data.py timed out after 900s", result["report"]["reason"])
        self.assertIn(active_url, result["report"]["reason"])

    def test_statcan_release_day_uses_the_most_recent_friday(self):
        self.assertEqual(statcan_release_day(1796598000000), date(2026, 12, 4))
        friday = int(datetime.fromisoformat("2026-12-04T17:00:00+00:00").timestamp() * 1_000)
        self.assertEqual(statcan_release_day(friday), date(2026, 12, 4))

    def test_detailed_byelection_archive_replay_passes_detailed_mode(self):
        collection = "elections-canada-byelections-detailed"
        with TemporaryDirectory() as directory:
            path = Path(directory) / "latest.json"
            raw = json.dumps({
                "collection": collection,
                "observedAt": "2026-11-29T02:46:31+00:00",
                "sources": [{"url": "https://example.test/source"}],
                "coverage": {"detailedCsvFiles": 22},
            }).encode()
            path.write_bytes(raw)
            receipt = json.dumps({"collection": collection, "manifestSha256": sha256(raw).hexdigest()})
            with patch("services.publications.run.command", return_value=receipt) as collector:
                verify(path, collection)

        self.assertEqual(collector.call_args.args[3:], ("--verify-archive", str(path), "--detailed"))

    def test_scheduled_batches_fit_the_container_cap(self):
        registry = json.loads(
            (Path(__file__).resolve().parents[1] / "services/publications/collections.json").read_text())
        batches = {cron: [name for name, entry in registry["collections"].items() if cron in entry["batches"]]
                   for cron in registry["crons"]}
        self.assertTrue(batches)
        for cron, members in batches.items():
            with self.subTest(cron=cron):
                self.assertTrue(members)
                self.assertLessEqual(len(members), 11)

    def test_record_count_uses_collection_specific_shapes(self):
        self.assertEqual(record_count("special-warrants", {"records": [{}, {}]}), 2)
        self.assertEqual(record_count("canada-treaty-register", {
            "coverage": {"registerDetailRecordsPerLanguage": 50, "historicalIndexPdfsVerified": 20},
        }), 70)
        self.assertEqual(record_count("transportation-safety-sources", {
            "coverage": {"aviationMonthlyMetadataPerLanguage": 9, "railReportOriginals": 2,
                         "gazetteRegulationOriginals": 2},
        }), 13)
        self.assertEqual(record_count("open-government-action-plan", {
            "coverage": {"indicatorsPerLanguage": 65},
        }), 65)
        self.assertEqual(record_count("insolvency-decisions", {
            "coverage": {"languages": {"en": {"decisionIndexRows": 282},
                                       "fr": {"decisionIndexRows": 282}}},
        }), 564)
        self.assertEqual(record_count("transfer-payment-program-terms", {
            "coverage": {"planEditionsByLanguage": {"en": 1, "fr": 1},
                         "termsEditionsByLanguage": {"en": 1, "fr": 1},
                         "estimatesEditionsByLanguage": {"en": 1, "fr": 1}},
        }), 6)
        self.assertEqual(record_count("crown-corporation-reports", {
            "coverage": {"reportEditionsPerLanguage": 7},
        }), 7)
        self.assertEqual(record_count("cib-investment-disclosures", {
            "coverage": {"pairedProjectProfiles": 42},
        }), 42)
        self.assertEqual(record_count("federal-allotments", {
            "coverage": {"languages": {"en": {"frozenVoteRows": 10,
                                                "centralVoteRows": 20,
                                                "yearEndPortfolioAmountRows": 30}}},
        }), 60)
        self.assertEqual(record_count("health-canada-notices-of-compliance", {
            "coverage": {"weeklyNotices": 12345},
        }), 12345)
        self.assertEqual(record_count("species-at-risk-listings", {
            "scheduleEntries": [{}] * 738,
        }), 738)
        self.assertEqual(record_count("federal-public-inquiries", {
            "register": {"en": [{}] * 372, "fr": [{}] * 372},
        }), 744)
        self.assertEqual(record_count("federal-workforce-statistics", {
            "coverage": {"recordsByLanguage": {"en": "56944", "fr": "56944"}},
        }), 113888)
        self.assertEqual(record_count("tfwp-employer-compliance", {
            "coverage": {"sourceRows": "1564"},
        }), 1564)
        self.assertEqual(record_count("osfi-financial-publications", {
            "directory": {"institutions": {"en": {"rowCount": 345}, "fr": {"rowCount": 345}},
                          "pensionPlans": {"en": {"rowCount": 1012}, "fr": {"rowCount": 1012}}},
            "returns": [{"scopedRows": "11929"}],
        }), 14643)
        self.assertEqual(record_count("elections-canada-results", {
            "districts": [{}] * 343,
        }), 343)
        self.assertEqual(record_count("elections-canada-byelections", {
            "events": [{"districts": [{}] * 2}, {"districts": [{}] * 3}, {"districts": [{}] * 2}],
        }), 7)
        self.assertEqual(record_count("elections-canada-byelections-detailed", {
            "coverage": {"detailedCsvFiles": 22},
        }), 22)
        self.assertEqual(record_count("fcac-commissioner-decisions", {
            "publications": [{}] * 146,
        }), 146)
        self.assertEqual(record_count("procurement-ombud-reports", {
            "publications": [{}] * 110,
        }), 110)
        self.assertEqual(record_count("nrc-publication-metadata", {
            "records": [{}] * 1165,
        }), 1165)
        self.assertEqual(record_count("house-board-publications", {
            "meetings": {str(index): {} for index in range(173)},
        }), 173)
        self.assertEqual(record_count("field-crop-outlook", {
            "reports": {f"2026-{index:02d}-01": {} for index in range(1, 7)},
        }), 6)
        self.assertEqual(record_count("pmprb-proceedings", {
            "coverage": {"languages": {"en": {"decisionIndexHeadings": 32},
                                         "fr": {"decisionIndexHeadings": 32}}},
        }), 64)
        self.assertEqual(record_count("federal-web-archive", {
            "coverage": {"exactUrlLookups": 4},
        }), 4)
        self.assertEqual(record_count("statcan-wds-catalogue", {
            "records": [{}] * 8262,
        }), 8262)
        self.assertEqual(record_count("other", {"records": [1, 2, 3]}), 3)

    def test_batch_five_and_six_collectors_use_their_window_and_timeout(self):
        scheduled = int(datetime.fromisoformat("2026-12-01T00:30:00+00:00").timestamp() * 1_000)
        cases = (
            ("nrc-publication-metadata", ("--from-day", "2026-11-24", "--through-day", "2026-11-30"), 540),
            ("procurement-ombud-reports", (), 900),
            ("house-board-publications", (), 540),
            ("field-crop-outlook", ("--year", "2026"), 540),
            ("statcan-wds-catalogue", ("--release-day", "2026-11-27"), 540),
        )
        for collection, options, timeout in cases:
            with self.subTest(collection=collection), TemporaryDirectory() as directory:
                manifest = {"coverage": {"complete": True}}
                with (
                    patch("services.publications.run.WORKSPACE", Path(directory)),
                    patch("services.publications.run.Archive") as archive,
                    patch("services.publications.run.command") as collector,
                    patch("services.publications.run.verify", return_value=(manifest, {"records": 1})),
                    patch("services.publications.run.validate_candidate"),
                ):
                    archive.return_value.snapshot.return_value = {"snapshot": True}
                    refresh({"collection": collection, "scheduledTime": scheduled, "inputState": None})

                self.assertEqual(collector.call_args.args[5:], options)
                self.assertEqual(collector.call_args.kwargs["timeout"], timeout)

    def test_first_run_cold_starts_without_a_bootstrap_manifest(self):
        scheduled = int(datetime.fromisoformat("2026-12-06T23:00:00+00:00").timestamp() * 1_000)
        manifest = {"coverage": {"complete": True}}
        with TemporaryDirectory() as directory:
            with (
                patch("services.publications.run.WORKSPACE", Path(directory)),
                patch("services.publications.run.Archive") as archive,
                patch("services.publications.run.command"),
                patch("services.publications.run.verify", return_value=(manifest, {"records": 1})),
                patch("services.publications.run.validate_candidate") as validate,
            ):
                archive.return_value.snapshot.return_value = {"snapshot": True}
                result = refresh({"collection": "special-warrants", "scheduledTime": scheduled, "inputState": None})

        archive.return_value.restore.assert_not_called()
        validate.assert_called_once_with("special-warrants", manifest, None)
        self.assertEqual(result["state"], {"snapshot": True})

    def test_existing_workspace_is_restored_before_acquisition(self):
        scheduled = int(datetime.fromisoformat("2026-12-13T23:00:00+00:00").timestamp() * 1_000)
        manifest = {"coverage": {"complete": True}}
        state = {"key": "weekly/publication-special-warrants/manifests/abc.json", "sha256": "a" * 64, "bytes": 1}
        with TemporaryDirectory() as directory:
            with (
                patch("services.publications.run.WORKSPACE", Path(directory)),
                patch("services.publications.run.Archive") as archive,
                patch("services.publications.run.command"),
                patch("services.publications.run.verify", return_value=(manifest, {"records": 1})),
                patch("services.publications.run.validate_candidate"),
            ):
                archive.return_value.snapshot.return_value = {"snapshot": True}
                refresh({"collection": "special-warrants", "scheduledTime": scheduled, "inputState": state})

        archive.return_value.restore.assert_called_once_with(state)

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
            "cbsa-d-memoranda", "open-government-action-plan", "insolvency-decisions",
            "transfer-payment-program-terms", "crown-corporation-reports", "cib-investment-disclosures",
            "federal-allotments", "health-canada-notices-of-compliance",
            "species-at-risk-listings", "federal-public-inquiries", "federal-workforce-statistics",
            "osfi-financial-publications",
            "elections-canada-results", "elections-canada-byelections",
            "elections-canada-byelections-detailed", "fcac-commissioner-decisions",
            "pmprb-proceedings", "federal-web-archive", "procurement-ombud-reports",
            "nrc-publication-metadata", "house-board-publications", "field-crop-outlook",
            "statcan-wds-catalogue",
        ):
            with self.subTest(collection=collection), self.assertRaisesRegex(ValueError, "incomplete publisher evidence"):
                validate_candidate(collection, {"coverage": {"complete": False}}, None)

    def test_house_board_hosted_scope_rejects_meeting_originals(self):
        with self.assertRaisesRegex(ValueError, "hosted scope is index/policy-only"):
            validate_candidate("house-board-publications", {
                "coverage": {"complete": True, "meetingOriginalsByLanguage": {"en": 7, "fr": 0}},
            }, None)

        validate_candidate("house-board-publications", {
            "coverage": {"complete": True, "meetingOriginalsByLanguage": {"en": 0, "fr": 0}},
        }, None)

    def test_new_complete_flag_collections_require_paired_or_indicator_coverage(self):
        validate_candidate("cbsa-d-memoranda", {
            "coverage": {"complete": True, "pairedIds": 1, "byLanguage": {"en": {}, "fr": {}}},
        }, None)
        with self.assertRaisesRegex(ValueError, "pairedIds"):
            validate_candidate("cbsa-d-memoranda", {
                "coverage": {"complete": True, "pairedIds": 0, "byLanguage": {"en": {}, "fr": {}}},
            }, None)
        with self.assertRaisesRegex(ValueError, "English and French"):
            validate_candidate("cbsa-d-memoranda", {
                "coverage": {"complete": True, "pairedIds": 1, "byLanguage": {"en": {}}},
            }, None)

        validate_candidate("open-government-action-plan", {
            "coverage": {"complete": True, "indicatorsPerLanguage": 1},
        }, None)
        with self.assertRaisesRegex(ValueError, "indicatorsPerLanguage"):
            validate_candidate("open-government-action-plan", {
                "coverage": {"complete": True, "indicatorsPerLanguage": 0},
            }, None)

        validate_candidate("insolvency-decisions", {"coverage": {"complete": True}}, None)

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
