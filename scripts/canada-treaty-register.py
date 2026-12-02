#!/usr/bin/env python3
"""Archive the bilingual first page of Canada Treaty Information and treaty-series indexes."""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import parse_qs, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA
from lib.http_retry import retry_http

COLLECTION = "canada-treaty-register"
REGISTER = "https://www.treaty-accord.gc.ca"
PUBLICATIONS = "https://publications.gc.ca"
LANGS = {"en": "eng", "fr": "fra"}
LIST = {lang: f"{REGISTER}/result-resultat.aspx?lang={code}" for lang, code in LANGS.items()}
YEARS = {
    "d65da4e6-f4e7-4bdc-8552-4184f5219a4e": set(range(1979, 1996)),
    "03cce5d9-27aa-488e-97a7-956ddc62be7a": {2014, 2015, 2016},
}
PACKAGES = {key: f"https://open.canada.ca/data/api/action/package_show?id={key}" for key in YEARS}
CATALOGUE_1991 = PUBLICATIONS + "/site/eng/9.812687/publication.html"
FILE_1991 = PUBLICATIONS + "/collections/collection_2016/amc-gac/E3-1991-1.pdf"
INDEX_PDF = re.compile(r"/data/dataset/([a-f0-9-]{36})/resource/([a-f0-9-]{36})/download/((?:e3|fr4)-\d{4}-1\.pdf)")
DETAIL = re.compile(re.escape(REGISTER) + r"/details\.aspx\?lang=(?:eng|fra)&id=\d{6}")
FIELDS = {
    "party": "lblPartyDesc",
    "subject": "lblSubjectDesc",
    "signature": "divSignatoryList",
    "entryIntoForce": "lblInForceDateLit",
    "provisionalApplication": "lblProvisionalApplicationDesc",
    "consentDate": "lblConsentDateLit",
    "treatySeries": "lblCTSLit",
}


def byte_limit(url):
    if url in {*LIST.values(), *PACKAGES.values(), CATALOGUE_1991} or DETAIL.fullmatch(url):
        return 600_000
    address = urlsplit(url)
    if url == FILE_1991 or (address.scheme == "https" and address.netloc == "open.canada.ca" and not address.query
                            and not address.fragment and INDEX_PDF.fullmatch(address.path)):
        return 15_000_000
    raise ValueError(f"Unexpected treaty register source: {url}")


class PublicationRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, stream, code, message, headers, target):
        address = urlsplit(target)
        if (request.full_url == FILE_1991
                and (address.scheme, address.netloc, address.path)
                == ("https", "publications.gc.ca", "/site/archivee-archived.html")
                and parse_qs(address.query) == {"url": [FILE_1991]}):
            return super().redirect_request(request, stream, code, message, headers, target)
        source = INDEX_PDF.fullmatch(urlsplit(request.full_url).path)
        if not source or (address.scheme, address.netloc, address.path) != (
            "https", "opencanada.blob.core.windows.net", f"/opengovprod/resources/{source[2]}/{source[3]}",
        ):
            raise ValueError(f"Treaty index redirected away from its official resource: {request.full_url}")
        return super().redirect_request(request, stream, code, message, headers, target)


def fetch(url):
    return retry_http(url, lambda: _fetch(url))


def _fetch(url):
    limit = byte_limit(url)
    with build_opener(PublicationRedirect()).open(Request(url, headers={"User-Agent": UA}), timeout=30) as response:
        raw = response.read(limit + 1)
        size = response.headers.get("Content-Length")
        if response.status != 200 or not 0 < len(raw) <= limit or (size and int(size) != len(raw)):
            raise ValueError(f"Invalid or incomplete treaty publication: {url}")
    return raw


def tagged(document, suffix):
    return document.find(lambda node: node.attrs.get("id") == "MainContent_" + suffix)


def html_page(raw, lang):
    document = tree(raw.decode("utf-8-sig"))
    if not document.find(lambda node: node.tag == "html" and node.attrs.get("lang") == lang):
        raise ValueError(f"Treaty page has an unexpected publication language: {lang}")
    return document


def index(raw, lang):
    document = html_page(raw, lang)
    count_node = tagged(document, "lblRecCount")
    count = re.match(r"([0-9]+) ", count_node.text()) if count_node else None
    if count is None:
        raise ValueError(f"Treaty index has no reported count: {lang}")
    ids = {}
    for link in document.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
        address = urlsplit(urljoin(LIST[lang], link.attrs["href"]))
        if (address.scheme, address.netloc, address.path) != ("https", "www.treaty-accord.gc.ca", "/details.aspx"):
            continue
        parameters = parse_qs(address.query)
        ident, = parameters["id"]
        if parameters["lang"] != [LANGS[lang]] or not re.fullmatch(r"\d{6}", ident):
            raise ValueError(f"Treaty index has an unexpected detail identity: {lang}")
        ids.setdefault(ident, link.text())
    if len(ids) != min(50, int(count[1])):
        raise ValueError(f"Treaty first page is incomplete: {lang}")
    return int(count[1]), ids


def detail(get, ident, lang, listed):
    url = f"{REGISTER}/details.aspx?lang={LANGS[lang]}&id={ident}"
    document = html_page(get(url), lang)
    heading = tagged(document, "lblTitle")
    if heading is None or heading.text() != listed:
        raise ValueError(f"Treaty detail title does not match its listing: {lang}, {ident}")
    printed = {field: node.text() for field, key in FIELDS.items() if (node := tagged(document, key)) is not None}
    return {"url": url, "listedTitle": listed, "title": heading.text(), "publishedFields": printed}


def read_archive_notice(raw, lang):
    document = html_page(raw, lang)
    if "Information Archived on the Web" not in document.text():
        raise ValueError("Treaty index response is neither a PDF nor the expected publisher notice")
    return any(node.attrs.get("href") == FILE_1991 for node in document.findall(lambda node: node.tag == "a"))


def inspect_index_pdf(raw, url):
    if not raw.lstrip().startswith(b"%PDF-") or not raw.rstrip().endswith(b"%%EOF"):
        raise ValueError(f"Invalid treaty index PDF: {url}")
    result = subprocess.run(["pdfinfo", "-"], input=raw, capture_output=True, check=True, timeout=30)
    count = re.search(rb"^Pages:\s+([1-9][0-9]*)\s*$", result.stdout, re.M)
    if not count:
        raise ValueError(f"Treaty index PDF has no valid page count: {url}")
    return int(count[1])


def historical_indexes(get):
    indexes = {}
    for ident, url in PACKAGES.items():
        payload = json.loads(get(url))
        package = payload["result"]
        if payload.get("success") is not True or package["id"] != ident or package["organization"]["name"] != "dfatd-maecd":
            raise ValueError(f"Treaty series catalogue has an unexpected publisher: {ident}")
        reported = set()
        for resource in package["resources"]:
            year = int(resource["name"].rsplit(" ", 1)[-1])
            if year in reported or year not in YEARS[ident] or resource["format"] != "PDF" or set(resource["language"]) != set(LANGS):
                raise ValueError(f"Unexpected treaty index catalogue resource: {year}")
            reported.add(year)
            published_url = resource["url"]
            item = {"packageId": ident, "resourceId": resource["id"], "title": resource["name"], "url": published_url or None}
            if year == 1991 and not published_url:
                catalogue = html_page(get(CATALOGUE_1991), "en")
                if "E3-1991/1-PDF" not in catalogue.text() or not catalogue.find(
                    lambda node: node.tag == "a" and node.attrs.get("href") == FILE_1991
                ):
                    raise ValueError("Government Publications does not identify the 1991 treaty index")
                raw = get(FILE_1991)
                item.update(catalogue=CATALOGUE_1991, url=FILE_1991)
                if not raw.lstrip().startswith(b"%PDF-") and read_archive_notice(raw, "fr"):
                    indexes[str(year)] = {**item, "pdfPages": None, "sourceAccess": "official archive notice"}
                    continue
            else:
                match = INDEX_PDF.fullmatch(urlsplit(published_url).path)
                if not match or match[1] != ident or match[2] != resource["id"] or str(year) not in match[3]:
                    raise ValueError(f"Treaty index URL has an unexpected resource identity: {year}")
                raw = get(published_url)
            indexes[str(year)] = {**item, "pdfPages": inspect_index_pdf(raw, item["url"]), "sourceAccess": "PDF"}
        if reported != YEARS[ident]:
            raise ValueError(f"Treaty series catalogue has an incomplete edition inventory: {ident}")
    return indexes


def collect(scope, get):
    listings = {lang: index(get(url), lang) for lang, url in LIST.items()}
    total, english = listings["en"]
    french_total, french = listings["fr"]
    if total != french_total or english.keys() != french.keys():
        raise ValueError("Treaty first-page IDs or reported totals disagree between languages")
    records = {ident: {lang: detail(get, ident, lang, titles[ident]) for lang, (_, titles) in listings.items()}
               for ident in english}
    indexes = historical_indexes(get)
    verified_pdfs = sum(row["pdfPages"] is not None for row in indexes.values())
    if scope == "refresh" and verified_pdfs != len(indexes):
        raise ValueError("Treaty history returned a publisher notice in place of an original PDF")
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "registerIndexes": LIST, "treaties": records, "historicalIndexEditions": indexes,
            "coverage": {"complete": True, "scope": "Bilingual treaty-register first-page details and two historical index catalogue packages",
                         "registerReportedTreaties": total, "registerDetailRecordsPerLanguage": len(records),
                         "fullRegisterVerified": len(records) == total, "historicalIndexYearsListed": len(indexes),
                         "historicalIndexPdfsVerified": verified_pdfs}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    if args.output:
        result = archive_inventory(args.output, "refresh", collect, fetch, retain_complete=True)
        print(json.dumps(result["coverage"], ensure_ascii=False))
    else:
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit), ensure_ascii=False))


if __name__ == "__main__":
    main()
