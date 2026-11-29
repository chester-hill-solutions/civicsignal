from email.message import Message
import importlib.util
from io import BytesIO
from pathlib import Path
import sys
import urllib.error
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
SPEC = importlib.util.spec_from_file_location(
    "house_board_publications", ROOT / "scripts/house-board-publications.py"
)
board = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(board)


class FakeResponse:
    status = 200

    def __init__(self, body, content_length=None, read_error=None):
        self.body = body
        self.read_error = read_error
        self.headers = Message()
        if content_length is not None:
            self.headers["Content-Length"] = str(content_length)

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self, _limit):
        if self.read_error is not None:
            raise self.read_error
        return self.body


class FakeOpener:
    def __init__(self, *outcomes):
        self.outcomes = list(outcomes)
        self.calls = []

    def open(self, request, timeout):
        self.calls.append((request, timeout))
        outcome = self.outcomes.pop(0)
        if isinstance(outcome, BaseException):
            raise outcome
        return outcome


class HouseBoardFetchTests(unittest.TestCase):
    url = "https://www.ourcommons.ca/DocumentViewer/en/44/boie/meeting-1/agenda"
    body = b"meeting agenda"

    def fetch_with(self, opener):
        with patch.object(board, "build_opener", return_value=opener) as build:
            result = board.fetch(self.url)
        build.assert_called_once()
        self.assertIsInstance(build.call_args.args[0], board.ExactURL)
        return result

    def assert_same_request(self, opener):
        self.assertEqual(len(opener.calls), 2)
        first, second = opener.calls
        self.assertIs(first[0], second[0])
        self.assertEqual(first[0].full_url, self.url)
        self.assertEqual(first[0].get_header("User-agent"), board.UA)
        self.assertEqual([call[1] for call in opener.calls], [45, 45])

    def test_timeout_then_success_reuses_request(self):
        opener = FakeOpener(TimeoutError("timed out"), FakeResponse(self.body, len(self.body)))
        self.assertEqual(self.fetch_with(opener), self.body)
        self.assert_same_request(opener)

    def test_url_error_with_timeout_reason_then_success_reuses_request(self):
        opener = FakeOpener(
            urllib.error.URLError(TimeoutError("timed out")),
            FakeResponse(self.body, len(self.body)),
        )
        self.assertEqual(self.fetch_with(opener), self.body)
        self.assert_same_request(opener)

    def test_connection_reset_then_success_reuses_request(self):
        opener = FakeOpener(ConnectionResetError("reset"), FakeResponse(self.body, len(self.body)))
        self.assertEqual(self.fetch_with(opener), self.body)
        self.assert_same_request(opener)

    def test_connection_aborted_then_success_reuses_request(self):
        opener = FakeOpener(ConnectionAbortedError("aborted"), FakeResponse(self.body, len(self.body)))
        self.assertEqual(self.fetch_with(opener), self.body)
        self.assert_same_request(opener)

    def test_read_timeout_then_success_reuses_request(self):
        opener = FakeOpener(
            FakeResponse(self.body, len(self.body), read_error=TimeoutError("timed out")),
            FakeResponse(self.body, len(self.body)),
        )
        self.assertEqual(self.fetch_with(opener), self.body)
        self.assert_same_request(opener)

    def test_http_errors_are_not_retried(self):
        for status in (403, 404):
            with self.subTest(status=status):
                opener = FakeOpener(urllib.error.HTTPError(self.url, status, "Rejected", None, BytesIO()))
                with self.assertRaises(urllib.error.HTTPError) as raised:
                    self.fetch_with(opener)
                raised.exception.close()
                self.assertEqual(len(opener.calls), 1)

    def test_content_length_mismatch_is_not_retried(self):
        opener = FakeOpener(FakeResponse(self.body, len(self.body) + 1))
        with self.assertRaisesRegex(ValueError, "Invalid or incomplete"):
            self.fetch_with(opener)
        self.assertEqual(len(opener.calls), 1)

    def test_successful_first_call_is_not_retried(self):
        opener = FakeOpener(FakeResponse(self.body, len(self.body)))
        self.assertEqual(self.fetch_with(opener), self.body)
        self.assertEqual(len(opener.calls), 1)


if __name__ == "__main__":
    unittest.main()
