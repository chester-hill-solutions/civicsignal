#!/usr/bin/env python3
"""Archive and replay Finance Canada's bilingual tax expenditure tables."""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.committee_submissions import read_xlsx_rows
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "federal-tax-expenditures"
YEAR = 2026
PACKAGE = "0849a2c8-e65f-4874-a978-952029f39c11"
API = "https://open.canada.ca/data/api/3/action/package_show?id=" + PACKAGE
DOWNLOAD_ROOT = f"https://open.canada.ca/data/dataset/{PACKAGE}/resource/"
MAX_BYTES = 2 * 1024 * 1024
RESOURCES = {
    "en": {
        "tables": ("6b509278-b0aa-4e41-8faf-44bf6565e4f1", "data-tables-e.xlsx"),
        "dictionary": ("5683a598-ce89-42fb-ae04-994227e474c8", "data-tables-metadata-e.xlsx"),
    },
    "fr": {
        "tables": ("c2cfb9a6-5d73-471b-bcbc-aab14c7d28a4", "donnees-tableaux-f.xlsx"),
        "dictionary": ("6a13457e-8333-4ca7-8926-b81d6fba9403", "donnees-tableaux-metadonnees-f.xlsx"),
    },
}
REPORTS = {
    "en": f"https://www.canada.ca/en/department-finance/services/publications/federal-tax-expenditures/{YEAR}.html",
    "fr": f"https://www.canada.ca/fr/ministere-finances/services/publications/depenses-fiscales/{YEAR}.html",
}
HEADERS = {
    "en": ("MEASURE", "GROUP", "SUBJECT", "CATEGORY", "TAX", "DETAILS"),
    "fr": ("MESURE", "GROUPE", "THÈME", "CATÉGORIE", "IMPÔT OU TAXE", "DÉTAILS"),
}
GROUPS = {
    "Tax expenditure": "tax-expenditure",
    "Dépenses fiscales": "tax-expenditure",
    "Tax measure other than tax expenditure": "other-tax-measure",
    "Mesures fiscales ne constituant pas des dépenses fiscales": "other-tax-measure",
    "Refundable tax credit classified as transfer payment": "refundable-credit-transfer-payment",
    "Crédits d'impôt remboursables classés comme des paiements de transfert": "refundable-credit-transfer-payment",
}
AMOUNT_MARKERS = {
    "–": "not-in-effect", "-": "not-in-effect", "X": "confidential",
    "n.a.": "unavailable", "n.d.": "unavailable", "S": "below-reporting-threshold", "F": "below-reporting-threshold",
}


def resource_url(resource, filename):
    return f"{DOWNLOAD_ROOT}{resource}/download/{filename}"


def fetch(url):
    resource = next((resource for edition in RESOURCES.values() for resource, filename in edition.values()
                     if resource_url(resource, filename) == url), None)
    if url != API and resource is None:
        raise ValueError("Unregistered tax expenditure source URL")

    class Redirects(HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            target = urlsplit(newurl)
            if (resource is None or target.scheme != "https" or target.netloc != "opencanada.blob.core.windows.net"
                    or not target.path.startswith(f"/opengovprod/resources/{resource}/")):
                raise ValueError("Tax expenditure download redirected outside its official resource")
            return super().redirect_request(req, fp, code, msg, headers, newurl)

    request = Request(url, headers={"User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
    with build_opener(Redirects()).open(request, timeout=30) as response:
        body = response.read(MAX_BYTES + 1)
        if response.status != 200 or not 0 < len(body) <= MAX_BYTES:
            raise ValueError("Invalid tax expenditure response")
    return body


def worksheet(body):
    rows = list(read_xlsx_rows(body))
    if not rows or len({name for name, _, _ in rows}) != 1:
        raise ValueError("Expected one populated tax expenditure worksheet")
    return rows


def amounts(values, years):
    output = {}
    for year, value in zip(years, values, strict=True):
        if value in AMOUNT_MARKERS:
            output[year] = {"status": AMOUNT_MARKERS[value], "publishedValue": value}
        elif re.fullmatch(r"-?\d+(?:\.\d+)?", value):
            output[year] = {"status": "reported", "publishedValue": value}
        else:
            raise ValueError(f"Unrecognized tax expenditure amount: {value}")
    return output


def parse_tables(body, language, url):
    (sheet, _, heading), *rows = worksheet(body)
    columns = tuple(value for _, value in heading)
    years = columns[6:]
    columns_ref = tuple(re.sub(r"\d+$", "", reference) for reference, _ in heading)
    if (columns[:6] != HEADERS[language] or not years or len(years) != len(set(years))
            or not all(re.fullmatch(r"20\d\d", year) for year in years)
            or YEAR not in map(int, years) or years != tuple(sorted(years))):
        raise ValueError(f"Unexpected tax expenditure columns for {language}")
    records = []
    for _, row, cells in rows:
        if not row.isdecimal() or tuple(reference.removesuffix(row) for reference, _ in cells) != columns_ref:
            raise ValueError(f"Tax expenditure row {row} differs from its worksheet columns")
        labels, values = [value for _, value in cells[:6]], [value for _, value in cells[6:]]
        measure, group, subject, category, tax, details = labels
        if group not in GROUPS:
            raise ValueError(f"Unrecognized tax expenditure group: {group}")
        records.append({
            "id": f"{YEAR}/{language}/{row}", "language": language, "measure": measure, "group": GROUPS[group],
            "publisherGroup": group, "subject": subject, "category": category, "tax": tax, "details": details,
            "amountBasis": "publisher-estimate-or-projection", "unit": "CAD-millions", "years": amounts(values, years),
            "sourceUrl": url, "sourceLocation": {"worksheet": sheet, "row": int(row)}, "reportUrl": REPORTS[language],
        })
    if not records or len({entry["id"] for entry in records}) != len(records):
        raise ValueError(f"Tax expenditure worksheet has missing or duplicate rows for {language}")
    return list(years), records


def collect(_scope, acquire):
    catalogue = json.loads(acquire(API))
    package = catalogue["result"]
    if (catalogue.get("success") is not True or package.get("id") != PACKAGE
            or package.get("organization", {}).get("name") != "fin" or not package["title"].endswith(str(YEAR))):
        raise ValueError("Tax expenditure catalogue edition or publisher changed")
    resources = {entry["id"]: entry for entry in package["resources"]}
    if len(resources) != len(package["resources"]):
        raise ValueError("Duplicate tax expenditure resource ID")
    editions, records = {}, []
    for language, selected in RESOURCES.items():
        sources = {}
        for kind, (resource, filename) in selected.items():
            entry = resources[resource]
            url = resource_url(resource, filename)
            if entry.get("format") != "XLSX" or entry.get("language") != [language] or entry.get("url") != url:
                raise ValueError(f"Unexpected {language} tax expenditure {kind} resource")
            sources[kind] = (url, acquire(url))
        dictionary_url, dictionary_body = sources["dictionary"]
        dictionary = [[cell for _, cell in cells] for _, _, cells in worksheet(dictionary_body)]
        if not any(row[-1] == str(YEAR) for row in dictionary) or not any(
                row[-1] == REPORTS[language] for row in dictionary):
            raise ValueError(f"Tax expenditure dictionary does not identify the official {language} report")
        years, rows = parse_tables(sources["tables"][1], language, sources["tables"][0])
        records.extend(rows)
        editions[language] = {"rows": len(rows), "years": years, "dictionaryUrl": dictionary_url,
                              "reportUrl": REPORTS[language], "dictionary": dictionary}
    if editions["en"]["years"] != editions["fr"]["years"]:
        raise ValueError("Tax expenditure editions report different fiscal years")
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "reportYear": YEAR, "catalogueUrl": API, "editions": editions, "records": records,
            "coverage": {"complete": True, "reportYear": YEAR, "matchedTranslationRecords": None,
                         "rowsByLanguage": {language: edition["rows"] for language, edition in editions.items()}}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    if args.output:
        result = archive_inventory(args.output, None, collect, fetch)
        print(json.dumps({"collection": COLLECTION, "coverage": result["coverage"]}))
    else:
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, collect, lambda _url: MAX_BYTES)))


if __name__ == "__main__":
    main()
