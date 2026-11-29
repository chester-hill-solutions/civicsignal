#!/usr/bin/env python3
"""Reconcile NSERC's bilingual ARTI award index by fiscal and competition filters."""

import argparse
from collections import Counter
import csv
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from importlib import import_module
from io import StringIO
import json
from pathlib import Path
import re
from urllib.parse import parse_qsl, urlencode, urlsplit

from lib.html_tree import cls
from lib.parliament_intake import archive_inventory, replay_inventory


trace = import_module("nserc-arti-award-trace")
COLLECTION = "nserc-arti-awards-inventory"
ORIGIN = "https://nserc-crsng.canada.ca"
PATHS = {"en": "/en/awards-database", "fr": "/fr/base-donnees-subventions-bourses"}
SEARCH = {"en": "Search", "fr": "Rechercher"}
NO_RESULTS = {"en": "No results found.", "fr": "Aucun résultat n'a été trouvé."}
PROGRAMS = {"en": "Applied Research Tools and Instruments Grants",
            "fr": "Subventions d'outils et d'instruments de recherche appliquée"}
PROGRAM_FIELD, PROGRAM_VALUE = "program_2[CARTI ]", "CARTI "
CSV_FIELDS = {"en": ("Name", "Project title", "Amount ($)", "Fiscal year", "Program"),
              "fr": ("Nom", "Project title", "Amount ($)", "Exercice financier", "Programme")}
DETAIL_FIELDS = {
    "en": ("Competition year", "Fiscal year", "Award amount", "Program", "Selection committee"),
    "fr": ("Année de concours", "Exercice financier", "Montant", "Programme", "Comité évaluateur"),
}
COMPETITION_FILTERS = ((1991, 2013), (2014, 2016), (2017, 2022), (2023, 2023), (2024, 2024), (2025, 2025), (2026, 2026))


def query(language, basis=None, years=None, page=1, *, download=False):
    path = PATHS[language] + ("/csv" if download else "")
    parameters = [(f"{basis}_year_from", years[0]), (f"{basis}_year_to", years[1])] if years else []
    parameters.append((PROGRAM_FIELD, PROGRAM_VALUE))
    if not download:
        parameters.append(("op", SEARCH[language]))
        if page > 1:
            parameters.append(("page", page))
    return ORIGIN + path + "?" + urlencode(parameters).replace("+", "%20")


def byte_limit(url):
    parsed = urlsplit(url)
    if f"{parsed.scheme}://{parsed.netloc}" != ORIGIN or parsed.fragment:
        raise ValueError(f"Unexpected NSERC ARTI route: {url}")
    for language, path in PATHS.items():
        if not parsed.query and re.fullmatch(re.escape(path) + r"/[0-9]+", parsed.path):
            return 1024**2
        if parsed.path not in (path, path + "/csv"):
            continue
        entries = parse_qsl(parsed.query, strict_parsing=True)
        parameters = dict(entries)
        if parameters.get(PROGRAM_FIELD) != PROGRAM_VALUE or len(parameters) != len(entries):
            break
        if parsed.path == path + "/csv" and url == query(language, download=True):
            return 1024**2
        basis = years = None
        for candidate in ("fiscal", "competition"):
            lower, upper = (parameters.get(f"{candidate}_year_{bound}", "") for bound in ("from", "to"))
            if not lower and not upper:
                continue
            if not re.fullmatch(r"(?:19|20)\d{2}", lower) or not re.fullmatch(r"(?:19|20)\d{2}", upper) or lower > upper:
                raise ValueError(f"Unexpected NSERC ARTI year filter: {url}")
            basis, years = candidate, (int(lower), int(upper))
        page = parameters.get("page", "1")
        if page.isdecimal() and 1 <= int(page) <= 10 and url == query(language, basis, years, int(page)):
            return 1024**2
        break
    raise ValueError(f"Unexpected NSERC ARTI source query: {url}")


def fetch(url):
    return trace.fetch(url, byte_limit(url))


def text_key(value):
    return " ".join(value.split())


def fiscal_year(value):
    match = re.fullmatch(r"((?:19|20)\d{2})-((?:19|20)\d{2})", value)
    if not match or int(match[2]) != int(match[1]) + 1:
        raise ValueError(f"Invalid NSERC ARTI fiscal-year label: {value}")
    return value


def csv_records(raw, language):
    reader = csv.DictReader(StringIO(raw.decode("utf-8-sig"), newline=""), strict=True)
    fields = CSV_FIELDS[language]
    if tuple(reader.fieldnames or ()) != fields:
        raise ValueError(f"NSERC ARTI CSV headers differ in {language}")
    result = Counter()
    for row in reader:
        if None in row or any(value is None for value in row.values()):
            raise ValueError(f"NSERC ARTI {language} CSV contains an incomplete row")
        name, title, amount, year, program = (row[key] for key in fields)
        if not name or not title or program.replace("’", "'") != PROGRAMS[language]:
            raise ValueError(f"NSERC ARTI {language} CSV contains a row outside the program scope")
        number = Decimal(amount)
        if not number.is_finite() or number < 0:
            raise ValueError(f"NSERC ARTI {language} CSV has an invalid award amount")
        result[text_key(name), text_key(title), number, fiscal_year(year)] += 1
    if not result:
        raise ValueError(f"NSERC ARTI {language} CSV contains no published records")
    return result


def search_page(raw, language):
    if not raw.rstrip().lower().endswith(b"</html>"):
        raise ValueError("NSERC ARTI response is incomplete HTML")
    root, _ = trace.canonical(raw)
    html = root.find(lambda item: item.tag == "html")
    form = root.find(lambda item: cls(item, "block-nserc-connect-awards-database-search-form-block"))
    if not html or html.attrs.get("lang", "").split("-", 1)[0] != language or not form:
        raise ValueError(f"NSERC ARTI search page does not identify the {language} awards database")
    table = form.find(lambda item: item.tag == "table" and item.attrs.get("data-drupal-selector") == "edit-results")
    if not table:
        if NO_RESULTS[language] in form.text():
            return {"start": 0, "end": 0, "total": 0, "pages": 0, "truncated": False, "records": []}
        raise ValueError(f"NSERC ARTI search has no result table or publisher no-results message in {language}")
    caption = table.find(lambda item: item.tag == "caption")
    label = caption.text() if caption else ""
    ranged = re.fullmatch(r"Search results: Showing (\d+) to (\d+) of (\d+) awards?( \(first 10 pages only\))?", label)
    single = re.fullmatch(r"Search results: Showing all (\d+) awards?", label)
    if ranged:
        start, end, total = map(int, ranged.groups()[:3])
    elif single:
        start, end, total = 1, int(single[1]), int(single[1])
    else:
        raise ValueError(f"NSERC ARTI search result caption changed: {label}")
    pages, current = 1, 1
    paginator = form.find(lambda item: item.tag == "gcds-pagination")
    if paginator:
        pages = int(paginator.attrs.get("total-pages", "0"))
        current = int(paginator.attrs.get("current-page", "0"))
    truncated = bool(ranged and ranged[4])
    rows = []
    for tr in table.findall(lambda item: item.tag == "tr"):
        cells = [child for child in tr.children if child.tag == "td"]
        if not cells:
            continue
        if len(cells) != 5:
            raise ValueError("NSERC ARTI search has an unexpected result table width")
        link = cells[1].find(lambda item: item.tag == "a" and item.attrs.get("href"))
        award_url = link.attrs["href"] if link else ""
        identity = re.fullmatch(re.escape(PATHS[language]) + r"/([0-9]+)", award_url)
        amount = re.fullmatch(r"(?:CA\$|\$)(\d+(?:\.\d{1,2})?)", cells[2].text().replace(",", ""))
        if not identity or not amount or cells[4].text().replace("’", "'") != PROGRAMS[language]:
            raise ValueError("NSERC ARTI result lacks a publisher identity, amount or matching program")
        rows.append({"id": identity[1], "url": ORIGIN + award_url, "name": cells[0].text(), "title": link.text(),
                     "amount": str(Decimal(amount[1])), "fiscalYear": fiscal_year(cells[3].text())})
    if not rows or end - start + 1 != len(rows) or not 1 <= start <= end <= total or not 1 <= current <= pages <= 10:
        raise ValueError("NSERC ARTI result rows or page indicators do not reconcile")
    return {"start": start, "end": end, "total": total, "pages": pages, "currentPage": current,
            "truncated": truncated, "records": rows}


def collect_pages(acquire, language, basis, years):
    rows, observations = [], []
    page = search_page(acquire(query(language, basis, years)), language)
    total = page["total"]
    for number in range(1, page["pages"] + 1):
        url = query(language, basis, years, number)
        current = page if number == 1 else search_page(acquire(url), language)
        if len(rows) == total and current["total"] == 0:
            observations.append({"url": url, "publisherNoResults": True})
            continue
        if (current["total"] != total or current["pages"] != page["pages"] or current["truncated"]
                or current["currentPage"] != number or current["start"] != len(rows) + 1):
            raise ValueError(f"NSERC ARTI pagination is incomplete or inconsistent: {url}")
        rows.extend(current["records"])
        observations.append({"url": url, "firstRow": current["start"], "lastRow": current["end"]})
    if len(rows) != total or len({item["id"] for item in rows}) != total:
        raise ValueError(f"NSERC ARTI filtered result IDs are missing or duplicated: {basis} {years}/{language}")
    return {"total": total, "pages": observations, "records": rows}


def row_key(row):
    return text_key(row["name"]), text_key(row["title"]), Decimal(row["amount"]), row["fiscalYear"]


def index_records(records):
    return {row["id"]: (text_key(row["name"]), Decimal(row["amount"]), row["fiscalYear"]) for row in records}


def award_detail(raw, row, language):
    root, canonical = trace.canonical(raw)
    html = root.find(lambda item: item.tag == "html")
    main = root.find(lambda item: item.tag == "main")
    if (not raw.rstrip().lower().endswith(b"</html>") or canonical != [row["url"]] or not main
            or not html or html.attrs.get("lang", "").split("-", 1)[0] != language):
        raise ValueError(f"NSERC award detail identity differs from the fiscal result: {row['url']}")
    fields = {}
    for item in main.findall(lambda node: cls(node, "award-db-item")):
        label = item.find(lambda node: cls(node, "award-db-item-label"))
        value = item.find(lambda node: cls(node, "award-db-item-value"))
        if label and value:
            fields[label.text()] = value.text()
    competition, fiscal, amount, programme, committee = (fields.get(label, "") for label in DETAIL_FIELDS[language])
    application_id = fields.get("Application ID")
    amount_value = re.fullmatch(r"(?:CA\$|\$)(\d+(?:\.\d{1,2})?)", amount.replace(",", ""))
    if (not re.fullmatch(r"(?:19|20)\d{2}", competition) or not application_id or fiscal != row["fiscalYear"]
            or programme.replace("’", "'") != PROGRAMS[language] or not amount_value
            or Decimal(amount_value[1]) != Decimal(row["amount"])):
        raise ValueError(f"NSERC award detail fields differ from the fiscal result: {row['url']}")
    return {"url": row["url"], "applicationId": application_id, "competitionYear": int(competition),
            "fiscalYear": fiscal, "amount": row["amount"], "selectionCommittee": committee or None}


def collect(_scope, acquire):
    inventories = {}
    for lang in PATHS:
        denominator = search_page(acquire(query(lang)), lang)
        exports = csv_records(acquire(query(lang, download=True)), lang)
        if denominator["total"] != exports.total():
            raise ValueError(f"NSERC ARTI unfiltered count and CSV disagree in {lang}")
        years = sorted({item[3] for item in exports})
        fiscal, competition = {}, {}
        for year in years:
            start = int(year[:4])
            scope = collect_pages(acquire, lang, "fiscal", (start, start))
            if any(row["fiscalYear"] != year for row in scope["records"]):
                raise ValueError(f"NSERC ARTI fiscal result includes another year: {year}/{lang}")
            fiscal[year] = scope
        records = [row for scope in fiscal.values() for row in scope["records"]]
        if Counter(map(row_key, records)) != exports or len(index_records(records)) != denominator["total"]:
            raise ValueError(f"NSERC ARTI fiscal ID queries do not reproduce every published CSV row in {lang}")
        record_keys = {row["id"]: row_key(row) for row in records}
        assigned = set()
        for start, end in COMPETITION_FILTERS:
            scope = collect_pages(acquire, lang, "competition", (start, end))
            by_id = {row["id"]: row_key(row) for row in scope["records"]}
            if assigned.intersection(by_id) or any(record_keys.get(key) != value for key, value in by_id.items()):
                raise ValueError(f"NSERC ARTI competition filters disagree with fiscal identities in {lang}")
            assigned.update(by_id)
            competition[f"{start}-{end}" if start != end else str(start)] = {
                "total": scope["total"], "pages": scope["pages"], "awardIds": list(by_id),
                "firstPageUrl": query(lang, "competition", (start, end)),
            }
        inventories[lang] = {"total": len(records), "totalAmountCad": str(sum((Decimal(row["amount"]) for row in records), Decimal(0))),
                             "unfilteredPageLimit": denominator["truncated"], "fiscalYears": fiscal,
                             "competitionFilters": competition, "awardsOutsideCompetitionFilters": sorted(set(record_keys) - assigned)}
    en, fr = inventories["en"], inventories["fr"]
    if (en["total"] != fr["total"] or en["awardsOutsideCompetitionFilters"] != fr["awardsOutsideCompetitionFilters"]
            or any(set(en["competitionFilters"][key]["awardIds"]) != set(fr["competitionFilters"][key]["awardIds"])
                   for key in en["competitionFilters"])):
        raise ValueError("NSERC bilingual ARTI award totals or competition IDs differ")
    for year, scope in en["fiscalYears"].items():
        if index_records(scope["records"]) != index_records(fr["fiscalYears"][year]["records"]):
            raise ValueError(f"NSERC ARTI bilingual award IDs, names or values differ: {year}")
    details = {}
    outside_filters = en["awardsOutsideCompetitionFilters"]
    for lang, edition in inventories.items():
        rows = {row["id"]: row for scope in edition["fiscalYears"].values() for row in scope["records"]}
        for identity in outside_filters:
            row = rows[identity]
            details.setdefault(identity, {})[lang] = award_detail(acquire(row["url"]), row, lang)
    for identity, editions in details.items():
        if any(editions["en"][key] != editions["fr"][key] for key in ("applicationId", "competitionYear", "fiscalYear", "amount")):
            raise ValueError(f"NSERC ARTI award details disagree between languages: {identity}")
    return {"collection": COLLECTION, "schemaVersion": 1, "observedAt": datetime.now(timezone.utc).isoformat(),
            "coverage": {"complete": True, "programFilter": PROGRAM_VALUE, "publishedAwardsPerLanguage": en["total"],
                         "publishedAmountCad": en["totalAmountCad"],
                         "countsByFiscalYear": {year: scope["total"] for year, scope in en["fiscalYears"].items()},
                         "countsByCompetitionFilter": {key: value["total"] for key, value in en["competitionFilters"].items()},
                         "awardsOutsideCompetitionFilters": outside_filters,
                         "outsideFilterAwardsWithPublisherDetails": len(details)},
            "editions": inventories, "publisherDetailsOutsideCompetitionFilters": details}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--output", type=Path)
    modes.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        if args.output:
            archive_inventory(args.output, None, collect, fetch, retain_complete=True)
        proof = replay_inventory(args.output or args.verify_archive, COLLECTION, collect, byte_limit)
    except (OSError, ValueError, KeyError, TypeError, csv.Error, InvalidOperation) as error:
        parser.error(str(error))
    print(json.dumps(proof, ensure_ascii=False))


if __name__ == "__main__":
    main()
