import importlib.util
from hashlib import sha256
import json
from pathlib import Path
import sys
import tempfile

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
import unittest


SPEC = importlib.util.spec_from_file_location("federal_web_archive", SCRIPTS / "federal-web-archive.py")
archive = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(archive)

RATE_LIMIT = (b"<html><head><title>Rate limit reached</title></head>"
              b"<body>You've reached the limit for the number of requests.</body></html>")
NO_CAPTURE = (b"<html><head><title>Calendar</title></head>"
              b"<body>This page has not been preserved here.</body></html>")
PORTAL_EN = ("<html><body>"
             f'<a href="{archive.capture_url(*archive.CONTROLS["cisti"][:2])}">NRC</a>'
             f'<a href="{archive.capture_url(*archive.CONTROLS["budget-en"][:2])}">Budget</a>'
             "</body></html>").encode()
PORTAL_FR = b"<html><body><a href='/fr/'>Francais</a></body></html>"
GUIDE = b"<html><body>Exact URL search is documented here.</body></html>"


def calendar_with_index(original):
    return (f'<html><head><title>Calendar</title></head><body>'
            f'<a href="{archive.cdx_url(original)}">capture index</a></body></html>').encode()


def getter(pages):
    def get(url):
        value = pages.get(url, RATE_LIMIT)
        return value() if callable(value) else value
    return get


BASE_PAGES = {
    archive.PORTAL + "/": PORTAL_EN,
    archive.PORTAL + "/fr/": PORTAL_FR,
    archive.GUIDE: GUIDE,
}


class FederalWebArchiveTests(unittest.TestCase):
    def setUp(self):
        archive._OBSERVED_AT = None

    def tearDown(self):
        archive._OBSERVED_AT = None

    def test_only_registered_exact_urls_are_bounded(self):
        self.assertEqual(archive.byte_limit(archive.PORTAL + "/"), 2_000_000)
        self.assertEqual(archive.byte_limit(archive.PORTAL + "/fr/"), 2_000_000)
        self.assertEqual(archive.byte_limit(archive.GUIDE), 2_000_000)
        self.assertEqual(archive.byte_limit(archive.CROPS_PDF), 4_000_000)
        for stamp, original, _, _ in archive.CONTROLS.values():
            self.assertEqual(archive.byte_limit(archive.capture_url(stamp, original)), 2_000_000)
        for original in archive.CALENDARS.values():
            self.assertEqual(archive.byte_limit(archive.calendar_url(original)), 2_000_000)
            self.assertEqual(archive.byte_limit(archive.cdx_url(original)), 2_000_000)

    def test_rejects_every_unregistered_or_traversed_url(self):
        rejected = (
            archive.PORTAL,
            archive.PORTAL + "/fr",
            archive.PORTAL + "/en/",
            archive.capture_url("20000101000000", archive.CISTI),
            archive.capture_url(archive.CONTROLS["cisti"][0], archive.CISTI + "?q=1"),
            archive.calendar_url("http://example.com/"),
            archive.cdx_url("https://example.com/"),
            archive.CROPS_PDF + "?download=1",
            "https://agriculture.canada.ca/",
        )
        for url in rejected:
            with self.subTest(url=url), self.assertRaises(ValueError):
                archive.byte_limit(url)

    def test_rate_limit_notice_is_named_with_its_url(self):
        with self.assertRaises(archive.RateLimited) as raised:
            archive.reject_rate_limit(RATE_LIMIT, "https://example.test/lookup")
        self.assertEqual(raised.exception.url, "https://example.test/lookup")
        self.assertEqual(raised.exception.status, 200)
        archive.reject_rate_limit(NO_CAPTURE, "https://example.test/lookup")

    def test_all_lookups_throttled_produce_an_honest_per_url_receipt(self):
        packet = archive.collect(None, getter(BASE_PAGES))
        coverage = packet["coverage"]
        self.assertFalse(coverage["complete"])
        self.assertEqual(coverage["exactUrlLookups"], 4)
        self.assertEqual(coverage["exactUrlLookupsServed"], 0)
        self.assertEqual([row["key"] for row in coverage["lookups"]], list(archive.CALENDARS))
        self.assertEqual({row["status"] for row in coverage["lookups"]}, {"throttled"})
        self.assertEqual(coverage["capturePagesVerified"], 0)
        self.assertEqual(coverage["capturePagesThrottled"], list(archive.CONTROLS))
        self.assertEqual(coverage["originalPdfsRecovered"], 0)
        self.assertIn("LAC rate limited 4 of 4 exact-URL lookups", coverage["degradedReason"])
        self.assertEqual({row["status"] for row in packet["captures"].values()}, {"throttled"})
        self.assertEqual(packet["recoveredCropEdition"]["status"], "throttled")
        self.assertEqual(packet["observedAt"], coverage["lookups"][0]["checkedAt"])

    def test_served_negative_lookups_are_not_reported_as_throttled(self):
        pages = dict(BASE_PAGES)
        pages[archive.calendar_url(archive.CISTI)] = RATE_LIMIT
        for key in ("budget-en", "crops-en", "crops-fr"):
            pages[archive.calendar_url(archive.CALENDARS[key])] = NO_CAPTURE
        coverage = archive.collect(None, getter(pages))["coverage"]
        self.assertEqual(coverage["exactUrlLookupsServed"], 3)
        statuses = {row["key"]: row["status"] for row in coverage["lookups"]}
        self.assertEqual(statuses["cisti"], "throttled")
        self.assertEqual(statuses["budget-en"], "no capture at checked URL")
        self.assertIn("1 of 4", coverage["degradedReason"])
        self.assertFalse(coverage["complete"])

    def test_a_throttled_capture_index_degrades_only_its_own_lookup(self):
        pages = dict(BASE_PAGES)
        pages[archive.calendar_url(archive.CISTI)] = calendar_with_index(archive.CISTI)
        for key in ("budget-en", "crops-en", "crops-fr"):
            pages[archive.calendar_url(archive.CALENDARS[key])] = NO_CAPTURE
        packet = archive.collect(None, getter(pages))
        cisti = packet["calendarRoutes"]["cisti"]
        self.assertEqual(cisti["routeStatus"], "throttled")
        self.assertEqual(cisti["throttledUrl"], archive.cdx_url(archive.CISTI))
        self.assertEqual(packet["coverage"]["exactUrlLookupsServed"], 3)

    def test_degraded_receipt_replays_from_archived_bytes(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            result = archive.archive_inventory(output, None, archive.collect, getter(BASE_PAGES),
                                               retain_complete=True)
            self.assertFalse(result["coverage"]["complete"])
            raw = output.read_bytes()
            packet = json.loads(raw)
            archive._OBSERVED_AT = packet["observedAt"]
            receipt = archive.replay_inventory(output, archive.COLLECTION, archive.collect, archive.byte_limit)
        self.assertEqual(receipt["collection"], archive.COLLECTION)
        self.assertEqual(receipt["manifestSha256"], sha256(raw).hexdigest())
        self.assertFalse(receipt["coverage"]["complete"])
        self.assertEqual(receipt["sourcesVerified"], 13)
        self.assertEqual(receipt["coverage"]["exactUrlLookupsServed"], 0)


if __name__ == "__main__":
    unittest.main()
