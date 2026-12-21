#!/usr/bin/env python3
"""Archive the bilingual CIB financial-close table and quarterly coverage control."""

import argparse
from bisect import bisect_right
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
import json
import re
import subprocess
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "cib-investment-disclosures"
REPORTS = {"en": "https://cib-bic.ca/en/corporate-reporting-and-financial-results/",
           "fr": "https://cib-bic.ca/fr/rapports-dentreprise-et-resultats-financiers/"}
PROJECTS = {"en": "https://cib-bic.ca/en/investments/", "fr": "https://cib-bic.ca/fr/investissements/"}
PROJECT_SCRIPT_ORIGIN = "https://cib-bic.ca"
PROJECT_SCRIPT = re.compile(re.escape(PROJECT_SCRIPT_ORIGIN) + r"/dist/scripts/main\.js\?id=[0-9a-f]{32}")
PROJECT_ENDPOINT = "https://cib-bic.ca/admin/actions/graphql/api"
SITES = {"en": ("1", "/en/projects/"), "fr": ("2", "/fr/projets/")}
PROJECT_QUERIES = {
    lang: ('{entries(section:"projects", orderBy:"homepageOrder asc", showOnHomepage:null, '
           'showOnPartnershipMap:true, siteId:' + site + '){id title url ... on project_Entry '
           '{commitment launch location sector{id title} provinces{id title} participationCategories{id title}}}}')
    for lang, (site, _) in SITES.items()
}
PROJECT_RESPONSES = {lang: PROJECT_ENDPOINT + "#siteId=" + site for lang, (site, _) in SITES.items()}
PROJECT_CATEGORIES = ("sector", "provinces", "participationCategories")
CDN = "https://cdn.cib-bic.ca/files/documents/reports/"
ANNUAL = {"en": CDN + "en/2026-06-AR-25-26_EN_Final.pdf", "fr": CDN + "fr/2026-06-AR-25-26_FR-Final.pdf"}
QUARTERLY = {lang: CDN + f"{lang}/Q2-F2026-27-QuarterlyFinancialReport_{lang.upper()}.pdf" for lang in REPORTS}
EDITION = {
    "en": ("Annual Report 2025-2026", "Quarterly Financial Report Q2 2026-2027", 30,
           "List of CIB Financial Closes (F2025-26)", (125, 250, 400)),
    "fr": ("Rapport annuel 2025-2026", "Rapport financier trimestriel T2 2026-2027", 33,
           "Liste des clôtures financières de la BIC (E2025-2026)", (150, 300, 420)),
}
TOTAL_LABELS = {
    "en": ("Total new investments closed", "Material changes to prior year financial commitments",
           "Total investments, F2025-26"),
    "fr": ("Total des nouveaux investissements ayant atteint la clôture financière",
           "Changements importants apportés aux engagements financiers de l’exercice précédent",
           "Total des investissements, E2025-2026"),
}
SECTORS = {"Commerce et transport": "Trade & Transportation", "Énergie propre": "Clean Power",
           "Infrastructures vertes": "Green Infrastructure", "Internet haut débit": "Broadband"}
REGIONS = {"AB": "Alberta", "CB": "British Columbia", "MB": "Manitoba", "NB": "New Brunswick",
           "NU": "Nunavut", "ON": "Ontario", "QC": "Quebec", "SK": "Saskatchewan",
           "TNL": "Newfoundland & Labrador", "À travers le Canada": "Nationwide"}
QUARTER_PATTERN = {
    "en": r"\$([\d.]+) billion of investments\. We now have \$([\d.]+) billion committed to (\d+) impactful infrastructure projects across Canada\. (\d+) of these projects.*?and (\d+) are now complete",
    "fr": r"([\d,]+) milliard de dollars\. Elle a maintenant engagé ([\d,]+) milliards de dollars dans (\d+) projets d’infrastructures à fort impact à travers le Canada\. Parmi ces projets, (\d+).*?et (\d+) sont désormais achevés",
}
MAP_PATTERN = {
    "en": r"\$([\d.]+)B in total capital value\s*\$([\d.]+)B from CIB investments",
    "fr": r"([\d,]+) G\$ en valeur de capitaux totaux\s*([\d,]+) G\$ en investissement de la BIC",
}


def byte_limit(url):
    if url in (*ANNUAL.values(), *QUARTERLY.values()):
        return 15_000_000
    if url in (*REPORTS.values(), *PROJECTS.values(), *PROJECT_RESPONSES.values()) or PROJECT_SCRIPT.fullmatch(url):
        return 1_000_000
    raise ValueError(f"Unexpected CIB source: {url}")


class ExactURL(HTTPRedirectHandler):
    def redirect_request(self, *_args):
        return None


def fetch(url):
    limit = byte_limit(url)
    request = Request(url, headers={"User-Agent": UA})
    for lang, identity in PROJECT_RESPONSES.items():
        if url == identity:
            # The fragment identifies the retained POST response; the publisher endpoint is the same for both sites.
            body = json.dumps({"query": PROJECT_QUERIES[lang]}).encode()
            request = Request(PROJECT_ENDPOINT, data=body, headers={"User-Agent": UA, "Referer": PROJECTS[lang],
                              "Content-Type": "application/json", "Accept": "application/json"})
    with build_opener(ExactURL()).open(request, timeout=45) as response:
        raw = response.read(limit + 1)
        length = response.headers.get("Content-Length")
        if response.status != 200 or not 0 < len(raw) <= limit or (length and int(length) != len(raw)):
            raise ValueError(f"Incomplete CIB response: {url}")
    return raw


def pdf_lines(raw, page):
    if not raw.startswith(b"%PDF-") or not raw.rstrip().endswith(b"%%EOF"):
        raise ValueError("CIB report does not contain a complete PDF")
    result = subprocess.run(["pdftotext", "-f", str(page), "-l", str(page), "-bbox-layout", "-enc", "UTF-8", "-", "-"],
                            input=raw, capture_output=True, check=True, timeout=30)
    markup = ElementTree.fromstring(result.stdout.replace(b"\x08", b""))
    lines = [(float(line.attrib["yMin"]), float(line.attrib["xMin"]),
              " ".join(word.text for word in line.findall("{*}word"))) for line in markup.findall(".//{*}line")]
    return sorted(lines)


def financial_closes(raw, lang):
    _, _, page, title, column_edges = EDITION[lang]
    lines = pdf_lines(raw, page)
    if not any(label == title for _, _, label in lines):
        raise ValueError(f"CIB annual table title is missing: {lang}, page {page}")
    values = []
    for y, x, label in lines:
        if x > column_edges[-1] and re.fullmatch(r"\$[\d,]+|[\d ]+ \$", label):
            values.append((y, int(re.sub(r"[^\d]", "", label))))
    if len(values) < 4:
        raise ValueError(f"CIB annual table has no project values or totals: {lang}")
    entries, totals = values[:-3], values[-3:]
    for (y, _), label in zip(totals, TOTAL_LABELS[lang], strict=True):
        if not any(abs(y - yy) < 1 and text == label for yy, _, text in lines):
            raise ValueError(f"CIB annual table total label differs: {lang}, {label}")
    midpoints = [(a[0] + b[0]) / 2 for a, b in zip(entries, entries[1:])]
    columns = [[[], [], []] for _ in entries]
    for y, x, label in lines:
        column = bisect_right(column_edges, x)
        if column < 3 and entries[0][0] - 12.1 <= y <= entries[-1][0] + 12.1:
            columns[bisect_right(midpoints, y)][column].append(label)
    records = []
    for index, ((_, amount), fields) in enumerate(zip(entries, columns, strict=True), 1):
        project, sector, geography = (" ".join(parts) for parts in fields)
        if not all((project, sector, geography)):
            raise ValueError(f"CIB annual financial close has missing cells: {lang}, row {index}")
        records.append({"reportRow": index, "project": project, "sector": sector,
                        "provinceOrTerritory": geography, "commitmentCad": amount})
    new, revisions, total = (amount for _, amount in totals)
    if sum(row["commitmentCad"] for row in records) != new or new + revisions != total:
        raise ValueError(f"CIB annual commitments do not reconcile: {lang}")
    return records, {"newCommitmentsCad": new, "priorYearRevisionsCad": revisions, "totalCommitmentsCad": total}


def comparison_key(record, lang):
    printed_regions = record["provinceOrTerritory"]
    regions = printed_regions.split(", ") if lang == "en" else [r.strip() for r in printed_regions.split(";")]
    return (record["commitmentCad"], SECTORS.get(record["sector"], record["sector"]),
            tuple(sorted(REGIONS.get(region, region) for region in regions)))


def billions(printed):
    return int(Decimal(printed.replace(",", ".")) * 1_000_000_000)


def market_control(raw, projects, lang):
    # The market summary is the right-hand panel of page four in both publishers' editions.
    report = " ".join(label for _, x, label in pdf_lines(raw, 4) if x > 300)
    metrics = re.search(QUARTER_PATTERN[lang], report.replace("\u200b", "").replace("- ", ""))
    approved = re.search(MAP_PATTERN[lang], " ".join(projects.text().split()))
    if not metrics or not approved:
        raise ValueError(f"Missing quarterly report or approved-investment metrics: {lang}")
    first_half, committed, project_count, construction, complete = metrics.groups()
    capital, map_committed = approved.groups()
    if billions(committed) != billions(map_committed):
        raise ValueError(f"Quarterly and approved-investment commitment totals differ: {lang}")
    return {"halfYearFinancialClosesCadRounded": billions(first_half),
            "lifeToDateCommitmentsCadRounded": billions(committed), "committedProjects": int(project_count),
            "underConstruction": int(construction), "completedProjects": int(complete),
            "approvedProjectCapitalCadRounded": billions(capital)}


def project_register(raw, lang):
    payload = json.loads(raw)
    entries = (payload.get("data") or {}).get("entries")
    if payload.get("errors") or not isinstance(entries, list) or not entries:
        raise ValueError(f"CIB project directory is unavailable: {lang}")
    records = {}
    urls = set()
    for row in entries:
        project_id = row["id"]
        url = urlsplit(row["url"])
        if (not re.fullmatch(r"[1-9][0-9]*", project_id) or not row["title"] or not row["commitment"]
                or url.scheme != "https" or url.netloc != "cib-bic.ca" or not url.path.startswith(SITES[lang][1])
                or project_id in records or row["url"] in urls):
            raise ValueError(f"Missing or repeated CIB project identity: {lang}, {project_id}")
        records[project_id] = row
        urls.add(row["url"])
    return records


def compare_projects(projects):
    en, fr = (projects[lang] for lang in REPORTS)
    if en.keys() != fr.keys():
        raise ValueError("The official bilingual project directories disagree on project IDs")
    for project_id, row in en.items():
        for field in PROJECT_CATEGORIES:
            if sorted(item["id"] for item in row[field]) != sorted(item["id"] for item in fr[project_id][field]):
                raise ValueError(f"The official bilingual project directories disagree on category IDs: {project_id}, {field}")


def project_script(pages):
    """Return the single publisher map script both language pages cite."""
    cited = {}
    for lang, page in pages.items():
        scripts = {node.attrs["src"] for node in page.findall(
            lambda node: node.tag == "script" and (node.attrs.get("src") or "").startswith("/dist/scripts/main.js?id="))}
        if len(scripts) != 1:
            raise ValueError(f"CIB map page does not cite one publisher script: {lang}")
        cited[lang] = PROJECT_SCRIPT_ORIGIN + scripts.pop()
    if len(set(cited.values())) != 1:
        raise ValueError(f"CIB bilingual map pages cite different publisher scripts: {sorted(cited.values())}")
    return cited["en"]


def collect(_scope, get):
    editions, markets, rows, totals, projects_by_language = {}, {}, {}, {}, {}
    pages = {}
    for lang in REPORTS:
        index = tree(get(REPORTS[lang]).decode("utf-8-sig"))
        projects = tree(get(PROJECTS[lang]).decode("utf-8-sig"))
        for page in (index, projects):
            html = page.find(lambda node: node.tag == "html")
            if html is None or html.attrs.get("lang") != lang:
                raise ValueError(f"CIB source language differs: {lang}")
        pages[lang] = (index, projects)
    script_url = project_script({lang: projects for lang, (_, projects) in pages.items()})
    script = get(script_url).decode("utf-8")
    if urlsplit(PROJECT_ENDPOINT).path not in script or "showOnPartnershipMap" not in script:
        raise ValueError("CIB publisher script no longer identifies the map query")
    for lang in REPORTS:
        index, projects = pages[lang]
        for url, label in zip((ANNUAL[lang], QUARTERLY[lang]), EDITION[lang][:2], strict=True):
            if not index.find(lambda node: node.tag == "a" and node.attrs.get("href") == url and node.text() == label):
                raise ValueError(f"CIB report is not identified on the publisher index: {url}")
        rows[lang], totals[lang] = financial_closes(get(ANNUAL[lang]), lang)
        markets[lang] = market_control(get(QUARTERLY[lang]), projects, lang)
        projects_by_language[lang] = project_register(get(PROJECT_RESPONSES[lang]), lang)
        editions[lang] = {"reportIndexUrl": REPORTS[lang], "annualReportUrl": ANNUAL[lang],
                          "annualReportPage": EDITION[lang][2], "quarterlyReportUrl": QUARTERLY[lang],
                          "quarterlyReportPage": 4, "approvedInvestmentSummaryUrl": PROJECTS[lang], "financialCloses": rows[lang],
                          "projectListRequest": {"url": PROJECT_ENDPOINT, "method": "POST", "query": PROJECT_QUERIES[lang]},
                          "projectProfiles": projects_by_language[lang]}
    keys = {lang: [comparison_key(row, lang) for row in records] for lang, records in rows.items()}
    if (keys["en"] != keys["fr"] or len(set(keys["en"])) != len(keys["en"])
            or totals["en"] != totals["fr"] or markets["en"] != markets["fr"]):
        raise ValueError("CIB bilingual row order, commitments or summary figures differ")
    compare_projects(projects_by_language)
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "editions": editions, "annualTotals": totals["en"], "quarterlyMetrics": markets["en"], "projectListScriptUrl": script_url,
            "coverage": {"complete": True, "scope": "CIB 2025–26 annual closes, Q2 2026–27 summary and public project map",
                         "financialClosesByLanguage": {lang: len(items) for lang, items in rows.items()},
                         "pairedFinancialCloses": len(keys["en"]),
                         "projectProfilesByLanguage": {lang: len(items) for lang, items in projects_by_language.items()},
                         "pairedProjectProfiles": len(projects_by_language["en"])}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    if args.output:
        result = archive_inventory(args.output, None, collect, fetch, retain_complete=True)
    else:
        # The map script URL is read from the publisher page, so its request order is not evidence.
        result = replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit, ordered=False)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
