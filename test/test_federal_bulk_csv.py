from io import StringIO
import unittest

from scripts.lib.federal_bulk_csv import scan


class ContractDisclosureTests(unittest.TestCase):
    def test_nil_return_is_not_a_contract_record(self):
        text = "owner_org,reporting_period,owner_org_title\nexample,2026-Q2,Example\n"
        self.assertEqual(scan(StringIO(text), "contract-nil", nil=True)[1], 1)
        with self.assertRaisesRegex(ValueError, "reference_number"):
            scan(StringIO(text), "contract-awards")

    def test_aggregate_requires_the_three_published_value_columns(self):
        text = (
            "owner_org,year,contracts_goods_original_value,contracts_service_original_value,"
            "contracts_construction_original_value\nexample,2026,20,0,10\n"
        )
        self.assertEqual(scan(StringIO(text), "contract-aggregates")[1], 1)
        with self.assertRaisesRegex(ValueError, "contracts_construction_original_value"):
            scan(StringIO(text.replace(",contracts_construction_original_value", "")), "contract-aggregates")
