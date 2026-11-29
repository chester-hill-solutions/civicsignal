#!/usr/bin/env python3
"""Acquire the bilingual LEGISinfo bills catalogue for a Parliament session.

Source of truth: Parliament of Canada LEGISinfo's official language-specific
JSON exports, cross-checked against the session result count on each catalogue
page. Record URLs point back to each language's official bill detail page.
"""
import argparse
from datetime import datetime, timezone
import gzip
from html.parser import HTMLParser
import io
import json
from pathlib import Path
import re
import time
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


from lib.parliament_intake import archive_inventory, replay_inventory, save_atomic


BASE = "https://www.parl.ca/legisinfo"
SESSION = re.compile(r"[1-9][0-9]*-[1-9][0-9]*")
BILL_NUMBER = re.compile(r"([cs])-([1-9][0-9]*)([a-z]?)", re.I)
MAX_SOURCE_BYTES = 16 * 1024 * 1024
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
    """Fetch an official LEGISinfo resource with bounded retries."""
    last_error = None
    for attempt in range(4):
        try:
            request = Request(url, headers={"User-Agent": "CivicSignal Parliament bills intake/1.0"})
            with urlopen(request, timeout=45) as response:
                if response.status != 200:
                    raise RuntimeError(f"HTTP {response.status} from {url}")
                if urlsplit(response.geturl()) != urlsplit(url):
                    raise ValueError(f"LEGISinfo redirected away from the requested session: {url}")
                data = response.read(MAX_SOURCE_BYTES + 1)
                if not 0 < len(data) <= MAX_SOURCE_BYTES:
                    raise ValueError(f"Invalid LEGISinfo response size: {url}")
                return data
        except (OSError, URLError, RuntimeError) as exc:
            last_error = exc
            if attempt < 3:
                time.sleep(attempt + 1)
    raise RuntimeError(f"Official source fetch failed after retries: {url}: {last_error}")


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


def verify_archive(output):
    manifest = json.loads(output.read_bytes())
    if manifest.get("sourceCompression") != "gzip":
        raise ValueError("Select a compressed LEGISinfo catalogue archive")
    return replay_inventory(output, "bills", lambda _, read: acquire_compressed(manifest["session"], read),
                            lambda _: MAX_SOURCE_BYTES + 128 * 1024)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session", help="Parliament session identifier, for example 45-1")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path, help="Output JSON path")
    mode.add_argument("--verify-archive", type=Path, help="Replay a compressed catalogue archive without network access")
    parser.add_argument("--gzip-sources", action="store_true", help="Compress the retained publisher sources")
    args = parser.parse_args()
    if args.verify_archive:
        print(json.dumps(verify_archive(args.verify_archive)))
        return
    if not args.session:
        parser.error("--session is required with --output")
    if args.gzip_sources:
        payload = archive_inventory(args.output, args.session, acquire_compressed, lambda url: gzip.compress(fetch(url), mtime=0))
    else:
        payload = archive_inventory(args.output, args.session, acquire, fetch)
    counts = {language: sum(row["language"] == language for row in payload["records"]) for language in LANGUAGES}
    print(f"Wrote {len(payload['records'])} records for {args.session} to {args.output} ({counts})")


if __name__ == "__main__":
    main()
