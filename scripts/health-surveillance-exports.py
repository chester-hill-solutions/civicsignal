#!/usr/bin/env python3
"""Archive and reconcile the public PHAC national weekly exports and a chronic release."""

import argparse
from collections import Counter
import csv
from datetime import date, datetime, timezone
from decimal import Decimal
from io import BytesIO, StringIO
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zipfile import ZipFile

from lib.html_tree import tree
from lib.http_retry import retry_http
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "health-surveillance-exports"
HOSTS = {"en": "https://health-infobase.canada.ca", "fr": "https://sante-infobase.canada.ca"}
WEEKLY = {"en": HOSTS["en"] + "/respiratory-virus-surveillance/explore.html",
          "fr": HOSTS["fr"] + "/surveillance-virus-respiratoires/explorer.html"}
CHRONIC = {"en": HOSTS["en"] + "/ccdss/data-tool/?G=00&M=5&V=1",
           "fr": HOSTS["fr"] + "/scsmc/outil-de-donnees/?G=00&M=5&V=1"}
METHODS = {"en": HOSTS["en"] + "/ccdss/Methods", "fr": HOSTS["fr"] + "/SCSMC/Methods"}
DETAILS = {"en": HOSTS["en"] + "/ccdss/Download.aspx?i=1&s=5&b=t&l=eng",
           "fr": HOSTS["fr"] + "/scsmc/Download.aspx?i=1&s=5&b=t&l=fra"}
CATALOGUE = "https://open.canada.ca/data/api/action/package_show?id=9525c8c0-554a-461b-a763-f1657acb9c9d"
BASE = "/src/data/respiratory-virus-detections/download/"
INPUTS = {
    "releaseDate": BASE + "RVD_UpdateDate.csv",
    "laboratory": BASE + "RVD_WeeklyData.csv",
    "outbreaks": "/src/data/respiratory-virus-surveillance/Outbreaks.csv",
    "hospitalizations": "/src/data/respiratory-virus-surveillance/PTSOS_Weekly_Flu_COVID.csv",
    "dictionary": BASE + "Data_Dictionary.xlsx",
    "browserScript": "/src/js/respiratory-virus-surveillance/sharedFunctions.js",
    "exploreScript": "/src/js/respiratory-virus-surveillance/explore.js",
}
ANCHORS = {"lab": "labDataDownload", "clinical": "clinicalDataDownload"}
BROWSER_FILES = {(url + "#" + key): f"export-{lang}-{kind}.csv"
                 for lang, url in WEEKLY.items() for kind, key in ANCHORS.items()}
BROWSER_FILES.update({url + "#publisher-export-observation": f"browser-{lang}.json" for lang, url in WEEKLY.items()})
BROWSER_FILES.update({url + "#publisher-export-observation": f"chronic-browser-{lang}.json" for lang, url in CHRONIC.items()})
LABELS = {
    "en": {},
    "fr": {"Les hospitalisations": "Hospitalizations", "Les éclosions": "Outbreaks", "Grippe": "Influenza", "VRS": "RSV",
           "Hommes et femmes": "Both sexes", "Femmes": "Females", "Hommes": "Males",
           "Terre-Neuve-et-Labrador": "Newfoundland and Labrador", "Île-du-Prince-Édouard": "Prince Edward Island",
           "Nouvelle-Écosse": "Nova Scotia", "Nouveau-Brunswick": "New Brunswick", "Québec": "Quebec",
           "Colombie-Britannique": "British Columbia", "Territoires du Nord-Ouest": "Northwest Territories"},
}
CHRONIC_TITLE = {"en": "diabetes mellitus (types combined), excluding gestational diabetes",
                 "fr": "diabète sucré (types combinés), excluant le diabète gestationnel"}


def byte_limit(url):
    published = {*WEEKLY.values(), *CHRONIC.values(), *METHODS.values(), *DETAILS.values(), CATALOGUE}
    published.update(host + path for host in HOSTS.values() for path in INPUTS.values())
    if url in published or url in BROWSER_FILES:
        return 2_000_000
    raise ValueError(f"Unexpected health surveillance source: {url}")


class PublisherRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, stream, code, message, headers, target):
        if request.full_url not in DETAILS.values() or target != request.full_url.replace("/Download.aspx?", "/Download?"):
            raise ValueError(f"Unexpected health surveillance source redirect: {request.full_url}")
        return super().redirect_request(request, stream, code, message, headers, target)


def fetch(url):
    return retry_http(url, lambda: _fetch(url))


def _fetch(url):
    limit = byte_limit(url)
    with build_opener(PublisherRedirect()).open(Request(url, headers={"User-Agent": UA}), timeout=40) as response:
        raw = response.read(limit + 1)
        size = response.headers.get("Content-Length")
        if response.status != 200 or not 0 < len(raw) <= limit or (size and int(size) != len(raw)):
            raise ValueError(f"Invalid or incomplete health surveillance source: {url}")
    return raw


def csv_rows(raw, encoding="utf-8-sig"):
    return list(csv.reader(StringIO(raw.decode(encoding), newline=""), strict=True))


def source_rows(raw, required):
    header, *rows = csv_rows(raw)
    if not rows or len(header) != len(set(header)) or not set(required) <= set(header):
        raise ValueError("Aggregate input is empty or lacks expected fields")
    return [dict(zip(header, row, strict=True)) for row in rows if row]


def number(cell):
    if cell == "":
        return None
    checked = Decimal(cell)
    if not checked.is_finite() or checked < 0:
        raise ValueError(f"Invalid public aggregate measurement: {cell}")
    return checked


def native_week(week_ending, publisher_week):
    ending = date.fromisoformat(week_ending)
    if ending.weekday() != 5 or not re.fullmatch(r"\d{5,6}", publisher_week):
        raise ValueError(f"Invalid publisher surveillance week: {week_ending}, {publisher_week}")
    return ending.isoformat()


def add_unique(records, key, values):
    if key in records:
        raise ValueError(f"Repeated surveillance identity: {key}")
    records[key] = values


def raw_weekly(inputs):
    lab = {}
    for row in source_rows(inputs["laboratory"], ["province", "week", "year", "date", "virus", "tests", "detections", "percentpositive"]):
        if row["province"] == "Canada":
            ending = native_week(row["date"], row["year"] + row["week"])
            add_unique(lab, (ending, row["virus"]), tuple(number(row[k]) for k in ("tests", "detections", "percentpositive")))
    clinical = {}
    settings = set()
    for row in source_rows(inputs["outbreaks"], ["Week_Ending_Date", "YearWeek", "Virus", "Setting", "Count"]):
        ending = native_week(row["Week_Ending_Date"], row["YearWeek"])
        key = (ending, row["Virus"], "Outbreaks")
        setting = (*key, row["Setting"])
        if setting in settings:
            raise ValueError(f"Repeated clinical setting: {setting}")
        settings.add(setting)
        count = number(row["Count"])
        if count is None:
            raise ValueError(f"Missing value in the published national outbreak rollup: {setting}")
        clinical[key] = (clinical.get(key, (Decimal(0),))[0] + count,)
    for row in source_rows(inputs["hospitalizations"], ["Week_Ending_Date", "YearWeek", "Virus", "Age_group", "Count"]):
        if row["Age_group"] == "All":
            ending = native_week(row["Week_Ending_Date"], row["YearWeek"])
            add_unique(clinical, (ending, row["Virus"], "Hospitalizations"), (number(row["Count"]),))
    if not lab or not clinical:
        raise ValueError("Weekly aggregate inputs lack national records")
    return {"lab": lab, "clinical": clinical}


def checked_browser_export(raw, expected, kind, lang):
    header, *rows = csv_rows(raw)
    width = 9 if kind == "lab" else 8
    actual = {}
    for row in rows:
        if len(row) != width or row[0] != "Canada" or row[4] != row[1] + row[2]:
            raise ValueError(f"Invalid public browser export row: {kind}, {lang}")
        ending = native_week(row[3], row[4])
        labels = LABELS[lang]
        key = (ending, labels.get(row[5], row[5]))
        if kind == "clinical":
            key += (labels.get(row[6], row[6]),)
        add_unique(actual, key, tuple(number(x) for x in row[6 if kind == "lab" else 7:]))
    if len(header) != width or len(set(header)) != width or actual != expected:
        raise ValueError(f"Published browser export disagrees with its national aggregate inputs: {kind}, {lang}")
    return {"records": len(actual), "printedHeaders": header, "firstWeekEnding": min(k[0] for k in actual),
            "lastWeekEnding": max(k[0] for k in actual), "blankNumericCells": sum(v is None for values in actual.values() for v in values)}


def workbook(raw):
    with ZipFile(BytesIO(raw)) as book:
        names = {item.filename for item in book.infolist()}
        if ("xl/workbook.xml" not in names or len(names) != len(book.infolist())
                or sum(r.file_size for r in book.infolist()) > 10_000_000 or book.testzip() is not None):
            raise ValueError("Health surveillance dictionary workbook is incomplete")


def printed_page(raw, lang):
    page = tree(raw.decode("utf-8-sig"))
    identity = page.find(lambda node: node.tag == "html")
    if not identity or not identity.attrs.get("lang", "").startswith(lang):
        raise ValueError(f"Health surveillance page language differs: {lang}")
    return page


def chronic_download(raw, lang):
    rows = csv_rows(raw, "cp1252")
    footer = " ".join(" ".join(r).casefold() for r in rows if len(r) <= 2)
    if not rows or CHRONIC_TITLE[lang] not in rows[0][0].casefold() or "2025" not in footer:
        raise ValueError(f"Chronic release title or edition differs: {lang}")
    header = rows[2]
    labels = LABELS[lang]
    records = {}
    fiscal_years = set()
    for row in (r for r in rows[3:] if len(r) == len(header)):
        fiscal = row[4]
        if len(row) != 13 or row[-1] or row[2:4] != ["Total", "1+"] or not re.fullmatch(r"20\d{2}[–-]20\d{2}\*?", fiscal):
            raise ValueError(f"Invalid detailed chronic data table row: {lang}")
        geo = labels.get(row[0], row[0])
        sex = labels.get(row[1], row[1])
        fiscal_years.add(fiscal)
        add_unique(records, (geo, sex, fiscal), tuple(number(x) for x in row[5:12]))
    if not records or not fiscal_years:
        raise ValueError(f"No verified chronic data rows: {lang}")
    return records, {"printedHeaders": header[:-1], "geographies": len({k[0] for k in records}),
                     "nationalRows": sum(k[0] == "Canada" for k in records),
                     "records": len(records), "fiscalYears": sorted(fiscal_years),
                     "blankNumericCells": sum(v is None for values in records.values() for v in values)}


def chronic(get):
    package = json.loads(get(CATALOGUE))
    catalogue = package["result"]
    if package.get("success") is not True or catalogue["organization"]["name"] != "phac-aspc" or catalogue["id"] not in CATALOGUE:
        raise ValueError("Unexpected official chronic surveillance catalogue")
    editions = {}
    parsed = {}
    for lang in HOSTS:
        page = printed_page(get(CHRONIC[lang]), lang)
        get(METHODS[lang])
        observed = json.loads(get(CHRONIC[lang] + "#publisher-export-observation"))
        if (observed["url"] != CHRONIC[lang] or observed["language"] != lang or observed["detailLink"] != DETAILS[lang]
                or CHRONIC_TITLE[lang] not in observed["caption"].casefold() or not observed["source"].endswith("2025")
                or not page.find(lambda node: node.attrs.get("id") == "DLDTb")):
            raise ValueError(f"Chronic detailed download lacks the official control for this selection: {lang}")
        parsed[lang], coverage = chronic_download(get(DETAILS[lang]), lang)
        if coverage["nationalRows"] != observed["printedRows"]:
            raise ValueError(f"Chronic download does not match the publisher national display count: {lang}")
        editions[lang] = {"page": CHRONIC[lang], "publishedDownload": DETAILS[lang], "methods": METHODS[lang],
                          "publisherCaption": observed["caption"], "observedSummaryDownload": observed["summaryDownloadAvailable"],
                          **coverage}
    if parsed["en"] != parsed["fr"]:
        raise ValueError("Detailed chronic surveillance language editions disagree")
    return {"catalogue": CATALOGUE, "cataloguedReferenceFiles": len(catalogue["resources"]),
            "editions": editions, "selectedCondition": "Diabetes, combined types excluding gestational",
            "selectedMeasure": "Crude prevalence, percent, age one year and older"}


def collect(_scope, get):
    inputs = {lang: {key: get(host + path) for key, path in INPUTS.items()} for lang, host in HOSTS.items()}
    if inputs["en"] != inputs["fr"]:
        raise ValueError("Weekly source assets do not match across the two publisher hosts")
    raw = inputs["en"]
    release = datetime.fromisoformat(raw["releaseDate"].decode("utf-8-sig").strip())
    workbook(raw["dictionary"])
    expected = raw_weekly(raw)
    weekly = {}
    for lang, url in WEEKLY.items():
        page = printed_page(get(url), lang)
        observed = json.loads(get(url + "#publisher-export-observation"))
        if observed["url"] != url or observed["language"] != lang:
            raise ValueError(f"Weekly browser observation has a different publisher identity: {lang}")
        editions = {}
        for kind, anchor in ANCHORS.items():
            if not page.find(lambda n: n.attrs.get("id") == anchor):
                raise ValueError(f"Weekly publication lacks the checked download control: {kind}, {lang}")
            export = get(url + "#" + anchor)
            info = observed["exports"][kind]
            if info["bytes"] != len(export) or not info["filename"].endswith(release.date().isoformat()):
                raise ValueError(f"Weekly browser download does not identify the current published release: {kind}, {lang}")
            editions[kind] = {"control": url + "#" + anchor, "publisherFilename": info["filename"],
                              **checked_browser_export(export, expected[kind], kind, lang)}
        weekly[lang] = {"page": url, "editions": editions}
    release_day = release.date().isoformat()
    if any(v["editions"][k]["lastWeekEnding"] > release_day for v in weekly.values() for k in ANCHORS):
        raise ValueError("Surveillance export contains data dated after its release")
    chronic_coverage = chronic(get)
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "weeklySourceReleaseMarker": release.isoformat(sep=" "), "weekly": weekly, "chronic": chronic_coverage,
            "coverage": {"complete": True, "scope": "Bilingual PHAC weekly national exports and one detailed chronic surveillance series",
                         "weeklyReleaseDate": release_day, "weeklyLaboratoryRowsPerLanguage": len(expected["lab"]),
                         "weeklyClinicalRowsPerLanguage": len(expected["clinical"]),
                         "weeklyThrough": max(k[0] for k in expected["lab"]),
                         "chronicRecordsPerLanguage": chronic_coverage["editions"]["en"]["records"]}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--browser-exports", type=Path)
    args = parser.parse_args()
    if args.verify_archive:
        if args.browser_exports:
            parser.error("Replay reads the preserved browser evidence from the archive")
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit), ensure_ascii=False))
        return
    if not args.browser_exports:
        parser.error("Acquisition needs the four official browser exports and their observation records")

    def get(url):
        if url in BROWSER_FILES:
            raw = (args.browser_exports / BROWSER_FILES[url]).read_bytes()
            if not 0 < len(raw) <= byte_limit(url):
                raise ValueError(f"Browser evidence exceeds the source limits: {url}")
            return raw
        return fetch(url)

    result = archive_inventory(args.output, None, collect, get, retain_complete=True)
    print(json.dumps(result["coverage"], ensure_ascii=False))


if __name__ == "__main__":
    main()
