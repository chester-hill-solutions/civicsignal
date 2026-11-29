#!/usr/bin/env python3
"""Link CanadaBuys tender, award and contract-history evidence from the official exports."""

import argparse
from collections import Counter, defaultdict
import csv
from datetime import datetime, timezone
from functools import partial
from importlib import import_module
import io
import json
from pathlib import Path
import re
from xml.etree import ElementTree

from lib.parliament_intake import archive_inventory, replay_inventory


tenders = import_module("canadabuys-tender-notices")
procurement = import_module("federal-procurement")
COLLECTION = "canadabuys-procurement-links"
PACKAGES = {
    "tender-notices": tenders.PACKAGE_ID,
    "award-notices": "a1acb126-9ce8-40a9-b889-5da2b1dd20cb",
    "contract-history": "4fe645a1-ffcd-40c1-9385-2c771be956a4",
}
DOCUMENTATION = {
    "dictionary": "https://donnees-data.tpsgc-pwgsc.gc.ca/ba2/ac-cb/achatscanada-canadabuys-dd.xml",
    "en": "https://donnees-data.tpsgc-pwgsc.gc.ca/ba2/ac-cb/soutien-support-eng.html",
    "fr": "https://donnees-data.tpsgc-pwgsc.gc.ca/ba2/ac-cb/soutien-support-fra.html",
}
EXPORTS = {
    "tender-notices": "TenderNotice-AvisAppelOffres.csv",
    "award-notices": "awardNotice-avisAttribution.csv",
    "contract-history": "contractHistory-contratsOctroyes.csv",
}
HISTORY_RESOURCE_ID = "c2b7c21c-f643-4ad7-a9eb-f8b8372b5d78"
HISTORY_URL = tenders.ORIGIN + "/opendata/pub/contractHistoryComplete-contratsOctroyesComplet.csv"
KEY_FIELDS = {
    field: tenders.FIELDS[field] for field in (
        "referenceNumber", "amendmentNumber", "solicitationNumber", "issuingOrganizationEn",
        "issuingOrganizationFr", "titleEn", "titleFr", "publishedAt", "amendedAt")
}
CONTRACT_FIELDS = {
    "contractNumber": "contractNumber-numeroContrat",
    "awardedAt": "contractAwardDate-dateAttributionContrat",
    "publishedAmount": "contractAmount-montantContrat",
    "publishedTotalValue": "totalContractValue-valeurTotaleContrat",
    "publishedCurrency": "contractCurrency-contratMonnaie",
}
STATUS_FIELDS = {
    "award-notices": {"statusEn": "awardStatus-attributionStatut-eng", "statusFr": "awardStatus-attributionStatut-fra"},
    "contract-history": {"statusEn": "contractStatus-statutContrat-eng", "statusFr": "contractStatus-statutContrat-fra",
                         "procurementNumber": "procurementNumber-numeroApprovisionnement",
                         "publishedRecordCount": "numberOfRecords-nombreEnregistrements"},
}
NUMBER_PLACEHOLDERS = {"n/a", "s/o", "not applicable", "sans objet", "-"}


def target_policy(url):
    if url in (procurement.API + package for package in PACKAGES.values()):
        return "application/json", 1024**2
    if url in DOCUMENTATION.values():
        return ("text/xml" if url.endswith(".xml") else "text/html"), 1024**2
    for resource in tenders.RESOURCES.values():
        if resource["url"] == url:
            return tenders.source_policy(url)
    if url == HISTORY_URL:
        return "text/csv", tenders.MAX_OPEN_BYTES
    for suffix in EXPORTS.values():
        if re.fullmatch(re.escape(tenders.ORIGIN + "/opendata/pub/") + r"\d{4}-\d{4}-" + re.escape(suffix), url):
            return "text/csv", tenders.MAX_OPEN_BYTES
    raise ValueError(f"Unexpected CanadaBuys source URL: {url}")


def fetch(url):
    media, limit = target_policy(url)
    if url in (resource["url"] for resource in tenders.RESOURCES.values()):
        return tenders.fetch_url(url)
    reader = procurement.Reader()
    headers = {"Accept-Encoding": "identity"}
    if media == "text/csv":
        head = reader.head(url)
        if not 0 < head["contentLength"] <= limit:
            raise ValueError(f"CanadaBuys export is outside the acquisition size bound: {url}")
    body, meta = reader.read(url, limit, headers=headers)
    accepted_types = {"text/csv", "application/octet-stream"} if media == "text/csv" else {media}
    if media == "text/xml":
        accepted_types.add("application/xml")
    if not body or meta["url"] != url or (meta["mediaType"] or "").partition(";")[0] not in accepted_types:
        raise ValueError(f"CanadaBuys source response differs from its official reference: {url}")
    if media == "text/csv" and (head["contentLength"] != len(body) or head["lastModified"] != meta["lastModified"]):
        raise ValueError(f"CanadaBuys export changed or was incomplete during retrieval: {url}")
    return body


def parse_package(raw, kind, year):
    payload = json.loads(raw)
    result = payload.get("result", {})
    if payload.get("success") is not True or result.get("id") != PACKAGES[kind]:
        raise ValueError(f"CanadaBuys CKAN package identity changed: {kind}")
    resources = result["resources"]
    if kind == "tender-notices":
        tenders.parse_catalogue(raw)
        matches = [resource for resource in resources if resource.get("name") == f"Tender notices, {year}"
                   and resource.get("format", "").upper() == "CSV"]
        if len(matches) != 1:
            raise ValueError(f"CanadaBuys CKAN must list one fiscal tender export: {year}")
        resource, = matches
    else:
        resource = procurement.select_current_resource(resources, kind, year)
    expected = tenders.ORIGIN + "/opendata/pub/" + year + "-" + EXPORTS[kind]
    if resource.get("url") != expected or not resource.get("id"):
        raise ValueError(f"CanadaBuys fiscal export differs from its CKAN resource: {kind} {year}")
    return {"id": resource["id"], "sourceUrl": expected, "lastModified": resource.get("last_modified")}


def verify_documentation(acquire):
    dictionary = ElementTree.fromstring(acquire(DOCUMENTATION["dictionary"]))
    language_key = "{http://www.w3.org/XML/1998/namespace}lang"
    described = {}
    for heading in dictionary.findall("./headings/*"):
        label = heading.findtext("label", "")
        described[label] = {item.get(language_key) for item in heading.findall("description") if item.text}
    for label in (KEY_FIELDS["solicitationNumber"], KEY_FIELDS["referenceNumber"], KEY_FIELDS["amendmentNumber"],
                  CONTRACT_FIELDS["contractNumber"], STATUS_FIELDS["contract-history"]["publishedRecordCount"]):
        if described.get(label) != {"en", "fr"}:
            raise ValueError(f"CanadaBuys dictionary does not define the identifier in both languages: {label}")
    for lang in ("en", "fr"):
        guide = acquire(DOCUMENTATION[lang]).decode("utf-8-sig")
        if any(field not in guide for field in (KEY_FIELDS["solicitationNumber"], KEY_FIELDS["referenceNumber"])):
            raise ValueError(f"CanadaBuys linking guide does not identify the two published keys: {lang}")


def contract_rows(raw, kind, year, url, *, enforce_year=True):
    text = raw.decode("utf-8-sig")
    procurement.scan(io.StringIO(text, newline=""), kind, year, enforce_year=enforce_year)
    reader = csv.DictReader(io.StringIO(text, newline=""), strict=True)
    fields = KEY_FIELDS | CONTRACT_FIELDS | tenders.NOTICE_TYPES | STATUS_FIELDS[kind]
    if not set(fields.values()).issubset(reader.fieldnames or ()):
        raise ValueError(f"CanadaBuys {kind} schema lacks published relationship fields")
    rows, identities = [], set()
    for ordinal, raw_row in enumerate(reader, 2):
        item = {field: raw_row[column].strip() or None for field, column in fields.items()}
        identity = notice_identity(item)
        if not all(identity) or identity in identities:
            raise ValueError(f"Missing or duplicate CanadaBuys {kind} notice/amendment identity at row {ordinal}")
        identities.add(identity)
        for field in ("publishedAt", "amendedAt", "awardedAt"):
            item[field] = tenders.parse_time(item[field], field, ordinal)
        rows.append({"sourceUrl": url, **item})
    return rows


def notice_identity(row):
    return row["referenceNumber"], row["amendmentNumber"]


def relationship_number(value):
    return value if value and value.casefold() not in NUMBER_PLACEHOLDERS else None


def issuer_solicitation(row):
    return relationship_number(row["solicitationNumber"]), row["issuingOrganizationEn"], row["issuingOrganizationFr"]


def contract_group_key(row):
    return (*issuer_solicitation(row), relationship_number(row["contractNumber"]))


def history_groups(rows):
    groups = defaultdict(list)
    for row in rows:
        key = contract_group_key(row)
        if all(key):
            groups[key].append(row)
    return groups


def identities(rows):
    return [dict(zip(("referenceNumber", "amendmentNumber"), key, strict=True))
            for key in sorted({notice_identity(row) for row in rows})]


def link_relationships(tender_rows, awards, histories):
    notices = defaultdict(list)
    contract_versions = history_groups(histories)
    history_contracts = {key[-1] for key in contract_versions}
    tender_solicitations = set()
    for row in tender_rows:
        key = issuer_solicitation(row)
        if all(key):
            notices[key].append(row)
            tender_solicitations.add(key[0])
    def tender_relationship(row):
        key = issuer_solicitation(row)
        if not all(key):
            return {"status": "missing-solicitation-or-issuer"}
        if key in notices:
            return {"status": "matched", "noticeAndAmendmentIds": identities(notices[key])}
        return {"status": "issuer-disagrees" if key[0] in tender_solicitations else "outside-tender-inventory"}

    award_links, history_links = [], []
    for row in awards:
        key = contract_group_key(row)
        if key in contract_versions:
            history = {"status": "matched", "historyNoticeAndAmendmentIds": identities(contract_versions[key])}
        elif not all(key):
            history = {"status": "missing-contract-solicitation-or-issuer"}
        else:
            history = {"status": "solicitation-or-issuer-disagrees" if key[-1] in history_contracts else "outside-history-inventory"}
        award_links.append({**row, "tender": tender_relationship(row), "contractHistory": history})
    for row in histories:
        history_links.append({**row, "tender": tender_relationship(row)})
    counts = Counter()
    count_mismatches = []
    for key, rows in contract_versions.items():
        declared = {row["publishedRecordCount"] for row in rows}
        if declared == {str(len(rows))}:
            counts["matches-fiscal-export"] += 1
        else:
            counts["differs-from-fiscal-export"] += 1
            count_mismatches.append({"solicitationNumber": key[0], "issuingOrganizationEn": key[1],
                                     "issuingOrganizationFr": key[2], "contractNumber": key[3],
                                     "publishedCounts": sorted(declared, key=lambda count: (count is None, count)),
                                     "rowsInExport": len(rows)})
    return award_links, history_links, {
        "tenderRelationshipsFromAwards": dict(Counter(row["tender"]["status"] for row in award_links)),
        "tenderRelationshipsFromHistory": dict(Counter(row["tender"]["status"] for row in history_links)),
        "contractHistoryRelationshipsFromAwards": dict(Counter(row["contractHistory"]["status"] for row in award_links)),
        "tenderSolicitationAndIssuerGroups": len(notices), "contractGroups": len(contract_versions),
        "contractVersionCounts": dict(counts), "contractVersionCountDifferences": count_mismatches,
    }


def coverage_by_source(rows):
    unscoped = sum(not all(issuer_solicitation(row)) for row in rows)
    return {"archivedRows": len(rows), "titleRowsEn": sum(bool(row["titleEn"]) for row in rows),
            "titleRowsFr": sum(bool(row["titleFr"]) for row in rows),
            "statusesEn": dict(Counter(row["statusEn"] or "" for row in rows)),
            "statusesFr": dict(Counter(row["statusFr"] or "" for row in rows)),
            **({"rowsWithoutSolicitationAndIssuer": unscoped} if unscoped else {})}


def consolidated_history(acquire, catalogue, year, tenders_flat, annual_awards, fiscal_history):
    resources = json.loads(catalogue)["result"]["resources"]
    matches = [resource for resource in resources if resource.get("id") == HISTORY_RESOURCE_ID]
    if (len(matches) != 1 or matches[0].get("url") != HISTORY_URL
            or matches[0].get("format", "").upper() != "CSV"):
        raise ValueError("CanadaBuys consolidated contract history differs from its CKAN resource")
    resource = {"id": HISTORY_RESOURCE_ID, "sourceUrl": HISTORY_URL, "lastModified": matches[0].get("last_modified")}
    rows = contract_rows(acquire(HISTORY_URL), "contract-history", year, HISTORY_URL, enforce_year=False)
    linked_awards, linked_histories, counts = link_relationships(tenders_flat, annual_awards, rows)
    groups = history_groups(rows)
    differences = []
    for key, fiscal_rows in history_groups(fiscal_history).items():
        declared = {row["publishedRecordCount"] for row in fiscal_rows}
        if declared == {str(len(fiscal_rows))}:
            continue
        other_rows = groups.get(key, ())
        prior = set(map(notice_identity, fiscal_rows))
        current = set(map(notice_identity, other_rows))
        if not prior.issubset(current):
            status = "fiscal-versions-absent"
        elif current == prior:
            status = "same-versions"
        elif declared == {str(len(current))} == {row["publishedRecordCount"] for row in other_rows}:
            status = "resolved"
        else:
            status = "additional-versions-with-count-difference"
        differences.append({"contractNumber": key[3], "solicitationNumber": key[0],
                            "issuingOrganizationEn": key[1], "issuingOrganizationFr": key[2], "status": status,
                            "fiscalRows": len(prior), "consolidatedRows": len(current),
                            "addedNoticeAndAmendmentIds": identities(row for row in other_rows if notice_identity(row) not in prior)})
    for award, linked in zip(annual_awards, linked_awards, strict=True):
        award["consolidatedContractHistory"] = linked["contractHistory"]
    coverage = {**coverage_by_source(rows), "contractGroups": len(groups),
                "tenderRelationships": counts["tenderRelationshipsFromHistory"],
                "awardRelationships": counts["contractHistoryRelationshipsFromAwards"],
                "fiscalVersionReconciliation": {
                    **dict(Counter(row["status"] for row in differences)),
                    "outstandingVersionDifferences": sum(
                        row["status"] not in ("same-versions", "resolved") for row in differences)},
                "fiscalVersionDifferences": differences}
    return resource, linked_histories, coverage


def fiscal_year(value):
    if not isinstance(value, str) or not re.fullmatch(r"20\d{2}-20\d{2}", value):
        raise ValueError("Expected a CanadaBuys fiscal year such as 2026-2027")
    start, end = map(int, value.split("-"))
    if end != start + 1:
        raise ValueError("CanadaBuys fiscal year must span successive years")
    return value


def tender_years(year, since):
    first, last = int(fiscal_year(since)[:4]), int(fiscal_year(year)[:4])
    if first > last:
        raise ValueError("The first tender fiscal year follows the award fiscal year")
    return [f"{start}-{start + 1}" for start in range(first, last)]


def fiscal_tender_rows(acquire, resource, year, dataset):
    url = resource["sourceUrl"]
    rows, _ = tenders.parse_csv(acquire(url), dataset, schema_version=2, source_url=url, allow_missing_link_keys=True)
    start, end = year[:4] + "-04-01", year[-4:] + "-04-01"
    if not rows or any(not row["publishedAt"] or not start <= row["publishedAt"][:10] < end for row in rows):
        raise ValueError(f"CanadaBuys fiscal tender export is empty or includes publications outside {year}")
    return rows


def collect(_scope, acquire, *, year, tender_since=None, include_consolidated_history=False):
    year = fiscal_year(year)
    catalogues = {kind: acquire(procurement.API + package) for kind, package in PACKAGES.items()}
    resources = {kind: parse_package(raw, kind, year) for kind, raw in catalogues.items()}
    historical_tenders = {
        prior: parse_package(catalogues["tender-notices"], "tender-notices", prior)
        for prior in tender_years(year, tender_since or year)
    }
    verify_documentation(acquire)
    notice_rows = {"fiscal": fiscal_tender_rows(acquire, resources["tender-notices"], year, "fiscal")}
    for prior, resource in historical_tenders.items():
        dataset = "fiscal-" + prior
        notice_rows[dataset] = fiscal_tender_rows(acquire, resource, prior, dataset)
    for name, resource in tenders.RESOURCES.items():
        notice_rows[name] = tenders.parse_csv(acquire(resource["url"]), name, schema_version=2)[0]
    tenders_flat = [row for rows in notice_rows.values() for row in rows]
    awards, histories = [contract_rows(acquire(resources[kind]["sourceUrl"]), kind, year, resources[kind]["sourceUrl"])
                         for kind in procurement.KINDS]
    linked_awards, linked_histories, relations = link_relationships(tenders_flat, awards, histories)
    extra_resource, extra_rows, extra_coverage = ({}, [], {})
    if include_consolidated_history:
        extra_resource, extra_rows, extra_coverage = consolidated_history(
            acquire, catalogues["contract-history"], year, tenders_flat, linked_awards, histories)
    return {"collection": COLLECTION, "schemaVersion": 1, "observedAt": datetime.now(timezone.utc).isoformat(),
            "fiscalYear": year, "fiscalResources": resources, "documentation": DOCUMENTATION,
            **({"historicalTenderResources": historical_tenders} if historical_tenders else {}),
            "coverage": {"complete": True, "tenderExports": {name: coverage_by_source(rows) for name, rows in notice_rows.items()},
                         "distinctTenderNoticeAmendments": len(identities(tenders_flat)),
                         "awardExport": coverage_by_source(awards), "contractHistoryExport": coverage_by_source(histories),
                         "relationships": relations,
                         **({"consolidatedHistory": extra_coverage} if extra_resource else {})},
            "tenderNotices": tenders_flat, "awardNotices": linked_awards, "contractHistory": linked_histories,
            **({"consolidatedHistoryResource": extra_resource, "consolidatedContractHistory": extra_rows} if extra_resource else {})}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    operations = parser.add_mutually_exclusive_group(required=True)
    operations.add_argument("--output", type=Path)
    operations.add_argument("--verify-archive", type=Path)
    parser.add_argument("--fiscal-year", help="Fiscal year for acquisition, e.g. 2026-2027")
    parser.add_argument("--tender-since", help="Earliest fiscal tender export to include in the linkage scope")
    parser.add_argument("--include-consolidated-history", action="store_true", help="Include the separately published consolidated history")
    args = parser.parse_args()
    try:
        if args.output:
            year = fiscal_year(args.fiscal_year or procurement.current_fiscal_year())
            since = args.tender_since or year
            include_history = args.include_consolidated_history
        else:
            archive = json.loads(args.verify_archive.read_bytes())
            year = fiscal_year(archive["fiscalYear"])
            since = min(archive.get("historicalTenderResources", ()), default=year)
            include_history = "consolidatedHistoryResource" in archive
            if args.fiscal_year and args.fiscal_year != year:
                raise ValueError("Requested fiscal year differs from the CanadaBuys archive")
            if args.tender_since and args.tender_since != since:
                raise ValueError("Requested first tender fiscal year differs from the CanadaBuys archive")
            if args.include_consolidated_history and not include_history:
                raise ValueError("The CanadaBuys archive does not include the consolidated history source")
        gather = partial(collect, year=year, tender_since=since, include_consolidated_history=include_history)
        if args.output:
            archive_inventory(args.output, None, gather, fetch, retain_complete=True)
        verified = replay_inventory(args.output or args.verify_archive, COLLECTION, gather,
                                    lambda url: target_policy(url)[1])
    except (OSError, ValueError, KeyError, TypeError, csv.Error, ElementTree.ParseError) as error:
        parser.error(str(error))
    print(json.dumps({**verified, "fiscalYear": year}, ensure_ascii=False))


if __name__ == "__main__":
    main()
