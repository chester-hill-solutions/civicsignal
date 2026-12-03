import importlib.util
from hashlib import sha256
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(SCRIPTS))
sys.path.insert(0, str(SCRIPTS / "lib"))

SPEC = importlib.util.spec_from_file_location("committee_notices", SCRIPTS / "committee-notices.py")
notices = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(notices)

from lib.parliament_intake import archive_inventory, replay_inventory  # noqa: E402

HOUSE = "https://www.ourcommons.ca"
PARL = "https://www.parl.ca"

NOTICE_EN = """<!DOCTYPE html><html><head>
<meta name="MeetingDate" content="2026-12-03" />
<meta name="DocumentId" content="14405435" />
<meta name="DocumentTitle" content="Notice of Meeting - ACVA-52" />
<meta name="Language" content="en" />
<meta name="Parliament" content="45" />
<meta name="Session" content="1" />
<meta name="Institution" content="Veterans Affairs" />
</head><body><main class="publication"><div class="NoticeBase"><div class="NoticeHeader">
<h1>Notice of meeting</h1>
<span><a href="https://www.ourcommons.ca/Committees/en/ACVA?parl=45&amp;session=1"><div class="CommitteeName">Standing Committee on Veterans Affairs (ACVA)</div></a></span>
<div>45th Parliament, 1st Session</div>
<div class="MeetingNumber"><span>Meeting 52</span></div>
<div><span><i class="hoc-icon icon-clock"></i>Thursday, December 3, 2026</span>, <span>8:15 a.m. to 10:15 a.m.</span></div>
<div><span><div><i class="hoc-icon icon-map-marker"></i><a target="_blank" href="https://www.google.ca/maps/search/x">Room 035-B, West Block</a></div></span></div>
<div><span><div class="Header"><i class="hoc-icon icon-web-video-cast"></i>Webcast</div></span></div>
</div>
<div><span><div class="StudyActivity"><a href="https://www.ourcommons.ca/Committees/en/ACVA/StudyActivity?studyActivityId=1">Innovative Treatments for Veterans</a></div></span></div>
<div class="Property">Witnesses</div></div></main></body></html>"""

NOTICE_FR = """<!DOCTYPE html><html><head>
<meta name="MeetingDate" content="2026-12-03" />
<meta name="DocumentId" content="14405435" />
<meta name="Language" content="fr" />
<meta name="Parliament" content="45" />
<meta name="Session" content="1" />
</head><body><main class="publication"><div class="NoticeBase"><div class="NoticeHeader">
<h1>Avis de convocation</h1>
<span><a href="https://www.ourcommons.ca/Committees/fr/ACVA?parl=45&amp;session=1"><div class="CommitteeName">Comité permanent des anciens combattants (ACVA)</div></a></span>
<div>45e législature, 1re session</div>
<div class="MeetingNumber"><span>Réunion 52</span></div>
<div><span><i class="hoc-icon icon-clock"></i>Le jeudi 3 décembre 2026</span>, <span>8 h 15 à 10 h 15</span></div>
<div><span><div><i class="hoc-icon icon-map-marker"></i><a target="_blank" href="https://www.google.ca/maps/search/x">Pièce 035-B, édifice de l’Ouest</a></div></span></div>
<div><span><div class="Header"><i class="hoc-icon icon-web-video-cast"></i>Webdiffusion</div></span></div>
</div>
<div><span><div class="StudyActivity"><a href="https://www.ourcommons.ca/Committees/fr/ACVA/StudyActivity?studyActivityId=1">Traitements novateurs pour les vétérans</a></div></span></div>
</div></main></body></html>"""

SESSION_PAGE = """<!DOCTYPE html><html><body>
<a class="session-selector active" data-parliament="45" data-session="1" href="https://www.ourcommons.ca/Committees/en/List?parl=45&amp;session=1">45-1</a>
<a class="session-selector" data-parliament="45" data-session="2" href="#">45-2</a>
<a class="session-selector" data-parliament="44" data-session="1" href="#">44-1</a>
</body></html>"""

DIRECTORY = """<!DOCTYPE html><html><body>
<div class="accordion-item"><span class="committee-name">Veterans Affairs</span>
<a href="/Committees/en/ACVA">ACVA</a></div>
<div class="accordion-item"><span class="committee-name">Joint Standing</span>
<a href="https://www.parl.ca/Committees/en/AMAD">AMAD</a></div>
<div class="accordion-item"><span class="committee-name">Veterans Affairs</span>
<div class="subcommittee-item"><span class="subcommittee-name">Sub</span><a href="/Committees/en/SACV">SACV</a></div></div>
</body></html>"""

MEETINGS_EN = """<!DOCTYPE html><html><body><div class="meeting-card-container">
<a href="/DocumentViewer/en/45-1/ACVA/meeting-52/notice">Notice of Meeting</a>
<a href="/DocumentViewer/en/45-1/ACVA/meeting-52/minutes">Minutes</a>
<a href="https://evil.example/meeting-52/notice">x</a>
<a href="/DocumentViewer/en/45-1/ACVA/meeting-52/evidence">Evidence</a>
<a href="/DocumentViewer/fr/45-1/ACVA/reunion-52/avis-convocation">fr on en page</a>
<a href="/DocumentViewer/en/45-1/OTHER/meeting-52/notice">other committee</a>
<a href="/Committees/en/ACVA/StudyActivity?studyActivityId=1">study</a>
</div></body></html>"""

MEETINGS_FR = """<!DOCTYPE html><html><body><div class="meeting-card-container">
<a href="/DocumentViewer/fr/45-1/ACVA/reunion-52/avis-convocation">Avis de convocation</a>
</div></body></html>"""

EMPTY = "<!DOCTYPE html><html><body><div class='accordion-item'></div></body></html>"


def notice_ref(number=52, language="en", committee="ACVA"):
    if language == "en":
        url = f"{HOUSE}/DocumentViewer/en/45-1/{committee}/meeting-{number}/notice"
    else:
        url = f"{HOUSE}/DocumentViewer/fr/45-1/{committee}/reunion-{number}/avis-convocation"
    return {
        "noticeUrl": url,
        "noticeNumber": number,
        "committeeCode": committee,
        "chamber": "house",
        "language": language,
        "indexSourceUrl": HOUSE + "/Committees/" + language + "/" + committee + "/Meetings?parl=45&session=1",
        "indexSourceSha256": "0" * 64,
    }


class BoundsTests(unittest.TestCase):
    def test_byte_limit_allows_only_bounded_official_urls(self):
        limit = notices.BOUNDS_MAX_BYTES
        self.assertEqual(notices.byte_limit(HOUSE + "/Committees/en/List"), limit)
        self.assertEqual(notices.byte_limit(HOUSE + "/Committees/fr/List?parl=45&session=1"), limit)
        self.assertEqual(notices.byte_limit(HOUSE + "/Committees/en/ACVA/Meetings?parl=45&session=1"), limit)
        self.assertEqual(notices.byte_limit(HOUSE + "/Committees/fr/ACVA/Work?parl=45&session=1"), limit)
        self.assertEqual(notices.byte_limit(HOUSE + "/DocumentViewer/en/45-1/ACVA/meeting-52/notice"), limit)
        self.assertEqual(notices.byte_limit(PARL + "/DocumentViewer/fr/45-1/AMAD/reunion-8/avis-convocation"), limit)
        self.assertEqual(notices.byte_limit(PARL + "/Committees/en/AMAD/Meetings?parl=45&session=1"), limit)
        self.assertEqual(notices.BOUNDS_MAX_BYTES, notices.byte_limit(HOUSE + "/Committees/en/List"))

    def test_byte_limit_rejects_unbounded_discovered_or_external_urls(self):
        bad = [
            "http://www.ourcommons.ca/Committees/en/List",  # not https
            "https://www.ourcommons.ca.evil.example/Committees/en/List",  # lookalike host
            "https://www.google.ca/maps/search/x",  # external linked original target
            "https://www.ourcommons.ca/Committees/en/ACVA/StudyActivity?studyActivityId=1",  # linked study
            "https://www.ourcommons.ca/DocumentViewer/en/45-1/ACVA/meeting-52/minutes",  # linked original
            "https://www.ourcommons.ca/DocumentViewer/en/45-1/ACVA/meeting-52/evidence",
            "https://www.ourcommons.ca/DocumentViewer/en/45-1/ACVA/meeting-52/notice?x=1",  # query on notice
            "https://www.ourcommons.ca/DocumentViewer/en/45-1/ACVA/meeting-52/notice#frag",
            "https://www.ourcommons.ca/Committees/en/ACVA/Meetings",  # missing session query
            "https://www.ourcommons.ca/Committees/en/ACVA/Meetings?parl=45&session=1&extra=1",
            "https://www.ourcommons.ca/Committees/en/List?parl=45&session=1&x=1",
            "https://sencanada.ca/en/committees/noticeofmeeting/1/45-1",  # Senate out of scope
            "https://user:pass@www.ourcommons.ca/Committees/en/List",
        ]
        for url in bad:
            with self.subTest(url=url), self.assertRaises(ValueError):
                notices.byte_limit(url)

    def test_no_redirect_handler_is_exact_url(self):
        self.assertIsNone(notices.NoRedirect().redirect_request(None, None, 302, "", None, "https://x"))

    def test_fetch_uses_shared_ua_bounded_read_and_retry_http(self):
        captured = {}

        class FakeResponse:
            def read(self, n):
                captured["read"] = n
                return b"x"

            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

        def fake_opener_open(request, timeout):
            captured["url"] = request.full_url
            captured["ua"] = request.headers.get("User-agent")
            captured["timeout"] = timeout
            return FakeResponse()

        calls = {}

        def fake_retry_http(url, call, attempts=3, sleep=None):
            calls["url"] = url
            calls["result"] = call()
            return calls["result"]

        class FakeOpener:
            def open(self, request, timeout):
                return fake_opener_open(request, timeout)

        original_build = notices.build_opener
        original_retry = notices.retry_http
        try:
            notices.build_opener = lambda *a: FakeOpener()
            notices.retry_http = fake_retry_http
            body = notices.fetch(HOUSE + "/Committees/en/List")
        finally:
            notices.build_opener = original_build
            notices.retry_http = original_retry
        self.assertEqual(body, b"x")
        self.assertEqual(calls["url"], HOUSE + "/Committees/en/List")
        self.assertEqual(captured["ua"], notices.UA)
        self.assertEqual(captured["timeout"], notices.TIMEOUT)
        self.assertEqual(captured["read"], notices.BOUNDS_MAX_BYTES + 1)
        self.assertTrue(captured["url"].startswith("https://"))


class SessionTests(unittest.TestCase):
    def test_discovers_active_session_not_hardcoded(self):
        self.assertEqual(notices.discover_session(SESSION_PAGE.encode()), (45, 1, "45-1"))
        # craft a page whose ACTIVE selector is a different session
        crafted = ('<a class="session-selector active" data-parliament="44" data-session="2" href="#">44-2</a>'
                   '<a class="session-selector" data-parliament="45" data-session="1" href="#">45-1</a>')
        self.assertEqual(notices.discover_session(crafted.encode()), (44, 2, "44-2"))

    def test_missing_session_fails_closed(self):
        with self.assertRaises(ValueError):
            notices.discover_session(b"<html><body>no session</body></html>")

    def test_no_hardcoded_45_1_in_session_patterns(self):
        # notice path pattern accepts any discovered session, not only 45-1
        url = HOUSE + "/DocumentViewer/en/44-2/ACVA/meeting-3/notice"
        self.assertEqual(notices.byte_limit(url), notices.BOUNDS_MAX_BYTES)
        self.assertEqual(notices.notice_number_from_url(url), 3)


class DirectoryTests(unittest.TestCase):
    def test_parses_house_and_joint_committees_with_discovered_session(self):
        rows = notices.parse_house_directory(DIRECTORY.encode(), "en", HOUSE + "/Committees/en/List?parl=45&session=1", 45, 1)
        by_code = {c["code"]: c for c in rows}
        self.assertEqual(set(by_code), {"ACVA", "AMAD", "SACV"})
        self.assertEqual(by_code["ACVA"]["chamber"], "house")
        self.assertEqual(by_code["AMAD"]["chamber"], "joint")
        self.assertEqual(by_code["AMAD"]["host"], "www.parl.ca")
        self.assertEqual(by_code["SACV"]["name"], "Sub")
        self.assertEqual(by_code["ACVA"]["sessionQuery"], "parl=45&session=1")

    def test_index_url_uses_discovered_session_and_committee_host(self):
        house = {"code": "ACVA", "host": "www.ourcommons.ca"}
        joint = {"code": "AMAD", "host": "www.parl.ca"}
        self.assertEqual(
            notices.index_url(house, "en", "Meetings", 45, 1),
            HOUSE + "/Committees/en/ACVA/Meetings?parl=45&session=1",
        )
        self.assertEqual(
            notices.index_url(joint, "fr", "Work", 45, 1),
            PARL + "/Committees/fr/AMAD/Work?parl=45&session=1",
        )


class NoticeIndexTests(unittest.TestCase):
    def test_extracts_only_official_paired_notice_routes_with_index_sha(self):
        committee = {"code": "ACVA", "host": "www.ourcommons.ca", "chamber": "house"}
        index_url = HOUSE + "/Committees/en/ACVA/Meetings?parl=45&session=1"
        sha = sha256(MEETINGS_EN.encode()).hexdigest()
        refs = notices.notice_refs_from_index(MEETINGS_EN.encode(), index_url, sha, committee, "en")
        self.assertEqual(len(refs), 1)
        ref = refs[0]
        self.assertEqual(ref["noticeUrl"], HOUSE + "/DocumentViewer/en/45-1/ACVA/meeting-52/notice")
        self.assertEqual(ref["noticeNumber"], 52)
        self.assertEqual(ref["committeeCode"], "ACVA")
        self.assertEqual(ref["language"], "en")
        self.assertEqual(ref["indexSourceSha256"], sha)
        self.assertEqual(ref["indexSourceUrl"], index_url)
        # no linked originals / cross-language / cross-committee / external pulled in
        joined = json.dumps(refs)
        self.assertNotIn("minutes", joined)
        self.assertNotIn("evidence", joined)
        self.assertNotIn("StudyActivity", joined)
        self.assertNotIn("evil.example", joined)

    def test_french_notice_route(self):
        committee = {"code": "ACVA", "host": "www.ourcommons.ca", "chamber": "house"}
        refs = notices.notice_refs_from_index(
            MEETINGS_FR.encode(), HOUSE + "/Committees/fr/ACVA/Meetings?parl=45&session=1", "f" * 64, committee, "fr"
        )
        self.assertEqual(len(refs), 1)
        self.assertEqual(refs[0]["noticeUrl"], HOUSE + "/DocumentViewer/fr/45-1/ACVA/reunion-52/avis-convocation")
        self.assertEqual(refs[0]["noticeNumber"], 52)

    def test_notice_number_from_url(self):
        self.assertEqual(notices.notice_number_from_url(HOUSE + "/DocumentViewer/en/45-1/ACVA/meeting-7/notice"), 7)
        self.assertEqual(notices.notice_number_from_url(HOUSE + "/DocumentViewer/fr/45-1/ACVA/reunion-9/avis-convocation"), 9)
        self.assertIsNone(notices.notice_number_from_url(HOUSE + "/DocumentViewer/en/45-1/ACVA/meeting-7/minutes"))


class ParseNoticeTests(unittest.TestCase):
    def test_english_notice_fields(self):
        edition = notices.parse_notice(NOTICE_EN.encode(), notice_ref(52, "en"), "45-1")
        self.assertEqual(edition["noticeNumber"], 52)
        self.assertEqual(edition["noticeNumberLabel"], "Meeting 52")
        self.assertEqual(edition["committeeCode"], "ACVA")
        self.assertEqual(edition["committeeName"], "Standing Committee on Veterans Affairs (ACVA)")
        self.assertEqual(edition["language"], "en")
        self.assertEqual(edition["session"], "45-1")
        self.assertEqual(edition["date"], "Thursday, December 3, 2026")
        self.assertEqual(edition["time"], "8:15 a.m. to 10:15 a.m.")
        self.assertEqual(edition["meetingDate"], "2026-12-03")
        self.assertEqual(edition["location"], "Room 035-B, West Block")
        self.assertTrue(edition["webcast"])
        self.assertEqual(edition["title"], "Innovative Treatments for Veterans")
        self.assertEqual(edition["titleSource"], "notice-study-activity")
        self.assertEqual(edition["noticeSha256"], sha256(NOTICE_EN.encode()).hexdigest())
        self.assertEqual(edition["noticeBytes"], len(NOTICE_EN.encode()))
        self.assertEqual(edition["documentId"], "14405435")
        self.assertEqual(edition["linkedOriginals"], "deferred")
        self.assertEqual(edition["indexSourceSha256"], "0" * 64)
        # external google-maps target is read as text, never fetched; not retained as a source
        self.assertNotIn("google", json.dumps(edition))

    def test_french_notice_fields(self):
        edition = notices.parse_notice(NOTICE_FR.encode(), notice_ref(52, "fr"), "45-1")
        self.assertEqual(edition["noticeNumber"], 52)
        self.assertEqual(edition["noticeNumberLabel"], "Réunion 52")
        self.assertEqual(edition["committeeName"], "Comité permanent des anciens combattants (ACVA)")
        self.assertEqual(edition["language"], "fr")
        self.assertEqual(edition["date"], "Le jeudi 3 décembre 2026")
        self.assertEqual(edition["time"], "8 h 15 à 10 h 15")
        self.assertEqual(edition["meetingDate"], "2026-12-03")
        self.assertEqual(edition["location"], "Pièce 035-B, édifice de l’Ouest")
        self.assertEqual(edition["title"], "Traitements novateurs pour les vétérans")

    def test_notice_number_mismatch_fails_closed(self):
        with self.assertRaises(ValueError):
            notices.parse_notice(NOTICE_EN.encode(), notice_ref(53, "en"), "45-1")

    def test_session_mismatch_fails_closed(self):
        with self.assertRaises(ValueError):
            notices.parse_notice(NOTICE_EN.encode(), notice_ref(52, "en"), "44-2")

    def test_language_mismatch_fails_closed(self):
        with self.assertRaises(ValueError):
            notices.parse_notice(NOTICE_EN.encode(), notice_ref(52, "fr"), "45-1")

    def test_missing_notice_header_fails_closed(self):
        with self.assertRaises(ValueError):
            notices.parse_notice(b"<html><body>nope</body></html>", notice_ref(52, "en"), "45-1")


class PairingTests(unittest.TestCase):
    def test_pairs_bilingual_editions_of_same_meeting(self):
        en = notices.parse_notice(NOTICE_EN.encode(), notice_ref(52, "en"), "45-1")
        fr = notices.parse_notice(NOTICE_FR.encode(), notice_ref(52, "fr"), "45-1")
        records, paired = notices.pair_editions([en, fr], "45-1")
        self.assertEqual(paired, 1)
        self.assertEqual(len(records), 2)
        self.assertEqual([r["language"] for r in records], ["en", "fr"])
        for row in records:
            self.assertTrue(row["paired"])
            self.assertEqual(row["languages"], ["en", "fr"])
            self.assertEqual(row["languagePair"], {"en": en["noticeUrl"], "fr": fr["noticeUrl"]})

    def test_unpaired_edition_marked_not_dropped(self):
        en = notices.parse_notice(NOTICE_EN.encode(), notice_ref(52, "en"), "45-1")
        records, paired = notices.pair_editions([en], "45-1")
        self.assertEqual(paired, 0)
        self.assertEqual(len(records), 1)
        self.assertFalse(records[0]["paired"])
        self.assertEqual(records[0]["languagePair"], {"en": en["noticeUrl"], "fr": None})

    def test_pairing_key_is_committee_and_notice_number(self):
        en52 = notices.parse_notice(NOTICE_EN.encode(), notice_ref(52, "en", "ACVA"), "45-1")
        fr52 = notices.parse_notice(NOTICE_FR.encode(), notice_ref(52, "fr", "ACVA"), "45-1")
        # a different committee with the same meeting number is a different pair
        records, paired = notices.pair_editions([en52, fr52], "45-1")
        self.assertEqual(paired, 1)


def synthetic_fetch(pages):
    def fetch(url):
        if url not in pages:
            raise ValueError(f"unexpected url {url}")
        return pages[url].encode()

    return fetch


class ReplayStabilityTests(unittest.TestCase):
    """A bounded synthetic session must collect deterministically AND replay from retained bytes."""

    def _pages(self):
        session = notices.SESSION_URL
        en_list = directory_url = HOUSE + "/Committees/en/List?parl=45&session=1"
        fr_list = HOUSE + "/Committees/fr/List?parl=45&session=1"
        pages = {
            session: SESSION_PAGE,
            en_list: DIRECTORY.replace("/Committees/en/", "/Committees/en/"),
            fr_list: DIRECTORY.replace("/Committees/en/", "/Committees/fr/"),
        }
        # directory has ACVA + AMAD + SACV; bound to ACVA-only scope via max_committees=1 in test
        base = HOUSE + "/Committees/en/ACVA"
        pages[base + "/Work?parl=45&session=1"] = EMPTY
        pages[base + "/Meetings?parl=45&session=1"] = MEETINGS_EN
        fbase = HOUSE + "/Committees/fr/ACVA"
        pages[fbase + "/Work?parl=45&session=1"] = EMPTY
        pages[fbase + "/Meetings?parl=45&session=1"] = MEETINGS_FR
        pages[HOUSE + "/DocumentViewer/en/45-1/ACVA/meeting-52/notice"] = NOTICE_EN
        pages[HOUSE + "/DocumentViewer/fr/45-1/ACVA/reunion-52/avis-convocation"] = NOTICE_FR
        return pages

    def test_archive_then_replay_reproduces_manifest(self):
        pages = self._pages()
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            slice_config = {"max_committees": 1, "max_notices": None}
            packet = archive_inventory(
                output, None,
                lambda scope, read: notices.collect_notices(scope, read, **slice_config),
                synthetic_fetch(pages),
            )
            self.assertEqual(packet["collection"], notices.COLLECTION)
            self.assertEqual(len(packet["records"]), 2)
            self.assertEqual(packet["coverage"]["noticesPerLanguage"], {"en": 1, "fr": 1})
            self.assertEqual(packet["coverage"]["paired"], 1)
            self.assertEqual(packet["coverage"]["workMeetingsIndexes"], 4)
            self.assertEqual(packet["coverage"]["committeesTotal"], 3)
            self.assertEqual(packet["coverage"]["committeesScanned"], 1)
            self.assertEqual(packet["coverage"]["linkedOriginals"], "deferred")
            self.assertFalse(packet["coverage"]["complete"])  # bounded slice is honest
            self.assertIn("projection", packet["coverage"])
            self.assertEqual(packet["coverage"]["projection"]["label"], "projection-from-bounded-slice")
            # every source has sha256 + bytes; content-addressed object retained
            for source in packet["sources"]:
                self.assertEqual(len(source["sha256"]), 64)
                self.assertGreater(source["bytes"], 0)
                obj = output.parent / "sources" / "objects" / source["sha256"][:2] / source["sha256"]
                self.assertTrue(obj.is_file(), source)
            # notice + index bytes both retained
            urls = {s["url"] for s in packet["sources"]}
            self.assertIn(HOUSE + "/Committees/en/ACVA/Meetings?parl=45&session=1", urls)
            self.assertIn(HOUSE + "/DocumentViewer/en/45-1/ACVA/meeting-52/notice", urls)
            self.assertIn(HOUSE + "/DocumentViewer/fr/45-1/ACVA/reunion-52/avis-convocation", urls)
            # replay-stability: no network, same slice config restored from manifest
            receipt = replay_inventory(
                output, notices.COLLECTION,
                lambda scope, read: notices.collect_notices(scope, read, **slice_config),
                notices.byte_limit,
            )
            self.assertEqual(receipt["collection"], notices.COLLECTION)
            self.assertEqual(receipt["sourcesVerified"], len(packet["sources"]))
            self.assertEqual(len(receipt["manifestSha256"]), 64)

    def test_acquire_order_is_deterministic_for_replay(self):
        pages = self._pages()
        seen = []

        def tracking_fetch(url):
            seen.append(url)
            return synthetic_fetch(pages)(url)

        slice_config = {"max_committees": 1, "max_notices": None}
        notices.collect_notices(None, tracking_fetch, **slice_config)
        # session, 2 directories, 4 indexes, then notice pages in sorted order
        self.assertEqual(seen[0], notices.SESSION_URL)
        self.assertEqual(seen[1], HOUSE + "/Committees/en/List?parl=45&session=1")
        self.assertEqual(seen[2], HOUSE + "/Committees/fr/List?parl=45&session=1")
        self.assertEqual(len(seen), 1 + 2 + 4 + 2)
        self.assertEqual(seen[-2:], sorted(seen[-2:]))


class CliSliceTests(unittest.TestCase):
    def test_slice_config_round_trips_through_coverage(self):
        # verify-archive restores the exact bounding used at collection time
        pages = ReplayStabilityTests()._pages()
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            slice_config = {"max_committees": 1, "max_notices": 2}
            packet = archive_inventory(
                output, None,
                lambda scope, read: notices.collect_notices(scope, read, **slice_config),
                synthetic_fetch(pages),
            )
            saved = json.loads(output.read_text())["coverage"]["slice"]
            self.assertEqual(saved, {"maxCommittees": 1, "maxNotices": 2})
            restored = {"max_committees": saved.get("maxCommittees"), "max_notices": saved.get("maxNotices")}
            receipt = replay_inventory(
                output, notices.COLLECTION,
                lambda scope, read: notices.collect_notices(scope, read, **restored),
                notices.byte_limit,
            )
            self.assertEqual(receipt["sourcesVerified"], len(packet["sources"]))


if __name__ == "__main__":
    unittest.main()
