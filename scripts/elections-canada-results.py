#!/usr/bin/env python3
"""Archive and verify Elections Canada's 45th general election voting results."""

import argparse
from collections import Counter, defaultdict
import csv
from datetime import datetime, timezone
from io import BytesIO, TextIOWrapper
import json
from pathlib import Path
import re
from urllib.parse import urljoin
from urllib.request import Request, urlopen
from zipfile import ZipFile

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "elections-canada-results"
ORIGIN = "https://www.elections.ca"
RAW = ORIGIN + "/res/rep/off/ovrGE45/62/data_donnees/"
INDEXES = {
    (section, lang): f"{ORIGIN}/content.aspx?dir=rep/off/45gedata&document={section}&lang={code}&section=res"
    for section in ("summary", "bypro", "byed", "reg")
    for lang, code in (("en", "e"), ("fr", "f"))
}
REPORT_INDEXES = {lang: f"{ORIGIN}/content.aspx?dir=rep/off&document=index&lang={code}&section=res"
                  for lang, code in (("en", "e"), ("fr", "f"))}
POLL_DATE = "2025-04-28"
POLL_DATE_LABELS = {"en": "April 28, 2025", "fr": "28 avril 2025"}
TABLES = {n: f"table_tableau{n:02}.csv" for n in range(1, 14)}
TABLE_WIDTHS = (7, 13, 9, 13, 6, 4, 29, 14, 15, 7, 13, 10, 6)
FORMATS = {
    "format1": "pollbypoll_bureauparbureau",
    "format2": "pollresults_resultatsbureau",
    "registrations": "polldayregistrations_enregistjourduscrutin",
}
MEMBER = re.compile(r"(" + "|".join(FORMATS.values()) + r")(\d{5})\.csv")
DISTRICT_COUNT = 343


def byte_limit(url):
    if url in INDEXES.values() or url in REPORT_INDEXES.values() or url in {RAW + name for name in TABLES.values()}:
        return 2_000_000
    if url in {RAW + stem + "Canada.zip" for stem in FORMATS.values()}:
        return 12_000_000
    raise ValueError(f"Unexpected Elections Canada original: {url}")


def fetch(url):
    maximum = byte_limit(url)
    request = Request(url, headers={"User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
    with urlopen(request, timeout=40) as response:
        body = response.read(maximum + 1)
        if response.status != 200 or response.geturl() != url or not 0 < len(body) <= maximum:
            raise ValueError(f"Invalid Elections Canada response: {url}")
    return body


def index(body, section, lang):
    url = INDEXES[section, lang]
    page = tree(body.decode("iso-8859-1"))
    html = page.find(lambda node: node.tag == "html")
    title = page.find(lambda node: node.tag == "h1")
    if html is None or html.attrs.get("lang") != lang or title is None or not title.text().startswith("45"):
        raise ValueError(f"Unexpected election or language: {url}")
    links = {}
    for node in page.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
        target = urljoin(url, node.attrs["href"])
        if not target.endswith((".csv", ".zip")):
            continue
        if not target.startswith(RAW) or target in links:
            raise ValueError(f"Unexpected or duplicate election download: {target}")
        links[target] = node.text()
    return links


def reconcile_indexes(pages):
    for section in ("summary", "bypro", "byed", "reg"):
        if pages[section, "en"].keys() != pages[section, "fr"].keys():
            raise ValueError(f"Bilingual election download inventories disagree: {section}")
    if set(pages["summary", "en"]) != {RAW + name for name in TABLES.values()}:
        raise ValueError("Summary catalogue differs from the 13 expected official tables")
    nationwide = {RAW + stem + "Canada.zip" for stem in FORMATS.values()}
    if nationwide != {url for url in pages["bypro", "en"] if url.endswith("Canada.zip")}:
        raise ValueError("Nationwide archive catalogue is incomplete")
    lists = {}
    for format_name, stem in FORMATS.items():
        section = "reg" if format_name == "registrations" else "byed"
        lists[format_name] = {match[2] for url in pages[section, "en"]
                              if (match := MEMBER.fullmatch(url.removeprefix(RAW))) and match[1] == stem}
    districts = lists["format2"]
    if len(districts) != DISTRICT_COUNT or any(edition != districts for edition in lists.values()):
        raise ValueError("District download inventories are incomplete or disagree")
    if len(pages["byed", "en"]) != 2 * len(districts) or len(pages["reg", "en"]) != len(districts):
        raise ValueError("Unrecognized result or registration links in district indexes")
    return districts


def read_csv(body):
    with TextIOWrapper(BytesIO(body), encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, strict=True)
        header = next(reader, [])
        rows = list(reader)
    if not header or not rows:
        raise ValueError("Empty election CSV")
    return header, rows


def counts_by_district(districts, tables):
    district_rows = {row[2]: row for row in tables[11]}
    if district_rows.keys() != districts or len(district_rows) != len(tables[11]):
        raise ValueError("District results table differs from the published district inventory")
    if {row[3] for row in tables[13]} != districts or len(tables[13]) != len(districts):
        raise ValueError("Returning officer table differs from the published district inventory")
    candidate_votes = defaultdict(list)
    for row in tables[12]:
        candidate_votes[row[2]].append(int(row[6]))
    if candidate_votes.keys() != districts:
        raise ValueError("Candidate table differs from the published district inventory")
    valid_votes = {district: int(row[6]) for district, row in district_rows.items()}
    if any(sum(candidate_votes[key]) != valid_votes[key] for key in districts):
        raise ValueError("Candidate votes disagree with district results")
    turnout = {row[0]: int(row[3]) for row in tables[3]}
    district_totals = defaultdict(int)
    for district, row in district_rows.items():
        district_totals[row[0]] += valid_votes[district]
    if (len(turnout) != len(tables[3]) or district_totals != turnout
            or sum(sum(int(value) for value in row[1:]) for row in tables[8]) != sum(valid_votes.values())
            or sum(int(row[-1]) for row in tables[10]) != len(tables[12])):
        raise ValueError("Official turnout, affiliation, or candidate-count controls disagree")
    return valid_votes, candidate_votes


def candidates_from_polls(district, rows, votes_by_candidate):
    vote_counts = Counter()
    seen = set()
    district_names = set()
    for row in rows:
        candidate = tuple(row[10:17])
        poll_candidate = (row[3].strip(), candidate)
        if poll_candidate in seen or any(row[i] not in {"Y", "N"} for i in (5, 6, 15, 16)):
            raise ValueError(f"Duplicate candidate at poll or invalid indicator: {district}")
        seen.add(poll_candidate)
        district_names.add(tuple(row[1:3]))
        vote_counts[candidate] += int(row[17])
    if (len(district_names) != 1 or sorted(vote_counts.values()) != sorted(votes_by_candidate)
            or sum(candidate[-1] == "Y" for candidate in vote_counts) != 1):
        raise ValueError(f"Poll candidate vote totals, district names, or elected indicator disagree: {district}")
    return dict(zip(("en", "fr"), district_names.pop())), [
        {"familyName": family, "middleName": middle, "givenName": given,
         "affiliation": {"en": party_en, "fr": party_fr}, "incumbent": incumbent == "Y",
         "elected": elected == "Y", "votes": votes}
        for (family, middle, given, party_en, party_fr, incumbent, elected), votes in vote_counts.items()
    ]


def verify_package(body, format_name, districts, valid_votes, candidate_votes):
    stem = FORMATS[format_name]
    results = {}
    marker_counts = Counter()
    with ZipFile(BytesIO(body)) as archive:
        expected = {stem + district + ".csv" for district in districts}
        if set(archive.namelist()) != expected or len(archive.infolist()) != len(expected):
            raise ValueError(f"Missing or duplicate district archives in {format_name}")
        if sum(member.file_size for member in archive.infolist()) > 100_000_000:
            raise ValueError(f"Expanded election archive exceeds its bound: {format_name}")
        for district in sorted(districts):
            header, rows = read_csv(archive.read(stem + district + ".csv"))
            if (not header[0].startswith("Electoral District Number/")
                    or (format_name == "format2" and len(header) != 18)
                    or (format_name == "registrations" and len(header) != 8)):
                raise ValueError(f"Unrecognized {format_name} district header: {district}")
            for row in rows:
                if not row or row[0] != district:
                    raise ValueError(f"Invalid district ID in {format_name}: {district}")
                if len(row) == len(header):
                    continue
                if (format_name == "format2" or len(row) != 5
                        or not row[4].startswith(("Void/Supprimé", "Combined with No./Résultats combinés"))):
                    raise ValueError(f"Unrecognized short {format_name} district row: {district}")
                marker_counts[district] += 1
            record = {"rows": len(rows), "shortPublisherMarkerRows": marker_counts[district]}
            if format_name == "format2":
                record["names"], record["candidates"] = candidates_from_polls(district, rows, candidate_votes[district])
            if format_name == "format1":
                votes = sum(int(value) for row in rows if len(row) == len(header) for value in row[4:-3]
                            if value.strip().isdigit())
                if votes != valid_votes[district]:
                    raise ValueError(f"Wide poll results and district valid vote total disagree: {district}")
            results[district] = record
    return results


def collect(_election, get):
    poll_date_citations = {}
    for lang, url in REPORT_INDEXES.items():
        page = tree(get(url).decode("iso-8859-1"))
        link = page.find(lambda node: node.tag == "a" and node.attrs.get("href") == "#45GE")
        if link is None or not link.text().startswith("45") or not link.text().endswith(POLL_DATE_LABELS[lang]):
            raise ValueError(f"45th election date cannot be corroborated: {url}")
        poll_date_citations[lang] = url + "#45GE"
    pages = {key: index(get(url), *key) for key, url in INDEXES.items()}
    districts = reconcile_indexes(pages)
    tables = {}
    table_info = []
    for number, name in TABLES.items():
        url = RAW + name
        header, rows = read_csv(get(url))
        if len(header) != TABLE_WIDTHS[number - 1] or any(len(row) != len(header) for row in rows):
            raise ValueError(f"Unexpected summary table {number} column count")
        tables[number] = rows
        table_info.append({"number": number, "url": url, "columns": header, "rows": len(rows),
                           "title": {lang: pages["summary", lang][url] for lang in ("en", "fr")}})
    valid_votes, candidate_votes = counts_by_district(districts, tables)
    packages = {
        name: verify_package(get(RAW + stem + "Canada.zip"), name, districts, valid_votes, candidate_votes)
        for name, stem in FORMATS.items()
    }
    records = [
        {"districtNumber": district, "names": packages["format2"][district]["names"],
         "candidates": packages["format2"][district]["candidates"], "validVotes": valid_votes[district],
         "districtFiles": {name: {"url": RAW + stem + district + ".csv", "archiveMember": stem + district + ".csv",
                                  "rows": packages[name][district]["rows"],
                                  "shortPublisherMarkerRows": packages[name][district]["shortPublisherMarkerRows"]}
                           for name, stem in FORMATS.items()}}
        for district in sorted(districts)
    ]
    return {"schemaVersion": 1, "collection": COLLECTION, "election": 45,
            "pollDate": POLL_DATE, "pollDateCitations": poll_date_citations,
            "observedAt": datetime.now(timezone.utc).isoformat(), "summaryTables": table_info, "districts": records,
            "nationwideArchives": {name: RAW + stem + "Canada.zip" for name, stem in FORMATS.items()},
            "coverage": {"complete": True, "scope": "45th general election official summary and nationwide poll datasets",
                         "indexLanguages": ["en", "fr"], "summaryTables": len(table_info), "districts": len(records),
                         "candidateResults": len(tables[12]), "validVotes": sum(valid_votes.values()),
                         "districtFiles": {name: len(results) for name, results in packages.items()},
                         "rowsByFormat": {name: sum(row["rows"] for row in results.values())
                                          for name, results in packages.items()},
                         "shortPublisherMarkerRows": {name: sum(row["shortPublisherMarkerRows"] for row in results.values())
                                                      for name, results in packages.items()}}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    if args.output:
        result = archive_inventory(args.output, 45, collect, fetch)
        print(json.dumps(result["coverage"], ensure_ascii=False))
    else:
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit), ensure_ascii=False))


if __name__ == "__main__":
    main()
