"""Protect previously verified Orders in Council evidence across rolling searches."""

from datetime import datetime
import unittest

from services.publications.run import orders_search_options, preserve_orders_in_council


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
