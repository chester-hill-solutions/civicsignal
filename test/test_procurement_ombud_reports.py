import importlib.util
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("procurement_ombud_reports", SCRIPTS / "procurement-ombud-reports.py")
procurement = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(procurement)


class ProcurementOmbudReportsTests(unittest.TestCase):
    def test_publisher_chain_uses_the_documented_entrust_issuer(self):
        calls = []

        def run(command, **kwargs):
            calls.append(command)
            return SimpleNamespace(returncode=0, stdout=b"ok\n200", stderr=b"")

        with patch.object(procurement.subprocess, "run", side_effect=run):
            self.assertEqual(procurement.fetch(procurement.INDEXES["annual"]["en"]), b"ok")

        command = calls[0]
        self.assertIn("--cacert", command)
        self.assertEqual(command[command.index("--cacert") + 1],
                         str(SCRIPTS / "lib" / "entrust-ov-tls-issuing-rsa-ca-2.pem"))
        self.assertNotIn("--insecure", command)

    def test_one_curl_timeout_is_retried(self):
        responses = [SimpleNamespace(returncode=28, stdout=b"", stderr=b"curl: (28) timed out", args=["curl"]),
                     SimpleNamespace(returncode=0, stdout=b"ok\n200", stderr=b"", args=["curl"])]
        with patch.object(procurement.subprocess, "run", side_effect=responses):
            self.assertEqual(procurement.fetch(procurement.INDEXES["annual"]["en"]), b"ok")


if __name__ == "__main__":
    unittest.main()
