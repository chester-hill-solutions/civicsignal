#!/usr/bin/env python3
"""Archive the official Green Jobs funding, terms and service-standard evidence."""

import argparse
import csv
from datetime import datetime, timezone
from io import StringIO
import json
from pathlib import Path
import re
from unicodedata import normalize
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "transfer-payment-program-terms"
SERVICE_ID = "SRV02915"
PROGRAM_ID = "BTO08"
LANGUAGES = ("en", "fr")
PACKAGE = "3ac0d080-6149-499a-8b06-7ce5f00ec56c"
CKAN = "https://open.canada.ca/data/api/action/package_show?id=" + PACKAGE
RESOURCES = {
    "service-identification": ("c0cf9766-b85b-48c3-b295-34f72305aaf6", "service.csv"),
    "service-standards": ("8736cd7e-9bf9-4a45-9eee-a6cb3c43c07e", "service-std.csv"),
    "service-identification-history": ("3acf79c0-a5f5-4d9a-a30d-fb5ceba4b60a", "service_inventory_2018-2023.csv"),
    "service-standards-history": ("272143a7-533e-42a1-b72d-622116474a21", "service_standards_2018-2023.csv"),
}
NR_CAN = "https://prod-natural-resources.azure.cloud.nrcan-rncan.gc.ca/"
RN_CAN = "https://prod-ressources-naturelles.azure.cloud.nrcan-rncan.gc.ca/"
SOURCES = {
    "nrcan-plan-en": NR_CAN + "corporate/planning-reporting/departmental-plan/nrcan-2026-27-departmental-plan/details-transfer-payment-programs-under-5-million",
    "nrcan-plan-fr": RN_CAN + "organisation/planification-rapports/plan-ministeriel/rncan-2026-2027-plan-ministeriel/renseignements-programmes-paiements-transferts-dont-total-depenses-prevues-moins-5-millions-dollars",
    "nrcan-std-en": NR_CAN + "corporate/transparency/natural-resources-canada-s-service-standards-transfer-payment-programs",
    "nrcan-std-fr": RN_CAN + "organisation/transparence/normes-service-programmes-paiement-transfert-propre-ministere-ressources-naturelles-canada",
    "estimates-en": "https://www.canada.ca/en/treasury-board-secretariat/services/planned-government-spending/supplementary-estimates/supplementary-estimates-b-2026-27.html",
    "estimates-fr": "https://www.canada.ca/fr/secretariat-conseil-tresor/services/depenses-prevues/budgets-supplementaires/budget-supplementaire-depenses-b-2026-2027.html",
    "yess-terms-en": "https://www.canada.ca/en/employment-social-development/programs/summer-work-experience/terms-conditions.html",
    "yess-terms-fr": "https://www.canada.ca/fr/emploi-developpement-social/programmes/experience-emploi-ete/modalites-application.html",
    "service-package": CKAN,
    **{name: f"https://open.canada.ca/data/dataset/{PACKAGE}/resource/{resource}/download/{filename}"
       for name, (resource, filename) in RESOURCES.items()},
}
STANDARD_IDS = {"STAN00005393", "STAN00005394", "STAN00005395"}
REPORT_YEARS = {f"{year}-{year + 1}" for year in range(2016, 2026)}
SERVICE_YEARS = {f"{year}-{year + 1}" for year in range(2021, 2026)}


def byte_limit(url):
    if url not in SOURCES.values():
        raise ValueError(f"Unregistered source {url}")
    return 20_000_000 if any(url == SOURCES[name] for name in RESOURCES) else 3_000_000


class ResourceRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        resource = next((RESOURCES[name] for name in RESOURCES if req.full_url == SOURCES[name]), None)
        target = urlsplit(newurl)
        if (resource and target.scheme == "https" and target.netloc == "opencanada.blob.core.windows.net"
                and target.path == "/opengovprod/resources/" + "/".join(resource)):
            return super().redirect_request(req, fp, code, msg, headers, newurl)
        raise ValueError(f"Unexpected source redirect from {req.full_url}")


def fetch(url):
    limit = byte_limit(url)
    with build_opener(ResourceRedirect()).open(Request(url, headers={
            "User-Agent": UA, "Accept-Encoding": "identity",
    }), timeout=60) as response:
        body = response.read(limit + 1)
        length = response.headers.get("Content-Length")
        if response.status != 200 or not 0 < len(body) <= limit or (length and int(length) != len(body)):
            raise ValueError(f"Incomplete publisher response for {url}")
    return body


def unique(items, description):
    values = list(items)
    if len(values) != 1:
        raise ValueError(f"Expected one {description}, found {len(values)}")
    return values[0]


def fiscal_year(label):
    match = re.search(r"(20\d{2})\s*[-–]\s*(\d{4}|\d{2})\b", label)
    if match is None:
        raise ValueError(f"Missing fiscal year in {label!r}")
    year = int(match[1])
    if match[2] not in {str(year + 1), str(year + 1)[2:]}:
        raise ValueError(f"Invalid fiscal year in {label!r}")
    return f"{year}-{year + 1}"


def amount(text):
    compact = re.sub(r"[\s,$]", "", text)
    if not compact.isdecimal():
        raise ValueError(f"Invalid dollars amount {text!r}")
    return int(compact)


def program_key(text):
    text = re.sub(r"^la\s+", "", text.lower().strip('"'))
    return re.sub(r"[^\w]+", " ", normalize("NFKC", text)).strip()


def document(get, name, language):
    root = tree(get(SOURCES[name]).decode("utf-8-sig"))
    if not root.find(lambda n: n.tag == "html" and n.attrs.get("lang") == language):
        raise ValueError(f"Missing {language} publisher edition for {name}")
    return root


def by_id(node, identity, tag):
    return unique((n for n in node.walk() if n.tag == tag and n.attrs.get("id") == identity), identity)


def row_values(table, label):
    row = unique((n for n in table.walk()
                  if n.tag == "tr" and n.children and n.children[0].text() == label), label)
    return [cell.text() for cell in row.children[1:]]


def funding(get, lang):
    labels = {
        "en": ("Fiscal year for terms and conditions", "Name of program terms and conditions",
               "Link to the department’s Program Inventory", "Type of appropriation", "Estimates",
               "Total contributions", "sec5-37", "tbl117", "Department of Natural Resources",
               "Contributions in support of the Youth Employment and Skills Strategy"),
        "fr": ("Exercice de mise en application des modalités", "Nom des modalités du programme",
               "Lien au répertoire des programmes du Ministère", "Type de crédit", "Budget des dépenses",
               "Total des contributions", "sec5-57", "tbl179", "Ministère des Ressources naturelles",
               "Contributions à lʼappui de la Stratégie emploi et compétences jeunesse"),
    }[lang]
    terms_year, terms_name, program, credit, credit_value, total, section, table, department, transfer = labels
    plan_name = f"nrcan-plan-{lang}"
    plan = document(get, plan_name, lang)
    program_table = by_id(plan, "t37", "table")
    if row_values(program_table, credit) != [credit_value]:
        raise ValueError("Unexpected NRCan appropriation classification")
    financial_table = by_id(plan, "t38", "table")
    header = unique((n for n in financial_table.walk() if n.tag == "thead"), "plan funding headings")
    years = [fiscal_year(cell.text()) for cell in header.children[0].children[1:]]
    if years != ["2025-2026", "2026-2027", "2027-2028", "2028-2029"]:
        raise ValueError("Unexpected NRCan plan funding periods")
    forecast, current, future, last = map(amount, row_values(financial_table, total))
    estimates_name = f"estimates-{lang}"
    estimates = by_id(document(get, estimates_name, lang), section, "section")
    if not estimates.find(lambda n: n.tag == "h3" and n.text() == department):
        raise ValueError("Supplementary estimates no longer identify the Natural Resources department")
    fund_table = by_id(estimates, table, "table")
    previous, request, revised = map(amount, row_values(fund_table, transfer))
    if previous + request != revised or previous != current:
        raise ValueError("Departmental plan and supplementary estimates fail funding reconciliation")
    return {
        "programName": row_values(program_table, program)[0],
        "termsSeries": row_values(program_table, terms_name)[0],
        "planTermsFiscalYear": fiscal_year(row_values(program_table, terms_year)[0]),
        "planCitation": SOURCES[plan_name] + "#t37",
        "planFinancialCitation": SOURCES[plan_name] + "#t38",
        "appropriationType": credit_value,
        "forecast2025-2026": forecast,
        "plannedContributions": dict(zip(("2026-2027", "2027-2028", "2028-2029"), (current, future, last), strict=True)),
        "supplementaryEstimatesB2026-2027": {
            "estimatesToDate": previous, "requestedEstimate": request, "revisedEstimate": revised,
            "citation": SOURCES[estimates_name] + "#" + table,
        },
    }


def terms(get, lang, program):
    name = f"yess-terms-{lang}"
    root = document(get, name, lang)
    heading = unique((n.text() for n in root.walk() if n.tag == "h1"), name)
    if program_key(heading) != program_key(program["termsSeries"]):
        raise ValueError("Published terms title differs from the NRCan plan reference")
    marker = ("are in effect as of June 2026" if lang == "en" else "sont en vigueur à compter de juin 2026")
    effective_text = unique((n.text() for n in root.walk() if n.tag == "p" and marker in n.text()), marker)
    return {"title": heading, "citation": SOURCES[name], "effectiveMonth": "2026-06",
            "effectiveStatement": effective_text, "decisionDateApplicabilityVerified": False}


def departmental_reports(get, lang):
    name = f"nrcan-std-{lang}"
    root = document(get, name, lang)
    prefix = "youth employment strategy" if lang == "en" else "stratégie emploi jeunesse"
    reports = {}
    for table in root.findall(lambda n: n.tag == "table"):
        rows = [r for r in table.walk() if r.tag == "tr" and r.children
                and r.children[0].text().lower().startswith(prefix)]
        if not rows:
            continue
        caption = unique((n for n in table.children if n.tag == "caption"), "service report caption")
        year = fiscal_year(caption.text())
        if year in reports:
            raise ValueError(f"Duplicate service report for {year}")
        anchor = table.attrs.get("id") or caption.attrs["id"]
        headers = [[cell.text() for cell in row.children] for part in table.children if part.tag == "thead"
                   for row in part.children if row.tag == "tr"]
        reports[year] = {
            "title": caption.text(), "citation": SOURCES[name] + "#" + anchor, "headers": headers,
            "rows": [[cell.text() for cell in row.children] for row in rows],
        }
    if not REPORT_YEARS <= reports.keys():
        raise ValueError(f"Missing departmental service report for {lang}: {sorted(REPORT_YEARS - reports.keys())}")
    return reports


def report_amounts(report):
    return [re.findall(r"\d+(?:[.,]\d+)?", " ".join(row[1:]).replace(",", ".")) for row in report["rows"]]


def service_inventory(get, programs):
    catalogue = json.loads(get(CKAN))
    if catalogue.get("success") is not True or catalogue["result"]["id"] != PACKAGE:
        raise ValueError("Missing official Service Inventory package")
    listed = {r["id"]: r["url"] for r in catalogue["result"]["resources"]}
    registration, standards = {}, {}
    for name, (identity, _filename) in RESOURCES.items():
        if listed.get(identity) != SOURCES[name]:
            raise ValueError(f"The Service Inventory no longer lists {name}")
        rows = csv.DictReader(StringIO(get(SOURCES[name]).decode("utf-8-sig"), newline=""))
        for row in rows:
            if row["service_id"] != SERVICE_ID:
                continue
            if (row.get("owner_org", "nrcan-rncan") != "nrcan-rncan"
                    or row.get("department_name_en", "Natural Resources Canada") != "Natural Resources Canada"):
                raise ValueError("Green Jobs service belongs to an unexpected institution")
            year = row["fiscal_yr"]
            retained = {"resourceId": identity, **row}
            if name.startswith("service-identification"):
                if (year in registration or row.get("program_id", PROGRAM_ID) != PROGRAM_ID
                        or any(program_key(row[f"program_name_{lang}"]) != program_key(programs[lang]["programName"])
                               for lang in LANGUAGES)):
                    raise ValueError(f"Unmatched or repeated service registration for {year}")
                registration[year] = retained
            else:
                key = row.get("service_standard_id") or row["service_std_id"]
                editions = standards.setdefault(year, {})
                if key in editions:
                    raise ValueError(f"Repeated service standard {key} in {year}")
                editions[key] = retained

    if not SERVICE_YEARS <= registration.keys() or not standards.keys() <= registration.keys():
        raise ValueError("Incomplete Green Jobs service registration")
    for year in SERVICE_YEARS:
        expected = {"STAN00005395"} if year == "2025-2026" else STANDARD_IDS
        if not expected <= standards.get(year, {}).keys():
            raise ValueError(f"Incomplete registered service standards for {year}")
    return registration, standards


def collect(_scope, get):
    programs = {lang: funding(get, lang) for lang in LANGUAGES}
    compared = ("planTermsFiscalYear", "forecast2025-2026", "plannedContributions")
    if any(programs["en"][key] != programs["fr"][key] for key in compared):
        raise ValueError("Bilingual NRCan department plans disagree")
    estimate_values = [
        tuple(estimate[k] for k in ("estimatesToDate", "requestedEstimate", "revisedEstimate"))
        for estimate in (program["supplementaryEstimatesB2026-2027"] for program in programs.values())
    ]
    if estimate_values[0] != estimate_values[1]:
        raise ValueError("Bilingual supplementary estimates disagree")
    editions = {lang: terms(get, lang, programs[lang]) for lang in LANGUAGES}
    performance = {lang: departmental_reports(get, lang) for lang in LANGUAGES}
    if performance["en"].keys() != performance["fr"].keys() or any(
            report_amounts(report) != report_amounts(performance["fr"][year]) for year, report in performance["en"].items()):
        raise ValueError("Departmental performance report editions disagree on coverage or results")
    registration, standards = service_inventory(get, programs)
    missing = {year: sorted(STANDARD_IDS - rows.keys()) for year, rows in standards.items()
               if STANDARD_IDS - rows.keys()}
    return {
        "schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
        "programId": PROGRAM_ID, "serviceId": SERVICE_ID, "fundingByLanguage": programs, "termsByLanguage": editions,
        "departmentalPerformanceByLanguage": performance, "serviceRegistrations": registration,
        "serviceStandardsByYear": standards,
        "coverage": {"complete": True, "scope": "NRCan Green Jobs funding and service evidence from the named publisher editions",
                     "planEditionsByLanguage": dict.fromkeys(LANGUAGES, 1),
                     "termsEditionsByLanguage": dict.fromkeys(LANGUAGES, 1),
                     "estimatesEditionsByLanguage": dict.fromkeys(LANGUAGES, 1),
                     "departmentalReportYearsByLanguage": {lang: sorted(reports) for lang, reports in performance.items()},
                     "registeredServiceYears": sorted(registration),
                     "registeredStandardRowsByYear": {year: len(rows) for year, rows in sorted(standards.items())},
                     "missingRegisteredStandardRowsByYear": dict(sorted(missing.items())),
                     "decisionDateApplicabilityVerified": False, "currentCentralPolicyEditionsVerified": False},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--source-bundle", type=Path, help="Directory of originals named by source key")
    args = parser.parse_args()
    if args.verify_archive and args.source_bundle:
        parser.error("--source-bundle requires --output")
    if args.verify_archive:
        result = replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit)
    else:
        def read_original(url):
            if args.source_bundle is None:
                return fetch(url)
            key = next(name for name, source in SOURCES.items() if source == url)
            data = (args.source_bundle / key).read_bytes()
            if not 0 < len(data) <= byte_limit(url):
                raise ValueError(f"Invalid original in source bundle: {key}")
            return data

        result = archive_inventory(args.output, None, collect, read_original, retain_complete=True)["coverage"]
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
