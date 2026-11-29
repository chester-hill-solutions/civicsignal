#!/usr/bin/env python3
"""Archive the current Treasury Board Main and Supplementary Estimates editions."""

import argparse
import csv
from datetime import datetime, timezone
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import re
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory


COLLECTION = "treasury-estimates"
ORIGIN = "https://www.canada.ca"
LANGUAGES = ("en", "fr")
BASE = {"en": "/en/treasury-board-secretariat/services/planned-government-spending/",
        "fr": "/fr/secretariat-conseil-tresor/services/depenses-prevues/"}
STEMS = {"main": {"en": "government-expenditure-plan-main-estimates", "fr": "plan-depenses-budget-principal"},
         "supplementary": {"en": "supplementary-estimates", "fr": "budgets-supplementaires"}}
SOURCES = {family: {language: ORIGIN + BASE[language] + stems[language] + ".html" for language in LANGUAGES}
           for family, stems in STEMS.items()}
DATA = "/content/dam/tbs-sct/documents/planned-government-spending/"
CSV_NAMES = {"en": "organization-summary", "fr": "sommaire-organisation"}
CSV_HEADERS = {"en": ("organization", "vote", "description"), "fr": ("organisation", "crédit", "description")}
MAX_INDEX_BYTES = 2 * 1024**2
MAX_EDITION_BYTES = 8 * 1024**2
MAX_CSV_BYTES = 2 * 1024**2
MAX_RUN_BYTES = 96 * 1024**2
MAX_EDITIONS = 8


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def government_path(url):
    parts = urlsplit(url)
    if f"{parts.scheme}://{parts.netloc}" != ORIGIN or parts.query or parts.fragment:
        raise ValueError(f"Unrecognized Treasury Board publication URL: {url}")
    return parts.path


def year_key(start, end):
    year = int(start)
    if not 2000 <= year < 2200 or end not in (str(year + 1), str(year + 1)[-2:]):
        raise ValueError(f"Invalid Treasury Board fiscal year: {start}-{end}")
    return f"{year}-{str(year + 1)[-2:]}"


def edition_identity(path, family, language):
    prefix = BASE[language] + STEMS[family][language] + "/"
    if not path.startswith(prefix):
        return None
    name = path[len(prefix):]
    if family == "main":
        label = "estimates" if language == "en" else "budget-depenses"
        match = re.fullmatch(rf"([0-9]{{4}})-([0-9]{{2}}|[0-9]{{4}})-{label}\.html", name)
        return (year_key(*match.groups()), "main") if match else None
    label = "supplementary-estimates" if language == "en" else "budget-supplementaire-depenses"
    match = re.fullmatch(rf"{label}-([a-z])-([0-9]{{4}})-([0-9]{{2}}|[0-9]{{4}})\.html", name)
    return (year_key(match[2], match[3]), match[1].upper()) if match else None


def source_policy(url):
    path = government_path(url)
    if any(url in indexes.values() for indexes in SOURCES.values()):
        return ("text/html",), MAX_INDEX_BYTES
    if any(edition_identity(path, family, language) for family in STEMS for language in LANGUAGES):
        return ("text/html",), MAX_EDITION_BYTES
    names = "|".join(CSV_NAMES.values())
    if re.fullmatch(rf"{DATA}(?:main-estimates/[0-9]{{4}}-[0-9]{{2}}/(?:{names})|"
                    rf"supplementary-estimates/(?:{names})-[a-z]-[0-9]{{4}}-(?:[0-9]{{2}}|[0-9]{{4}}))\.csv", path):
        return ("text/csv", "application/csv"), MAX_CSV_BYTES
    raise ValueError(f"Unrecognized Treasury Board publication URL: {url}")


def fetch_url(url):
    media, limit = source_policy(url)
    request = Request(url, headers={"Accept": ", ".join(media)})
    try:
        with build_opener(NoRedirect()).open(request, timeout=25) as response:
            if response.status != 200 or response.headers.get_content_type() not in media:
                raise OSError(f"Unexpected HTTP {response.status}, {response.headers.get_content_type()}")
            raw = response.read(limit + 1)
    except OSError as error:
        raise OSError(f"Could not acquire Treasury Board source {url}: {error}") from error
    if not 0 < len(raw) <= limit:
        raise OSError(f"Treasury Board response is empty or exceeds its {limit}-byte bound")
    return raw


def document(body, language):
    root = tree(body.decode("utf-8-sig"))
    html = root.find(lambda node: node.tag == "html")
    main = root.find(lambda node: node.tag == "main")
    if not html or html.attrs.get("lang", "").split("-", 1)[0] != language or not main:
        raise ValueError(f"Missing {language} Treasury Board HTML content")
    h1 = main.find(lambda node: node.tag == "h1" and node.attrs.get("id") == "wb-cont")
    if not h1 or not h1.text():
        raise ValueError("Missing publisher document title")
    return root, main, h1.text()


def links(node):
    return node.findall(lambda item: item.tag == "a" and item.attrs.get("href"))


def discover_index(raw, family, language, url):
    _, main, title = document(raw, language)
    expected = ({"en": "Main Estimates", "fr": "budget principal des dépenses"} if family == "main" else
                {"en": "Supplementary Estimates", "fr": "supplémentaire"})
    if expected[language].casefold() not in title.casefold():
        raise ValueError(f"Unexpected Treasury Board {family} index heading: {title}")
    editions = {}
    for link in links(main):
        href = urljoin(url, link.attrs["href"])
        path = urlsplit(href).path
        identity = edition_identity(path, family, language)
        if identity:
            government_path(href)
            if editions.setdefault(identity, href) != href:
                raise ValueError(f"Conflicting Treasury Board {family} edition links: {identity}")
    if not editions:
        raise ValueError(f"No recognized {language} Treasury Board {family} editions are advertised")
    return editions


def organization_url(main, url, fiscal_year, family, letter, language):
    name = CSV_NAMES[language]
    prefix = f"{DATA}main-estimates/{fiscal_year}/" if family == "main" else f"{DATA}supplementary-estimates/"
    anchors = [urljoin(url, node.attrs["href"]) for node in links(main)]
    named = {anchor for anchor in anchors if urlsplit(anchor).path.startswith(DATA)
             and re.fullmatch(rf"{name}(?:-[a-z]-[0-9]{{4}}-[0-9]{{2,4}})?\.csv", urlsplit(anchor).path.rsplit("/", 1)[-1])}
    if not named:
        return None
    if len(named) != 1:
        raise ValueError("Conflicting organization summary CSV links")
    source = named.pop()
    path = government_path(source)
    if family == "main":
        valid = path == f"{prefix}{name}.csv"
    else:
        candidate = re.fullmatch(rf"{prefix}{name}-{letter.lower()}-([0-9]{{4}})-([0-9]{{2}}|[0-9]{{4}})\.csv", path)
        valid = candidate and year_key(*candidate.groups()) == fiscal_year
    if not valid:
        raise ValueError("Organization summary CSV does not match the published edition")
    return source


def csv_summary(raw, language, url):
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            text = raw.decode("windows-1252")
        except UnicodeDecodeError:
            text = raw.decode("iso-8859-1")
    rows = iter(csv.reader(StringIO(text), strict=True))
    fields = next(rows, [])
    if tuple(field.strip().casefold() for field in fields[:3]) != CSV_HEADERS[language] or len(fields) < 4:
        raise ValueError("Unexpected organization summary header")
    count = 0
    for row in rows:
        if not any(cell.strip() for cell in row):
            continue
        if len(row) != len(fields):
            raise ValueError("Organization summary records do not match their columns")
        count += 1
    if not count:
        raise ValueError("Organization summary contains no records")
    return {"status": "verified", "url": url, "sha256": sha256(raw).hexdigest(), "bytes": len(raw),
            "columns": fields, "rows": count}


def failure(url, error):
    return {"status": "unavailable" if isinstance(error, OSError) else "invalid", "url": url, "reason": str(error)[-1200:]}


def acquire_edition(fetch, url, alternate, fiscal_year, family, letter, language):
    if not url:
        return {"html": {"status": "unlisted", "url": None}, "organizationCsv": {"status": "not-checked", "url": None}}
    try:
        raw = fetch(url)
        root, main, title = document(raw, language)
        canonical = root.findall(lambda node: node.tag == "link" and node.attrs.get("rel") == "canonical")
        opposite = "fr" if language == "en" else "en"
        other = root.findall(lambda node: node.tag == "link" and node.attrs.get("rel") == "alternate"
                             and node.attrs.get("hreflang") == opposite)
        heading_years = [year_key(start, stop) for start, stop in re.findall(r"\b([0-9]{4})\s*[-–]\s*([0-9]{2}|[0-9]{4})\b", title)]
        if ([node.attrs.get("href") for node in canonical] != [url] or heading_years != [fiscal_year]
                or alternate and [node.attrs.get("href") for node in other] != [alternate]
                or family == "supplementary" and f"({letter})" not in title):
            raise ValueError("Treasury Board edition heading or publisher alternate conflicts with its catalogue")
        edition = {"html": {"status": "verified", "url": url, "title": title, "sha256": sha256(raw).hexdigest(),
                            "bytes": len(raw)}}
    except (OSError, ValueError) as error:
        return {"html": failure(url, error), "organizationCsv": {"status": "not-checked", "url": None}}
    csv_url = None
    try:
        csv_url = organization_url(main, url, fiscal_year, family, letter, language)
        edition["organizationCsv"] = csv_summary(fetch(csv_url), language, csv_url) if csv_url else {"status": "unlisted", "url": None}
    except (OSError, ValueError, csv.Error) as error:
        edition["organizationCsv"] = failure(csv_url, error)
    return edition


def collect(_unused, fetch, *, selected_year=None):
    remaining = MAX_RUN_BYTES

    def bounded(url):
        nonlocal remaining
        _, ceiling = source_policy(url)
        if remaining < ceiling:
            raise OSError("Treasury Board acquisition byte budget exhausted")
        body = fetch(url)
        if not 0 < len(body) <= ceiling:
            raise OSError(f"Treasury Board response is empty or exceeds its {ceiling}-byte bound")
        remaining -= len(body)
        return body

    discovered = {family: {language: discover_index(bounded(url), family, language, url)
                           for language, url in indexes.items()} for family, indexes in SOURCES.items()}
    latest_years = {language: max((year for year, _ in editions), default=None)
                    for language, editions in discovered["main"].items()}
    fiscal_year = latest_years["en"]
    if not fiscal_year or latest_years["fr"] != fiscal_year:
        raise ValueError("Treasury Board Main Estimates indexes disagree on the latest fiscal year")
    if selected_year is not None:
        if not all((selected_year, "main") in editions for editions in discovered["main"].values()):
            raise ValueError("Requested fiscal year is missing from a Treasury Board Main Estimates index")
        fiscal_year = selected_year
    records, gaps = [], []
    for family, indexes in discovered.items():
        selected = sorted({identity for editions in indexes.values() for identity in editions if identity[0] == fiscal_year})
        if len(selected) > MAX_EDITIONS:
            raise ValueError("Treasury Board fiscal-year edition limit exceeded")
        for _, letter in selected:
            urls = {language: editions.get((fiscal_year, letter)) for language, editions in indexes.items()}
            editions = {}
            for language, url in urls.items():
                opposite = "fr" if language == "en" else "en"
                editions[language] = acquire_edition(bounded, url, urls[opposite], fiscal_year, family, letter, language)
                for asset, evidence in editions[language].items():
                    if evidence["status"] in {"unavailable", "invalid"} or asset == "html" and evidence["status"] == "unlisted":
                        gaps.append({"family": family, "edition": letter, "language": language, "asset": asset, **evidence})
            records.append({"key": f"{fiscal_year}:{family}:{letter}", "family": family, "edition": letter,
                            "fiscalYear": fiscal_year, "editions": editions})
    pairs = sum(all(edition["html"]["status"] == "verified" for edition in row["editions"].values()) for row in records)
    csv_count = sum(edition["organizationCsv"]["status"] == "verified" for row in records for edition in row["editions"].values())
    return {"schemaVersion": 1, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "fiscalYear": fiscal_year, "catalogues": SOURCES,
            **({"selectedFiscalYear": selected_year} if selected_year else {}),
            "coverage": {"policy": ("selected-fiscal-year-published-editions-and-organization-csv" if selected_year else
                                    "current-fiscal-year-published-editions-and-organization-csv"), "listedEditions": len(records),
                         "verifiedBilingualEditions": pairs, "verifiedOrganizationCsv": csv_count,
                         "organizationCsvUnlisted": sum(edition["organizationCsv"]["status"] == "unlisted"
                                                        for row in records for edition in row["editions"].values()),
                         "gaps": gaps, "complete": len(records) == pairs and not gaps}, "records": records}


def verify_archive(output):
    raw = output.read_bytes()
    digest = sha256(raw).hexdigest()
    packet = json.loads(raw)
    root = output.parent / "sources"
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw:
        raise ValueError("Treasury Board manifest differs from the archived inventory")
    if datetime.fromisoformat(packet["observedAt"]).utcoffset() is None:
        raise ValueError("Treasury Board observation must have a timezone")
    sources = {row["url"]: row for row in packet["sources"]}
    if len(sources) != len(packet["sources"]):
        raise ValueError("Duplicate Treasury Board source URL")
    errors = {gap["url"]: gap["reason"] for gap in packet["coverage"]["gaps"] if gap["status"] == "unavailable"}

    def replay(url):
        row = sources.pop(url, None)
        if not row and url in errors:
            raise OSError(errors[url])
        _, bound = source_policy(url)
        if not row or not re.fullmatch(r"[a-f0-9]{64}", row["sha256"]):
            raise ValueError(f"Missing Treasury Board source receipt: {url}")
        key, count = row["sha256"], row["bytes"]
        path = root / "objects" / key[:2] / key
        if type(count) is not int or not 0 < count <= bound or path.stat().st_size != count:
            raise ValueError(f"Invalid retained Treasury Board source size: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != key:
            raise ValueError(f"Invalid retained Treasury Board source hash: {url}")
        return body

    expected = collect(None, replay, selected_year=packet.get("selectedFiscalYear"))
    expected["observedAt"] = packet["observedAt"]
    if sources or expected != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("Treasury Board manifest differs from a replay of archived publisher evidence")
    return {"collection": COLLECTION, "manifestSha256": digest, "observedAt": packet["observedAt"],
            "fiscalYear": packet["fiscalYear"], "coverage": packet["coverage"], "sourcesVerified": len(packet["sources"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    operation = parser.add_mutually_exclusive_group(required=True)
    operation.add_argument("--output", type=Path)
    operation.add_argument("--verify-archive", type=Path)
    parser.add_argument("--fiscal-year", help="Archive a fiscal year advertised by both indexes, for example 2025-26")
    args = parser.parse_args()
    try:
        if args.fiscal_year:
            match = re.fullmatch(r"(20\d{2})-(\d{2})", args.fiscal_year)
            if not args.output or match is None or year_key(*match.groups()) != args.fiscal_year:
                raise ValueError("--fiscal-year requires --output and a fiscal period such as 2025-26")
        if args.verify_archive:
            print(json.dumps(verify_archive(args.verify_archive)))
            return
        packet = archive_inventory(args.output, None,
                                   lambda scope, read: collect(scope, read, selected_year=args.fiscal_year), fetch_url)
        print(f"Archived {packet['coverage']['verifiedBilingualEditions']} bilingual {packet['fiscalYear']} Estimates editions")
    except (OSError, ValueError, KeyError, TypeError, csv.Error) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
