import csv
import importlib.util
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
spec = importlib.util.spec_from_file_location("osfi_financial_publications", SCRIPTS / "osfi-financial-publications.py")
osfi = importlib.util.module_from_spec(spec)
spec.loader.exec_module(osfi)


class OsfiPublicationsTests(unittest.TestCase):
    def test_english_register_preserves_escaped_quote_in_multiline_field(self):
        source = b'Company Name,Classes\r\n"Example","First class.\r\nSecond \\"quoted\\" class."\r\n'
        rows = osfi.csv_rows(source, ["Company Name", "Classes"], escapechar="\\")
        self.assertEqual(rows, [{"Company Name": "Example", "Classes": 'First class.\r\nSecond "quoted" class.'}])
        with self.assertRaises(csv.Error):
            osfi.csv_rows(source, ["Company Name", "Classes"])

    def test_quarterly_archive_keeps_original_accented_headers(self):
        raw = "Fiscal Quarter,Return/Relevé\nQ4 - 2025,LR\n".encode()
        resource = {"id": "resource", "size": len(raw)}
        metadata = self.datastore(1, [], ["_id", "Fiscal Quarter", "Return/Releve"])

        def acquire(url):
            return raw if url == "csv" else metadata

        with patch.object(osfi, "resource_url", return_value="csv"):
            result = osfi.quarterly_csv("package", resource, acquire)
            self.assertEqual(result["sourceFields"], ["Fiscal Quarter", "Return/Relevé"])
            self.assertEqual(result["rows"], [{"Fiscal Quarter": "Q4 - 2025", "Return/Releve": "LR"}])
            with self.assertRaisesRegex(ValueError, "headers differ"):
                metadata = self.datastore(1, [], ["_id", "Return/Releve", "Fiscal Quarter"])
                osfi.quarterly_csv("package", resource, acquire)

    def test_monthly_pagination_rejects_duplicate_rows_or_drifting_total(self):
        period = "2026-10-31"
        fields = ["_id", osfi.CALENDAR_DAY, osfi.CODE]
        records = [dict(zip(fields, [row, period, "M4"])) for row in range(1, 4)]

        def acquire(url):
            options = parse_qs(urlsplit(url).query)
            if "filters" not in options:
                return self.datastore(99, records[:1], fields)
            self.assertEqual(json.loads(options["filters"][0]), {osfi.CALENDAR_DAY: period})
            return pages[int(options["offset"][0])]

        pages = {0: self.datastore(3, records[:2], fields), 2: self.datastore(3, records[2:], fields)}
        with patch.object(osfi, "PAGE_SIZE", 2):
            result = osfi.latest_month({"id": "resource"}, acquire)
            self.assertEqual(result["rows"], records)
            self.assertEqual(result["fullResourceReportedRows"], 99)
            pages[2] = self.datastore(3, records[1:2], fields)
            with self.assertRaisesRegex(ValueError, "schema or order"):
                osfi.latest_month({"id": "resource"}, acquire)
            pages[2] = self.datastore(4, records[2:], fields)
            with self.assertRaisesRegex(ValueError, "count.*changed"):
                osfi.latest_month({"id": "resource"}, acquire)

    @staticmethod
    def datastore(total, records, fields):
        return json.dumps({"success": True, "result": {
            "resource_id": "resource", "total": total, "records": records,
            "fields": [{"id": field} for field in fields],
        }}).encode()
