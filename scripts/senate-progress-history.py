#!/usr/bin/env python3
"""Replay the Senate's listed Progress of Legislation sessions and compare LEGISinfo dates."""

import argparse
from collections import Counter
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import cls, tree
from lib.parliament_intake import archive_inventory, replay_inventory


COLLECTION = "senate-progress-history"
SENATE = "https://sencanada.ca"
LEGISINFO = "https://www.parl.ca/legisinfo/en/bills/json?parlsession="
ROUTES = {"en": "/en/in-the-chamber/progress/", "fr": "/fr/dans-la-chambre/progres/"}
INDEX_SESSION = "45-1"
SESSION = r"[0-9]{2}-[1-9][0-9]?"
BILL = re.compile(r"[CS]-[1-9][0-9]{0,3}(?:[A-Z])?")
DATE_TOKEN = r"([0-9]{2})/([0-9]{2})/([0-9]{2})"
READING_FIELDS = {
    "firstReading": "PassedSenateFirstReadingDateTime",
    "secondReading": "PassedSenateSecondReadingDateTime",
    "thirdReading": "PassedSenateThirdReadingDateTime",
    "royalAssent": "ReceivedRoyalAssentDateTime",
}
TITLES = {"en": "progress of legislation", "fr": "progrès de la législation"}
ABSENCE = {"en": "No documents available.", "fr": "Documents non disponibles."}
MONTHS = {
    "en": "january february march april may june july august september october november december".split(),
    "fr": "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split(),
}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *_):
        return None


def source_policy(url):
    if any(re.fullmatch(re.escape(SENATE + route) + SESSION, url) for route in ROUTES.values()):
        return ("text/html",), 6 * 1024**2
    if re.fullmatch(re.escape(LEGISINFO) + SESSION, url):
        return ("text/json", "application/json"), 20_000_000
    raise ValueError(f"Unexpected legislative progress source: {url}")


def fetch(url):
    media, bound = source_policy(url)
    req = Request(url, headers={"Accept": ", ".join(media), "User-Agent": "CivicSignal Senate progress intake/1.0"})
    with build_opener(NoRedirect()).open(req, timeout=30) as response:
        if response.status != 200 or response.geturl() != url or response.headers.get_content_type() not in media:
            raise ValueError(f"Unexpected publisher response: {url}")
        body = response.read(bound + 1)
    if not 0 < len(body) <= bound:
        raise ValueError(f"Publisher response exceeds bounds: {url}")
    return body


def source_tree(body, language):
    if not body.rstrip().lower().endswith(b"</html>"):
        raise ValueError("Incomplete Senate publication")
    root = tree(body.decode("utf-8-sig"))
    node = root.find(lambda item: item.tag == "html")
    if not node or node.attrs.get("lang", "").split("-", 1)[0] != language:
        raise ValueError("Senate publication language differs from its requested edition")
    return root


def session_choices(root, language):
    links = {}
    for item in root.findall(lambda node: node.tag == "li" and cls(node, "session-dropdown-session")):
        anchor = item.find(lambda node: node.tag == "a")
        if not anchor:
            continue
        match = re.fullmatch(re.escape(ROUTES[language]) + f"({SESSION})", anchor.attrs.get("href", ""))
        if not match:
            continue
        code = match[1]
        if anchor.attrs.get("data-hash-href") != "#?Session=" + code or code in links:
            raise ValueError("Ambiguous Senate session selector")
        years = [int(value) for value in re.findall(r"\b(?:19|20)\d{2}\b", anchor.text())]
        if not years:
            raise ValueError("Senate selector session lacks its publication range")
        links[code] = {"url": SENATE + anchor.attrs["href"], "rangeLabel": anchor.text(), "startYear": years[0]}
    if INDEX_SESSION not in links:
        raise ValueError("Senate session selector does not include the current session")
    return links


def cells(row):
    return [node for node in row.children if node.tag in {"td", "th"}]


def normalize_bill(value):
    return re.sub(r"\s*[-–‑]\s*", "-", value).upper()


def printed_date(match, start_year):
    short_year, month, day = map(int, match.groups())
    candidate = (start_year // 100) * 100 + short_year
    year = min((candidate - 100, candidate, candidate + 100), key=lambda value: abs(value - start_year))
    try:
        return date(year, month, day).isoformat()
    except ValueError:
        return None


def senate_readings(values, width, start_year):
    positions = (2, 3, 6, 7) if width == 8 else (2, 3, 7, 8)
    output = {}
    for key, position in zip(READING_FIELDS, positions, strict=True):
        value = values[position] if position < len(values) else None
        if value is None:
            output[key] = {"printed": None, "date": None}
            continue
        if key in {"firstReading", "secondReading"}:
            match = re.fullmatch(DATE_TOKEN + r"\s*\*?", value)
        elif key == "thirdReading":
            match = re.match(r"3(?:rd|e)\s*(?:reading|lecture)\s*" + DATE_TOKEN, value, re.I)
            if not match and width == 10:
                match = re.match(DATE_TOKEN + r"(?![0-9/])", value)
        else:
            match = re.match(DATE_TOKEN + r"(?![0-9/])", value)
        output[key] = {"printed": value, "date": printed_date(match, start_year) if match else None}
    return output


def edition_date(body, language):
    months = MONTHS[language]
    month_pattern = "|".join(months)
    started = False
    for node in body.walk():
        if node.tag == "tr":
            row = cells(node)
            if started and row and BILL.fullmatch(normalize_bill(row[0].text())):
                break
        if node.tag not in {"h1", "h2", "h3", "h4", "p", "b", "span", "font"}:
            continue
        printed = node.text().casefold()
        if printed == TITLES[language]:
            started = True
        if not started:
            continue
        if language == "en":
            match = re.fullmatch(rf"(?:[a-z]+,\s*)?({month_pattern})\s+(\d{{1,2}}),\s*((?:19|20)\d{{2}})", printed)
            if match:
                month, day, year = match.groups()
        else:
            match = re.fullmatch(rf"(?:le\s+)?(?:[a-z]+\s+)?(\d{{1,2}})(?:er)?\s+({month_pattern})\s+((?:19|20)\d{{2}})", printed)
            if match:
                day, month, year = match.groups()
        if match:
            return date(int(year), months.index(month) + 1, int(day)).isoformat()
    return None


def senate_edition(root, language, session, choice):
    title = root.find(lambda node: node.tag == "title")
    body = root.find(lambda node: node.tag == "body")
    # The modern template gives the page a Hansard h1 even though its document is legislative progress.
    if not title or not title.text().endswith(" - " + session) or not body or TITLES[language] not in body.text().casefold():
        raise ValueError(f"Senate page does not identify the requested progress publication: {session}/{language}")
    missing = body.find(lambda node: node.tag == "h3" and node.text() == ABSENCE[language])
    rows = [cells(node) for node in body.findall(lambda item: item.tag == "tr")]
    bill_rows = [row for row in rows if row and BILL.fullmatch(normalize_bill(row[0].text()))]
    if missing and not bill_rows:
        return {"status": "publisher-declared-no-edition", "sourceUrl": choice["url"], "bills": []}
    headers = {"en": {"title", "committee"}, "fr": {"titre", "comité"}}[language]
    widths = {len(row) for row in rows if len(row) in (8, 10)
              and {node.text().casefold() for node in row}.issuperset(headers)}
    if not bill_rows or len(widths) != 1 or missing:
        raise ValueError(f"No unambiguous Senate bill table layout: {session}/{language}")
    width, = widths
    bills = []
    seen = set()
    for ordinal, row in enumerate(bill_rows, 1):
        code = normalize_bill(row[0].text())
        if code in seen or len(row) < 2:
            raise ValueError(f"Ambiguous Senate bill row: {session}/{language}/{code}")
        seen.add(code)
        values = []
        for cell in row:
            span = int(cell.attrs.get("colspan", "1"))
            if not 1 <= span <= width:
                raise ValueError(f"Invalid Senate bill table span: {session}/{language}/{code}")
            values.extend([cell.text()] if span == 1 else [None] * span)
        bills.append({"billNumber": code, "title": row[1].text(), "rowOrdinal": ordinal,
                      "recordUrl": choice["url"], "printedCells": [node.text() for node in row],
                      "columnSpans": [int(node.attrs.get("colspan", "1")) for node in row],
                      "stageReadings": senate_readings(values, width, choice["startYear"])})
    return {"status": "archived", "sourceUrl": choice["url"], "tableColumns": width,
            "publisherEditionDate": edition_date(body, language), "bills": bills}


def legisinfo_registry(raw, session):
    registry = {}
    rows = json.loads(raw)
    if not isinstance(rows, list) or not rows:
        raise ValueError(f"Empty LEGISinfo session export: {session}")
    for row in rows:
        code = row["NumberCode"]
        if (f"{row['ParliamentNumber']}-{row['SessionNumber']}" != session or not BILL.fullmatch(code)
                or type(row["Id"]) is not int or row["Id"] < 1 or code in registry):
            raise ValueError(f"Invalid or repeated LEGISinfo bill: {session}/{code}")
        readings = {}
        timestamps = {}
        for kind, field in READING_FIELDS.items():
            value = row[field]
            timestamps[kind] = value
            if not value:
                readings[kind] = None
                continue
            timestamp = datetime.fromisoformat(value)
            if timestamp.utcoffset() is None:
                raise ValueError(f"Unqualified LEGISinfo timestamp: {session}/{code}/{kind}")
            readings[kind] = timestamp.astimezone(timezone.utc).date().isoformat()
        registry[code] = {"legisInfoId": row["Id"], "stageDates": readings, "stageTimestamps": timestamps}
    return registry


def compare(edition, registry):
    counts = Counter()
    unmatched = []
    differences = []
    cutoff = edition.get("publisherEditionDate")
    for bill in edition["bills"]:
        code = bill["billNumber"]
        record = registry.get(code)
        if not record:
            unmatched.append(code)
            continue
        bill["legisInfoId"] = record["legisInfoId"]
        for kind, value in bill["stageReadings"].items():
            senate, legis = value["date"], record["stageDates"][kind]
            if senate == legis:
                counts["match" if senate else "neither-source-date"] += 1
                continue
            if senate and legis:
                disposition = "different-date"
            elif senate:
                disposition = "senate-only-date"
            elif cutoff and legis > cutoff:
                disposition = "legisinfo-later-than-edition"
            else:
                disposition = "legisinfo-only-date"
            counts[disposition] += 1
            differences.append({"billNumber": code, "stage": kind, "senate": senate,
                                "legisinfo": legis, "disposition": disposition})
    return {"matchedBillIdentities": len(edition["bills"]) - len(unmatched),
            "unmatchedSenateBills": unmatched, "stageCounts": dict(counts), "stageDifferences": differences}


def collect(_, acquire):
    indexes = {}
    choices = {}
    for lang, route in ROUTES.items():
        raw = acquire(SENATE + route + INDEX_SESSION)
        indexes[lang] = source_tree(raw, lang)
        choices[lang] = session_choices(indexes[lang], lang)
    if choices["en"].keys() != choices["fr"].keys():
        raise ValueError("The publisher's bilingual session selectors do not list the same sessions")
    editions = {}
    historical_only = 0
    for session in sorted(choices["en"], key=lambda key: tuple(map(int, key.split("-")))):
        registry_url = LEGISINFO + session
        registry = legisinfo_registry(acquire(registry_url), session)
        entries = {}
        for lang in ROUTES:
            choice = choices[lang][session]
            root = indexes[lang] if session == INDEX_SESSION else source_tree(acquire(choice["url"]), lang)
            edition = senate_edition(root, lang, session, choice)
            if edition["status"] != "archived":
                historical_only += 1
            entries[lang] = {**edition, "selectorRange": choice["rangeLabel"], "comparison": compare(edition, registry)}
        only = {lang: sorted({r["billNumber"] for r in entries[lang]["bills"]} -
                             {r["billNumber"] for r in entries[other]["bills"]})
                for lang, other in (("en", "fr"), ("fr", "en"))}
        editions[session] = {"legisInfoSourceUrl": registry_url, "legisInfoBills": len(registry),
                             "legisInfoBillRecords": registry, "senateOnlyByLanguage": only, "senate": entries}
    return {"collection": COLLECTION, "schemaVersion": 1,
            "observedAt": datetime.now(timezone.utc).isoformat(),
            "coverage": {"complete": True, "listedSessions": len(editions), "listedSenateSlots": 2 * len(editions),
                            "archivedSenateEditions": 2 * len(editions) - historical_only,
                         "publisherDeclaredNoEdition": historical_only},
            "legisInfoStageDateConvention": "UTC calendar dates with original timezone-qualified timestamps retained",
            "sessions": editions}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--output", type=Path)
    modes.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        if args.output:
            archive_inventory(args.output, None, collect, fetch, retain_complete=True)
        result = replay_inventory(args.output or args.verify_archive, COLLECTION, collect, lambda url: source_policy(url)[1])
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
