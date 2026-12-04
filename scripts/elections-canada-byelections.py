#!/usr/bin/env python3
"""Verify the bilingual validated by-election results after the 45th general election."""

import argparse
from collections import Counter, defaultdict
import csv
from datetime import datetime, timezone
from io import StringIO
import json
from pathlib import Path
import re
from urllib.parse import parse_qs, urljoin, urlsplit
from urllib.request import Request, urlopen

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "elections-canada-byelections"
DETAILED_COLLECTION = "elections-canada-byelections-detailed"
ORIGIN = "https://www.elections.ca"
ROOT = ORIGIN + "/content.aspx"
LANG = {"en": "e", "fr": "f"}
DISTRICT_TABLE = ORIGIN + "/res/rep/off/ovrGE45/62/data_donnees/table_tableau11.csv"
EVENTS = {
    "2025-08-18": ("pas/2025/48002", {"en": "August 18", "fr": "18 août"}, 1),
    "2026-04-13": ("pas/2026/apr13", {"en": "April 13", "fr": "13 avril"}, 3),
    "2026-08-31": ("pas/2026/aug31", {"en": "August 31", "fr": "31 août"}, 3),
}
DETAILED_EDITIONS = {"2025-08-18": "63", "2026-04-13": "64"}
POLL_FORMATS = {"wide": "pollbypoll_bureauparbureau", "long": "pollresults_resultatsbureau",
                "registrations": "polldayregistrations_enregistjourduscrutin"}
SUMMARY_NUMBERS = (1, 3, 5, 12, 13)
HEADERS = {"en": ["Party", "Candidate", "Votes", "Percent of Votes"],
           "fr": ["Parti", "Candidat", "Votes", "Pourcentage des votes"]}
TOTAL_LABELS = {"en": ["Total number of valid votes:", "Rejected ballots:", "Total number of votes:"],
                "fr": ["Nombre total de votes valides :", "Bulletins rejetés :", "Nombre total de votes :"]}


def page_url(directory, language, document="index"):
    return f"{ROOT}?dir={directory}&document={document}&lang={LANG[language]}&section=ele"


SOURCES = {DISTRICT_TABLE, *(page_url("pas", lang, "byel") for lang in LANG),
           *(page_url(path + suffix, lang) for path, _, _ in EVENTS.values()
             for suffix in ("", "/enr") for lang in LANG)}


def byte_limit(url):
    if url in SOURCES or re.fullmatch(re.escape(ORIGIN) + r"/res/rep/off/ovr_202[56]/csv_[ef]\.html", url):
        return 2_000_000
    if any(url.startswith(raw_directory(date) + edition + "/data_donnees/")
           and re.fullmatch(r"[a-z_0-9]+\.csv", url.rsplit("/", 1)[-1]) for date, edition in DETAILED_EDITIONS.items()):
        return 12_000_000
    raise ValueError(f"Unexpected Elections Canada by-election source: {url}")


def fetch(url):
    maximum = byte_limit(url)
    request = Request(url, headers={"User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
    with urlopen(request, timeout=40) as response:
        body = response.read(maximum + 1)
        if response.status != 200 or response.geturl() != url or not 0 < len(body) <= maximum:
            raise ValueError(f"Invalid Elections Canada by-election response: {url}")
    return body


def main_section(body, lang):
    page = tree(body.decode("iso-8859-1"))
    html = page.find(lambda node: node.tag == "html")
    main = page.find(lambda node: node.attrs.get("id") == "content-main")
    if html is None or html.attrs.get("lang") != lang or main is None:
        raise ValueError(f"Invalid {lang} election page")
    return main


def name_key(text):
    text = re.sub(r"\s+\([^()]+\)$", "", text)
    return re.sub(r"[-–—]+", "-", text).casefold()


def district_names(body):
    reader = csv.reader(StringIO(body.decode("utf-8-sig")), strict=True)
    header = next(reader, [])
    if len(header) != 13 or not header[2].startswith("Electoral District Number/"):
        raise ValueError("Unrecognized electoral district table")
    names = {lang: {} for lang in LANG}
    district_numbers = set()
    for row in reader:
        english, _, french = row[1].partition("/")
        number = row[2]
        if not re.fullmatch(r"\d{5}", number) or number in district_numbers:
            raise ValueError("Invalid or duplicate district number")
        district_numbers.add(number)
        for lang, name in zip(LANG, (english, french or english)):
            key = name_key(name)
            if key in names[lang]:
                raise ValueError(f"Ambiguous electoral district: {name}")
            names[lang][key] = number
    return names


def directories(root, body, lang):
    main = main_section(body, lang)
    year, day = None, None
    found = set()
    for node in main.children:
        if node.tag == "h3":
            year = node.text()
        if node.tag == "h4":
            day = node.text()
        if node.tag == "ul":
            links = {parse_qs(urlsplit(urljoin(root, a.attrs["href"])).query).get("dir", [""])[0]
                     for a in node.findall(lambda a: a.tag == "a" and a.attrs.get("href"))}
            found.update(date for date, (path, labels, _) in EVENTS.items()
                         if path in links and date.startswith(year or "?") and day == labels[lang])
    if found != set(EVENTS):
        raise ValueError(f"The by-election directory does not corroborate the declared {lang} event dates")


def count(value):
    return int(re.sub(r"[,\s]", "", value))


def tables(body, lang, names, expected):
    main = main_section(body, lang)
    previous_heading = None
    results = {}
    for node in main.children:
        if node.tag == "h2":
            previous_heading = node
        if node.tag != "table" or "tblResults" not in node.attrs.get("class", "").split():
            continue
        caption = node.find(lambda cell: cell.tag == "caption")
        prefix = {"en": "Voting Results for the electoral district of ",
                  "fr": "Résultats du vote pour la circonscription de "}[lang]
        title = caption.text().removeprefix(prefix) if caption and caption.text().startswith(prefix) else ""
        number = names.get(name_key(title))
        if number is None or number in results:
            raise ValueError(f"Missing or duplicate official district for {lang} result: {title}")
        rows = [[cell.text() for cell in row.children if cell.tag in {"td", "th"}]
                for row in node.findall(lambda row: row.tag == "tr")]
        rows = [row for row in rows if row]
        if len(rows) < 5 or rows[0] != HEADERS[lang] or any(len(v) != 4 for v in rows):
            raise ValueError(f"Invalid {lang} candidate table: {title}")
        if [row[0] for row in rows[-3:]] != TOTAL_LABELS[lang]:
            raise ValueError(f"Invalid {lang} ballot totals: {title}")
        valid, rejected, ballots = [count(row[2]) for row in rows[-3:]]
        candidates = {row[1]: {"party": row[0], "votes": count(row[2]),
                               "displayedPercentage": row[3]} for row in rows[1:-3]}
        if ("" in candidates or len(candidates) != len(rows) - 4
                or sum(x["votes"] for x in candidates.values()) != valid or valid + rejected != ballots):
            raise ValueError(f"Candidate totals do not reconcile for {lang} result: {title}")
        anchor = previous_heading.attrs.get("id") if previous_heading else None
        results[number] = {"publishedDistrictName": title, "publisherHeadingAnchor": anchor,
                           "anchorDisagreesWithDistrictNumber": anchor is not None and anchor != number,
                           "totals": {"validVotes": valid, "rejectedBallots": rejected, "ballotsCast": ballots},
                           "candidates": candidates}
    if len(results) != expected:
        raise ValueError(f"Expected {expected} validated {lang} district tables, got {len(results)}")
    return results


def collect(_scope, get):
    names = district_names(get(DISTRICT_TABLE))
    for lang in LANG:
        url = page_url("pas", lang, "byel")
        directories(url, get(url), lang)
    events = []
    for date, (path, labels, expected) in EVENTS.items():
        records = {}
        sources = {}
        for lang, code in LANG.items():
            event_url = page_url(path, lang)
            results_url = page_url(path + "/enr", lang)
            main = main_section(get(event_url), lang)
            heading = main.find(lambda node: node.tag == "h1")
            target = {"dir": [path + "/enr"], "document": ["index"], "lang": [code], "section": ["ele"]}
            if (heading is None or labels[lang] not in heading.text() or date[:4] not in heading.text()
                    or not any(parse_qs(urlsplit(urljoin(event_url, a.attrs["href"])).query) == target
                               for a in main.findall(lambda node: node.tag == "a" and node.attrs.get("href")))):
                raise ValueError(f"The event page does not link its validated results: {event_url}")
            records[lang] = tables(get(results_url), lang, names[lang], expected)
            sources[lang] = {"event": event_url, "results": results_url}
        if records["en"].keys() != records["fr"].keys():
            raise ValueError(f"Bilingual district numbers disagree: {date}")
        districts = []
        for number, english in records["en"].items():
            french = records["fr"][number]
            english_votes = {name: row["votes"] for name, row in english["candidates"].items()}
            french_votes = {name: row["votes"] for name, row in french["candidates"].items()}
            if english["totals"] != french["totals"] or english_votes != french_votes:
                raise ValueError(f"Bilingual votes or ballot totals disagree: {date}, {number}")
            districts.append({"districtNumber": number, "en": english, "fr": french})
        events.append({"pollDate": date, "sources": sources, "districts": districts})
    districts = [row for event in events for row in event["districts"]]
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "events": events, "districtNumberSource": DISTRICT_TABLE,
            "coverage": {"complete": True, "scope": "Validated releases for three by-election dates through 2026-08-31",
                         "events": len(events), "districtResultsPerLanguage": len(districts),
                         "candidateResultsPerLanguage": sum(len(row["en"]["candidates"]) for row in districts),
                         "validVotes": sum(row["en"]["totals"]["validVotes"] for row in districts),
                         "headingAnchorDisagreements": {lang: sum(row[lang]["anchorDisagreesWithDistrictNumber"]
                                                                  for row in districts) for lang in LANG}}}


def raw_directory(date):
    return ORIGIN + "/res/rep/off/ovr_" + date[:4] + "/"


def detailed_index(url, body, date, lang, expected):
    try:
        text = body.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = body.decode("iso-8859-1")
    page = tree(text)
    title = page.find(lambda node: node.tag == "title")
    heading = page.find(lambda node: node.tag == "h1")
    date_label = EVENTS[date][1][lang] + (", " if lang == "en" else " ") + date[:4]
    links = {urljoin(url, node.attrs["href"]) for node in page.findall(
        lambda node: node.tag == "a" and node.attrs.get("href", "").endswith(".csv"))}
    if title is None or date_label not in title.text() or heading is None or links != expected:
        raise ValueError(f"Detailed by-election data links or dated page title disagree: {url}")
    return {"url": url, "title": title.text(), "heading": heading.text(),
            "headingDisagreesWithDatedTitle": date_label not in heading.text()}


def detailed_csv(body, url):
    reader = csv.reader(StringIO(body.decode("utf-8-sig"), newline=""), strict=True)
    header, rows = next(reader, []), list(reader)
    if not header or not rows or any(len(row) != len(header) for row in rows):
        raise ValueError(f"Missing or inconsistent by-election CSV rows: {url}")
    return header, rows


def verify_district_files(prefix, district, get):
    number = district["districtNumber"]
    votes = {name: row["votes"] for name, row in district["en"]["candidates"].items()}
    district_files = {}
    for role, stem in POLL_FORMATS.items():
        url = prefix + stem + number + ".csv"
        header, rows = detailed_csv(get(url), url)
        columns = {"wide": len(votes) + 7, "long": 18, "registrations": 8}
        if (len(header) != columns[role] or not header[0].startswith("Electoral District Number/")
                or any(row[0] != number for row in rows)):
            raise ValueError(f"By-election district identifier or file shape disagrees: {url}")
        if role == "wide":
            total = sum(int(value) for row in rows for value in row[4:-3] if value.strip().isdigit())
            if total != sum(votes.values()):
                raise ValueError(f"Wide polling result does not reconcile with validated votes: {url}")
        if role == "long":
            names = Counter()
            for row in rows:
                name = " ".join(part.strip() for part in (row[12], row[11], row[10]) if part.strip())
                names[name] += int(row[17])
            if names != votes:
                raise ValueError(f"Long polling result does not reconcile with validated candidate votes: {url}")
        district_files[role] = {"url": url, "rows": len(rows)}
    return district_files


def collect_detailed(scope, get):
    result = collect(scope, get)
    result["collection"] = DETAILED_COLLECTION
    for event in result["events"]:
        date = event["pollDate"]
        if date not in DETAILED_EDITIONS:
            continue
        prefix = raw_directory(date) + DETAILED_EDITIONS[date] + "/data_donnees/"
        summaries = {number: prefix + f"table_tableau{number:02}.csv" for number in SUMMARY_NUMBERS}
        districts = {row["districtNumber"]: row for row in event["districts"]}
        expected = {*summaries.values(), *(prefix + stem + number + ".csv"
                                           for stem in POLL_FORMATS.values() for number in districts)}
        event["detailedIndexes"] = {}
        for lang, code in LANG.items():
            url = raw_directory(date) + f"csv_{code}.html"
            event["detailedIndexes"][lang] = detailed_index(url, get(url), date, lang, expected)
        summary = {number: detailed_csv(get(url), url)[1] for number, url in summaries.items()}
        candidate_votes = defaultdict(list)
        for row in summary[12]:
            candidate_votes[row[2]].append(int(row[6]))
        if (candidate_votes.keys() != districts.keys() or {row[3] for row in summary[13]} != districts.keys()
                or len(summary[13]) != len(districts)):
            raise ValueError(f"Summary candidate or returning-officer coverage disagrees: {date}")
        valid = 0
        rejected = 0
        for number, district in districts.items():
            tallies = district["en"]["totals"]
            if sorted(candidate_votes[number]) != sorted(row["votes"] for row in district["en"]["candidates"].values()):
                raise ValueError(f"Summary and validated candidate votes disagree: {date}, {number}")
            valid += tallies["validVotes"]
            rejected += tallies["rejectedBallots"]
            district["detailedFiles"] = verify_district_files(prefix, district, get)
        if ((sum(int(row[3]) for row in summary[3]), sum(int(row[5]) for row in summary[3])) != (valid, rejected)
                or sum(int(row[-1]) for row in summary[5]) != valid):
            raise ValueError(f"Summary turnout and voting-method totals disagree: {date}")
        event["detailedSummaryTables"] = {str(number): {"url": url, "rows": len(summary[number])}
                                           for number, url in summaries.items()}
    result["coverage"]["scope"] += ", with detailed releases for August 2025 and April 2026"
    result["coverage"]["detailedEvents"] = len(DETAILED_EDITIONS)
    result["coverage"]["detailedDistricts"] = sum(len(e["districts"]) for e in result["events"] if e["pollDate"] in DETAILED_EDITIONS)
    result["coverage"]["detailedCsvFiles"] = sum(len(e["detailedSummaryTables"]) + len(e["districts"]) * len(POLL_FORMATS)
                                                  for e in result["events"] if "detailedSummaryTables" in e)
    return result


COLLECTORS = {COLLECTION: collect, DETAILED_COLLECTION: collect_detailed}


def verify_target(output, detailed=False):
    """Choose the collector from the archived manifest so --detailed is optional."""
    packet = json.loads(Path(output).read_bytes())
    collection = packet.get("collection")
    collector = COLLECTORS.get(collection)
    if collector is None:
        raise ValueError(f"Unknown by-election archive collection: {collection!r}")
    if detailed and collection != DETAILED_COLLECTION:
        raise ValueError("--detailed does not match the archived collection")
    return collection, collector


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--detailed", action="store_true", help="Include the available August 2025 and April 2026 CSV editions")
    args = parser.parse_args()
    collection, collector = (DETAILED_COLLECTION, collect_detailed) if args.detailed else (COLLECTION, collect)
    if args.output:
        result = archive_inventory(args.output, None, collector, fetch)
        print(json.dumps(result["coverage"], ensure_ascii=False))
    else:
        collection, collector = verify_target(args.verify_archive, args.detailed)
        print(json.dumps(replay_inventory(args.verify_archive, collection, collector, byte_limit), ensure_ascii=False))


if __name__ == "__main__":
    main()
