#!/usr/bin/env python3
"""Extract a labelled DND chain input from the retained CanadaBuys replay.

This is not an acquisition script. It reads only local archives:

  data/corpus/canadabuys-procurement-links/<archive-date>/links-modern/consolidated.json
  data/corpus/canadabuys-procurement-links/<archive-date>/official/annual-tender.csv

(--archive-date selects the snapshot directory; default 2026-11-29.)
  data/corpus/federal-proactive-contracts/objects/09e6e...csv.gz

It writes:

  test/fixtures/procurement/dnd-chain-input.json   selected chains, committed
  tmp/procurement/dnd-full-input.json              every DND-involved chain, not committed
  docs/evidence/2026-12-04/procurement-dnd-extract.json  counts and source hashes

No new publisher request is made. Every row is traceable to a retained archive
object and a source receipt.
"""

import argparse
import csv
import gzip
import hashlib
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LINKS = ROOT / "data/corpus/canadabuys-procurement-links/2026-11-29/links-modern/consolidated.json"
ANNUAL = ROOT / "data/corpus/canadabuys-procurement-links/2026-11-29/official/annual-tender.csv"
PROACTIVE = ROOT / "data/corpus/federal-proactive-contracts/objects/09e6e578e9af862782ffdc5116d6fb18a043f7b92eee2aa4f1531514e17bde25.csv.gz"
FIXTURE = ROOT / "test/fixtures/procurement/dnd-chain-input.json"
FULL = ROOT / "tmp/procurement/dnd-full-input.json"
RECEIPT = ROOT / "docs/evidence/2026-12-04/procurement-dnd-extract.json"
SELECTED = [
    "W0107-275641",      # closing date extended, then cancelled
    "W8486-270882A",     # re-tender, title and closing date changed
    "W6369-26-X006",     # request for standing offer reclassified as an ACAN
    "S5767070",          # cancellation then republication; amendment order anomaly
    "WS5656592668",      # PSPC contracts, DND is the published end user
    "WS5658494076",      # PSPC ACAN for DND with a published limited-tendering reason
    "S5424608",          # three tender editions and one award
    "W8486-270966/A",    # nine award rows, one solicitation
    "W8485-269119/A",    # USD award values, never converted
    "W0117-27R110",      # open request for information (planned procurement)
    "30007432",          # DND award against a DFO tender: a role conflict, not an issuer
    "W8486-259804/B",    # three award rows sharing one contract number
    "S5463484",          # proactive disclosure rows match by procurement id
    "W6369-26-A015",     # proactive disclosure rows plus a USD award
    "W6570-25007",       # expired notice later cancelled
]

# V5.1 reuses this extraction path for a 20-chain sample. The five additions cover
# a three-edition RFI/RFP without an award, a three-edition cancellation, a
# nine-award standing offer with a published end user, a mixed CAD/USD award
# chain, and an end-user-only cancelled RFP with no DND contracting authority.
V51_FIXTURE = ROOT / "tmp/procurement/v51-input.json"
V51_SELECTED = SELECTED + [
    "W6369-25-A005",
    "S5194089",
    "WS5853743341",
    "W8485-268806/A",
    "WS5581788616",
]

PROACTIVE_URL = ("https://open.canada.ca/data/dataset/d8f85d91-7dec-4fd1-8055-483b77225d8b/"
                 "resource/fac950c0-00d5-4ec1-a4d3-9cbebf98a305/download/contracts.csv")
PROACTIVE_SHA = "09e6e578e9af862782ffdc5116d6fb18a043f7b92eee2aa4f1531514e17bde25"
PROACTIVE_OBSERVED = "2026-11-29T00:25:59Z"
PROACTIVE_BYTES = 654913949

# The provisional crosswalk is a fixture, not a production alias table. It
# exists so the read model can be exercised before the shared GEDS identity
# carries these names. The production resolver must return the shared org id.
CROSSWALK = [
    {"id": "org:dnd", "nameEn": "Department of National Defence", "nameFr": "Ministère de la Défense nationale",
     "names": ["Department of National Defence (DND)", "Department of National Defence", "National Defence",
               "National Defence Canada", "Department of National Defence Headquarters", "National Defence Headquarters",
               "Department of National Defense", "Department Of National Defence",
               "Ministère de la Défense nationale (MDN)", "Ministère de la Défense nationale"]},
    {"id": "org:pspc", "nameEn": "Department of Public Works and Government Services", "nameFr": "Ministère des Travaux publics et des Services gouvernementaux",
     "names": ["Department of Public Works and Government Services (PSPC)", "Public Works and Government Services Canada",
               "Department of Public Works and Government Services", "Ministère des Travaux publics et des Services gouvernementaux (SPAC)"]},
    {"id": "org:dfo", "nameEn": "Department of Fisheries and Oceans", "nameFr": "Ministère des Pêches et des Océans",
     "names": ["Department of Fisheries and Oceans (DFO)", "Fisheries and Oceans Canada", "Fisheries and Oceans Canada, Canadian Coast Guard",
               "Ministère des Pêches et des Océans (MPO)"]},
    {"id": "org:ccg", "nameEn": "Canadian Coast Guard", "nameFr": "Garde côtière canadienne",
     "names": ["Canadian Coast Guard (CCG)", "Canadian Coast Guard", "Garde côtière canadienne (GCC)"]},
    {"id": "org:ssc", "nameEn": "Shared Services Canada", "nameFr": "Services partagés Canada",
     "names": ["Shared Services Canada", "Services partagés Canada"]},
]


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def split_names(value):
    if not value:
        return []
    return [part.strip() for part in value.split("/") if part.strip()]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--selected-only", action="store_true", help="Write only the committed fixture, not the full input")
    parser.add_argument("--v51", action="store_true", help="Write the 20-chain V5.1 input instead of the committed fixture")
    parser.add_argument("--archive-date", default="2026-11-29", help="Snapshot directory under data/corpus/canadabuys-procurement-links")
    args = parser.parse_args()
    selection = V51_SELECTED if args.v51 else SELECTED
    links = ROOT / f"data/corpus/canadabuys-procurement-links/{args.archive_date}/links-modern/consolidated.json"
    annual = ROOT / f"data/corpus/canadabuys-procurement-links/{args.archive_date}/official/annual-tender.csv"

    archive = json.loads(links.read_text())
    observed_at = archive["observedAt"]
    sources = {item["url"]: item for item in archive["sources"]}

    raw = {}
    with annual.open(encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            raw[row["referenceNumber-numeroReference"]] = row

    tender = archive["tenderNotices"]
    awards = archive["awardNotices"]

    def is_dnd(name):
        if not name:
            return False
        return "National Defence" in name or "Défense nationale" in name

    def raw_for(row):
        return raw.get(row["referenceNumber"])

    def is_dnd_involved_tender(row):
        enriched = raw_for(row)
        end_user = enriched["endUserEntitiesName-nomEntitesUtilisateurFinal-eng"] if enriched else ""
        return is_dnd(row.get("issuingOrganizationEn")) or is_dnd(end_user)

    def is_dnd_involved_award(row):
        return is_dnd(row.get("issuingOrganizationEn"))

    # Selected chains: every tender and award row whose solicitation matches.
    selected_tenders = [row for row in tender if row.get("solicitationNumber") in selection]
    selected_awards = [row for row in awards if row.get("solicitationNumber") in selection]

    # Full population: DND as contracting authority or published end user.
    dnd_award_solicitations = {row.get("solicitationNumber") for row in awards if is_dnd_involved_award(row)}
    full_tenders = [row for row in tender if is_dnd_involved_tender(row)
                    or row.get("solicitationNumber") in dnd_award_solicitations]
    full_solicitations = {row.get("solicitationNumber") for row in full_tenders if row.get("solicitationNumber")}
    full_awards = [row for row in awards if is_dnd_involved_award(row) or row.get("solicitationNumber") in full_solicitations
                   or row.get("solicitationNumber") in selection]

    def proactive_ids(rows):
        return {row.get("solicitationNumber") for row in rows if row.get("solicitationNumber")}

    wanted_proactive = proactive_ids(selected_tenders) | proactive_ids(selected_awards)
    proactive = []
    with gzip.open(PROACTIVE, "rt", encoding="utf-8-sig", errors="replace") as handle:
        for row in csv.DictReader(handle):
            if (row.get("owner_org") or "") != "dnd-mdn":
                continue
            if row.get("procurement_id") in wanted_proactive:
                proactive.append({
                    "referenceNumber": row.get("reference_number") or "",
                    "procurementId": row.get("procurement_id"),
                    "vendorName": row.get("vendor_name"),
                    "contractValue": row.get("contract_value"),
                    "originalValue": row.get("original_value"),
                    "amendmentValue": row.get("amendment_value"),
                    "contractDate": row.get("contract_date"),
                    "reportingPeriod": row.get("reporting_period"),
                    "descriptionEn": row.get("description_en"),
                    "descriptionFr": row.get("description_fr"),
                    "sourceUrl": PROACTIVE_URL,
                })

    def receipts_for(rows):
        urls = {row["sourceUrl"] for row in rows}
        receipts = []
        for url in sorted(urls):
            if url in sources:
                source = sources[url]
                receipts.append({
                    "collection": "canadabuys-procurement-links",
                    "sourceUrl": url,
                    "sha256": source["sha256"],
                    "bytes": source["bytes"],
                    "observedAt": observed_at,
                    "cadence": "daily" if ("TenderNotice" in url or "awardNotice" in url or "contractHistory" in url) else "unknown",
                })
            elif url == PROACTIVE_URL:
                receipts.append({
                    "collection": "federal-proactive-contracts",
                    "sourceUrl": url,
                    "sha256": PROACTIVE_SHA,
                    "bytes": PROACTIVE_BYTES,
                    "observedAt": PROACTIVE_OBSERVED,
                    "cadence": "quarterly",
                })
            else:
                raise SystemExit("No receipt for " + url)
        return receipts

    def tender_input(row):
        enriched = raw_for(row)
        return {
            "referenceNumber": row["referenceNumber"],
            "amendmentNumber": row["amendmentNumber"],
            "solicitationNumber": row.get("solicitationNumber"),
            "titleEn": row.get("titleEn"),
            "titleFr": row.get("titleFr"),
            "publishedAt": row.get("publishedAt"),
            "closingAt": row.get("closingAt"),
            "amendedAt": row.get("amendedAt"),
            "statusEn": row.get("statusEn"),
            "statusFr": row.get("statusFr"),
            "authorityNameEn": row.get("issuingOrganizationEn"),
            "authorityNameFr": row.get("issuingOrganizationFr"),
            "noticeTypeEn": row.get("noticeTypeEn"),
            "noticeTypeFr": row.get("noticeTypeFr"),
            "noticeUrlEn": row.get("noticeUrlEn"),
            "noticeUrlFr": row.get("noticeUrlFr"),
            "sourceUrl": row["sourceUrl"],
            "endUserNamesEn": split_names(enriched["endUserEntitiesName-nomEntitesUtilisateurFinal-eng"]) if enriched else [],
            "endUserNamesFr": split_names(enriched["endUserEntitiesName-nomEntitesUtilisateurFinal-fra"]) if enriched else [],
            "enrichedFrom": "annual-tender.csv" if enriched else None,
        }

    def award_input(row):
        return {
            "referenceNumber": row["referenceNumber"],
            "amendmentNumber": row["amendmentNumber"],
            "solicitationNumber": row.get("solicitationNumber"),
            "titleEn": row.get("titleEn"),
            "titleFr": row.get("titleFr"),
            "publishedAt": row.get("publishedAt"),
            "awardedAt": row.get("awardedAt"),
            "contractNumber": row.get("contractNumber"),
            "totalValue": row.get("publishedTotalValue"),
            "amount": row.get("publishedAmount"),
            "currency": row.get("publishedCurrency"),
            "authorityNameEn": row.get("issuingOrganizationEn"),
            "authorityNameFr": row.get("issuingOrganizationFr"),
            "sourceUrl": row["sourceUrl"],
        }

    def convert(tender_rows, award_rows, proactive_rows):
        return {
            "label": "Derived from the retained CanadaBuys 2026-11-29 replay and the FIN-16 proactive-contracts archive. Not a live acquisition.",
            "observedAt": observed_at,
            "receipts": receipts_for(tender_rows + award_rows + [{"sourceUrl": PROACTIVE_URL} for _ in proactive_rows]),
            "tenderNotices": [tender_input(row) for row in tender_rows],
            "awardNotices": [award_input(row) for row in award_rows],
            "proactiveContracts": proactive_rows,
            "contractHistoryState": "outside-inventory",
            "organizations": CROSSWALK,
        }

    if args.v51:
        v51 = convert(selected_tenders, selected_awards, proactive)
        v51["label"] = ("V5.1 20-chain verification input derived only from the retained CanadaBuys "
                        "2026-11-29 archive and the FIN-16 proactive-contracts archive. Not a live acquisition.")
        V51_FIXTURE.parent.mkdir(parents=True, exist_ok=True)
        V51_FIXTURE.write_text(json.dumps(v51, ensure_ascii=False, indent=2) + "\n")
        print(json.dumps({
            "v51": {
                "path": str(V51_FIXTURE.relative_to(ROOT)),
                "chains": len(selection),
                "tenderRows": len(selected_tenders),
                "awardRows": len(selected_awards),
                "proactiveRows": len(proactive),
            },
            "observedAt": observed_at,
        }, indent=2))
        return

    fixture = convert(selected_tenders, selected_awards, proactive)
    FIXTURE.parent.mkdir(parents=True, exist_ok=True)
    FIXTURE.write_text(json.dumps(fixture, ensure_ascii=False, indent=2) + "\n")

    full_proactive = []
    full_proactive_ids = proactive_ids(full_tenders) | proactive_ids(full_awards)
    with gzip.open(PROACTIVE, "rt", encoding="utf-8-sig", errors="replace") as handle:
        for row in csv.DictReader(handle):
            if (row.get("owner_org") or "") == "dnd-mdn" and row.get("procurement_id") in full_proactive_ids:
                full_proactive.append({
                    "referenceNumber": row.get("reference_number") or "",
                    "procurementId": row.get("procurement_id"),
                    "vendorName": row.get("vendor_name"),
                    "contractValue": row.get("contract_value"),
                    "originalValue": row.get("original_value"),
                    "amendmentValue": row.get("amendment_value"),
                    "contractDate": row.get("contract_date"),
                    "reportingPeriod": row.get("reporting_period"),
                    "descriptionEn": row.get("description_en"),
                    "descriptionFr": row.get("description_fr"),
                    "sourceUrl": PROACTIVE_URL,
                })
    full = convert(full_tenders, full_awards, full_proactive)
    if not args.selected_only:
        FULL.parent.mkdir(parents=True, exist_ok=True)
        FULL.write_text(json.dumps(full, ensure_ascii=False) + "\n")

    summary = {
        "schemaVersion": 1,
        "scope": "DND as contracting authority or published end user, from retained local archives. No publisher request.",
        "derivedFrom": {
            "linksArchive": str(links.relative_to(ROOT)),
            "linksObservedAt": observed_at,
            "annualTender": str(annual.relative_to(ROOT)),
            "annualTenderSha256": sha256_file(ANNUAL),
            "proactiveArchive": str(PROACTIVE.relative_to(ROOT)),
            "proactiveSha256": PROACTIVE_SHA,
        },
        "fixture": {
            "path": str(FIXTURE.relative_to(ROOT)),
            "chains": len(SELECTED),
            "tenderRows": len(selected_tenders),
            "awardRows": len(selected_awards),
            "proactiveRows": len(proactive),
        },
        "population": {
            "dndTenderRows": len(full_tenders),
            "dndAwardRows": len(full_awards),
            "dndProactiveRows": len(full_proactive),
            "distinctSolicitations": len({row.get("solicitationNumber") for row in full_tenders if row.get("solicitationNumber")}),
            "tenderRowsWithEndUser": sum(1 for row in full_tenders if split_names(raw_for(row)["endUserEntitiesName-nomEntitesUtilisateurFinal-eng"] if raw_for(row) else "")),
            "tenderRowsWithAcanReason": sum(1 for row in full_tenders if raw_for(row) and (raw_for(row)["limitedTenderingReason-raisonAppelOffresLimite-eng"] or "").strip() not in ("", "None")),
        },
        "sourceHashes": {url: item["sha256"] for url, item in sources.items()},
        "notes": [
            "The 2026-11-29 links archive retains 33,802 tender rows across five fiscal years. Only the current-fiscal annual CSV retains end-user organization fields. ACAN justification is out of M1.",
            "The consolidated contract-history export contains no DND contract for the 688 DND award notices; proactive disclosure is a separate, partial view.",
            "The provisional crosswalk in the fixture is not a production identity source. Production must use the shared GEDS organization id.",
        ],
    }
    RECEIPT.parent.mkdir(parents=True, exist_ok=True)
    RECEIPT.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({k: summary[k] for k in ("fixture", "population")}, indent=2))


if __name__ == "__main__":
    main()
