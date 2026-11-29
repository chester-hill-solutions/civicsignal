#!/usr/bin/env python3
"""Archive both official-language editions of Treasury Board workforce statistics."""

import argparse
from collections import Counter, defaultdict
import csv
from datetime import datetime, timezone
from hashlib import md5
from io import BytesIO, StringIO
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree
from zipfile import ZipFile

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "federal-workforce-statistics"
CURRENT = "f0d12b41-54dc-4784-ad2b-83dffed2ab84"
LEGACY = "367006f5-4df7-4e1b-97b3-587659877f7d"
PORTAL = "https://open.canada.ca/data"
PACKAGES = {ident: f"{PORTAL}/api/action/package_show?id={ident}" for ident in (CURRENT, LEGACY)}
LANGUAGES = {"en", "fr"}
PREFIX = "Population of the federal public service"
SERIES = {PREFIX + suffix for suffix in (
    "", " by department or agency", " by department and tenure", " by department and province or territory of work",
    " by department and age band", " by department and average age", " by department and executive level",
    " by department and first official language", " by department and sex", " by province or territory of work and tenure",
    " by province or territory of work", " in the National Capital Region", " by tenure",
    " by first official language", " by age band",
)}
DOWNLOAD = re.compile(rf"/data/dataset/{CURRENT}/resource/([a-f0-9-]{{36}})/download/([a-z0-9-]+\.(?:csv|docx))")
LEGACY_BYTES = re.compile(r"/content/dam/tbs-sct/documents/innovation/human-resources-statistics/ssen-ane-(?:eng|fra)\.(?:csv|xml)")
LEGACY_HTML = {
    "https://www.canada.ca/en/treasury-board-secretariat/services/innovation/human-resources-statistics/population-federal-public-service.html",
    "https://www.canada.ca/fr/secretariat-conseil-tresor/services/innovation/statistiques-ressources-humaines/effectif-fonction-publique-federale.html",
}
SPREADSHEET = "{urn:schemas-microsoft-com:office:spreadsheet}"


def byte_limit(url):
    if url in PACKAGES.values():
        return 200_000
    address = urlsplit(url)
    if not address.query and not address.fragment:
        if address.scheme == "https" and address.netloc == "open.canada.ca" and DOWNLOAD.fullmatch(address.path):
            return 5_000_000
        if url in LEGACY_HTML or (address.scheme == "https" and address.netloc == "www.canada.ca"
                                  and LEGACY_BYTES.fullmatch(address.path)):
            return 400_000
    raise ValueError(f"Unexpected workforce publication source: {url}")


class WorkforceRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, stream, code, message, headers, target):
        source = DOWNLOAD.fullmatch(urlsplit(request.full_url).path)
        address = urlsplit(target)
        if (not source or (address.scheme, address.netloc, address.path)
                != ("https", "opencanada.blob.core.windows.net", f"/opengovprod/resources/{source[1]}/{source[2]}")):
            raise ValueError("Workforce publication redirected outside its official deposit")
        return super().redirect_request(request, stream, code, message, headers, target)


def fetch(url):
    limit = byte_limit(url)
    with build_opener(WorkforceRedirect()).open(Request(url, headers={"User-Agent": UA}), timeout=35) as response:
        body = response.read(limit + 1)
        size = response.headers.get("Content-Length")
        if response.status != 200 or not 0 < len(body) <= limit or (size and int(size) != len(body)):
            raise ValueError(f"Invalid or incomplete workforce source: {url}")
    return body


def resources(get, ident):
    payload = json.loads(get(PACKAGES[ident]))
    source = payload["result"]
    if payload.get("success") is not True or source["id"] != ident or source["organization"]["name"] != "tbs-sct":
        raise ValueError(f"Wrong Treasury Board catalogue: {ident}")
    entries = source["resources"]
    if not entries or len({x["id"] for x in entries}) != len(entries):
        raise ValueError(f"Missing or duplicate Treasury Board resource identities: {ident}")
    groups = defaultdict(dict)
    for entry in entries:
        lang, = entry["language"]
        kind = entry["format"]
        title = entry["name"].strip()
        key = title if ident == CURRENT and kind == "CSV" else kind
        if lang not in LANGUAGES or lang in groups[key]:
            raise ValueError(f"Invalid or duplicate workforce resource edition: {title}, {lang}")
        if ident == CURRENT:
            match = DOWNLOAD.fullmatch(urlsplit(entry["url"]).path)
            if not match or match[1] != entry["id"]:
                raise ValueError(f"Workforce resource URL has a different publisher ID: {entry['id']}")
        byte_limit(entry["url"])
        groups[key][lang] = entry
    expected = SERIES | {"DOCX"} if ident == CURRENT else {"CSV", "XML", "HTML"}
    if groups.keys() != expected or any(pair.keys() != LANGUAGES for pair in groups.values()):
        raise ValueError(f"Workforce catalogue has incomplete resource pairs: {ident}")
    return groups, {"packageId": ident, "declaredFrequency": source.get("frequency"), "licence": source["license_id"],
                    "metadataModified": source["metadata_modified"], "catalogueResourceCount": len(entries)}


def body_for(get, resource):
    raw = get(resource["url"])
    if resource.get("size") and resource["size"] != len(raw):
        raise ValueError(f"Workforce published size differs: {resource['id']}")
    if resource.get("hash") and md5(raw, usedforsecurity=False).hexdigest() != resource["hash"]:
        raise ValueError(f"Workforce published checksum differs: {resource['id']}")
    return raw


def csv_rows(raw):
    try:
        encoding = "utf-8-sig"
        text = raw.decode(encoding)
    except UnicodeDecodeError:
        encoding = "cp1252"
        text = raw.decode(encoding)
    reader = csv.reader(StringIO(text, newline=""), strict=True)
    header = next(reader, [])
    rows = [row for row in reader if any(row)]
    candidates = {tuple(row[:-1]) for row in rows}
    if (len(header) < 3 or not all(header) or len(set(header)) != len(header) or not rows or len(candidates) != len(rows)
            or any(len(row) != len(header) or not re.fullmatch(r"20\d{2}", row[0])
                   or not re.fullmatch(r"(?:\d+(?:\.\d+)?|\*)", row[-1]) for row in rows)):
        raise ValueError(f"Invalid, incomplete or duplicate workforce data rows in {header}")
    return header, rows, encoding


def compare_by_year(left, right):
    def counts(rows):
        counts = defaultdict(Counter)
        for row in rows:
            counts[row[0]][row[-1]] += 1
        return counts
    en, fr = counts(left), counts(right)
    return {year: {"enOnlyValueCounts": dict(en[year] - fr[year]), "frOnlyValueCounts": dict(fr[year] - en[year])}
            for year in sorted(en.keys() | fr.keys()) if en[year] != fr[year]}


def national_counts(rows, lang, legacy=False):
    codes = {"CPA": "core", "SA": "separate"} if legacy or lang == "en" else {"APC": "core", "OD": "separate"}
    headcounts = defaultdict(dict)
    for year, universe, value in rows:
        headcounts[year][codes[universe]] = int(value)
    if any(values.keys() != {"core", "separate"} for values in headcounts.values()):
        raise ValueError(f"National workforce counts lack one reported universe: {lang}")
    return dict(headcounts)


def xml_rows(raw, lang):
    if re.search(rb"<!\s*(?:DOCTYPE|ENTITY)\b", raw, re.I):
        raise ValueError("Unexpected workforce XML declaration")
    root = ElementTree.fromstring(raw)
    cells = [[cell.text for cell in row.findall(f"{SPREADSHEET}Cell/{SPREADSHEET}Data")]
             for row in root.iter(SPREADSHEET + "Row")]
    marker = "CPASA" if lang == "en" else "APCOD"
    years, = [r[1:] for r in cells if len(r) > 1 and r[0] == marker
              and all(re.fullmatch(r"20\d{2}", year or "") for year in r[1:])]
    codes = {"CPA", "SA"} if lang == "en" else {"APC", "OD"}
    figures = {r[0]: r[1:] for r in cells if len(r) == len(years) + 1 and r[0] in codes}
    if figures.keys() != codes or len(years) != len(set(years)):
        raise ValueError(f"Legacy workforce workbook lacks a unique population table: {lang}")
    return [(year, code, value) for code, counts in figures.items() for year, value in zip(years, counts, strict=True)]


def html_control(raw, published, lang):
    document = tree(raw.decode("utf-8-sig"))
    year = max(published)
    rows = document.findall(lambda node: node.tag == "tr")
    for row in rows:
        cells = [node.text().replace(" ", "").replace(",", "") for node in row.children
                 if node.tag in {"th", "td"}]
        if len(cells) < 4 or cells[0] != year or not all(value.isdigit() for value in cells[1:4]):
            continue
        total, core, separate = map(int, cells[1:4])
        if published[year] == {"core": core, "separate": separate} and total == core + separate:
            return {"year": year, "core": core, "separate": separate, "total": total}
    raise ValueError(f"Latest workforce headcount has no matching official HTML row: {lang}")


def collect(_scope, get):
    current, current_info = resources(get, CURRENT)
    legacy, legacy_info = resources(get, LEGACY)
    files = {}
    rows_by_language = Counter()
    national = {}
    for title in sorted(SERIES):
        editions = {}
        rows = {}
        for lang, resource in sorted(current[title].items()):
            header, rows[lang], encoding = csv_rows(body_for(get, resource))
            years = Counter(row[0] for row in rows[lang])
            editions[lang] = {"resourceId": resource["id"], "url": resource["url"], "headers": header, "encoding": encoding,
                              "records": len(rows[lang]), "recordsPerYear": dict(sorted(years.items())),
                              "suppressedValues": sum(row[-1] == "*" for row in rows[lang])}
            rows_by_language[lang] += len(rows[lang])
            if title == PREFIX:
                national[lang] = national_counts(rows[lang], lang)
        files[title] = {"editions": editions, "publishedValueMultisetDifferencesByYear": compare_by_year(rows["en"], rows["fr"])}
    if national["en"] != national["fr"]:
        raise ValueError("Current national headcounts differ between public languages")
    current_controls = {}
    legacy_controls = {}
    methodology = {}
    for lang in sorted(LANGUAGES):
        method = current["DOCX"][lang]
        with ZipFile(BytesIO(body_for(get, method))) as archive:
            if "word/document.xml" not in archive.namelist() or sum(z.file_size for z in archive.infolist()) > 5_000_000 or archive.testzip():
                raise ValueError(f"Invalid workforce methodology original: {lang}")
        methodology[lang] = {"resourceId": method["id"], "url": method["url"]}
        _, csv_legacy, _ = csv_rows(body_for(get, legacy["CSV"][lang]))
        legacy_reported = national_counts(csv_legacy, lang, legacy=True)
        workbook_reported = national_counts(xml_rows(body_for(get, legacy["XML"][lang]), lang), lang)
        if legacy_reported != workbook_reported:
            raise ValueError(f"Legacy workforce CSV and workbook differ: {lang}")
        legacy_controls[lang] = {"records": len(csv_legacy), "years": sorted(legacy_reported),
                                 "revisionsAgainstCurrent": {y: {"legacy": values, "current": national[lang][y]}
                                                             for y, values in legacy_reported.items()
                                                             if y in national[lang] and national[lang][y] != values}}
        current_controls[lang] = {"url": legacy["HTML"][lang]["url"],
                                  **html_control(body_for(get, legacy["HTML"][lang]), national[lang], lang)}
    latest = max(national["en"])
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "catalogues": {"current": current_info, "legacy": legacy_info}, "series": files, "methodology": methodology,
            "headlineByYear": national["en"], "currentHtmlControls": current_controls, "legacyControls": legacy_controls,
            "coverage": {"complete": True, "scope": "Treasury Board workforce statistics package and legacy population controls",
                         "seriesPerLanguage": len(files), "recordsByLanguage": dict(rows_by_language),
                         "latestYear": latest, "seriesWithDifferentValueMultisets": sum(
                             bool(item["publishedValueMultisetDifferencesByYear"]) for item in files.values())}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    if args.output:
        result = archive_inventory(args.output, None, collect, fetch, retain_complete=True)
        print(json.dumps(result["coverage"], ensure_ascii=False))
    else:
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit), ensure_ascii=False))


if __name__ == "__main__":
    main()
