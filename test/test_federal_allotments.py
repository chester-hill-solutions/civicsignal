import importlib.util
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("federal_allotments", SCRIPTS / "federal-allotments.py")
allotments = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(allotments)


class FederalAllotmentsTests(unittest.TestCase):
    def test_receiver_general_uses_the_documented_issuer_without_disabling_verification(self):
        calls = []

        def run(command, **kwargs):
            calls.append(command)
            return SimpleNamespace(returncode=0, stdout=b"ok\n200", stderr=b"")

        with patch.object(allotments.subprocess, "run", side_effect=run):
            self.assertEqual(allotments.fetch(allotments.PORTFOLIO["en"]), b"ok")
            self.assertEqual(allotments.fetch(allotments.FROZEN["en"][0]), b"ok")

        receiver, canada = calls
        self.assertIn("--cacert", receiver)
        self.assertEqual(receiver[receiver.index("--cacert") + 1],
                         str(SCRIPTS / "lib" / "entrust-ov-tls-issuing-rsa-ca-2.pem"))
        self.assertNotIn("--insecure", receiver)
        self.assertNotIn("--cacert", canada)


if __name__ == "__main__":
    unittest.main()
