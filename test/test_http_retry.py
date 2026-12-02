"""Transport retries name the failing URL and back off between attempts."""

from pathlib import Path
import unittest
from urllib.error import URLError

from scripts.lib.http_retry import retry_http


class RetryHttpTests(unittest.TestCase):
    def test_retries_transport_failures_then_returns_the_body(self):
        calls = []

        def call():
            calls.append(1)
            if len(calls) < 3:
                raise TimeoutError("read timed out")
            return b"body"

        delays = []
        self.assertEqual(retry_http("https://example.test/a", call, sleep=delays.append), b"body")
        self.assertEqual(len(calls), 3)
        self.assertEqual(len(delays), 2)
        self.assertTrue(all(0 <= delay <= 4.4 for delay in delays))

    def test_final_failure_names_the_url_and_cause(self):
        with self.assertRaisesRegex(ValueError, r"https://example\.test/b: URLError: .*reset"):
            retry_http("https://example.test/b", lambda: (_ for _ in ()).throw(URLError("reset")),
                       attempts=2, sleep=lambda _: None)

    def test_does_not_retry_non_transport_errors(self):
        def call():
            raise ValueError("Invalid publisher response")

        with self.assertRaisesRegex(ValueError, "Invalid publisher response"):
            retry_http("https://example.test/c", call, sleep=lambda _: None)

    def test_bounded_collectors_use_the_policy(self):
        root = Path(__file__).resolve().parents[1]
        for name in ("special-warrants", "field-crop-outlook", "transportation-safety-sources",
                     "canada-treaty-register", "health-surveillance-exports"):
            with self.subTest(collector=name):
                source = (root / "scripts" / f"{name}.py").read_text()
                self.assertIn("from lib.http_retry import retry_http", source)
                self.assertIn("retry_http(url, lambda:", source)
