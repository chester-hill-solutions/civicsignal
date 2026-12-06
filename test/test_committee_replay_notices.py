"""PAR-14 notices-only lane: R2 retention before replay, resume and taxonomy."""
from pathlib import Path
import json
import sys
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services/committee-replay"))
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "test"))

import test_committee_notices as fixtures  # noqa: E402
import notices  # noqa: E402

OCCURRENCE = "committee-notices-1796221800000"


class MemoryArchive:
    def __init__(self):
        self.objects = {}
        self.order = []

    def read(self, key):
        if key not in self.objects:
            raise FileNotFoundError(key)
        return self.objects[key]

    def put(self, key, data):
        self.order.append(key)
        self.objects[key] = data


class NoticesRetentionTests(unittest.TestCase):
    def setUp(self):
        self.pages = fixtures.ReplayStabilityTests()._pages()
        self.fetch = fixtures.synthetic_fetch(self.pages)
        self.module = notices.collector()
        self.archive = MemoryArchive()
        self.en = "https://www.ourcommons.ca/DocumentViewer/en/45-1/ACVA/meeting-52/notice"
        self.fr = "https://www.ourcommons.ca/DocumentViewer/fr/45-1/ACVA/reunion-52/avis-convocation"

    def run_with(self, fetch):
        with mock.patch.object(self.module, "fetch", fetch):
            return notices.retain_and_verify(self.archive, OCCURRENCE, max_committees=1)

    def test_retains_before_replay_and_publishes_head(self):
        result = self.run_with(self.fetch)
        self.assertTrue(result["replayed"])
        self.assertEqual(result["outcomes"]["verified"], 2)
        self.assertEqual(result["failures"], [])
        self.assertTrue(result["manifest"]["key"].startswith(notices.occurrence_key(OCCURRENCE, "sources/inventories/committee-notices/")))
        self.assertEqual(result["lastGood"]["key"], notices.occurrence_key(OCCURRENCE, "latest.json"))
        keys = self.archive.objects
        self.assertIn(notices.occurrence_key(OCCURRENCE, "latest.json"), keys)
        self.assertIn(notices.occurrence_key(OCCURRENCE, "state.json"), keys)
        self.assertTrue(any("/sources/objects/" in key for key in keys))
        self.assertTrue(any("/sources/inventories/committee-notices/" in key for key in keys))
        # every key is under the gateway prefix the worker serves
        self.assertTrue(all(key.startswith("weekly/committee-notices/") for key in keys))
        # every retained source was written before the head was published
        head = self.archive.order.index(notices.occurrence_key(OCCURRENCE, "latest.json"))
        for key in keys:
            if key.endswith("/state.json") or "/sources/" in key:
                self.assertLess(self.archive.order.index(key), head)

    def test_resume_reuses_committed_urls_without_network(self):
        self.run_with(self.fetch)

        def offline(url):
            raise AssertionError("resume fetched " + url)

        result = self.run_with(offline)
        self.assertEqual(result["requests"], 0)
        self.assertGreater(result["reused"], 0)

    def test_per_edition_failures_use_the_stable_taxonomy(self):
        def fetch(url):
            if url == self.en:
                raise ValueError(url + ": HTTP 403")
            if url == self.fr:
                raise ValueError(url + ": HTTP 202")
            return self.fetch(url)

        result = self.run_with(fetch)
        self.assertEqual(result["outcomes"]["refused"], 1)
        self.assertEqual(result["outcomes"]["challenged"], 1)
        self.assertEqual(result["outcomes"]["verified"], 0)
        self.assertFalse(result["coverage"]["complete"])
        by_url = {failure["url"]: failure for failure in result["failures"]}
        self.assertEqual(by_url[self.en]["outcome"], "refused")
        self.assertEqual(by_url[self.en]["httpStatus"], 403)
        self.assertEqual(by_url[self.fr]["outcome"], "challenged")
        self.assertEqual(by_url[self.fr]["httpStatus"], 202)
        self.assertIsNotNone(result["manifest"])

    def test_timeout_is_transient_not_a_refusal(self):
        def fetch(url):
            if url == self.en:
                raise ValueError(url + ": TimeoutError: timed out")
            return self.fetch(url)

        result = self.run_with(fetch)
        by_url = {failure["url"]: failure for failure in result["failures"]}
        self.assertEqual(by_url[self.en]["outcome"], "timeout")

    def test_replay_mismatch_does_not_replace_the_head(self):
        result = self.run_with(self.fetch)
        head = self.archive.objects[notices.occurrence_key(OCCURRENCE, "latest.json")]
        packet = json.loads(self.archive.objects[result["manifest"]["key"]])
        packet["records"] = []
        with self.assertRaises(ValueError):
            notices._replay(self.archive, OCCURRENCE, notices.canonical(packet), 1)
        self.assertEqual(self.archive.objects[notices.occurrence_key(OCCURRENCE, "latest.json")], head)


if __name__ == "__main__":
    unittest.main()
