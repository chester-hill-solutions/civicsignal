import importlib.util
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
SPEC = importlib.util.spec_from_file_location("hc_notices", ROOT / "scripts" / "health-canada-notices-of-compliance.py")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)

NOTICE = {"noc_number": "123456", "noc_date": "2026-11-01", "noc_last_update_date": "2026-11-02",
          "noc_active_status": "1", "noc_status_with_conditions": "N"}
PRODUCT = {"noc_number": "123456", "noc_br_product_id": "1", "noc_br_brand_id": "2",
           "noc_br_din": "01234567", "noc_br_brandname": "Example"}


class ApiInventoryTests(unittest.TestCase):
    def test_populated_inventory_parses(self):
        records = MODULE.parse_api(json.dumps([NOTICE]), "noticeofcompliancemain")
        self.assertEqual(len(records), 1)
        products = MODULE.parse_api(json.dumps([PRODUCT]), "drugproduct")
        self.assertEqual(len(products), 1)

    def test_empty_inventory_is_an_honest_gap_not_a_crash(self):
        self.assertEqual(MODULE.parse_api("[]", "noticeofcompliancemain"), {})
        self.assertEqual(MODULE.parse_api("[]", "drugproduct"), {})

    def test_non_list_inventory_still_fails_closed(self):
        with self.assertRaises(ValueError):
            MODULE.parse_api('{"error": "maintenance"}', "noticeofcompliancemain")

    def test_all_empty_inventories_are_recorded_and_incomplete(self):
        empty = {kind: {lang: {} for lang in ("en", "fr")} for kind in ("noticeofcompliancemain", "drugproduct")}
        en, fr, products, gaps = MODULE.cross_check_inventories(empty)
        self.assertEqual((en, fr, products), ({}, {}, {}))
        self.assertEqual(gaps, ["drugproduct/en", "drugproduct/fr", "noticeofcompliancemain/en", "noticeofcompliancemain/fr"])
        fields = MODULE.degraded_fields(gaps)
        self.assertNotEqual(fields, {})
        self.assertIn("noticeofcompliancemain/en", fields["reason"])
        self.assertEqual(fields["emptyApiInventories"], gaps)
        # coverage.complete is exactly "no gaps", so an empty inventory is never complete
        self.assertFalse(not gaps)

    def test_partially_empty_inventory_keeps_the_populated_side(self):
        records = {kind: {lang: {} for lang in ("en", "fr")} for kind in ("noticeofcompliancemain", "drugproduct")}
        records["noticeofcompliancemain"]["en"] = {MODULE.notice_id("123456"): NOTICE}
        records["drugproduct"]["en"] = {(MODULE.notice_id("123456"), MODULE.notice_id("1")): PRODUCT}
        en, fr, products, gaps = MODULE.cross_check_inventories(records)
        self.assertEqual(len(en), 1)
        self.assertEqual(fr, {})
        self.assertEqual(len(products), 1)
        self.assertEqual(gaps, ["drugproduct/fr", "noticeofcompliancemain/fr"])

    def test_empty_inventory_never_hides_a_real_disagreement(self):
        records = {kind: {lang: {} for lang in ("en", "fr")} for kind in ("noticeofcompliancemain", "drugproduct")}
        records["noticeofcompliancemain"]["en"] = {MODULE.notice_id("123456"): NOTICE}
        records["noticeofcompliancemain"]["fr"] = {MODULE.notice_id("123456"): {**NOTICE, "noc_active_status": "0"}}
        with self.assertRaises(ValueError):
            MODULE.cross_check_inventories(records)

    def test_complete_inventory_has_no_degraded_fields(self):
        self.assertEqual(MODULE.degraded_fields([]), {})


if __name__ == "__main__":
    unittest.main()
