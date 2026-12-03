import contextlib
import importlib.util
import io
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/run-ledger.py"
SPEC = importlib.util.spec_from_file_location("run_ledger", SCRIPT)
ledger = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(ledger)


class RunLedgerHistoryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        (self.root / "evidence.json").write_text("{}")
        self.history_path = self.root / "history.json"
        self.when = (datetime.now(timezone.utc) - timedelta(minutes=2)).replace(second=0, microsecond=0)
        self.instance = "parliament-1796475600000"
        self.service = "civicsignal-stage-parliament"
        self.workflow = "civicsignal-stage-parliament"
        self.configs = [{"name": self.service, "workflow": self.workflow,
                         "crons": ["0 13 * * FRI"], "config": "services/parliament/wrangler.jsonc",
                         "containers": 0}]
        self.history_path.write_text(json.dumps({
            "schemaVersion": 1,
            "generatedAt": "2026-12-03T00:00:00Z",
            "services": {self.service: {
                "workflow": self.workflow,
                "admittedOccurrences": [{
                    "expectedAt": self.when.isoformat().replace("+00:00", "Z"),
                    "cron": "0 13 * * FRI", "collection": None,
                    "instanceId": self.instance, "evidence": "evidence.json"
                }]
            }}
        }))
        self.patches = [
            patch.object(ledger, "ROOT", self.root),
            patch.object(ledger, "HISTORY", self.history_path),
            patch.object(ledger, "configs", return_value=self.configs),
            patch.object(ledger, "stored_runs", return_value={}),
        ]
        for item in self.patches:
            item.start()
        self.addCleanup(self.cleanup_patches)

    def cleanup_patches(self):
        for item in reversed(self.patches):
            item.stop()
        self.temp.cleanup()

    def run_ledger(self, list_result, get_result=None):
        output_path = self.root / "out.json"
        argv = ["run-ledger.py", "--hours", "24", "--json", str(output_path)]
        with patch.object(ledger.sys, "argv", argv), \
             patch.object(ledger, "instances", return_value=list_result), \
             patch.object(ledger, "instance_get", return_value=get_result or (None, False, "ambiguous")), \
             contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            code = ledger.main()
        return code, json.loads(output_path.read_text())

    def test_exact_binding_id_fulfills_admitted_occurrence(self):
        row = {"id": self.instance, "created_on": self.when.isoformat().replace("+00:00", "Z"),
               "status": "complete", "trigger_source": "binding"}
        code, report = self.run_ledger(([row], True, []))
        self.assertEqual(code, 0)
        self.assertEqual(report["summary"]["totals"]["started"], 1)
        self.assertEqual(report["rows"][0]["expected"], True)
        self.assertEqual(report["rows"][0]["trigger"], "binding")

    def test_api_trigger_does_not_satisfy_binding_expectation_and_keeps_degradation(self):
        row = {"id": self.instance, "created_on": self.when.isoformat().replace("+00:00", "Z"),
               "status": "complete", "trigger_source": "api"}
        with patch.object(ledger, "stored_runs", return_value={self.instance: {"status": "degraded", "receiptKey": "receipt.json"}}):
            code, report = self.run_ledger(([row], True, []))
        self.assertEqual(code, 0)
        expected = next(item for item in report["rows"] if item.get("workflowStatus") in {"MISSING", "UNKNOWN"})
        actual = next(item for item in report["rows"] if item.get("createdAt"))
        self.assertEqual(expected["workflowStatus"], "UNKNOWN")
        self.assertTrue(actual["manual"])
        self.assertEqual(actual["receiptStatus"], "degraded")

    def test_complete_list_absence_requires_exact_missing_read(self):
        code, report = self.run_ledger(([], True, []), (None, True, "404 instance_not_found"))
        self.assertEqual(code, 0)
        self.assertEqual(report["rows"][0]["workflowStatus"], "MISSING")

    def test_exact_get_accepts_cloudflare_metadata_shape(self):
        response = {"queued": self.when.isoformat(), "status": "complete", "trigger": {"source": "binding"}}
        with patch.object(ledger, "cf", return_value=json.dumps(response)) as cli:
            value, missing, error = ledger.instance_get(self.workflow, self.instance)
        cli.assert_called_once_with("workflows", "instances", "get", self.instance,
                                    "--workflow-name", self.workflow, "--simple", "true")
        self.assertEqual(value["id"], self.instance)
        self.assertEqual(value["created_on"], response["queued"])
        self.assertEqual(ledger.trigger_source(value), "binding")
        self.assertFalse(missing)
        self.assertIsNone(error)

    def test_list_absence_with_ambiguous_exact_read_stays_unknown(self):
        _, report = self.run_ledger(([], True, []))
        self.assertEqual(report["rows"][0]["workflowStatus"], "UNKNOWN")

    def test_incomplete_list_uses_exact_known_not_found(self):
        code, report = self.run_ledger(([], False, ["list failed"]), (None, True, "404 instance_not_found"))
        self.assertEqual(code, 0)
        self.assertEqual(report["rows"][0]["workflowStatus"], "MISSING")

    def test_incomplete_list_ambiguous_get_is_unknown(self):
        code, report = self.run_ledger(([], False, ["list failed"]), (None, False, "403 unavailable"))
        self.assertEqual(code, 0)
        self.assertEqual(report["rows"][0]["workflowStatus"], "UNKNOWN")
        self.assertEqual(report["summary"]["totals"]["unknown"], 1)

    def test_incomplete_list_exact_get_binding_fulfills_admitted_id(self):
        fetched = {"id": self.instance, "created_on": self.when.isoformat().replace("+00:00", "Z"),
                   "status": "complete", "trigger_source": "binding"}
        code, report = self.run_ledger(([], False, ["list failed"]), (fetched, False, None))
        self.assertEqual(code, 0)
        self.assertEqual(report["summary"]["totals"]["started"], 1)
        self.assertEqual(report["rows"][0]["instanceId"], self.instance)
        self.assertEqual(report["rows"][0]["trigger"], "binding")

    def test_same_minute_unadmitted_id_does_not_get_fuzzy_credit(self):
        unadmitted = {"id": "manual-or-other-id", "created_on": self.when.isoformat().replace("+00:00", "Z"),
                      "status": "complete", "trigger_source": "binding"}
        code, report = self.run_ledger(([unadmitted], True, []), (None, True, "404 instance_not_found"))
        self.assertEqual(code, 0)
        expected = next(item for item in report["rows"] if item.get("workflowStatus") in {"MISSING", "UNKNOWN"})
        actual = next(item for item in report["rows"] if item.get("createdAt"))
        self.assertEqual(expected["workflowStatus"], "MISSING")
        self.assertEqual(actual["calendarEvidence"], "unverified")
        self.assertFalse(actual["expected"])

    def test_missing_history_never_synthesizes_historical_missing(self):
        self.history_path.write_text(json.dumps({"schemaVersion": 1, "services": {}}))
        code, report = self.run_ledger(([], True, []))
        self.assertEqual(code, 0)
        self.assertEqual(report["rows"], [])
        self.assertEqual(report["summary"]["totals"]["missing"], 0)
        self.assertIn(self.service, report["summary"]["unknownServices"])

    def test_history_requires_repo_relative_existing_evidence_and_exact_id(self):
        value = json.loads(self.history_path.read_text())
        value["services"][self.service]["admittedOccurrences"][0]["instanceId"] = ""
        self.history_path.write_text(json.dumps(value))
        with self.assertRaisesRegex(ValueError, "nonempty instanceId"):
            ledger.load_history()


if __name__ == "__main__":
    unittest.main()
