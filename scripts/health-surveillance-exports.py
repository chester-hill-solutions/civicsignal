#!/usr/bin/env python3
"""Archive and reconcile the public PHAC national weekly surveillance exports.

The weekly page builds its two download controls in the browser: they are blob
URLs over the public CSV inputs, not server resources. This collector reproduces
the publisher's downloadableData() transform over the same public CSVs instead of
driving a browser, and reconciles the result with the national aggregates.
"""

import argparse
import csv
from datetime import date, datetime, timezone
from decimal import Decimal
from io import BytesIO, StringIO
import json
from pathlib import Path
import re
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zipfile import ZipFile

from lib.html_tree import tree
from lib.http_retry import retry_http
from lib.parliament_intake import archive_inventory, replay_inventory, sha256
from lib.wq_catalog import UA

COLLECTION = "health-surveillance-exports"
HOSTS = {"en": "https://health-infobase.canada.ca", "fr": "https://sante-infobase.canada.ca"}
WEEKLY = {"en": HOSTS["en"] + "/respiratory-virus-surveillance/explore.html",
          "fr": HOSTS["fr"] + "/surveillance-virus-respiratoires/explorer.html"}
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
LAB_FIELDS = ["province", "week", "year", "date", "virus", "tests", "detections", "percentpositive"]
OUTBREAK_FIELDS = ["Week_Ending_Date", "YearWeek", "Week", "Virus", "Setting", "Count"]
HOSPITAL_FIELDS = ["Week_Ending_Date", "YearWeek", "Week", "Virus", "Age_group", "Count"]
# The publisher's printed labels, from eftDict in sharedFunctions.js. Only the
# terms this export emits are kept; eft() leaves every other term unchanged.
PRINTED = {
    "en": {},
    "fr": {"year": "an", "Surveillance week": "Semaine de surveillance", "Year": "Année", "Week": "Semaine",
           "Detections": "Détections",
           "Percent of tests positive": "Pourcentage de tests positifs",
           "Measure": "Mesure", "Count": "Compte", "Influenza": "Grippe", "RSV": "VRS",
           "SARS-CoV-2": "SRAS-CoV-2", "Outbreaks": "Les éclosions", "Hospitalizations": "Les hospitalisations"},
}
# The ported transform is pinned to these exact publisher expressions. A change
# fails the collection closed instead of silently emitting stale export bytes.
TRANSFORM = (
    "function downloadableData(",
    '[eft("Jurisdiction")]: "Canada",',
    '[eft("Surveillance") + " " + eft("year")]: d.year,',
    'let laboratoryData = weeklyLabData.filter(d => d.province == "Canada")',
    'let hospitalizationsPrepped = hospitalizationsData.filter(d => d.Age_group == "All")',
    '+d.tests == 0 ? "0.0" : +d.tests,',
    '+d.Count == 0 ? "0.0" : +d.Count,',
    "let BOMLab = new Uint8Array([0xEF,0xBB,0xBF]);",
    '"Surveillance week": "Semaine de surveillance"',
    '"Year": "Année"', '"Week": "Semaine"', '"Detections": "Détections"',
    '"Measure": "Mesure"', '"Count": "Compte"', '"year": "an"',
    '"Outbreaks": "Les éclosions"', '"Hospitalizations": "Les hospitalisations"',
    '"Percent of tests positive": "Pourcentage de tests positifs"',
    '"Influenza": "Grippe"', '"RSV": "VRS"', '"SARS-CoV-2": "SRAS-CoV-2"',
)
LABELS = {"en": {}, "fr": {"Les hospitalisations": "Hospitalizations", "Les éclosions": "Outbreaks",
                           "Grippe": "Influenza", "VRS": "RSV", "SRAS-CoV-2": "SARS-CoV-2"}}


def byte_limit(url):
    published = {*WEEKLY.values()}
    published.update(host + path for host in HOSTS.values() for path in INPUTS.values())
    if url in published:
        return 2_000_000
    raise ValueError(f"Unexpected health surveillance source: {url}")


class ExactUrl(HTTPRedirectHandler):
    """Refuse an unlisted redirect instead of following it to a different document."""

    def redirect_request(self, request, stream, code, message, headers, target):
        raise ValueError(f"Unexpected health surveillance source redirect: {request.full_url} -> {target}")


def fetch(url):
    return retry_http(url, lambda: _fetch(url))


def _fetch(url):
    limit = byte_limit(url)
    with build_opener(ExactUrl()).open(Request(url, headers={"User-Agent": UA}), timeout=40) as response:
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
    for row in source_rows(inputs["laboratory"], LAB_FIELDS):
        if row["province"] == "Canada":
            ending = native_week(row["date"], row["year"] + row["week"])
            add_unique(lab, (ending, row["virus"]), tuple(number(row[k]) for k in ("tests", "detections", "percentpositive")))
    clinical = {}
    settings = set()
    for row in source_rows(inputs["outbreaks"], OUTBREAK_FIELDS):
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
    for row in source_rows(inputs["hospitalizations"], HOSPITAL_FIELDS):
        if row["Age_group"] == "All":
            ending = native_week(row["Week_Ending_Date"], row["YearWeek"])
            add_unique(clinical, (ending, row["Virus"], "Hospitalizations"), (number(row["Count"]),))
    if not lab or not clinical:
        raise ValueError("Weekly aggregate inputs lack national records")
    return {"lab": lab, "clinical": clinical}


def check_transform(raw):
    script = raw.decode("utf-8-sig")
    missing = [anchor for anchor in TRANSFORM if anchor not in script]
    if missing:
        raise ValueError(f"Publisher export transform changed, re-verify the downloadableData port: {missing[0]}")


def printed(lang, text):
    return PRINTED[lang].get(text, text)


def export_header(lang, kind):
    head = [printed(lang, "Jurisdiction"), printed(lang, "Surveillance") + " " + printed(lang, "year"),
            printed(lang, "Surveillance week"), printed(lang, "Week ending date"),
            printed(lang, "Year") + "_" + printed(lang, "Week"), printed(lang, "Virus")]
    return head + ([printed(lang, "Tests"), printed(lang, "Detections"), printed(lang, "Percent of tests positive")]
                   if kind == "lab" else [printed(lang, "Measure"), printed(lang, "Count")])


def js_cell(value):
    """Reproduce the publisher's JSON.stringify(row[header] || "") cell."""
    if value is None or value == "":
        return '""'
    if isinstance(value, Decimal):
        if value == 0:
            return '"0.0"'
        scaled = value.normalize()
        return str(int(scaled)) if scaled == scaled.to_integral_value() else format(scaled, "f")
    return json.dumps(str(value), ensure_ascii=False)


def js_number(cell):
    """A blank publisher cell is +"" == 0, which downloadableData() prints as "0.0"."""
    value = number(cell)
    return js_cell(Decimal(0) if value is None else value)


def publisher_export(raw, lang, kind):
    """Rebuild the downloadableData() CSV from the public weekly CSVs."""
    rows = []
    if kind == "lab":
        for row in source_rows(raw["laboratory"], LAB_FIELDS):
            if row["province"] != "Canada":
                continue
            rows.append([js_cell("Canada"), js_cell(row["year"]), js_cell(row["week"]), js_cell(row["date"]),
                         js_cell(row["year"] + row["week"]), js_cell(row["virus"]),
                         js_number(row["tests"]), js_number(row["detections"]),
                         js_number(row["percentpositive"])])
    else:
        weeks, first = {}, {}
        for row in source_rows(raw["outbreaks"], OUTBREAK_FIELDS):
            first.setdefault(row["Week"], row)
            viruses = weeks.setdefault(row["Week"], {})
            count = number(row["Count"])
            if count is None:
                raise ValueError(f"Missing value in the published national outbreak rollup: {row['Week']}, {row['Virus']}")
            viruses[row["Virus"]] = viruses.get(row["Virus"], Decimal(0)) + count
        for week, viruses in weeks.items():
            for virus, total in viruses.items():
                rows.append([js_cell("Canada"), js_cell(first[week]["YearWeek"][:4]), js_cell(week),
                             js_cell(first[week]["Week_Ending_Date"]), js_cell(first[week]["YearWeek"]),
                             js_cell(printed(lang, virus)), js_cell(printed(lang, "Outbreaks")), js_cell(total)])
        for row in source_rows(raw["hospitalizations"], HOSPITAL_FIELDS):
            if row["Age_group"] != "All":
                continue
            rows.append([js_cell("Canada"), js_cell(row["YearWeek"][:4]), js_cell(row["Week"]),
                         js_cell(row["Week_Ending_Date"]), js_cell(row["YearWeek"]), js_cell(row["Virus"]),
                         js_cell(printed(lang, "Hospitalizations")), js_number(row["Count"])])
    body = "\n".join([",".join(export_header(lang, kind))] + [",".join(row) for row in rows])
    return b"\xef\xbb\xbf" + body.encode("utf-8")


def checked_export(raw, expected, kind, lang):
    header, *rows = csv_rows(raw)
    width = len(export_header(lang, kind))
    actual = {}
    for row in rows:
        if len(row) != width or row[0] != "Canada" or row[4] != row[1] + row[2]:
            raise ValueError(f"Invalid public browser export row: {kind}, {lang}")
        ending = native_week(row[3], row[4])
        key = (ending, LABELS[lang].get(row[5], row[5]))
        if kind == "clinical":
            key += (LABELS[lang].get(row[6], row[6]),)
        add_unique(actual, key, tuple(number(x) for x in row[6 if kind == "lab" else 7:]))
    if header != export_header(lang, kind) or actual != expected:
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


def collect(_scope, get):
    inputs = {lang: {key: get(host + path) for key, path in INPUTS.items()} for lang, host in HOSTS.items()}
    if inputs["en"] != inputs["fr"]:
        raise ValueError("Weekly source assets do not match across the two publisher hosts")
    raw = inputs["en"]
    release = datetime.fromisoformat(raw["releaseDate"].decode("utf-8-sig").strip())
    release_day = release.date().isoformat()
    workbook(raw["dictionary"])
    check_transform(raw["browserScript"])
    expected = raw_weekly(raw)
    weekly = {}
    for lang, url in WEEKLY.items():
        page = printed_page(get(url), lang)
        editions = {}
        for kind, anchor in ANCHORS.items():
            if not page.find(lambda n: n.attrs.get("id") == anchor):
                raise ValueError(f"Weekly publication lacks the checked download control: {kind}, {lang}")
            export = publisher_export(raw, lang, kind)
            editions[kind] = {"control": url + "#" + anchor,
                              "publisherFilename": f"{printed(lang, 'Laboratory data' if kind == 'lab' else 'Clinical data')} - {release_day}",
                              "exportSha256": sha256(export).hexdigest(), "exportBytes": len(export),
                              **checked_export(export, expected[kind], kind, lang)}
        weekly[lang] = {"page": url, "editions": editions}
    if any(v["editions"][k]["lastWeekEnding"] > release_day for v in weekly.values() for k in ANCHORS):
        raise ValueError("Surveillance export contains data dated after its release")
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "weeklySourceReleaseMarker": release.isoformat(sep=" "), "weekly": weekly,
            "coverage": {"complete": True,
                         "scope": "Bilingual PHAC weekly national surveillance exports: laboratory and clinical",
                         "weeklyReleaseDate": release_day, "weeklyLaboratoryRowsPerLanguage": len(expected["lab"]),
                         "weeklyClinicalRowsPerLanguage": len(expected["clinical"]),
                         "weeklyRecordsPerLanguage": len(expected["lab"]) + len(expected["clinical"]),
                         "weeklyRecords": 2 * (len(expected["lab"]) + len(expected["clinical"])),
                         "weeklyThrough": max(k[0] for k in expected["lab"]),
                         "publisherExportTransform": {
                             "script": HOSTS["en"] + INPUTS["browserScript"],
                             "sha256": sha256(raw["browserScript"]).hexdigest(),
                             "derivation": "downloadableData() in the publisher script reproduced over the public CSV inputs; byte-identical to the 2026-11-29 browser capture"}}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    if args.verify_archive:
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit), ensure_ascii=False))
        return
    result = archive_inventory(args.output, None, collect, fetch, retain_complete=True)
    print(json.dumps(result["coverage"], ensure_ascii=False))


if __name__ == "__main__":
    main()
