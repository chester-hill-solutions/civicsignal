"""Stubbed-runtime tests for the ESDC collector's fetch hop.

The collector runs on Pyodide inside a Worker, so the js/workers modules are
faked here; only the retry policy and the bounded read are under test.
"""
import asyncio
import importlib.util
from pathlib import Path
import sys
import types
import unittest

ROOT = Path(__file__).resolve().parents[1]
COLLECTOR = ROOT / "services" / "funding" / "esdc-collector"


class FakeJs:
    class AbortSignal:
        @staticmethod
        def timeout(milliseconds):
            return milliseconds

    class Object:
        @staticmethod
        def fromEntries(entries):
            return dict(entries)

    class console:
        logged = []

        @classmethod
        def log(cls, value):
            cls.logged.append(value)

    fetch = None


js = FakeJs()
sys.modules.setdefault("js", js)
ffi = types.ModuleType("pyodide.ffi")
ffi.to_js = lambda value, **kwargs: value
pyodide = types.ModuleType("pyodide")
pyodide.ffi = ffi
sys.modules.setdefault("pyodide", pyodide)
sys.modules.setdefault("pyodide.ffi", ffi)
workers = types.ModuleType("workers")
workers.WorkerEntrypoint = object
sys.modules.setdefault("workers", workers)
sys.path.insert(0, str(COLLECTOR))

SPEC = importlib.util.spec_from_file_location("esdc_entry", COLLECTOR / "entry.py")
entry = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(entry)


def response(text):
    class Headers:
        @staticmethod
        def has(name):
            return False

        @staticmethod
        def get(name):
            return None

    class Reader:
        def __init__(self):
            self.parts = [text.encode()]

        async def read(self):
            if self.parts:
                return types.SimpleNamespace(done=False, value=self.parts.pop(0))
            return types.SimpleNamespace(done=True, value=None)

        async def cancel(self):
            self.parts = []

    class Body:
        @staticmethod
        def getReader():
            return Reader()

    return types.SimpleNamespace(status=200, headers=Headers(), body=Body())


class FetchHopTests(unittest.TestCase):
    def run_hop(self, outcomes):
        calls = []

        async def fetch(url, options=None):
            calls.append(url)
            outcome = outcomes[len(calls) - 1]
            if isinstance(outcome, Exception):
                raise outcome
            return outcome

        js.fetch = fetch
        result = asyncio.run(entry.fetch_hop("https://canada.ca/en/x.html"))
        return calls, result

    def test_retries_once_after_a_timeout(self):
        calls, result = self.run_hop([TimeoutError("The operation was aborted due to timeout"), response("ok")])
        self.assertEqual(len(calls), 2)
        self.assertEqual(result.status, 200)

    def test_does_not_retry_a_non_timeout_error(self):
        attempts = []

        async def fetch(url, options=None):
            attempts.append(url)
            raise ValueError("Unexpected ESDC HTTP response 500")

        js.fetch = fetch
        with self.assertRaises(ValueError):
            asyncio.run(entry.fetch_hop("https://canada.ca/en/x.html"))
        self.assertEqual(len(attempts), 1)

    def test_gives_up_after_a_second_timeout(self):
        with self.assertRaises(TimeoutError):
            self.run_hop([TimeoutError("timeout"), TimeoutError("timeout again")])


if __name__ == "__main__":
    unittest.main()
