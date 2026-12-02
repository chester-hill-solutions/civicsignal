#!/usr/bin/env python3
"""Archive Finance Canada's bilingual Fiscal Monitor releases and data bundles."""

import argparse
import csv
from datetime import date, datetime, timezone
from functools import partial
from io import BytesIO, StringIO
import json
from pathlib import Path
import re
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zipfile import ZipFile

from lib.committee_submissions import read_xlsx_rows
from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "fiscal-monitor"
PUBLICATIONS = "https://www.canada.ca/content/dam/fin/documents/publications/pub-rep/json.json"
DATASET = "f5f4327b-2a09-484a-a518-64ca26405386"
DATA = f"https://open.canada.ca/data/api/3/action/package_show?id={DATASET}"
HTML_ROOT = {
    "en": "https://www.canada.ca/en/department-finance/services/publications/fiscal-monitor",
    "fr": "https://www.canada.ca/fr/ministere-finances/services/publications/revue-financiere",
}
ZIP_ROOT = f"https://open.canada.ca/data/dataset/{DATASET}/resource/"
SEARCH = "https://open.canada.ca/data/api/3/action/package_search"
TABLE_NUMBER = re.compile(r"^Table(?:au)?\s+(\d+)\b", re.I)
MAX_BYTES = 4 * 1024**2


def zip_path(year):
    return re.compile(re.escape(ZIP_ROOT) + rf"([0-9a-f-]{{36}})/download/{year}-(0[1-9]|1[0-2])\.zip")


def search_url(year):
    return f"{SEARCH}?{urlencode({'fq': f'title:\"The Fiscal Monitor: {year}\"'})}"


def package_url(dataset_id):
    return f"https://open.canada.ca/data/api/3/action/package_show?id={dataset_id}"


ZIP_RESOURCE = re.compile(
    r"https://open\.canada\.ca/data/dataset/(?P<dataset>[0-9a-f-]{36})/resource/"
    r"(?P<resource>[0-9a-f-]{36})/download/(?P<year>[0-9]{4})-(?P<month>0[1-9]|1[0-2])\.zip"
)
PACKAGE_SHOW = re.compile(
    r"https://open\.canada\.ca/data/api/3/action/package_show\?id=[0-9a-f-]{36}"
)


def bundle_match(url, year, adjacent=True):
    match = ZIP_RESOURCE.fullmatch(url)
    years = (str(year), str(int(year) - 1)) if adjacent else (str(year),)
    if not match or match.group("year") not in years:
        return None, None
    return match.group("year"), match


def period(url, language, year="2026"):
    match = re.fullmatch(re.escape(HTML_ROOT[language]) + rf"/{year}/(0[1-9]|1[0-2])\.html", url)
    return f"{year}-{match[1]}" if match else None


def byte_limit(url, year="2026"):
    years = (str(year), str(int(year) - 1))
    if (url in (PUBLICATIONS, DATA)
            or PACKAGE_SHOW.fullmatch(url)
            or any(url == search_url(candidate) for candidate in years)
            or bundle_match(url, year)[1] is not None
            or any(period(url, language, candidate) for candidate in years for language in HTML_ROOT)):
        return MAX_BYTES
    raise ValueError("Unregistered Fiscal Monitor source URL")


def fetch(url, year="2026"):
    maximum = byte_limit(url, year)
    _, bundle = bundle_match(url, year)

    class Redirects(HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            parsed = urlsplit(newurl)
            expected = (
                f"/opengovprod/resources/{bundle.group('resource')}/"
                f"{bundle.group('year')}-{bundle.group('month')}.zip"
            ) if bundle else None
            if not expected or (parsed.scheme, parsed.netloc, parsed.path) != (
                    "https", "opencanada.blob.core.windows.net", expected):
                raise ValueError("Fiscal Monitor redirect outside its registered publisher resource")
            return super().redirect_request(req, fp, code, msg, headers, newurl)

    request = Request(url, headers={"User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
    opener = build_opener(Redirects())
    for attempt in range(3):
        try:
            with opener.open(request, timeout=15) as response:
                body = response.read(maximum + 1)
                if response.status != 200 or not 0 < len(body) <= maximum:
                    raise ValueError(f"Incomplete or oversized Fiscal Monitor source: {url}")
                return body
        except TimeoutError as exc:
            if attempt == 2:
                raise TimeoutError(f"Fiscal Monitor source timed out: {url}") from exc


class NoReleases(ValueError):
    pass


def published_releases(body, year="2026"):
    published = {}
    for item in json.loads(body)["data"]:
        if item.get("pub-type") != "Fiscal Monitor":
            continue
        key = period(item["link"], "en", year)
        if not key:
            continue
        issued = item["pub-date"]
        if (key in published or key != period(item["link-fr"], "fr", year) or item.get("frequency") != "Monthly"
                or date.fromisoformat(issued).isoformat() != issued):
            raise ValueError(f"Unexpected or duplicate Fiscal Monitor release {key}")
        published[key] = {"publishedAt": issued, "en": item["link"], "fr": item["link-fr"],
                          "titles": {"en": item["title"], "fr": item["title-fr"]}}
    if not published:
        raise NoReleases(f"Finance Canada has no Fiscal Monitor releases in {year}")
    return published


class NoDataset(ValueError):
    pass


def dataset_for(year, acquire):
    if year == "2026":
        return DATA, DATASET
    document = json.loads(acquire(search_url(year)))
    if not document.get("success"):
        raise ValueError("Fiscal Monitor dataset search failed")
    matches = [
        result for result in document.get("result", {}).get("results", [])
        if result.get("title") == f"The Fiscal Monitor: {year}"
        and result.get("organization", {}).get("name") == "fin"
    ]
    if not matches:
        raise NoDataset(f"Finance Canada has no Fiscal Monitor dataset for {year}")
    if len(matches) != 1:
        raise ValueError(f"Expected one Finance Canada Fiscal Monitor dataset for {year}")
    return package_url(matches[0]["id"]), matches[0]["id"]


def published_bundles(body, releases, year="2026", dataset_id=DATASET):
    document = json.loads(body)
    package = document["result"]
    if (document.get("success") is not True or package.get("id") != dataset_id
            or package.get("title") != f"The Fiscal Monitor: {year}"
            or package.get("organization", {}).get("name") != "fin"):
        raise ValueError("Unexpected Fiscal Monitor data package")
    bundles = {}
    for resource in package["resources"]:
        if resource.get("format") != "ZIP":
            continue
        _, match = bundle_match(resource["url"], year, adjacent=False)
        if not match:
            continue
        if (match.group("dataset") != dataset_id or match.group("resource") != resource["id"]
                or set(resource.get("language", [])) != set(HTML_ROOT)):
            raise ValueError("Unexpected Fiscal Monitor bundle identity")
        key = f"{year}-{match.group('month')}"
        if key not in releases or key in bundles:
            raise ValueError(f"Unmatched or duplicate Fiscal Monitor bundle {key}")
        bundles[key] = resource["url"]
    return bundles


def parse_report(body, release, language):
    document = tree(body.decode("utf-8"))
    issued = document.find(lambda node: node.tag == "meta" and node.attrs.get("name") == "dcterms.issued")
    title = document.find(lambda node: node.tag == "h1")
    expected = " ".join(release["titles"][language].split())
    if not issued or issued.attrs.get("content") != release["publishedAt"] or not title or title.text() != expected:
        raise ValueError(f"Fiscal Monitor title or publication date differs from the {language} catalogue")
    tables = {}
    for node in document.findall(lambda item: item.tag == "table"):
        caption = node.find(lambda item: item.tag == "caption")
        label = " ".join(" ".join(part if isinstance(part, str) else part.text()
                                 for part in caption.segments).split()) if caption else ""
        number = TABLE_NUMBER.match(label)
        if not number:
            continue
        key = number[1]
        if key in tables:
            raise ValueError(f"Fiscal Monitor edition repeats table {key}")
        rows = []
        for row in node.findall(lambda item: item.tag == "tr"):
            cells = [{"text": cell.text(), "heading": cell.tag == "th",
                      "colspan": cell.attrs.get("colspan", "1"), "rowspan": cell.attrs.get("rowspan", "1")}
                     for cell in row.children if cell.tag in ("th", "td")]
            if cells:
                rows.append(cells)
        if not rows:
            raise ValueError(f"Published Fiscal Monitor table {key} is empty")
        tables[key] = {"caption": label, "rows": rows}
    if not tables:
        raise ValueError("Fiscal Monitor report contains no numbered data tables")
    return tables


def verify_zip(body):
    with ZipFile(BytesIO(body)) as archive:
        files = archive.infolist()
        if (not 0 < len(files) <= 48 or len({file.filename for file in files}) != len(files)
                or sum(file.file_size for file in files) > 8 * 1024**2
                or any(not re.fullmatch(r"[A-Za-z0-9 _.-]+\.(?:csv|xlsx)", file.filename, re.I) for file in files)):
            raise ValueError("Fiscal Monitor data bundle has an unexpected member inventory")
        result = {}
        for file in files:
            source = archive.read(file)
            if file.filename.lower().endswith(".xlsx"):
                rows = sum(1 for _ in read_xlsx_rows(source))
            else:
                try:
                    text = source.decode("utf-8-sig")
                except UnicodeDecodeError:
                    text = source.decode("cp1252")
                rows = sum(bool(any(value.strip() for value in row)) for row in csv.reader(StringIO(text, newline=""), strict=True))
            if not rows:
                raise ValueError(f"Fiscal Monitor data table is empty: {file.filename}")
            result[file.filename] = rows
        return result


def collect(_scope, acquire, year="2026"):
    catalogue = acquire(PUBLICATIONS)
    try:
        releases = published_releases(catalogue, year)
    except NoReleases:
        year = str(int(year) - 1)
        releases = published_releases(catalogue, year)
    try:
        data_url, dataset_id = dataset_for(year, acquire)
        bundles = published_bundles(acquire(data_url), releases, year, dataset_id)
    except NoDataset:
        bundles = {}
    records = []
    for key, release in sorted(releases.items()):
        editions = {}
        for language in HTML_ROOT:
            url = release[language]
            editions[language] = {"title": release["titles"][language], "citationUrl": url,
                                  "tables": parse_report(acquire(url), release, language)}
        if set(editions["en"]["tables"]) != set(editions["fr"]["tables"]):
            raise ValueError(f"Fiscal Monitor release {key} has different table numbers by language")
        data_url = bundles.get(key)
        data = {"url": data_url, "csvRows": verify_zip(acquire(data_url))} if data_url else None
        records.append({"id": key, "publishedAt": release["publishedAt"], "editions": editions, "dataBundle": data})
    return {
        "collection": COLLECTION, "schemaVersion": 1, "observedAt": datetime.now(timezone.utc).isoformat(),
        "publicationYear": int(year), "records": records,
        "coverage": {"complete": True, "releaseCount": len(records), "editionsPerLanguage": len(records),
                     "latestPeriod": max(releases), "bundlesArchived": len(bundles),
                     "periodsWithoutListedBundle": sorted(set(releases) - set(bundles))},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--year", type=int, default=datetime.now(timezone.utc).year,
                        help="Publication year to archive (defaults to current UTC year)")
    args = parser.parse_args()
    year = str(args.year)
    if args.output:
        packet = archive_inventory(args.output, None, partial(collect, year=year), partial(fetch, year=year))
        print(json.dumps({"collection": COLLECTION, "coverage": packet["coverage"]}))
    else:
        manifest = json.loads(args.verify_archive.read_bytes())
        replay_year = str(manifest.get("publicationYear", year))
        print(json.dumps(replay_inventory(
            args.verify_archive, COLLECTION, partial(collect, year=replay_year), partial(byte_limit, year=replay_year)
        )))


if __name__ == "__main__":
    main()
