"""A cold start posts a null workspace state; a bad state still fails closed."""
import importlib.util
from pathlib import Path
import unittest

SPEC = importlib.util.spec_from_file_location(
    "weekly_archive_runtime", Path(__file__).resolve().parents[1] / "services" / "weekly-archive" / "runtime.py")
RUNTIME = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNTIME)
validate_start = RUNTIME.validate_start


def identity(request):
    return f"publication-{request['collection']}-{request['scheduledTime']}", f"weekly/publication-{request['collection']}"


BASE = {"collection": "special-warrants", "scheduledTime": 1796251801789,
        "instanceId": "publication-special-warrants-1796251801789", "inputState": None}


class StartValidationTests(unittest.TestCase):
    def test_accepts_a_cold_start_without_a_workspace(self):
        validate_start(dict(BASE), identity)

    def test_accepts_a_pinned_workspace(self):
        state = {"sha256": "a" * 64, "bytes": 360,
                 "key": f"weekly/publication-special-warrants/manifests/{'a' * 64}.json"}
        validate_start({**BASE, "inputState": state}, identity)

    def test_rejects_a_workspace_from_another_collection(self):
        state = {"sha256": "a" * 64, "bytes": 360, "key": f"weekly/publication-other/manifests/{'a' * 64}.json"}
        with self.assertRaisesRegex(ValueError, "invalid identity"):
            validate_start({**BASE, "inputState": state}, identity)

    def test_rejects_a_malformed_workspace(self):
        for state in ({"sha256": "short", "bytes": 1, "key": "x"}, {"sha256": "a" * 64, "bytes": 0,
                      "key": f"weekly/publication-special-warrants/manifests/{'a' * 64}.json"}):
            with self.subTest(state=state), self.assertRaisesRegex(ValueError, "invalid identity"):
                validate_start({**BASE, "inputState": state}, identity)

    def test_rejects_a_mismatched_instance_or_time(self):
        for change in ({"instanceId": "publication-special-warrants-1"}, {"scheduledTime": 0}):
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, "invalid identity"):
                validate_start({**BASE, **change}, identity)


if __name__ == "__main__":
    unittest.main()
