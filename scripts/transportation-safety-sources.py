#!/usr/bin/env python3
"""Archive the aviation catalogue and a cited TSB report-to-regulation chain."""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import quote
from urllib.request import Request, urlopen
from uuid import UUID

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.http_retry import retry_http

COLLECTION = "transportation-safety-sources"
PACKAGE_ID = "08132980-c6b8-45e5-a9e0-9a88f9808c8a"
CATALOGUE = "https://open.canada.ca/data/api/action/package_show?id=" + PACKAGE_ID
TSB = "https://www.tsb.gc.ca"
PUBLICATIONS = "https://publications.gc.ca"
REPORT = "R19W0002"
RECOMMENDATIONS = ("R22-04", "R22-05")
REPORT_URL = {lang: PUBLICATIONS + f"/collections/collection_2022/bst-tsb/TU3-11-19-0002-2-{code}.pdf"
              for lang, code in (("en", "eng"), ("fr", "fra"))}
GAZETTE_URL = {lang: f"https://gazette.gc.ca/rp-pr/p2/2026/2026-07-01/html/sor-dors141-{code}.html"
               for lang, code in (("en", "eng"), ("fr", "fra"))}
AVIATION_ROUTE = re.compile(re.escape(TSB) + r"/(eng|fra)/stats/aviation/(20\d{2})/(0[1-9]|1[0-2])/index\.html")
RESPONSE_SOURCE = {lang: f"{TSB}/{code}/recommandations-recommendations/rail/2022/rec-r2205.html"
                   for lang, code in (("en", "eng"), ("fr", "fra"))}


def byte_limit(url):
    if url in REPORT_URL.values():
        return 20_000_000
    if url == CATALOGUE or url in GAZETTE_URL.values():
        return 2_000_000
    raise ValueError(f"Unexpected transportation safety source: {url}")


def fetch(url):
    return retry_http(url, lambda: _fetch(url))


def _fetch(url):
    limit = byte_limit(url)
    headers = {"User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"}
    if url in REPORT_URL.values():
        # The archive's public Continue link uses the same PDF URL as its notice.
        headers["Referer"] = PUBLICATIONS + "/site/archivee-archived.html?url=" + quote(url, safe="")
    with urlopen(Request(url, headers=headers), timeout=35) as response:
        body = response.read(limit + 1)
        if response.status != 200 or response.geturl() != url or not 0 < len(body) <= limit:
            raise ValueError(f"Invalid transportation safety response: {url}")
    return body


def aviation_catalogue(body):
    envelope = json.loads(body)
    record = envelope["result"]
    if not envelope["success"] or record["id"] != PACKAGE_ID or record["organization"]["name"] != "tsb-bst":
        raise ValueError("Unexpected publisher or package identity for monthly aviation statistics")
    months = {"en": {}, "fr": {}}
    other = []
    identifiers = set()
    for resource in record["resources"]:
        ident, url = resource["id"], resource["url"]
        if str(UUID(ident)) != ident or ident in identifiers:
            raise ValueError("Invalid or repeated aviation catalogue resource UUID")
        identifiers.add(ident)
        reference = {"id": ident, "url": url, "format": resource["format"]}
        if match := AVIATION_ROUTE.fullmatch(url):
            lang = "en" if match[1] == "eng" else "fr"
            month = f"{match[2]}-{match[3]}"
            if month in months[lang]:
                raise ValueError(f"Duplicated monthly aviation statistics edition: {lang}, {month}")
            months[lang][month] = reference
        else:
            other.append(reference)
    if not months["en"] or months["en"].keys() != months["fr"].keys():
        raise ValueError("The English and French monthly aviation catalogues disagree")
    return {"packageId": PACKAGE_ID, "metadataModified": record["metadata_modified"], "monthlyResources": months,
            "otherAdvertisedResources": other}


def rail_report(body, lang):
    if not body.startswith(b"%PDF-") or b"%%EOF" not in body[-1024:]:
        raise ValueError(f"The publication download is not the rail report PDF: {lang}")
    result = subprocess.run(["pdftotext", "-layout", "-", "-"], input=body,
                            capture_output=True, check=True, timeout=45)
    pages = [page for page in result.stdout.decode("utf-8").split("\f") if page.strip()]
    cited_date = "24 August 2022" if lang == "en" else "24 août 2022"
    publication_number = "TU3-11/19-0002E-2-PDF" if lang == "en" else "TU3-11/19-0002F-2-PDF"
    excerpts = {key: [i for i, page in enumerate(pages, 1) if key in page] for key in RECOMMENDATIONS}
    if (not pages or REPORT not in pages[0] or not any(publication_number in page for page in pages[:3])
            or not any(cited_date in page for page in pages) or any(not value for value in excerpts.values())):
        raise ValueError(f"Rail report identity, edition, or recommendations could not be verified: {lang}")
    return {"url": REPORT_URL[lang], "catalogueNumber": publication_number,
            "pages": len(pages), "recommendationPdfPages": excerpts}


def rail_regulation(body, lang):
    try:
        text = body.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = body.decode("cp1252")
    page = tree(text)
    registrations = {"en": "SOR/2026-141", "fr": "DORS/2026-141"}
    metadata = {"en": "June 22, 2026", "fr": "22 juin 2026"}
    date_line = page.find(lambda n: n.tag == "p" and registrations[lang] in n.text()
                          and metadata[lang] in n.text())
    citation = page.find(lambda n: n.tag == "a" and n.text() == "R22-05" and n.attrs.get("href") == RESPONSE_SOURCE[lang])
    if date_line is None or citation is None:
        raise ValueError(f"Gazette registration or recommendation citation is missing: {lang}")
    return {"url": GAZETTE_URL[lang], "printedRegistration": registrations[lang],
            "recommendationCitationUrl": citation.attrs["href"]}


def collect(_scope, get):
    aviation = aviation_catalogue(get(CATALOGUE))
    reports = {lang: rail_report(get(url), lang) for lang, url in REPORT_URL.items()}
    actions = {lang: rail_regulation(get(url), lang) for lang, url in GAZETTE_URL.items()}
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "aviationCatalogue": aviation,
            "railInvestigation": {"id": REPORT, "released": "2022-08-24", "recommendationIds": list(RECOMMENDATIONS),
                                  "editions": reports},
            "regulatoryFollowUp": {"recommendationId": "R22-05", "gazetteRegistration": "SOR/2026-141",
                                   "registered": "2026-06-22", "published": "2026-07-01", "editions": actions},
            "coverage": {"complete": True, "scope": "Publisher aviation metadata and one rail investigation-to-regulation chain",
                         "aviationMonthlyMetadataPerLanguage": len(aviation["monthlyResources"]["en"]),
                         "railReportOriginals": len(reports), "gazetteRegulationOriginals": len(actions)}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    if args.output:
        result = archive_inventory(args.output, None, collect, fetch)
        print(json.dumps(result["coverage"], ensure_ascii=False))
    else:
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit), ensure_ascii=False))


if __name__ == "__main__":
    main()
