#!/usr/bin/env python3
"""Acquire the bilingual LEGISinfo bills catalogue for a Parliament session.

Source of truth: Parliament of Canada LEGISinfo's official language-specific
JSON exports, cross-checked against the session result count on each catalogue
page. Record URLs point back to each language's official bill detail page.
"""
import argparse
from datetime import datetime, timezone
from functools import partial
import gzip
from hashlib import sha256
from html.parser import HTMLParser
import importlib.util
import io
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


from lib.http_retry import retry_http
from lib.parliament_intake import archive_inventory, replay_inventory, save_atomic
from lib.parliament_pdf import pdf_text, text_receipt


BASE = "https://www.parl.ca/legisinfo"
SESSION = re.compile(r"[1-9][0-9]*-[1-9][0-9]*")
BILL_NUMBER = re.compile(r"([cs])-([1-9][0-9]*)([a-z]?)", re.I)
BILL_ROUTE = re.compile(
    r"/legisinfo/(en/bill|fr/projet-de-loi)/([1-9][0-9]*-[1-9][0-9]*)/([cs]-[1-9][0-9]*[a-z]?)", re.I)
MAX_SOURCE_BYTES = 16 * 1024 * 1024
MAX_BILLS = 8
COMPOSED_COLLECTION = "parliament-bills"
BILL_PDF = "https://www.parl.ca/Content/Bills/{sitting}/Government/{number}/{number}_{version}/{number}_{version}.PDF"
# The composed slice is bounded to the current session and the traced bill; the
# C-5 module keeps the publisher edition identities for that trace.
TRACED_BILLS = {("45-1", "c-5")}
LANGUAGES = {
    "en": {"path": "en/bills", "detail": "en/bill"},
    "fr": {"path": "fr/projets-de-loi", "detail": "fr/projet-de-loi"},
}
FIELD_SUFFIX = {"en": "En", "fr": "Fr"}
RESULTS = re.compile(
    r"(?:Results|Résultats)\s*([\d,]+)\s*[-–]\s*([\d,]+)\s*(?:of|sur|de)\s*([\d,]+)",
    re.IGNORECASE,
)
FIRST_READING_FIELDS = (
    "PassedHouseFirstReadingDateTime",
    "PassedSenateFirstReadingDateTime",
)


def fetch(url):
    """Fetch one bounded official LEGISinfo resource through the shared retry policy."""
    def read():
        request = Request(url, headers={"User-Agent": "CivicSignal Parliament bills intake/1.0"})
        with urlopen(request, timeout=45) as response:
            if response.status != 200:
                raise ValueError(f"HTTP {response.status} from {url}")
            if urlsplit(response.geturl()) != urlsplit(url):
                raise ValueError(f"LEGISinfo redirected away from the requested session: {url}")
            data = response.read(MAX_SOURCE_BYTES + 1)
            if not 0 < len(data) <= MAX_SOURCE_BYTES:
                raise ValueError(f"Invalid LEGISinfo response size: {url}")
            return data

    return retry_http(url, read)


def _count(value):
    return int(value.replace(",", ""))


class SessionSelector(HTMLParser):
    def __init__(self):
        super().__init__()
        self.selected = []
        self.sessions = []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "input" and attributes.get("name") == "parlsession":
            self.selected.append(attributes.get("value"))
        if tag == "a" and attributes.get("data-input") == "parlsession":
            option = attributes.get("data-value", "")
            if SESSION.fullmatch(option):
                self.sessions.append(option)


def session_selector(html):
    parser = SessionSelector()
    parser.feed(html)
    parser.close()
    return parser.selected, parser.sessions


def session_url(session, language, *, export=False):
    if not SESSION.fullmatch(session):
        raise ValueError(f"Invalid session identifier: {session!r}")
    path = LANGUAGES[language]["path"] + ("/json" if export else "")
    return f"{BASE}/{path}?parlsession={session}"


def page_total(session, language, fetcher=None):
    page_url = session_url(session, language)
    html = (fetcher or fetch)(page_url).decode("utf-8-sig", errors="replace")
    selected, sessions = session_selector(html)
    if selected != [session] or session not in sessions:
        raise ValueError(f"Official catalogue page has a different selected session: {page_url}")
    ranges = {tuple(map(_count, values)) for values in RESULTS.findall(html)}
    if len(ranges) != 1:
        raise ValueError(f"Could not read the official result total from {page_url}")
    (first, last, total), = ranges
    if first != 1 or last < first or total < last:
        raise ValueError(f"Invalid or incomplete official result range in {page_url}: {first}-{last} of {total}")
    return total


def validate_inventory_rows(session, language, data, source_url="official export"):
    if not isinstance(data, list) or not data:
        raise ValueError(f"Official export is empty or not a JSON array: {source_url}")

    expected_parliament, expected_session = map(int, session.split("-"))
    seen = set()
    bill_ids = set()
    for item in data:
        if not isinstance(item, dict):
            raise ValueError(f"Non-object row in official export {source_url}")
        if (item.get("ParliamentNumber"), item.get("SessionNumber")) != (expected_parliament, expected_session):
            raise ValueError(f"Unexpected session row in official export {source_url}")
        if type(item.get("Id")) is not int or item["Id"] <= 0:
            raise ValueError(f"Invalid official bill ID in {source_url}")
        number = item.get("NumberCode")
        if not isinstance(number, str) or not BILL_NUMBER.fullmatch(number):
            raise ValueError(f"Invalid bill number in official export {source_url}: {number!r}")
        key = number.lower()
        if key in seen:
            raise ValueError(f"Duplicate bill number in official export {source_url}: {number}")
        if item["Id"] in bill_ids:
            raise ValueError(f"Duplicate official bill ID in {source_url}")
        bill_ids.add(item["Id"])
        seen.add(key)
        for field in (f"LongTitle{FIELD_SUFFIX[language]}", f"StatusName{FIELD_SUFFIX[language]}"):
            if not isinstance(item.get(field), str) or not item[field].strip():
                raise ValueError(f"Missing {field} for {number} in {source_url}")
    return data


def source_inventory(session, language, fetcher=None):
    export_url = session_url(session, language, export=True)
    try:
        data = json.loads((fetcher or fetch)(export_url).decode("utf-8-sig"))
    except (UnicodeError, json.JSONDecodeError) as exc:
        raise ValueError(f"Invalid JSON from official export {export_url}: {exc}") from exc
    return validate_inventory_rows(session, language, data, export_url)


def first_reading_date(item):
    """Return the UTC calendar date of the official first-reading timestamp."""
    values = []
    for field in FIRST_READING_FIELDS:
        value = item.get(field)
        if isinstance(value, str) and re.match(r"^\d{4}-\d{2}-\d{2}T", value):
            timestamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
            if timestamp.tzinfo is None:
                timestamp = timestamp.replace(tzinfo=timezone.utc)
            values.append(timestamp.astimezone(timezone.utc).date().isoformat())
    return min(values) if values else None


def bill_order(value):
    chamber, number, suffix = BILL_NUMBER.fullmatch(value).groups()
    return chamber, int(number), suffix


def build_records(session, inventories):
    by_language = {}
    for language, inventory in inventories.items():
        by_language[language] = {item["NumberCode"].lower(): item for item in inventory}
    if not by_language["en"] or set(by_language["en"]) != set(by_language["fr"]):
        raise ValueError("English and French LEGISinfo exports have different bill inventories")

    records = []
    for language in ("en", "fr"):
        detail_path = LANGUAGES[language]["detail"]
        for key in sorted(by_language[language], key=bill_order):
            item = by_language[language][key]
            title = item[f"LongTitle{FIELD_SUFFIX[language]}"].strip()
            summary = item[f"StatusName{FIELD_SUFFIX[language]}"].strip() or title
            fact_fields = ("Id", "StatusNameEn", "StatusNameFr", "LongTitleEn", "LongTitleFr", *FIRST_READING_FIELDS)
            if any(item.get(field) != by_language["en"][key].get(field) for field in fact_fields):
                raise ValueError(f"Conflicting bilingual bill metadata for {key}")
            records.append({
                "key": key,
                "language": language,
                "title": title,
                "summary": summary,
                "details": {"kind": "bill", "legisInfoId": item["Id"], "status": summary},
                "date": first_reading_date(item),
                "url": f"{BASE}/{detail_path}/{session}/{key}",
            })
    identities = [(row["key"], row["language"]) for row in records]
    if len(identities) != len(set(identities)):
        raise ValueError("Duplicate bill/language record in constructed catalogue")
    return records


def acquire(session, fetcher=None):
    if not SESSION.fullmatch(session):
        raise ValueError(f"Invalid session identifier: {session!r}")
    inventories = {language: source_inventory(session, language, fetcher) for language in LANGUAGES}
    totals = {language: page_total(session, language, fetcher) for language in LANGUAGES}
    lengths = {language: len(inventory) for language, inventory in inventories.items()}
    if totals != lengths:
        raise ValueError(f"Catalogue page totals do not match complete JSON exports: pages={totals}, exports={lengths}")
    records = build_records(session, inventories)
    if len(records) != 2 * totals["en"]:
        raise ValueError("Bilingual catalogue is incomplete")
    return {
        "session": session,
        "collection": "bills",
        "observedAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "records": records,
    }


def acquire_compressed(session, read):
    def unpack(url):
        with gzip.GzipFile(fileobj=io.BytesIO(read(url))) as stream:
            content = stream.read(MAX_SOURCE_BYTES + 1)
        if not 0 < len(content) <= MAX_SOURCE_BYTES:
            raise ValueError(f"Invalid archived LEGISinfo response size: {url}")
        return content

    packet = acquire(session, unpack)
    packet["sourceCompression"] = "gzip"
    packet["coverage"] = {"billsByLanguage": {
        language: sum(row["language"] == language for row in packet["records"]) for language in LANGUAGES}}
    return packet


def bill_identity(session, number, *, legisinfo_id=None):
    """Return the stable identity shared by every source that cites one bill.

    The key is session-scoped because LEGISinfo reuses bill numbers across
    sessions and a number alone cannot join a House record to its Senate
    counterpart. The chamber is the bill's origin chamber; the same key covers
    both chambers' proceedings and both language routes.
    """
    if not isinstance(session, str) or not SESSION.fullmatch(session):
        raise ValueError(f"Invalid session identifier: {session!r}")
    match = BILL_NUMBER.fullmatch(number) if isinstance(number, str) else None
    if not match:
        raise ValueError(f"Invalid bill number: {number!r}")
    letter, digits, suffix = match.groups()
    canonical = f"{letter.upper()}-{digits}{suffix.upper()}"
    key = f"{session}/{canonical.lower()}"
    if legisinfo_id is not None and (type(legisinfo_id) is not int or legisinfo_id < 1):
        raise ValueError(f"Invalid LEGISinfo identity for {key}: {legisinfo_id!r}")
    return {
        "key": key,
        "session": session,
        "billNumber": canonical,
        "chamber": "house" if letter.upper() == "C" else "senate",
        "legisInfoId": legisinfo_id,
        "urls": {language: f"{BASE}/{details['detail']}/{session}/{canonical.lower()}"
                 for language, details in LANGUAGES.items()},
        "amendmentPrefix": f"{session}/{canonical}",
    }


def bill_identity_from_url(url):
    """Read the stable identity from an official LEGISinfo bill URL."""
    part = urlsplit(url)
    if part.scheme != "https" or part.netloc != "www.parl.ca" or part.query or part.fragment:
        raise ValueError(f"Invalid LEGISinfo bill URL: {url}")
    match = BILL_ROUTE.fullmatch(part.path)
    if not match:
        raise ValueError(f"Invalid LEGISinfo bill URL: {url}")
    return bill_identity(match[2], match[3])


def record_identity(record_id):
    """Return the stable bill identity carried by a stage-specific record id."""
    match = re.fullmatch(r"([1-9][0-9]*-[1-9][0-9]*)/([cs]-[1-9][0-9]*[a-z]?)/(.+)", record_id, re.I)
    if not match:
        raise ValueError(f"Invalid stage record identity: {record_id!r}")
    identity = bill_identity(match[1], match[2])
    if not record_id.startswith(identity["amendmentPrefix"] + "/"):
        raise ValueError(f"Stage record does not carry its canonical bill prefix: {record_id!r}")
    return {**identity, "stage": match[3].split("/")[0]}


def identity_index(session, rows):
    """Index bilingual catalogue rows by stable key and report any collision."""
    by_key, languages, owners, collisions = {}, {}, {}, []
    for row in rows:
        identity = bill_identity(session, row["key"], legisinfo_id=row["details"]["legisInfoId"])
        if row.get("language") not in LANGUAGES:
            raise ValueError(f"Invalid catalogue language for {identity['key']}: {row.get('language')!r}")
        key = identity["key"]
        established = by_key.setdefault(key, identity)
        languages.setdefault(key, [])
        if established["legisInfoId"] != identity["legisInfoId"]:
            collisions.append({"kind": "multiple-legisinfo-ids", "key": key,
                               "legisInfoIds": sorted({established["legisInfoId"], identity["legisInfoId"]})})
        if row["language"] in languages[key]:
            collisions.append({"kind": "duplicate-language", "key": key, "language": row["language"]})
        languages[key].append(row["language"])
        if owners.setdefault(identity["legisInfoId"], key) != key:
            collisions.append({"kind": "duplicate-legisinfo-id", "key": key,
                               "otherKey": owners[identity["legisInfoId"]], "legisInfoId": identity["legisInfoId"]})
    for key, identity in by_key.items():
        identity["languages"] = sorted(languages[key])
    return {"byKey": by_key, "collisions": collisions}


def identity_coverage(index):
    bills = index["byKey"]
    return {
        "bills": len(bills),
        "legisInfoIds": len({row["legisInfoId"] for row in bills.values()}),
        "byChamber": {chamber: sum(row["chamber"] == chamber for row in bills.values())
                      for chamber in ("house", "senate")},
        "collisions": len(index["collisions"]),
    }


def verify_decision_links(session, links, index=None):
    """Check archived bill-to-division relationships against the identity index."""
    ids = {key: row["legisInfoId"] for key, row in (index or {}).get("byKey", {}).items()}
    keys = {}
    for chamber in ("house", "senate"):
        keys[chamber] = set()
        for row in links.get(chamber, ()):
            identity = bill_identity_from_url(row["billUrl"])
            expected = f"{session}/{row['bill'].lower()}"
            if identity["key"] != expected:
                raise ValueError(f"Decision-link bill URL does not identify {expected}: {row['billUrl']}")
            if ids.get(expected) not in (None, row["legisInfoId"]):
                raise ValueError(f"Decision-link bill ID differs from the catalogue: {expected}")
            keys[chamber].add(expected)
    return {"houseDistinctBills": len(keys["house"]), "senateDistinctBills": len(keys["senate"]),
            "billsWithDecisionsInBothChambers": sorted(keys["house"] & keys["senate"])}


def amendment_identity(records):
    """Group the traced stage records under the one stable bill key."""
    grouped = {}
    for record in records:
        identity = record_identity(record["id"])
        grouped.setdefault(identity["key"], set()).add(identity["stage"])
    return [{"key": key, "stages": sorted(stages)} for key, stages in sorted(grouped.items())]


def bill_pdf_url(session, number):
    """Return the bounded first-reading original PDF URL for an explicit bill."""
    identity = bill_identity(session, number)
    return BILL_PDF.format(sitting=session.replace("-", ""), number=identity["billNumber"], version=1)


def extract_bill_original(session, number, body):
    """Read the retained first-reading original and prove both language editions."""
    identity = bill_identity(session, number)
    text = pdf_text(body)
    compact = "".join(text.split()).casefold()
    markers = {
        "en": f"bill{identity['billNumber'].lower()}" in compact and "firstreading" in compact,
        "fr": f"projetdeloi{identity['billNumber'].lower()}" in compact and "premièrelecture" in compact,
    }
    if not all(markers.values()):
        raise ValueError(f"The archived {identity['billNumber']} original does not present the "
                         "first-reading text in both languages")
    return {"kind": "bill-original", "bill": identity["key"], "publication": "first-reading",
            "url": bill_pdf_url(session, number), "sha256": sha256(body).hexdigest(),
            "bytes": len(body), **text_receipt(text), "markers": markers}


def extract_amendment_package(body, session, number, notices_per_language):
    """Read the retained amendment package and confirm its numbered motions."""
    identity = bill_identity(session, number)
    text = pdf_text(body)
    compact = "".join(text.split()).casefold()
    if identity["billNumber"].lower() not in compact or "motionno." not in compact:
        raise ValueError(f"The archived amendment package does not present {identity['billNumber']} motions")
    return {"kind": "amendment-package", "bill": identity["key"], "publication": "house-notices-20",
            "url": c5_module().NOTICE, "sha256": sha256(body).hexdigest(), "bytes": len(body),
            **text_receipt(text), "noticesPerLanguage": notices_per_language}


_C5_MODULE = None


def c5_module():
    """Load the existing C-5 collector so its parsing is reused, not copied."""
    global _C5_MODULE
    if _C5_MODULE is None:
        path = Path(__file__).with_name("c5-amendments.py")
        spec = importlib.util.spec_from_file_location("c5_amendments", path)
        if spec is None or spec.loader is None:
            raise RuntimeError(f"Could not load the C-5 amendment collector: {path}")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        _C5_MODULE = module
    return _C5_MODULE


def composed_byte_limit(url):
    try:
        return c5_module().byte_limit(url)
    except ValueError:
        return MAX_SOURCE_BYTES


def compose(session, fetch, *, bills):
    """Compose the session catalogue, a traced bill's amendments and its PDF originals."""
    if not SESSION.fullmatch(session):
        raise ValueError(f"Invalid session identifier: {session!r}")
    numbers = [bill.upper() for bill in bills]
    if not numbers or len(numbers) > MAX_BILLS or len(set(numbers)) != len(numbers):
        raise ValueError("Provide one to eight distinct explicit bills for the composed slice")
    if any((session, number.lower()) not in TRACED_BILLS for number in numbers):
        raise ValueError(f"The amendment trace supports only 45-1/C-5, not {session}: {numbers}")
    trace = c5_module()

    cache = {}

    def retained(url):
        if url not in cache:
            cache[url] = fetch(url)
        return cache[url]

    catalogue = acquire(session, retained)
    records = catalogue["records"]
    amendment = trace.collect("publisher", retained)
    amendment.pop("observedAt")
    amendment_records = amendment.pop("records")
    number = numbers[0]
    pdfs = [
        extract_bill_original(session, number, retained(bill_pdf_url(session, number))),
        extract_amendment_package(retained(trace.NOTICE), session, number,
                                  amendment["coverage"]["houseNoticesPerLanguage"]),
    ]
    identity = identity_index(session, records)
    if identity["collisions"]:
        raise ValueError(f"Cross-bill identity collisions: {identity['collisions'][:3]}")
    by_language = {language: sum(row["language"] == language for row in records) for language in LANGUAGES}
    stages = {}
    for row in amendment_records:
        stages[row["stage"]] = stages.get(row["stage"], 0) + 1
    return {
        "schemaVersion": 1,
        "session": session,
        "collection": COMPOSED_COLLECTION,
        "observedAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "records": records + amendment_records,
        "bills": {"coverage": {"billsByLanguage": by_language}},
        "amendments": amendment,
        "identity": {**identity_coverage(identity), "keys": sorted(identity["byKey"]),
                     "counterparts": amendment_identity(amendment_records)},
        "pdfOriginals": pdfs,
        "coverage": {"complete": True,
                     "scope": f"{session} LEGISinfo catalogue and the {bill_identity(session, number)['key']} amendment trace",
                     "billsByLanguage": by_language,
                     "amendmentRecords": len(amendment_records),
                     "amendmentStages": dict(sorted(stages.items())),
                     "pdfOriginals": len(pdfs)},
    }


def verify_archive(output):
    manifest = json.loads(output.read_bytes())
    if manifest.get("collection") == COMPOSED_COLLECTION:
        session = manifest["session"]
        bills = [manifest["amendments"]["bill"]]
        return replay_inventory(output, COMPOSED_COLLECTION,
                                lambda _, read: compose(session, read, bills=bills), composed_byte_limit)
    if manifest.get("sourceCompression") != "gzip":
        raise ValueError("Select a compressed LEGISinfo catalogue archive")
    return replay_inventory(output, "bills", lambda _, read: acquire_compressed(manifest["session"], read),
                            lambda _: MAX_SOURCE_BYTES + 128 * 1024)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session", help="Parliament session identifier, for example 45-1")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path, help="Output JSON path")
    mode.add_argument("--verify-archive", type=Path, help="Replay a catalogue or composed archive without network access")
    parser.add_argument("--gzip-sources", action="store_true", help="Compress the retained publisher sources")
    parser.add_argument("--compose", action="append", type=str.upper, metavar="BILL",
                        help="Compose the session catalogue with a traced bill's amendments and PDF originals")
    args = parser.parse_args()
    if args.verify_archive:
        print(json.dumps(verify_archive(args.verify_archive)))
        return
    if not args.session:
        parser.error("--session is required with --output")
    if args.compose:
        if args.gzip_sources:
            parser.error("--gzip-sources is not supported with --compose")
        payload = archive_inventory(args.output, args.session, partial(compose, bills=args.compose), fetch)
        print(f"Wrote {len(payload['records'])} records ({payload['coverage']['scope']}) to {args.output}")
        return
    if args.gzip_sources:
        payload = archive_inventory(args.output, args.session, acquire_compressed, lambda url: gzip.compress(fetch(url), mtime=0))
    else:
        payload = archive_inventory(args.output, args.session, acquire, fetch)
    counts = {language: sum(row["language"] == language for row in payload["records"]) for language in LANGUAGES}
    print(f"Wrote {len(payload['records'])} records for {args.session} to {args.output} ({counts})")


if __name__ == "__main__":
    main()
