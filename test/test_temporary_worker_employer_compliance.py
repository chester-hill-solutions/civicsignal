from html import escape
import importlib.util
import json
from pathlib import Path
import sys
import unittest


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("temporary_worker_employer_compliance", SCRIPTS / "tfwp-employer-compliance.py")
employers = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(employers)


class TemporaryWorkerEmployerComplianceTests(unittest.TestCase):
    def test_preserves_invalid_publisher_date_without_normalizing_it(self):
        captures = {}
        for lang, url in employers.PAGES.items():
            mappings = {"bn_operating", "bn_legal", "reason", "date", f"bn_address_{lang}",
                        f"penalty_{lang}", f"status_{lang}"}
            config = {"url": employers.DATA + "#/list",
                      "mapping": [{"value": "/" + field} for field in sorted(mappings)]}
            captures[url] = f'<html lang="{lang}"><tbody data-wb-json="{escape(json.dumps(config), quote=True)}"></tbody></html>'.encode()
        fields = employers.FIELDS | {f"{field}_{lang}" for field in ("bn_address", "penalty", "status") for lang in ("en", "fr")}
        row = dict.fromkeys(fields, "publisher text")
        captures[employers.DATA] = json.dumps({"list": [
            {**row, "date": "2026-11-20"},
            {**row, "date": "2/29/2019"},
        ]}).encode()
        coverage = employers.collect(None, captures.__getitem__)["coverage"]
        self.assertEqual(coverage["sourceRows"], 2)
        self.assertEqual(coverage["earliestIsoDecisionDate"], "2026-11-20")
        self.assertEqual(coverage["nonIsoOrInvalidPublisherDates"], {"2/29/2019": 1})
