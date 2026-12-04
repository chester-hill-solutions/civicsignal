#!/usr/bin/env python3
"""PAR-14 notices-only slice: House + joint 45-1 meeting notices, no linked originals.

Discovers the current parliamentary session from the official committee listing
(read, not hard-coded), discovers every House and joint committee directory in
both languages, retains every Work/Meetings index page and every meeting-notice
page by SHA-256 content addressing, and emits paired English/French meeting
notices through lib.parliament_intake.archive_inventory / replay_inventory.

Bounded: a strict URL allow-list on the two official committee hosts, a byte
limit per URL, an exact-URL (no-redirect) handler, the shared crawler UA, a
timeout, one request at a time per host, and lib.http_retry.retry_http for
transport failures. No linked originals (minutes, evidence, briefs, reports,
responses, studies, external links) are ever fetched. No Senate scope.

Reuses scripts/committee-catalogue.py discovery/notice classification
(committee-catalogue.directories is session-hardcoded to parl=45&session=1 and
uses an unbounded curl fetcher, so this script re-parses the directory listing
with the same published markup and reuses pub(), HOUSE_NOTICE_ROUTE and
HOUSE_MEETING_ROUTE for notice extraction) and lib.committee_files.official
for host screening.
"""

import argparse
from datetime import datetime, timezone
from hashlib import sha256
from importlib import import_module
import json
from pathlib import Path
import re
from urllib.error import HTTPError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.committee_files import official
from lib.http_retry import retry_http
from lib.html_tree import cls, tree
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "committee-notices"
SCHEMA_VERSION = 1
SCOPE = "house-joint-meeting-notices"

CATALOGUE = import_module("committee-catalogue")  # scripts/committee-catalogue.py
HOUSE = CATALOGUE.HOUSE
HOUSE_NOTICE_ROUTE = CATALOGUE.HOUSE_NOTICE_ROUTE
HOUSE_MEETING_ROUTE = CATALOGUE.HOUSE_MEETING_ROUTE
PUB = CATALOGUE.pub

LANGUAGES = ("en", "fr")
SECTIONS = ("Work", "Meetings")  # the plan's 2 per committee per language

# --- bounded URL allow-list ------------------------------------------------
BOUNDS_MAX_BYTES = 8 * 1024**2  # byte limit per URL
ALLOWED_HOSTS = {"www.ourcommons.ca", "www.parl.ca"}  # House + joint official hosts
TIMEOUT = 30
# Session is discovered at runtime; patterns are not session-specific.
_SESSION = r"\d+-\d+"
_COMMITTEE = r"[A-Za-z0-9]+"
NOTICE_PATH = re.compile(
    rf"^/DocumentViewer/(en|fr)/{_SESSION}/{_COMMITTEE}/(meeting-\d+/notice|reunion-\d+/avis-convocation)/?$",
    re.I,
)
INDEX_PATH = re.compile(rf"^/Committees/(en|fr)/{_COMMITTEE}/(Work|Meetings)/?$", re.I)
LIST_PATH = re.compile(r"^/Committees/(en|fr)/List/?$", re.I)
SESSION_URL = HOUSE + "/Committees/en/List"  # no-session page carrying the active session-selector
STAGING_DIRECTORY_URLS = {
    "en": HOUSE + "/Committees/en/Meetings",
    "fr": HOUSE + "/committees/fr/Meetings",
}
STAGING_DIRECTORY_SOURCE = "all-committee-meetings"
STAGING_COMMITTEE_IDS = {"ACVA": "30554", "AGRI": "30553"}
STAGING_COMMITTEE_COUNTS = {"ACVA": 52, "AGRI": 53}
NOTICE_NUMBER = re.compile(r"/(?:meeting-(\d+)/notice|reunion-(\d+)/avis-convocation)(?=/|[?#]|$)", re.I)

# committee directory listing (mirrors committee-catalogue.directories markup)
COMMITTEE_LINK = re.compile(
    r"(?:(?:https:)?//(?:www\.ourcommons\.ca|www\.parl\.ca))?/Committees/(en|fr)/[A-Za-z0-9]+$",
    re.I,
)


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# --- bounded transport -----------------------------------------------------
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # exact-URL: never silently follow a redirect


def byte_limit(url):
    """BOUNDS-style allow-list: which URLs may be fetched, and the per-URL byte cap."""
    parsed = urlsplit(url)
    if parsed.scheme != "https" or (parsed.hostname or "").lower() not in ALLOWED_HOSTS:
        raise ValueError(f"Unregistered committee-notice source: {url}")
    if parsed.username or parsed.password or parsed.fragment:
        raise ValueError(f"Unregistered committee-notice source: {url}")
    path, query = parsed.path, parsed.query
    if LIST_PATH.fullmatch(path):
        # session listing: bare, or session-scoped parl=N&session=M
        if query and not re.fullmatch(r"parl=\d+&session=\d+", query):
            raise ValueError(f"Unregistered committee-notice source: {url}")
    elif url in set(STAGING_DIRECTORY_URLS.values()):
        pass
    elif INDEX_PATH.fullmatch(path):
        if not re.fullmatch(r"parl=\d+&session=\d+", query):
            raise ValueError(f"Unregistered committee-notice source: {url}")
    elif NOTICE_PATH.fullmatch(path):
        if query:
            raise ValueError(f"Unregistered committee-notice source: {url}")
    else:
        raise ValueError(f"Unregistered committee-notice source: {url}")
    if not official(url):
        raise ValueError(f"Unregistered committee-notice source: {url}")
    return BOUNDS_MAX_BYTES


def fetch_bounded(url, maximum):
    request = Request(url, headers={"User-Agent": UA, "Accept": "text/html,application/xhtml+xml"})
    try:
        with build_opener(NoRedirect()).open(request, timeout=TIMEOUT) as response:
            body = response.read(maximum + 1)
    except HTTPError as error:  # non-retryable publisher refusal, named with URL
        raise ValueError(f"{url}: HTTP {error.code}") from error
    if not 0 < len(body) <= maximum:
        raise ValueError(f"Incomplete or oversized committee-notice source: {url}")
    return body


def fetch(url):
    """One request at a time per host; transport failures retried via retry_http."""
    return retry_http(url, lambda: fetch_bounded(url, byte_limit(url)))


# --- session + directory discovery -----------------------------------------
def discover_session(body):
    """Read the active session (parliament + session number) from the listing. Not hard-coded."""
    root = tree(body.decode("utf-8-sig", "replace"))
    node = root.find(
        lambda n: cls(n, "session-selector")
        and "active" in (n.attrs.get("class", "").split())
        and n.attrs.get("data-parliament", "").isdigit()
        and n.attrs.get("data-session", "").isdigit()
    )
    if node is None:
        raise ValueError("Could not discover the active parliamentary session from the committee listing")
    parliament = int(node.attrs["data-parliament"])
    session_number = int(node.attrs["data-session"])
    return parliament, session_number, f"{parliament}-{session_number}"


def parse_house_directory(body, language, source, parliament, session_number):
    """House + joint committees for the discovered session, reusing published accordion markup."""
    root = tree(body.decode("utf-8-sig", "replace"))
    session_qs = f"parl={parliament}&session={session_number}"
    committees = []
    for group in root.findall(lambda n: cls(n, "accordion-item")):
        name_node = group.find(lambda n: cls(n, "committee-name"))
        for link in group.findall(lambda n: n.tag == "a" and COMMITTEE_LINK.fullmatch(n.attrs.get("href", ""))):
            code = link.attrs["href"].split("/")[-1]
            owner = link.parent
            while owner != group and not cls(owner, "subcommittee-item"):
                owner = owner.parent
            title_node = owner.find(lambda n: cls(n, "subcommittee-name")) if owner != group else name_node
            url = urljoin(HOUSE, link.attrs["href"])
            host = (urlsplit(url).hostname or "").lower()
            committees.append(
                {
                    "code": code,
                    "name": title_node.text() if title_node else code,
                    "url": url,
                    "host": host,
                    "chamber": "joint" if host == "www.parl.ca" else "house",
                    "directory": source,
                    "sessionQuery": session_qs,
                }
            )
    return committees


def directory_url(language, parliament, session_number):
    return HOUSE + f"/Committees/{language}/List?parl={parliament}&session={session_number}"


def parse_staging_meetings_directory(body, language, source):
    """Validate the publisher's alternate all-meetings directory for the fixed PAR-14 roster."""
    root = tree(body.decode("utf-8-sig", "replace"))
    expected_session = {
        "en": "45th Parliament, 1st Session",
        "fr": "45e législature, 1re session",
    }[language]
    session_node = root.find(lambda n: n.attrs.get("id") == "session-bold")
    if session_node is None or session_node.text().strip() != expected_session:
        raise ValueError(f"PAR-14 alternate directory session drift in {source}")
    roster = root.find(lambda n: n.attrs.get("id") == "committees-container")
    if roster is None:
        raise ValueError(f"PAR-14 alternate directory roster missing in {source}")
    found = {}
    for code, expected_id in STAGING_COMMITTEE_IDS.items():
        inputs = roster.findall(lambda n: n.tag == "input" and n.attrs.get("name") == "committees"
                                and n.attrs.get("value", "").upper() == code)
        if len(inputs) != 1 or inputs[0].attrs.get("id") != expected_id:
            raise ValueError(f"PAR-14 alternate directory committee ID drift: {code} in {source}")
        label = roster.find(lambda n: n.tag == "label" and n.attrs.get("for") == expected_id)
        acronym = label.find(lambda n: cls(n, "acronym")) if label else None
        short_name = label.find(lambda n: cls(n, "shortName")) if label else None
        if (acronym is None or acronym.text().strip().upper() != code
                or short_name is None or not short_name.text().strip()):
            raise ValueError(f"PAR-14 alternate directory label mismatch: {code} in {source}")
        found[code] = {"code": code, "name": short_name.text().strip(),
                       "url": HOUSE + f"/Committees/{language}/{code}",
                       "host": "www.ourcommons.ca", "chamber": "house",
                       "directory": source, "sessionQuery": "parl=45&session=1"}
    return found


def staging_notice_url(committee, language, number):
    if language == "en":
        route = f"meeting-{number}/notice"
    else:
        route = f"reunion-{number}/avis-convocation"
    return f"{HOUSE}/DocumentViewer/{language}/45-1/{committee}/{route}"


def validate_staging_refs(refs):
    """Require the known baseline route set as a prefix; permit only paired later additions."""
    by_key = {}
    for ref in refs:
        code = ref["committeeCode"].upper()
        language = ref["language"].lower()
        number = ref["noticeNumber"]
        if code not in STAGING_COMMITTEE_COUNTS or language not in LANGUAGES:
            raise ValueError("PAR-14 alternate directory discovered an out-of-scope notice")
        key = (code, language, number)
        if key in by_key or ref["noticeUrl"] != staging_notice_url(code, language, number):
            raise ValueError(f"PAR-14 alternate directory notice route mismatch: {key}")
        by_key[key] = ref
    for code, baseline_count in STAGING_COMMITTEE_COUNTS.items():
        for language in LANGUAGES:
            actual = {number for candidate, lang, number in by_key if candidate == code and lang == language}
            if not set(range(1, baseline_count + 1)).issubset(actual):
                raise ValueError(f"PAR-14 alternate directory baseline references missing: {code}/{language}")
        en_numbers = {number for candidate, lang, number in by_key if candidate == code and lang == "en"}
        fr_numbers = {number for candidate, lang, number in by_key if candidate == code and lang == "fr"}
        if en_numbers != fr_numbers:
            raise ValueError(f"PAR-14 alternate directory bilingual meeting set differs: {code}")
    return len(by_key)


def committee_base(committee, language):
    host = committee["host"] or "www.ourcommons.ca"
    return f"https://{host}/Committees/{language}/{committee['code']}"


def index_url(committee, language, section, parliament, session_number):
    return committee_base(committee, language) + f"/{section}?parl={parliament}&session={session_number}"


# --- notice extraction -----------------------------------------------------
def _meta(root, name):
    node = root.find(lambda n: n.tag == "meta" and n.attrs.get("name", "").lower() == name.lower())
    return node.attrs.get("content") if node else None


def notice_number_from_url(url):
    match = NOTICE_NUMBER.search(url)
    if not match:
        return None
    return int(match.group(1) or match.group(2))


def notice_refs_from_index(body, index_url_value, index_sha256, committee, language):
    """Paired-notice references on a Meetings index; only official, notice-route URLs are kept."""
    root = tree(body.decode("utf-8-sig", "replace"))
    refs = []
    for anchor in root.findall(lambda n: n.tag == "a" and n.attrs.get("href")):
        resolved = urljoin(index_url_value, anchor.attrs["href"])
        if not HOUSE_NOTICE_ROUTE.search(resolved):
            continue
        number = notice_number_from_url(resolved)
        if number is None or not NOTICE_PATH.fullmatch(urlsplit(resolved).path):
            continue
        host = (urlsplit(resolved).hostname or "").lower()
        if host not in ALLOWED_HOSTS or not official(resolved):
            continue
        # notice edition language + committee must match the index it was found on
        match = re.search(r"/DocumentViewer/(en|fr)/[^/]+/([A-Za-z0-9]+)/", resolved, re.I)
        if not match or match.group(1).lower() != language or match.group(2).upper() != committee["code"].upper():
            continue
        # reuse committee-catalogue.pub classification (kind == 'notice')
        if PUB(anchor, index_url_value, "publication").get("kind") != "notice":
            continue
        refs.append(
            {
                "noticeUrl": resolved,
                "noticeNumber": number,
                "committeeCode": committee["code"],
                "chamber": committee["chamber"],
                "language": language,
                "indexSourceUrl": index_url_value,
                "indexSourceSha256": index_sha256,
            }
        )
    return refs


def _clock_datetime(header):
    icon = header.find(lambda n: n.tag == "i" and "icon-clock" in n.attrs.get("class", ""))
    if icon is None or icon.parent is None or icon.parent.parent is None:
        return "", ""
    span = icon.parent
    spans = span.parent.findall(lambda n: n.tag == "span")
    date_text = spans[0].text() if spans else span.text()
    time_text = spans[1].text() if len(spans) > 1 else ""
    return date_text.strip(), time_text.strip()


def _location(header):
    icon = header.find(lambda n: n.tag == "i" and "icon-map-marker" in n.attrs.get("class", ""))
    if icon is None:
        return None
    node = icon
    while node.parent is not None and node.tag != "a":
        node = node.parent
    text = node.text().strip() if node.tag == "a" else icon.parent.text().strip()
    return text or None


def parse_notice(body, ref, session):
    """Extract one meeting-notice edition from retained notice bytes."""
    raw = body.decode("utf-8-sig", "replace")
    root = tree(raw)
    header = root.find(lambda n: cls(n, "NoticeHeader"))
    if header is None:
        raise ValueError(f"Notice page has no NoticeHeader: {ref['noticeUrl']}")
    committee_node = header.find(lambda n: cls(n, "CommitteeName"))
    number_node = header.find(lambda n: cls(n, "MeetingNumber"))
    committee_name = committee_node.text().strip() if committee_node else None
    number_digits = re.search(r"\d+", number_node.text()) if number_node else None
    notice_number = int(number_digits.group(0)) if number_digits else ref["noticeNumber"]
    if number_digits and notice_number != ref["noticeNumber"]:
        raise ValueError(f"Notice number mismatch on {ref['noticeUrl']}: {notice_number} vs {ref['noticeNumber']}")
    # session read from the notice itself, cross-checked against the discovered session
    meta_session = _meta(root, "Session")
    meta_parliament = _meta(root, "Parliament")
    if meta_parliament and meta_session and f"{int(meta_parliament)}-{int(meta_session)}" != session:
        raise ValueError(f"Notice session mismatch on {ref['noticeUrl']}")
    meta_language = (_meta(root, "Language") or ref["language"]).lower()
    if meta_language != ref["language"]:
        raise ValueError(f"Notice language mismatch on {ref['noticeUrl']}")
    date_text, time_text = _clock_datetime(header)
    location = _location(header)
    webcast = header.find(lambda n: "icon-web-video-cast" in n.attrs.get("class", "")) is not None
    study = root.find(lambda n: cls(n, "StudyActivity"))
    title = study.text().strip() if study and study.text().strip() else None
    meeting_date = _meta(root, "MeetingDate")  # publisher-supplied ISO date when present
    document_id = _meta(root, "DocumentId")
    return {
        "noticeNumber": notice_number,
        "noticeNumberLabel": number_node.text().strip() if number_node else None,
        "committeeCode": ref["committeeCode"],
        "committeeName": committee_name,
        "chamber": ref["chamber"],
        "language": ref["language"],
        "session": session,
        "noticeUrl": ref["noticeUrl"],
        "noticeSha256": sha256(body).hexdigest(),
        "noticeBytes": len(body),
        "documentId": document_id,
        "documentTitle": _meta(root, "DocumentTitle"),
        "date": date_text or None,
        "time": time_text or None,
        "meetingDate": meeting_date,
        "dateTimeRaw": " ".join(x for x in (date_text, time_text) if x) or None,
        "location": location,
        "webcast": webcast,
        "title": title,
        "titleSource": "notice-study-activity" if title else "absent",
        "indexSourceUrl": ref["indexSourceUrl"],
        "indexSourceSha256": ref["indexSourceSha256"],
        # linked originals are explicitly NOT fetched in this lane
        "linkedOriginals": "deferred",
    }


def pair_editions(editions, session):
    """Group en/fr editions of the same meeting notice; annotate language pairing."""
    groups = {}
    for edition in editions:
        key = (edition["committeeCode"].upper(), edition["noticeNumber"])
        groups.setdefault(key, {}).setdefault(edition["language"], edition)
    records = []
    paired_count = 0
    for key in sorted(groups):
        by_lang = groups[key]
        en = by_lang.get("en")
        fr = by_lang.get("fr")
        paired = en is not None and fr is not None
        pair = {
            "en": en["noticeUrl"] if en else None,
            "fr": fr["noticeUrl"] if fr else None,
        }
        if paired:
            paired_count += 1
        for edition in by_lang.values():
            row = dict(edition)
            row["languagePair"] = pair
            row["paired"] = paired
            row["languages"] = sorted(by_lang)
            records.append(row)
    records.sort(key=lambda r: (r["committeeCode"].upper(), r["noticeNumber"], r["language"]))
    return records, paired_count


# --- collection ------------------------------------------------------------
def collect_notices(_session, acquire, *, max_committees=None, max_notices=None,
                    staging_par14_directory=False):
    """Deterministic, replay-stable collection from retained official bytes."""
    if staging_par14_directory and max_committees != 2:
        raise ValueError("PAR-14 alternate directory mode requires both fixed committees")
    # 1. Discover the live session/roster. The opt-in staging mode validates a
    # publisher-documented all-meetings directory and exact roster IDs.
    if staging_par14_directory:
        directory_pages = {lang: acquire(STAGING_DIRECTORY_URLS[lang]) for lang in LANGUAGES}
        parsed = {lang: parse_staging_meetings_directory(directory_pages[lang], lang,
                                                          STAGING_DIRECTORY_URLS[lang])
                  for lang in LANGUAGES}
        if set(parsed["en"]) != set(parsed["fr"]):
            raise ValueError("PAR-14 alternate directory bilingual roster differs")
        parliament, session_number, session = 45, 1, "45-1"
        ordered = [parsed["en"][code] for code in STAGING_COMMITTEE_IDS]
        committees_total = len(ordered)
        committee_ids = dict(STAGING_COMMITTEE_IDS)
    else:
        session_page = acquire(SESSION_URL)
        parliament, session_number, session = discover_session(session_page)
        directory_pages = {lang: acquire(directory_url(lang, parliament, session_number)) for lang in LANGUAGES}
        committees = []
        for lang in LANGUAGES:
            committees.extend(parse_house_directory(directory_pages[lang], lang, directory_url(lang, parliament, session_number), parliament, session_number))
        # one row per committee (en + fr listing share code); keep house + joint
        by_code = {}
        for committee in committees:
            by_code.setdefault(committee["code"].upper(), committee)
        ordered = sorted(by_code.values(), key=lambda c: (c["chamber"] != "house", c["code"].upper()))
        committees_total = len(ordered)
        committee_ids = None
    scanned = ordered[:max_committees] if max_committees is not None else ordered
    # 3. retain every Work + Meetings index page (2 per committee per language); collect notice refs from Meetings
    index_pages = 0
    notice_refs = []
    for committee in scanned:
        for lang in LANGUAGES:
            for section in SECTIONS:
                url = index_url(committee, lang, section, parliament, session_number)
                body = acquire(url)
                index_pages += 1
                if section != "Meetings":
                    continue
                notice_refs.extend(notice_refs_from_index(body, url, sha256(body).hexdigest(), committee, lang))
    # deterministic, de-duplicated notice ordering
    seen = set()
    ordered_refs = []
    for ref in sorted(notice_refs, key=lambda r: (r["committeeCode"].upper(), r["language"], r["noticeNumber"], r["noticeUrl"])):
        key = (ref["language"], ref["noticeUrl"])
        if key in seen:
            continue
        seen.add(key)
        ordered_refs.append(ref)
    notice_refs_discovered = len(ordered_refs)
    if staging_par14_directory:
        validate_staging_refs(ordered_refs)
    if max_notices is not None:
        ordered_refs = ordered_refs[:max_notices]
    # 4. retain + parse every paired notice edition (no linked originals)
    editions = [parse_notice(acquire(ref["noticeUrl"]), ref, session) for ref in ordered_refs]
    records, paired = pair_editions(editions, session)
    languages = {lang: sum(1 for r in records if r["language"] == lang) for lang in LANGUAGES}
    # honest completeness
    bounded = bool(max_committees is not None or max_notices is not None)
    scanned_all = len(scanned) == committees_total
    notices_all = len(ordered_refs) == notice_refs_discovered
    coverage = {
        "complete": (not bounded) and scanned_all and notices_all,
        "scope": SCOPE,
        "session": session,
        "parliament": parliament,
        "sessionNumber": session_number,
        "chamber": ["house", "joint"],
        "languages": list(LANGUAGES),
        "committeesTotal": committees_total,
        "committeesScanned": len(scanned),
        "committeeCodesScanned": [c["code"] for c in scanned],
        "workMeetingsIndexes": index_pages,
        "workMeetingsIndexesExpected": len(scanned) * len(LANGUAGES) * len(SECTIONS),
        "noticeRefsDiscovered": notice_refs_discovered,
        "noticeEditionsCollected": len(ordered_refs),
        "noticesPerLanguage": languages,
        "noticeEditions": len(records),
        "paired": paired,
        "unpaired": len(records) - 2 * paired,
        "linkedOriginals": "deferred",
        "excluded": ["minutes", "evidence", "briefs", "reports", "responses", "studies", "senate", "linked-originals"],
        "slice": {"maxCommittees": max_committees, "maxNotices": max_notices},
        "bounded": bounded,
    }
    if staging_par14_directory:
        coverage["slice"]["stagingPar14Directory"] = True
        coverage["directorySource"] = STAGING_DIRECTORY_SOURCE
        coverage["committeeIds"] = committee_ids
    if bounded and not staging_par14_directory:
        # clearly-labelled projection from the measured slice; not a claim of full coverage
        per_committee = (paired / len(scanned)) if scanned else 0.0
        projected_paired = round(per_committee * committees_total)
        coverage["projection"] = {
            "label": "projection-from-bounded-slice",
            "measuredPairedInSlice": paired,
            "measuredCommitteesScanned": len(scanned),
            "committeesTotal": committees_total,
            "projectedPairedFull": projected_paired,
            "projectedNoticeEditionsFull": projected_paired * 2,
            "note": "Linear projection from a bounded slice; NOT measured on the full scope.",
        }
    return {
        "schemaVersion": SCHEMA_VERSION,
        "collection": COLLECTION,
        "observedAt": now(),
        "session": session,
        "scope": SCOPE,
        "records": records,
        "coverage": coverage,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--max-committees", type=int, default=None, help="Bound committees scanned (bounded slice proof).")
    parser.add_argument("--max-notices", type=int, default=None, help="Bound notice editions fetched (bounded slice proof).")
    parser.add_argument("--staging-par14-directory", action="store_true",
                        help="Use the exact bilingual all-meetings directory and pinned ACVA/AGRI roster for isolated PAR-14 staging.")
    args = parser.parse_args()
    if args.output:
        slice_config = {"max_committees": args.max_committees, "max_notices": args.max_notices,
                        "staging_par14_directory": args.staging_par14_directory}
        packet = archive_inventory(
            args.output,
            None,
            lambda scope, read: collect_notices(scope, read, **slice_config),
            fetch,
        )
        print(json.dumps({"collection": COLLECTION, "coverage": packet["coverage"], "recordCount": len(packet["records"])}))
    else:
        packet = json.loads(args.verify_archive.read_bytes())
        slice_config = (packet.get("coverage") or {}).get("slice") or {}
        verifier = lambda scope, read: collect_notices(  # noqa: E731
            scope, read,
            max_committees=slice_config.get("maxCommittees"),
            max_notices=slice_config.get("maxNotices"),
            staging_par14_directory=slice_config.get("stagingPar14Directory", False),
        )
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, verifier, byte_limit)))


if __name__ == "__main__":
    main()
