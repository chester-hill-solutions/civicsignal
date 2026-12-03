#!/usr/bin/env python3
"""Archive the recorded PHAC chronic CCDSS detailed series from the hosted CCDSS API.

Recorded scope (docs/evidence/2026-11-29/health-surveillance-exports-replay.json):
the diabetes-mellitus-combined-excluding-gestational, crude-prevalence,
age-one-and-over detailed table, 14 geographies x 3 sexes x recorded fiscal
years through fiscal 2023-24, bilingual. The recorded route
(/ccdss/data-tool/ + /ccdss/Download.aspx?i=1&s=5&b=t&l=eng) now 301s/302s to
dead pages; the current publisher app is a JavaScript dashboard over
https://health-infobase.canada.ca/api/CCDSS_v2025/query. The recorded download
is rowsToCsv(); this collector reproduces the recorded detailed export rows.

One bounded query per run. No discovered URLs, no redirects, no secrets.
Standalone collection "chronic-ccdss"; NOT part of health-surveillance-exports.
"""

import argparse
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
import json
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.http_retry import retry_http
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "chronic-ccdss"
LANGUAGES = ("en", "fr")

# The single bounded hosted source. Nothing else is fetched.
API_HOST = "https://health-infobase.canada.ca"
API_ROOT = API_HOST + "/api/CCDSS_v2025"
API_URL = API_ROOT + "/query"
API_TABLE = "data"
DIS_ID = "1"          # Diabetes mellitus (types combined), excluding gestational diabetes
INDICATOR = "2"       # Crude prevalence, percent, age one year and older (recorded measure s=5 / "Crude prevalence")
AGE_GROUP = "1+"      # recorded Age group type "Total", Age group "1+"
AGE_GROUP_TYPE = "Total"
CONDITION_EN = "Diabetes mellitus (types combined), excluding gestational diabetes"
CONDITION_FR = "Diabète sucré (types combinés), excluant le diabète gestationnel"
MEASURE_EN = "Crude prevalence, percent, age one year and older"
MEASURE_FR = "Prévalence brute, pourcentage, 1 an et plus"
# Recorded original selection, kept as provenance (route is dead; see module docstring).
RECORDED_ROUTES = {
    "conditionParameter": "i=1",
    "measureParameter": "s=5",
    "tableParameter": "b=t",
    "en": "https://health-infobase.canada.ca/ccdss/Download.aspx?i=1&s=5&b=t&l=eng",
    "fr": "https://sante-infobase.canada.ca/scsmc/Download.aspx?i=1&s=5&b=t&l=fra",
    "page": "https://health-infobase.canada.ca/ccdss/data-tool/?G=00&M=5&V=1",
}
RECORDED_EVIDENCE = "docs/evidence/2026-11-29/health-surveillance-exports-replay.json"

MAX_BYTES = 8 * 1024 * 1024   # the full indicator=2 response is ~2.2 MB; fail closed above this
TIMEOUT = 40

# 14 listed geographies (PT codes), recorded English and French names.
GEOGRAPHIES = (
    ("CA", "Canada", "Canada"),
    ("NL", "Newfoundland and Labrador", "Terre-Neuve-et-Labrador"),
    ("PE", "Prince Edward Island", "Île-du-Prince-Édouard"),
    ("NS", "Nova Scotia", "Nouvelle-Écosse"),
    ("NB", "New Brunswick", "Nouveau-Brunswick"),
    ("QC", "Quebec", "Québec"),
    ("ON", "Ontario", "Ontario"),
    ("MB", "Manitoba", "Manitoba"),
    ("SK", "Saskatchewan", "Saskatchewan"),
    ("AB", "Alberta", "Alberta"),
    ("BC", "British Columbia", "Colombie-Britannique"),
    ("YT", "Yukon", "Yukon"),
    ("NT", "Northwest Territories", "Territoires du Nord-Ouest"),
    ("NU", "Nunavut", "Nunavut"),
)
PTS = tuple(pt for pt, _, _ in GEOGRAPHIES)
GEO_NAMES = {"en": {pt: en for pt, en, _ in GEOGRAPHIES}, "fr": {pt: fr for pt, _, fr in GEOGRAPHIES}}
SEXES = ("B", "F", "M")
SEX_NAMES = {
    "en": {"B": "Both sexes", "F": "Females", "M": "Males"},
    "fr": {"B": "Hommes et femmes", "F": "Femmes", "M": "Hommes"},
}

HEADERS = {
    "en": ["Geography", "Sex", "Age group type", "Age group", "Fiscal year", "Prevalence (%)", "Standard Error",
           "Lower 95%_CI", "Upper 95%_CI", "Prevalence CV (%)", "Case counts", "Population"],
    "fr": ["Géographie", "Sexe", "Type de groupe d'âge", "Groupe d'âge", "Année financière", "prévalence (%)",
           "Écart type", "IC 95% inférieur", "IC 95% supérieur", "prévalence CV (%)", "Nombre de cas", "Population"],
}
NUMERIC_FIELDS = ("prevalence", "standardError", "lowerCI", "upperCI", "cv", "cases", "population")
SOURCE_NUMERIC = ("value", "standardError", "lower", "upper", "RateCV", "num", "den")
HIDDEN_FLAGS = ("1", "3", "4")   # suppressed / not submitted / under review -> no publishable value
KNOWN_FLAGS = ("0", *HIDDEN_FLAGS)

# Recorded fiscal years in scope (source list; not a row count). COVID-starred years preserved.
FISCAL_YEARS = (
    "2000-2001", "2001-2002", "2002-2003", "2003-2004", "2004-2005", "2005-2006",
    "2006-2007", "2007-2008", "2008-2009", "2009-2010", "2010-2011", "2011-2012",
    "2012-2013", "2013-2014", "2014-2015", "2015-2016", "2016-2017", "2017-2018",
    "2018-2019", "2019-2020", "2020-2021", "2021-2022", "2022-2023", "2023-2024",
)
COVID_YEARS = ("2020-2021", "2021-2022", "2022-2023")   # recorded starred years


def source_query():
    """Exactly one bounded SELECT against the hosted cube."""
    sql = f"SELECT * FROM {API_TABLE} WHERE dis_id = {DIS_ID} AND indicator = {INDICATOR}"
    return API_URL + "?" + urlencode({"q": sql})


SOURCE_URLS = (source_query(),)   # BOUNDS-style allow-list: exactly this API URL


def byte_limit(url):
    if url not in SOURCE_URLS:
        raise ValueError(f"Unregistered chronic CCDSS source: {url}")
    return MAX_BYTES


class ExactUrl(HTTPRedirectHandler):
    """Refuse redirects instead of following to a different document."""

    def redirect_request(self, request, stream, code, message, headers, target):
        raise ValueError(f"Unexpected chronic CCDSS source redirect: {request.full_url} -> {target}")


def fetch_bounded(url, maximum):
    request = Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with build_opener(ExactUrl()).open(request, timeout=TIMEOUT) as response:
        body = response.read(maximum + 1)
        status = response.status
        size = response.headers.get("Content-Length")
    if status != 200 or not 0 < len(body) <= maximum:
        raise ValueError(f"Invalid or incomplete chronic CCDSS source: {url}")
    if size is not None and int(size) != len(body):
        raise ValueError(f"Incomplete chronic CCDSS source (Content-Length {size} != {len(body)}): {url}")
    return body


def fetch(url):
    return retry_http(url, lambda: fetch_bounded(url, byte_limit(url)))


def hidden_flag(flag):
    return str(flag).strip() in HIDDEN_FLAGS


def _numeric(value, field, where):
    text = "" if value is None else str(value).strip()
    if text == "":
        return None
    try:
        checked = Decimal(text)
    except InvalidOperation as error:
        raise ValueError(f"Invalid chronic CCDSS numeric {field}={text!r}: {where}") from error
    if not checked.is_finite() or checked < 0:
        raise ValueError(f"Invalid chronic CCDSS numeric {field}={text!r}: {where}")
    return text


def fiscal_label(year):
    """fiscal year start '2000' -> recorded '2000–2001'; recorded COVID-starred years keep '*'."""
    start = int(year)
    label = f"{start}–{start + 1}"
    return label + ("*" if label.replace("–", "-") in COVID_YEARS else "")


def _recorded_fiscal(label):
    return label.rstrip("*").replace("–", "-")


def select_rows(payload):
    """Validate the bounded API response and keep recorded age-1+ rows."""
    if not isinstance(payload, list):
        raise ValueError("Chronic CCDSS API response is not a JSON array")
    source_total = len(payload)
    selected = []
    seen = set()
    for row in payload:
        if not isinstance(row, dict):
            raise ValueError("Chronic CCDSS API row is not an object")
        for key in ("pt", "dis_id", "indicator", "year", "sex", "age", "flag", *SOURCE_NUMERIC):
            if key not in row:
                raise ValueError(f"Chronic CCDSS API row missing field {key!r}")
        if str(row["dis_id"]).strip() != DIS_ID or str(row["indicator"]).strip() != INDICATOR:
            raise ValueError("Chronic CCDSS API returned an unselected condition or measure")
        pt = str(row["pt"]).strip().upper()
        sex = str(row["sex"]).strip().upper()
        year = str(row["year"]).strip()
        if pt not in PTS:
            raise ValueError(f"Chronic CCDSS API returned unknown geography {pt!r}")
        if sex not in SEXES:
            raise ValueError(f"Chronic CCDSS API returned unknown sex {sex!r}")
        if not year.isdigit() or len(year) != 4:
            raise ValueError(f"Chronic CCDSS API returned unknown year {year!r}")
        if str(row["age"]).strip() != AGE_GROUP:
            continue   # other age breakdowns are outside the recorded scope
        label = fiscal_label(year)
        key = (pt, sex, label)
        if key in seen:
            raise ValueError(f"Duplicate chronic CCDSS source row: {key}")
        seen.add(key)
        flag = str(row["flag"]).strip()
        if flag not in KNOWN_FLAGS:
            raise ValueError(f"Unknown chronic CCDSS flag {flag!r}")
        hidden = hidden_flag(flag)
        numeric = {field: (None if hidden else _numeric(row[src], field, str(key)))
                   for field, src in zip(NUMERIC_FIELDS, SOURCE_NUMERIC)}
        if hidden:
            if any(row.get(src) is not None and str(row.get(src)).strip() != "" for src in SOURCE_NUMERIC):
                raise ValueError(f"Flagged chronic CCDSS row carries values: {key}")
        elif numeric["population"] in (None, "0") or numeric["cases"] is None or numeric["prevalence"] is None:
            raise ValueError(f"Unflagged chronic CCDSS row lacks publishable values: {key}")
        selected.append({"pt": pt, "sex": sex, "fiscalYear": label, "year": year, "flag": flag, **numeric})
    return source_total, selected


def build_records(selected):
    """Ordered recorded scope; one record per language per (geography, sex, fiscal year)."""
    scope = [r for r in selected if _recorded_fiscal(r["fiscalYear"]) in FISCAL_YEARS]
    # verify against source totals (not a hard-coded count): every recorded source cell must be present
    expected = len(PTS) * len(SEXES) * len(FISCAL_YEARS)
    source_keys = {(pt, sex, year) for pt in PTS for sex in SEXES for year in FISCAL_YEARS}
    present = {(r["pt"], r["sex"], _recorded_fiscal(r["fiscalYear"])) for r in scope}
    missing = source_keys - present
    if missing:
        raise ValueError(f"Recorded chronic CCDSS scope missing {len(missing)} source cells, e.g. {sorted(missing)[:3]}")
    order = {pt: i for i, pt in enumerate(PTS)}
    order_year = {label: i for i, label in enumerate(FISCAL_YEARS)}
    scope.sort(key=lambda r: (order[r["pt"]], SEXES.index(r["sex"]), order_year[_recorded_fiscal(r["fiscalYear"])]))
    records = []
    for lang in LANGUAGES:
        for r in scope:
            records.append({
                "language": lang,
                "geographyId": r["pt"],
                "geography": GEO_NAMES[lang][r["pt"]],
                "sex": r["sex"],
                "sexName": SEX_NAMES[lang][r["sex"]],
                "ageGroupType": AGE_GROUP_TYPE,
                "ageGroup": AGE_GROUP,
                "fiscalYear": r["fiscalYear"],
                "prevalence": r["prevalence"],
                "standardError": r["standardError"],
                "lowerCI": r["lowerCI"],
                "upperCI": r["upperCI"],
                "cv": r["cv"],
                "cases": r["cases"],
                "population": r["population"],
                "flag": r["flag"],
                "suppressed": hidden_flag(r["flag"]),
            })
    return records, expected, len(scope)


def csv_cell(value):
    """rowsToCsv-style escaping; blank numeric stays blank; source numeric text preserved."""
    if value is None:
        return ""
    text = str(value)
    if any(c in text for c in '",\n\r'):
        return '"' + text.replace('"', '""') + '"'
    return text


def rows_to_csv(records, lang):
    """Reproduce recorded per-language detailed export rows (rowsToCsv-style CSV)."""
    lines = [",".join(HEADERS[lang])]
    for r in records:
        if r["language"] != lang:
            continue
        row = [
            r["geography"], r["sexName"], r["ageGroupType"], r["ageGroup"], r["fiscalYear"],
            r["prevalence"] or "", r["standardError"] or "", r["lowerCI"] or "", r["upperCI"] or "",
            r["cv"] or "", r["cases"] or "", r["population"] or "",
        ]
        lines.append(",".join(csv_cell(c) for c in row))
    return "\n".join(lines).encode("utf-8")


def collect(_scope, acquire):
    raw = acquire(source_query())
    try:
        payload = json.loads(raw.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ValueError(f"Chronic CCDSS API returned invalid JSON: {source_query()}") from error
    source_total, selected = select_rows(payload)
    records, expected, in_scope_source = build_records(selected)
    per_language = {lang: sum(1 for r in records if r["language"] == lang) for lang in LANGUAGES}
    if len(records) != 2 * expected or any(n != expected for n in per_language.values()):
        raise ValueError(f"Chronic CCDSS scope count mismatch: {per_language}, expected {expected} per language")
    by_key = {}   # cross-language numeric parity on the language-independent source key
    for r in records:
        key = (r["geographyId"], r["sex"], r["fiscalYear"])
        numerics = tuple(r[f] for f in NUMERIC_FIELDS)
        if key in by_key and by_key[key] != numerics:
            raise ValueError(f"Bilingual chronic CCDSS numeric parity failed: {key}")
        by_key[key] = numerics
    blank = sum(1 for r in records for f in NUMERIC_FIELDS if r[f] is None)
    flagged = sum(1 for r in records if r["suppressed"])
    selected_total = len(selected)
    return {
        "schemaVersion": 1,
        "collection": COLLECTION,
        "observedAt": datetime.now(timezone.utc).isoformat(),
        "records": records,
        "condition": {"disId": DIS_ID, "en": CONDITION_EN, "fr": CONDITION_FR,
                      "recorded": "Diabetes, combined types excluding gestational"},
        "measure": {"indicator": INDICATOR, "en": MEASURE_EN, "fr": MEASURE_FR,
                    "recorded": "Crude prevalence, percent, age one year and older", "ageGroup": AGE_GROUP,
                    "ageGroupType": AGE_GROUP_TYPE, "unit": "percent", "recordedMeasureParameter": "s=5",
                    "recordedConditionParameter": "i=1", "recordedTableParameter": "b=t"},
        "languages": list(LANGUAGES),
        "recordedRoutes": RECORDED_ROUTES,
        "recordedEvidence": RECORDED_EVIDENCE,
        "recordedDownload": "rowsToCsv()",
        # archive_inventory appends "sources"; replay pops it before comparing.
        "coverage": {
            "complete": True,
            "scope": "Recorded chronic CCDSS detailed series reproduced from the hosted CCDSS_v2025 cube",
            "recordsPerLanguage": per_language,
            "recordsPerLanguageExpected": expected,
            "geographies": len(PTS),
            "sexes": list(SEXES),
            "fiscalYears": [fiscal_label(y[:4]) if len(y) == 9 else y for y in FISCAL_YEARS],
            "fiscalThrough": "2023-2024",
            "sourceTotalRows": source_total,
            "sourceSelectedRows": selected_total,
            "sourceRowsInRecordedScope": in_scope_source,
            "sourceYearsBeyondRecordedScope": sorted({_recorded_fiscal(r["fiscalYear"]) for r in selected} - set(FISCAL_YEARS)),
            "blankNumericCells": blank,
            "flaggedRowsPerLanguage": flagged // len(LANGUAGES),
            "bilingualNumericParity": True,
        },
    }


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
    print(json.dumps({"collection": COLLECTION, "coverage": result["coverage"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
