#!/usr/bin/env python3
"""Archive and replay CIHR's fiscal investment workbooks and funding references."""

import argparse
from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
import json
from pathlib import Path
import re
from urllib.error import HTTPError, URLError
from urllib.parse import unquote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.committee_submissions import read_xlsx_rows
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "cihr-investment-workbooks"
PACKAGE = "49edb1d7-5cb4-4fa7-897c-515d1aad5da3"
API = f"https://open.canada.ca/data/api/action/package_show?id={PACKAGE}"
RESOURCE_PATH = re.compile(rf"/data/dataset/{PACKAGE}/resource/([0-9a-f-]{{36}})/download/([a-z0-9_-]+\.xlsx)")
EDITION = re.compile(r"CIHR Investments (\d{4})-(\d{2})(?: Q([1-4]))?")
REFERENCE = re.compile(r"\d+_\d+")
MAX_WORKBOOK_BYTES = 16 * 1024 * 1024
MAX_CATALOGUE_BYTES = 1024 * 1024
FIRST_YEAR = 2000
FIRST_VERIFIED_CUTOFF = (2026, 2)
DICTIONARY = "09eeb53b-5455-40af-865c-2f3154f23422"
LEGACY = "6a7bc53a-a918-4f3e-8313-d117a202f199"
PROJECTS = "G&A_S&B"
INSTITUTIONS = "Institutions_Etablissements"
SHEETS = {PROJECTS, "Research_Team_Equipe_Recherche", "Research_Categories_Recherche", "Partners_Partenaires", INSTITUTIONS}
FUNDING_REFERENCE = "FundingReferenceNumber_NumeroReferenceFinancement"
YEAR = "FiscalYear_AnneeFinanciere"
COMPETITION = "CompetitionCode_CodeConcours"
PROGRAM_LABELS = {"en": "ProgramNameEN_NomProgrammeAN", "fr": "ProgramNameFR_NomProgrammeFR"}
AMOUNTS = ("AmountPaidFY_MontantPayeAF", "TotalAmountPaid_MontantTotalPaye", "TotalAmountAwarded_MontantTotalAccorde")
PROJECT_FIELDS = {FUNDING_REFERENCE, YEAR, COMPETITION, "ProgramCode_CodeProgramme", *PROGRAM_LABELS.values(), *AMOUNTS}


def resource_parts(url):
    parts = urlsplit(url)
    match = RESOURCE_PATH.fullmatch(unquote(parts.path))
    if parts.scheme != "https" or parts.netloc != "open.canada.ca" or parts.query or parts.fragment or match is None:
        raise ValueError("Unexpected CIHR workbook URL")
    return match.groups()


def byte_limit(url):
    return MAX_CATALOGUE_BYTES if url == API else MAX_WORKBOOK_BYTES


def fetch(url):
    resource = None if url == API else resource_parts(url)

    class Redirects(HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            target = urlsplit(newurl)
            if (resource is None or target.scheme != "https" or target.netloc != "opencanada.blob.core.windows.net"
                    or unquote(target.path) != f"/opengovprod/resources/{resource[0]}/{resource[1]}"):
                raise ValueError("CIHR workbook redirected outside its declared resource")
            return super().redirect_request(req, fp, code, msg, headers, newurl)

    request = Request(url, headers={"User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
    try:
        with build_opener(Redirects()).open(request, timeout=45) as response:
            body = response.read(byte_limit(url) + 1)
            if response.status != 200 or not 0 < len(body) <= byte_limit(url):
                raise ValueError(f"Invalid CIHR source response: {url}")
            return body
    except HTTPError as exc:
        raise ValueError(f"CIHR source returned HTTP {exc.code}: {url}") from None
    except (URLError, TimeoutError) as exc:
        raise ValueError(f"CIHR source transport failed ({type(exc).__name__}): {url}") from None


def editions(body):
    catalogue = json.loads(body)
    package = catalogue["result"]
    if (catalogue.get("success") is not True or package.get("id") != PACKAGE
            or package.get("organization", {}).get("name") != "cihr-irsc"):
        raise ValueError("Unexpected CIHR investment catalogue identity")
    resources, dictionary, legacy, seen = {}, None, None, set()
    for resource in package["resources"]:
        resource_id, _ = resource_parts(resource["url"])
        if (resource_id != resource["id"] or resource_id in seen or resource.get("format") != "XLSX"
                or sorted(resource.get("language", [])) != ["en", "fr"]):
            raise ValueError("Invalid or duplicate CIHR investment resource")
        seen.add(resource_id)
        if resource_id == LEGACY:
            legacy = resource
            continue
        if type(resource.get("size")) is not int or not 0 < resource["size"] <= MAX_WORKBOOK_BYTES:
            raise ValueError(f"Invalid CIHR workbook byte count: {resource_id}")
        if resource_id == DICTIONARY:
            dictionary = resource
            continue
        match = EDITION.fullmatch(resource["name"])
        if match is None:
            raise ValueError(f"Unexpected CIHR investment edition: {resource_id}")
        start, end, quarter = match.groups()
        start_year = int(start)
        if int(end) != (start_year + 1) % 100 or start_year in resources:
            raise ValueError(f"Invalid or duplicate CIHR fiscal year: {resource['name']}")
        resources[start_year] = (int(quarter or 4), resource)
    if dictionary is None or not resources:
        raise ValueError("Missing CIHR dictionary or fiscal workbooks")
    latest_year = max(resources)
    if (set(resources) != set(range(FIRST_YEAR, latest_year + 1))
            or any(quarter != 4 for year, (quarter, _) in resources.items() if year < latest_year)
            or (latest_year, resources[latest_year][0]) < FIRST_VERIFIED_CUTOFF):
        raise ValueError("CIHR catalogue no longer covers the verified consecutive fiscal scope")
    return package, dictionary, legacy, sorted(resources.items())


def workbook_bytes(resource, acquire):
    body = acquire(resource["url"])
    if len(body) != resource["size"] or not body.startswith(b"PK\x03\x04"):
        raise ValueError(f"CIHR workbook bytes differ from its catalogue receipt: {resource['id']}")
    return body


def dictionary_counts(body):
    fields = {}
    for sheet, row, cells in read_xlsx_rows(body):
        if row == "1":
            fields[sheet] = []
        else:
            field = next((value for cell, value in cells if cell == "B" + row), None)
            if field is None or sheet not in fields:
                raise ValueError("CIHR dictionary row is missing its publisher field name")
            fields[sheet].append(field)
    if set(fields) != {"EN-Metadata", "FR-Métadonnées"} or fields["EN-Metadata"] != fields["FR-Métadonnées"]:
        raise ValueError("CIHR dictionary field names do not align across languages")
    if not PROJECT_FIELDS <= set(fields["EN-Metadata"]):
        raise ValueError("CIHR dictionary is missing required project fields")
    return {sheet: len(names) for sheet, names in fields.items()}


def amount_is_numeric(value):
    try:
        return Decimal(value).is_finite()
    except InvalidOperation:
        return False


def summarize_workbook(body, year, quarter, resource, funding_reference, matches):
    sheets, rows, references = {}, Counter(), {}
    amounts, labels = Counter(), Counter()
    competitions = set()
    fiscal = f"{year}{(year + 1) % 100:02d}"
    for sheet, row, cells in read_xlsx_rows(body):
        columns = {cell.removesuffix(row): value for cell, value in cells}
        if sheet not in sheets:
            required = {"InstitutionCode_CodeEtablissement"} if sheet == INSTITUTIONS else {FUNDING_REFERENCE}
            if sheet == PROJECTS:
                required = PROJECT_FIELDS
            if (sheet not in SHEETS or row != "1" or len(columns.values()) != len(set(columns.values()))
                    or not required <= set(columns.values())):
                raise ValueError(f"Unexpected CIHR worksheet header: {fiscal}/{sheet}")
            sheets[sheet] = columns
            references[sheet] = set()
            rows[sheet] = 0
            continue

        heading = sheets[sheet]
        if not columns.keys() <= heading.keys():
            raise ValueError(f"CIHR workbook contains a cell outside its header: {fiscal}/{sheet}/{row}")
        values = {heading[column]: value for column, value in columns.items()}
        rows[sheet] += 1
        if YEAR in heading.values() and values.get(YEAR) != fiscal:
            raise ValueError(f"CIHR workbook contains a mismatched fiscal year: {fiscal}/{sheet}/{row}")
        reference = values.get(FUNDING_REFERENCE)
        if sheet != INSTITUTIONS:
            if reference is None or REFERENCE.fullmatch(reference) is None:
                raise ValueError(f"CIHR workbook contains an invalid funding reference: {fiscal}/{sheet}/{row}")
            references[sheet].add(reference)
        if sheet == PROJECTS:
            if competition := values.get(COMPETITION):
                competitions.add(competition)
            for language, field in PROGRAM_LABELS.items():
                labels[language] += field in values
            for field in AMOUNTS:
                if field in values:
                    if not amount_is_numeric(values[field]):
                        raise ValueError(f"CIHR workbook contains an invalid amount: {fiscal}/{sheet}/{row}")
                    amounts[field] += 1
        if funding_reference is not None and reference == funding_reference:
            matches.append({"resourceId": resource["id"], "sourceUrl": resource["url"], "fiscalYear": fiscal,
                            "quarterThrough": quarter, "worksheet": sheet, "row": int(row), "fields": values})

    if set(sheets) != SHEETS or not rows[PROJECTS]:
        raise ValueError(f"Missing CIHR workbook worksheets or projects: {fiscal}")
    projects = references[PROJECTS]
    return {
        "fiscalYear": fiscal, "quarterThrough": quarter, "resourceId": resource["id"], "sourceUrl": resource["url"],
        "sheetRows": dict(rows), "distinctFundingReferences": len(projects), "competitionCodes": len(competitions),
        "programLabelRows": dict(labels), "reportedAmountRows": {field: amounts[field] for field in AMOUNTS},
        "relatedReferencesWithoutProject": {
            sheet: len(ids - projects) for sheet, ids in references.items() if sheet not in (PROJECTS, INSTITUTIONS)
        },
    }, projects


def collect(_scope, acquire, *, funding_reference=None, matches=None):
    package, dictionary, legacy, resources = editions(acquire(API))
    fields = dictionary_counts(workbook_bytes(dictionary, acquire))
    summaries, references = [], set()
    for year, (quarter, resource) in resources:
        try:
            summary, projects = summarize_workbook(workbook_bytes(resource, acquire), year, quarter, resource,
                                                   funding_reference, matches)
        except ValueError as exc:
            raise ValueError(f"{resource['name']}: {exc}") from exc
        summaries.append(summary)
        references.update(projects)
    return {
        "schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
        "coverage": {
            "complete": True, "scope": "current-format CIHR fiscal investment workbooks",
            "fiscalWorkbooks": len(summaries), "fullFiscalYears": sum(row["quarterThrough"] == 4 for row in summaries),
            "latestFiscalYear": summaries[-1]["fiscalYear"], "latestQuarterThrough": summaries[-1]["quarterThrough"],
            "investmentRows": sum(row["sheetRows"][PROJECTS] for row in summaries),
            "distinctFundingReferences": len(references), "languages": ["en", "fr"],
            "descriptionLanguage": "as submitted by researcher",
        },
        "catalogueUrl": API, "catalogueModified": package["metadata_modified"], "publisherLicence": package.get("license_id"),
        "dictionary": {"resourceId": dictionary["id"], "sourceUrl": dictionary["url"], "fieldsBySheet": fields},
        "supersededLegacyWorkbook": {"resourceId": legacy["id"], "sourceUrl": legacy["url"]} if legacy else None,
        "editions": summaries,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--funding-reference", help="Return exact source rows as part of archive verification")
    args = parser.parse_args()
    if args.funding_reference is not None and (not args.verify_archive or not REFERENCE.fullmatch(args.funding_reference)):
        parser.error("--funding-reference requires --verify-archive and a published funding reference of the form 123_456")
    if args.verify_archive:
        matches = []

        def replay(scope, acquire):
            return collect(scope, acquire, funding_reference=args.funding_reference, matches=matches)

        result = replay_inventory(args.verify_archive, COLLECTION, replay, byte_limit)
        if args.funding_reference:
            result["fundingReference"] = args.funding_reference
            result["matchingRows"] = matches
    else:
        def collect_without_regression(scope, acquire):
            candidate = collect(scope, acquire)
            if args.output.is_file():
                previous = json.loads(args.output.read_bytes())["coverage"]
                current = candidate["coverage"]
                if (current["latestFiscalYear"], current["latestQuarterThrough"]) < (
                        previous["latestFiscalYear"], previous["latestQuarterThrough"]):
                    raise ValueError("CIHR catalogue is older than the last verified investment workbook")
            return candidate

        packet = archive_inventory(args.output, None, collect_without_regression, fetch)
        result = {"collection": COLLECTION, "coverage": packet["coverage"], "sourcesArchived": len(packet["sources"])}
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
