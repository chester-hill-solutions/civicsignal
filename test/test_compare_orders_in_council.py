import importlib.util
from pathlib import Path
import unittest

SOURCE = Path(__file__).resolve().parents[1] / "scripts/compare-orders-in-council.py"
SPEC = importlib.util.spec_from_file_location("compare_orders_in_council", SOURCE)
compare_orders = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(compare_orders)


def record(key, status="bilingual", attachments=None, made="2026-11-25"):
    attachments = attachments or {"en": "archived", "fr": "archived"}
    return {
        "key": key,
        "status": status,
        "editions": {language: {"dateMade": made, "attachment": {"status": attachment_status}}
                     for language, attachment_status in attachments.items()},
    }


def packet(*records):
    return {
        "dateScope": {"fromDate": "2026-11-18", "toDate": "2026-12-01"},
        "records": list(records),
    }


class CompareOrdersInCouncil(unittest.TestCase):
    def test_unchanged_packets_have_no_differences(self):
        baseline = packet(record("2026-1234"))
        self.assertEqual(compare_orders.compare(baseline, packet(record("2026-1234"))), {
            "missing": [], "missingInWindow": [], "added": [], "statusChanges": [],
            "attachmentChanges": [], "evidenceDeclined": False,
        })

    def test_reports_missing_and_added_keys(self):
        baseline = packet(record("2026-1000"), record("2026-1001"))
        current = packet(record("2026-1001"), record("2026-1002"))
        result = compare_orders.compare(baseline, current)
        self.assertEqual(result["missing"], ["2026-1000"])
        self.assertEqual(result["missingInWindow"], ["2026-1000"])
        self.assertEqual(result["added"], ["2026-1002"])
        self.assertTrue(result["evidenceDeclined"])

    def test_reports_record_status_change(self):
        result = compare_orders.compare(packet(record("2026-2345", "bilingual")),
                                        packet(record("2026-2345", "date-gap")))
        self.assertEqual(result["statusChanges"], [{"key": "2026-2345", "from": "bilingual", "to": "date-gap"}])
        self.assertFalse(result["evidenceDeclined"])

    def test_reports_per_language_attachment_regression_and_decline(self):
        baseline = packet(record("2026-3456", attachments={"en": "archived", "fr": "archived"}))
        current = packet(record("2026-3456", attachments={"en": "unavailable", "fr": "identity-gap"}))
        result = compare_orders.compare(baseline, current)
        self.assertEqual(result["attachmentChanges"], [
            {"key": "2026-3456", "language": "en", "from": "archived", "to": "unavailable"},
            {"key": "2026-3456", "language": "fr", "from": "archived", "to": "identity-gap"},
        ])
        self.assertTrue(result["evidenceDeclined"])

    def test_non_regressive_attachment_change_does_not_mark_decline(self):
        baseline = packet(record("2026-4567", attachments={"en": "unavailable"}))
        current = packet(record("2026-4567", attachments={"en": "archived"}))
        result = compare_orders.compare(baseline, current)
        self.assertEqual(result["attachmentChanges"], [
            {"key": "2026-4567", "language": "en", "from": "unavailable", "to": "archived"},
        ])
        self.assertFalse(result["evidenceDeclined"])


if __name__ == "__main__":
    unittest.main()
