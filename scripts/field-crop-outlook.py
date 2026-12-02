#!/usr/bin/env python3
"""Archive bilingual principal field crop outlooks and reconcile their online tables."""

import argparse
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import parse_qs, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.http_retry import retry_http
from lib.wq_catalog import UA

COLLECTION = "field-crop-outlook"
AAFC = "https://agriculture.canada.ca"
PUBLICATIONS = "https://publications.gc.ca"
INDEX = {
    "en": AAFC + "/en/agriculture-and-agri-food-canada/canadas-agriculture-sectors/crops/reports-and-statistics-data-canadian-principal-field-crops",
    "fr": AAFC + "/fr/secteur/cultures/rapports-statistiques",
}
CATALOGUE = {"en": PUBLICATIONS + "/site/eng/9.507468/publication.html",
             "fr": PUBLICATIONS + "/site/fra/9.503860/publication.html"}
REPORT = {
    "en": "/en/sector/crops/reports-statistics/canada-outlook-principal",
    "fr": "/fr/secteur/cultures/rapports-statistiques/canada-perspectives",
}
TITLE = {"en": "outlook for principal field crops", "fr": "perspectives des principales grandes cultures"}
LOCALE = {"en": "eng", "fr": "fra"}
MONTHS = {
    "en": "January February March April May June July August September October November December".lower().split(),
    "fr": "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split(),
}
TABLE_IDS = {"3210035901", "3210001301"}
DATE = r"20\d{2}-\d{2}-\d{2}"
PDF_ARCHIVE = re.compile(r"/collections/collection_(20\d{2})/aac-aafc/A77-1-(20\d{2})-(\d{1,2})-(\d{1,2})-(eng|fra)\.pdf")
PDF_AAFC = re.compile(r"/sites/default/files/documents/20\d{2}-\d{2}/[^/?#]+\.pdf", re.I)


class ExactPublisherOnly(HTTPRedirectHandler):
    def redirect_request(self, *_args):
        return None


def byte_limit(url):
    address = urlsplit(url)
    origin = f"{address.scheme}://{address.netloc}"
    if address.query or address.fragment:
        raise ValueError(f"Unexpected query or fragment on a crop publication: {url}")
    if url in set(INDEX.values()) | set(CATALOGUE.values()):
        return 400_000
    if origin == AAFC and any(
        address.path == path
        or re.fullmatch(re.escape(path) + rf"(?:-field-crops|-principales-grandes-cultures)?-{DATE}", address.path)
        for path in REPORT.values()
    ):
        return 500_000
    if (origin == AAFC and PDF_AAFC.fullmatch(address.path)) or (origin == PUBLICATIONS and PDF_ARCHIVE.fullmatch(address.path)):
        return 3_000_000
    raise ValueError(f"Unexpected crop publication source: {url}")


def fetch(url):
    return retry_http(url, lambda: _fetch(url))


def _fetch(url):
    limit = byte_limit(url)
    with build_opener(ExactPublisherOnly()).open(Request(url, headers={"User-Agent": UA}), timeout=40) as response:
        raw = response.read(limit + 1)
        size = response.headers.get("Content-Length")
        if response.status != 200 or not 0 < len(raw) <= limit or (size and len(raw) != int(size)):
            raise ValueError(f"Invalid or incomplete AAFC response: {url}")
    return raw


def page(body, lang):
    parsed = tree(body.decode("utf-8-sig"))
    html = parsed.find(lambda node: node.tag == "html")
    main = parsed.find(lambda node: node.tag == "main")
    if html is None or html.attrs.get("lang") != lang or main is None:
        raise ValueError(f"Unexpected crop publication edition: {lang}")
    return parsed, main


def report_index(get, lang):
    _, main = page(get(INDEX[lang]), lang)
    reports = {}
    tables = {}
    for link in main.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
        url = urljoin(INDEX[lang], link.attrs["href"])
        if url.startswith(AAFC + REPORT[lang]):
            label = link.text()
            day = re.search(DATE + "$", label)
            if not day or TITLE[lang] not in label.casefold() or day[0] in reports:
                raise ValueError("Crop index contains a duplicate or unrecognized report identity")
            reports[day[0]] = url
        address = urlsplit(url)
        if address.hostname == "www150.statcan.gc.ca":
            product = parse_qs(address.query).get("pid", [""])[0]
            if product in TABLE_IDS:
                tables[product] = url
    if not reports or tables.keys() != TABLE_IDS:
        raise ValueError(f"Crop index is missing reports or source table references: {lang}")
    return reports, tables


def historical_index(get, lang, year):
    _, main = page(get(CATALOGUE[lang]), lang)
    if f"A77-1{lang[0].upper()}-PDF" not in main.text():
        raise ValueError(f"Wrong crop outlook series catalogue: {lang}")
    editions = {}
    for link in main.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
        url = urljoin(CATALOGUE[lang], link.attrs["href"])
        address = urlsplit(url)
        match = PDF_ARCHIVE.fullmatch(address.path)
        if match is None or match[2] != str(year):
            continue
        # The catalogue may deposit a December issue under the next collection year.
        if f"{address.scheme}://{address.netloc}" != PUBLICATIONS or match[5] != LOCALE[lang]:
            raise ValueError(f"Wrong crop outlook PDF source identity: {url}")
        day = date(int(match[2]), int(match[3]), int(match[4])).isoformat()
        if day in editions and editions[day] != url:
            raise ValueError(f"Duplicate crop outlook PDF catalogue identity: {day}, {lang}")
        editions[day] = url
    return editions


def verify_pdf(get, url, lang, day):
    raw = get(url)
    if not raw.startswith(b"%PDF-") or not raw.rstrip().endswith(b"%%EOF"):
        raise ValueError(f"Invalid crop outlook PDF: {url}")
    result = subprocess.run(["pdftotext", "-f", "1", "-l", "1", "-enc", "UTF-8", "-", "-"],
                            input=raw, capture_output=True, timeout=30, check=True)
    cover = " ".join(result.stdout.decode("utf-8").casefold().split())
    published = date.fromisoformat(day)
    month = MONTHS[lang][published.month - 1]
    label = (f"{month} {published.day}, {published.year}" if lang == "en"
             else f"{published.day} {month} {published.year}")
    if TITLE[lang] not in cover or label not in cover:
        raise ValueError(f"Crop outlook cover does not match the edition: {day}, {lang}")


def normalized_cell(value, lang):
    if value.casefold() in {"n/a", "n/d"}:
        return None
    compact = value.replace(" ", "").replace("–", "-").replace("−", "-")
    return compact.replace(",", "" if lang == "en" else ".")


def read_table(table, lang):
    caption = table.find(lambda node: node.tag == "caption")
    if caption is None:
        raise ValueError(f"Crop report table has no caption: {lang}")
    ref = caption.find(lambda node: node.tag == "sup" and re.fullmatch(r"table\d+-fn-a-rf", node.attrs.get("id", "")))
    title = caption.find(lambda node: node.tag == "strong")
    if ref is None or title is None:
        raise ValueError(f"Crop report table has no published reference: {lang}")
    label = ref.attrs["id"].removesuffix("-fn-a-rf")
    header = table.find(lambda node: node.tag == "tr")
    if header is None:
        raise ValueError(f"Crop report table has no header row: {label}, {lang}")
    years = [match[0] for node in header.children if node.tag == "th"
             if (match := re.match(r"20\d{2}-20\d{2}", node.text()))]
    if not years or len(set(years)) != len(years):
        raise ValueError(f"Crop report table has invalid crop-year columns: {label}, {lang}")
    rows = []
    body = table.find(lambda node: node.tag == "tbody")
    if body is None:
        raise ValueError(f"Crop report table has no data body: {label}, {lang}")
    for row in body.findall(lambda node: node.tag == "tr"):
        cells = [cell for cell in row.children if cell.tag in {"th", "td"}]
        if len(cells) > 1 and cells[0].tag == "th" and all(cell.tag == "td" for cell in cells[1:]):
            if len(cells) != len(years) + 1:
                raise ValueError(f"Crop report table has an incomplete data row: {label}, {lang}")
            rows.append({"label": cells[0].text(), "values": [cell.text() for cell in cells[1:]]})
    if not rows:
        raise ValueError(f"Crop report table has no checked observations: {label}, {lang}")
    return label, {"title": title.text(), "sourceAnchor": "#" + ref.attrs["id"], "cropYears": years, "rows": rows}


def read_report(get, url, other_url, lang, day):
    document, main = page(get(url), lang)
    title = main.find(lambda node: node.tag == "h1")
    if title is None or TITLE[lang] not in title.text().casefold() or not title.text().endswith(day):
        raise ValueError(f"Crop publisher report date disagrees with the index: {day}, {lang}")
    alternate = document.find(lambda node: node.tag == "link" and node.attrs.get("hreflang") not in {None, lang})
    if alternate is None or alternate.attrs["href"].replace("http://", "https://", 1) != other_url:
        raise ValueError(f"Crop report does not link to its counterpart: {day}, {lang}")
    pdfs = {urljoin(url, node.attrs["href"]) for node in main.findall(
        lambda node: node.tag == "a" and node.attrs.get("href", "").lower().endswith(".pdf"))}
    if len(pdfs) != 1:
        raise ValueError(f"Crop report has no unique linked PDF edition: {day}, {lang}")
    pdf, = pdfs
    verify_pdf(get, pdf, lang, day)
    tables = {}
    for table in main.findall(lambda node: node.tag == "table"):
        ref, content = read_table(table, lang)
        if ref in tables:
            raise ValueError(f"Crop report repeats a table reference: {day}, {lang}, {ref}")
        tables[ref] = content
    if not tables:
        raise ValueError(f"Crop report has no parsed tables: {day}, {lang}")
    return {"title": title.text(), "url": url, "pdf": pdf, "tables": tables}


def compare_tables(day, en, fr):
    if en.keys() != fr.keys():
        raise ValueError(f"Crop report table references disagree between languages: {day}")
    differences = []
    for ref, a in en.items():
        b = fr[ref]
        if a["cropYears"] != b["cropYears"] or len(a["rows"]) != len(b["rows"]):
            raise ValueError(f"Crop report table shape differs between languages: {day}, {ref}")
        for ordinal, (row_en, row_fr) in enumerate(zip(a["rows"], b["rows"], strict=True), 1):
            for year, value_en, value_fr in zip(a["cropYears"], row_en["values"], row_fr["values"], strict=True):
                if normalized_cell(value_en, "en") != normalized_cell(value_fr, "fr"):
                    differences.append({"table": ref, "row": ordinal, "cropYear": year, "en": value_en, "fr": value_fr})
    return differences


def collect(year, get):
    indexed = {lang: report_index(get, lang) for lang in INDEX}
    historical = {lang: historical_index(get, lang, year) for lang in INDEX}
    current = {lang: {day: url for day, url in editions.items() if day.startswith(str(year))}
               for lang, (editions, _) in indexed.items()}
    if current["en"].keys() != current["fr"].keys() or historical["en"].keys() != historical["fr"].keys():
        raise ValueError("The English and French crop publisher inventories disagree")
    available = sorted(current["en"].keys() | historical["en"].keys())
    if not available:
        raise ValueError(f"No crop outlook editions were listed for {year}")
    reports = {}
    for day in available:
        entry = {}
        if day in current["en"]:
            editions = {lang: read_report(get, current[lang][day], current["fr" if lang == "en" else "en"][day], lang, day)
                        for lang in INDEX}
            entry = {"currentEditions": editions,
                     "tableValueDifferences": compare_tables(day, editions["en"]["tables"], editions["fr"]["tables"])}
        if day in historical["en"]:
            formats = {lang: urls[day] for lang, urls in historical.items()}
            for lang, url in formats.items():
                verify_pdf(get, url, lang, day)
            entry["cataloguedPdfEditions"] = formats
        reports[day] = entry
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(), "year": year,
            "publishedSourceTables": {lang: references for lang, (_, references) in indexed.items()},
            "reports": reports,
            "coverage": {"complete": True, "scope": "Bilingual editions listed in the AAFC and Government Publications indexes for the selected year",
                         "listedDates": available, "currentHtmlDates": sorted(current["en"]),
                         "cataloguedPdfDates": sorted(historical["en"]),
                         "currentTablesPerLanguage": sum(len(r["currentEditions"]["en"]["tables"]) for r in reports.values() if "currentEditions" in r),
                         "tableValueDifferences": sum(len(r.get("tableValueDifferences", [])) for r in reports.values())}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--year", type=int)
    args = parser.parse_args()
    if args.output:
        year = args.year or datetime.now(timezone.utc).year
        result = archive_inventory(args.output, year, collect, fetch, retain_complete=True)
    else:
        year = json.loads(args.verify_archive.read_bytes())["year"]
        if args.year is not None and args.year != year:
            parser.error("Requested year differs from the archived year")
        result = replay_inventory(args.verify_archive, COLLECTION, lambda _, get: collect(year, get), byte_limit)
    print(json.dumps(result["coverage"] if args.output else result, ensure_ascii=False))


if __name__ == "__main__":
    main()
