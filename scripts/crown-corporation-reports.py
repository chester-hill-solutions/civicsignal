#!/usr/bin/env python3
"""Archive the Treasury Board Crown corporation roster and consolidated releases."""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "crown-corporation-reports"
ORIGIN = "https://www.canada.ca"
ROSTER = {
    "en": ORIGIN + "/en/treasury-board-secretariat/services/guidance-crown-corporations/list-crown-corporations.html",
    "fr": ORIGIN + "/fr/secretariat-conseil-tresor/services/directives-pour-societes-etat/liste-societes-etat.html",
}
INDEX = {
    "en": ORIGIN + "/en/treasury-board-secretariat/services/reporting-government-spending/inventory-government-organizations/"
                   "crown-corporations-financial-data.html",
    "fr": ORIGIN + "/fr/secretariat-conseil-tresor/services/etablissement-rapports-depenses/"
                   "inventaire-organisations-gouvernement/donnees-financieres-societes-etat.html",
}
DIRECTORIES = {lang: url.removesuffix(".html") + "/" for lang, url in INDEX.items()}
LABEL = {"en": "Consolidated Financial Data", "fr": "Données financières consolidées"}
ROSTER_TITLE = {"en": "List of Crown corporations", "fr": "Liste des sociétés d’État"}
AMOUNTS_MARKER = {"en": "thousands of dollars", "fr": "milliers de dollars"}
PERIOD_WORDS = {
    "en": {"first quarter": "Q1", "second quarter": "Q2", "third quarter": "Q3", "annual report": "annual"},
    "fr": {"premier trimestre": "Q1", "deuxième trimestre": "Q2", "troisième trimestre": "Q3", "rapport annuel": "annual"},
}
MAX_BYTES = 2_000_000


def period_key(url, language):
    if not url.startswith(DIRECTORIES[language]):
        raise ValueError(f"Crown financial report is outside its archive: {url}")
    basename = url.removeprefix(DIRECTORIES[language])
    if not re.fullmatch(r"[a-z0-9-]+\.html", basename):
        raise ValueError(f"Invalid Crown financial report URL: {url}")
    fiscal = re.search(r"(20\d{2})-(20\d{2})", basename)
    period = re.search(r"-(?:q|t)([1-3])\.html$", basename)
    if period:
        release = "Q" + period[1]
    else:
        words = basename.replace("-", " ")
        release = next((code for label, code in PERIOD_WORDS[language].items()
                        if label.replace("è", "e") in words), None)
    if not fiscal or int(fiscal[2]) != int(fiscal[1]) + 1 or not release:
        raise ValueError(f"Unrecognized Crown financial report period: {url}")
    return f"{fiscal[0]}/{release}"


def byte_limit(url):
    if url not in {*ROSTER.values(), *INDEX.values()}:
        language = next((lang for lang, directory in DIRECTORIES.items() if url.startswith(directory)), None)
        if not language:
            raise ValueError(f"Unexpected Crown corporation source: {url}")
        period_key(url, language)
    return MAX_BYTES


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch(url):
    maximum = byte_limit(url)
    request = Request(url, headers={"User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
    with build_opener(NoRedirect()).open(request, timeout=30) as response:
        body = response.read(maximum + 1)
        if response.status != 200 or not 0 < len(body) <= maximum:
            raise ValueError(f"Invalid Crown corporation source response: {url}")
    return body


def document(body, language, url):
    page = tree(body.decode("utf-8-sig"))
    html = page.find(lambda node: node.tag == "html")
    main = page.find(lambda node: node.tag == "main")
    title = main.find(lambda node: node.tag == "h1") if main else None
    if not html or html.attrs.get("lang", "").split("-")[0] != language or not title:
        raise ValueError(f"Invalid Crown corporation HTML language or heading: {url}")
    return page, main, title.text()


def cells(row, tags=("td",)):
    return [cell for cell in row.children if cell.tag in tags]


def printed_release(label, language):
    text = label.casefold()
    if language == "fr" and "rapports annuels" in text:
        return "annual"
    return next((code for phrase, code in PERIOD_WORDS[language].items() if phrase in text), None)


def roster(body, language):
    url = ROSTER[language]
    _, main, title = document(body, language, url)
    table = main.find(lambda node: node.tag == "table")
    if title != ROSTER_TITLE[language] or not table:
        raise ValueError(f"Crown roster heading or table is missing: {url}")
    entries = []
    for line in table.findall(lambda node: node.tag == "tr"):
        row = cells(line)
        if len(row) != 4:
            continue
        label = row[0].find(lambda node: node.tag == "a" and node.attrs.get("href"))
        if label is None or not all(cell.text() for cell in row):
            raise ValueError(f"Crown roster contains an incomplete named issuer: {url}")
        entries.append({"name": row[0].text(), "issuerUrl": urljoin(url, label.attrs["href"]),
                        "schedule": row[1].text(), "financialYearEnd": row[2].text(),
                        "responsibleMinister": row[3].text(), "citationUrl": url})
    if not entries or len({row["name"] for row in entries}) != len(entries):
        raise ValueError(f"Empty or duplicated Crown issuer list: {url}")
    return entries


def report_index(body, language):
    url = INDEX[language]
    _, main, _ = document(body, language, url)
    result = {}
    for link in main.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
        if not link.text().startswith(LABEL[language]):
            continue
        target = urljoin(url, link.attrs["href"])
        period = period_key(target, language)
        if period in result:
            raise ValueError(f"Duplicate Crown financial report date and release: {target}")
        release = printed_release(link.text(), language)
        result[period] = {"citationUrl": target, "indexLabel": link.text(), "wordedIndexRelease": release,
                          "indexLabelDisagrees": release is not None and release != period.split("/")[1]}
    if not result:
        raise ValueError(f"Empty Crown corporation financial report index: {url}")
    return result


def financial_report(body, language, url, period, alternate):
    page, main, title = document(body, language, url)
    fiscal, release = period.split("/")
    folded = title.casefold()
    if fiscal[:4] not in title or AMOUNTS_MARKER[language] not in folded:
        raise ValueError(f"Crown report title does not confirm fiscal year and units: {url}")
    reciprocal = page.find(lambda node: node.tag == "a"
                           and urljoin(url, node.attrs.get("href", "")) == alternate)
    tables = []
    for table in main.findall(lambda node: node.tag == "table"):
        rows = [[cell.text() for cell in cells(row, ("th", "td"))]
                for row in table.findall(lambda node: node.tag == "tr")]
        nonempty = [row for row in rows if any(row)]
        if nonempty:
            tables.append(nonempty)
    if reciprocal is None:
        raise ValueError(f"Crown report does not link its paired language edition: {url}")
    if not tables:
        raise ValueError(f"Crown report contains no financial table: {url}")
    return {"title": title, "release": release, "currencyScale": "thousand-dollar",
            "alternateEditionUrl": alternate,
            "wordedReportRelease": printed_release(title, language),
            "tableRows": [len(rows) for rows in tables], "printedTables": tables}


def collect(_scope, acquire):
    rosters = {lang: roster(acquire(url), lang) for lang, url in ROSTER.items()}
    catalogues = {lang: report_index(acquire(url), lang) for lang, url in INDEX.items()}
    if catalogues["en"].keys() != catalogues["fr"].keys():
        raise ValueError("Treasury Board Crown consolidated financial editions disagree")
    reports = []
    for period in sorted(catalogues["en"]):
        editions = {}
        for lang, entering in catalogues.items():
            index = entering[period]
            url = index["citationUrl"]
            other = "fr" if lang == "en" else "en"
            archive = financial_report(acquire(url), lang, url, period, catalogues[other][period]["citationUrl"])
            editions[lang] = {**index, **archive}
        reports.append({"period": period, "editions": editions})
    return {"collection": COLLECTION, "schemaVersion": 1, "observedAt": datetime.now(timezone.utc).isoformat(),
            "rosters": rosters, "reports": reports,
            "coverage": {"complete": True, "scope": "Treasury Board roster and listed consolidated financial report originals",
                         "rosterEntries": {lang: len(rows) for lang, rows in rosters.items()},
                         "reportEditionsPerLanguage": len(reports), "firstFiscalYear": reports[0]["period"].split("/")[0],
                         "latestPeriod": reports[-1]["period"]}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    if args.output:
        archive = archive_inventory(args.output, None, collect, fetch)
        print(json.dumps(archive["coverage"], ensure_ascii=False))
    else:
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit), ensure_ascii=False))


if __name__ == "__main__":
    main()
