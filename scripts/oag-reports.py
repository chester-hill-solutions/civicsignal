#!/usr/bin/env python3
"""Archive the bilingual Auditor General publication indexes and current report pages."""

import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.parse import urljoin, urlsplit
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import cls, tree
from lib.parliament_intake import archive_inventory

COLLECTION = "oag-reports"
HOST = "https://www.canada.ca"
INDEXES = {"en": HOST + "/en/auditor-general/our-work/audit-reports.html",
           "fr": HOST + "/fr/verificateur-general/notre-travail/rapports-daudit.html"}
MAX_HTML = 4 * 1024**2
MAX_CURRENT = 40
MAX_INDEXED = 2_000


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def is_report(url, language):
    parsed = urlsplit(url)
    base = INDEXES[language].removesuffix(".html") + "/"
    return (not parsed.query and not parsed.fragment and url.startswith(base)
            and re.fullmatch(r"[a-z0-9][a-z0-9-]+\.html", url.removeprefix(base)))


def fetch_url(url):
    if url not in INDEXES.values() and not any(is_report(url, lang) for lang in INDEXES):
        raise ValueError(f"URL outside the OAG publication catalogue: {url}")
    request = Request(url, headers={"Accept": "text/html"})
    for attempt in range(2):
        try:
            with build_opener(NoRedirect).open(request, timeout=15) as response:
                if response.status != 200 or response.headers.get_content_type() != "text/html":
                    raise ValueError("Unexpected OAG HTML response")
                data = response.read(MAX_HTML + 1)
            break
        except HTTPError:
            raise
        except (TimeoutError, URLError, ConnectionError) as error:
            if attempt:
                raise OSError(f"Could not fetch {url}: {error}") from error
    if not 0 < len(data) <= MAX_HTML:
        raise ValueError("Empty or oversized OAG authority page")
    return data


def publication_tree(data, language):
    if not 0 < len(data) <= MAX_HTML:
        raise ValueError("Invalid OAG HTML size")
    html = tree(data.decode("utf-8-sig"))
    document = html.find(lambda node: node.tag == "html")
    main = html.find(lambda node: node.tag == "main")
    if not document or document.attrs.get("lang", "").split("-", 1)[0] != language or not main:
        raise ValueError(f"Missing {language} OAG publication content")
    return html, main


def parse_catalogue(data, language):
    _, main = publication_tree(data, language)
    listing = main.find(lambda node: cls(node, "reports-list"))
    if listing is None:
        raise ValueError(f"Missing {language} OAG reports list")
    records = {}
    for card in listing.findall(lambda node: cls(node, "listing-card")):
        link = card.find(lambda node: node.tag == "a" and cls(node, "stretched-link"))
        kind = card.find(lambda node: "data-report-type" in node.attrs)
        tags = card.attrs.get("data-wb-tags", "").split()
        years = [int(tag) for tag in tags if re.fullmatch(r"20\d{2}", tag)]
        if link is None or kind is None or len(years) != 1 or not link.text():
            raise ValueError(f"Unrecognized {language} OAG report card")
        url = urljoin(INDEXES[language], link.attrs.get("href", ""))
        series = kind.attrs["data-report-type"]
        if not is_report(url, language) or not re.fullmatch(r"[a-z][a-z-]+", series) or url in records:
            raise ValueError(f"Invalid or duplicate {language} OAG citation: {url}")
        records[url] = {"key": urlsplit(url).path, "title": link.text(), "language": language,
                        "releaseYear": years[0], "series": series, "url": url, "status": "indexed"}
    if not 0 < len(records) <= MAX_INDEXED:
        raise ValueError(f"Invalid {language} OAG index size")
    return records


def verify_report(data, record):
    html, main = publication_tree(data, record["language"])
    heading = main.find(lambda node: node.tag == "h1")
    if heading is None or not heading.text():
        raise ValueError("OAG report has no official heading")
    alternate_language = "fr" if record["language"] == "en" else "en"
    alternates = set()
    for link in html.findall(lambda node: node.tag in {"a", "link"}):
        if link.attrs.get("hreflang", "").split("-", 1)[0] == alternate_language:
            url = urljoin(record["url"], link.attrs.get("href", ""))
            if is_report(url, alternate_language):
                alternates.add(url)
    if len(alternates) > 1:
        raise ValueError("OAG report advertises conflicting language links")
    return next(iter(alternates), None)


def collect(_unused, fetch):
    catalogs = {lang: parse_catalogue(fetch(url), lang) for lang, url in INDEXES.items()}
    years = {max(row["releaseYear"] for row in rows.values()) for rows in catalogs.values()}
    if len(years) != 1:
        raise ValueError("The OAG language indexes disagree on their latest catalogue year")
    year = years.pop()
    for catalog in catalogs.values():
        for record in [row for row in catalog.values() if row["releaseYear"] == year][:MAX_CURRENT]:
            try:
                data = fetch(record["url"])
            except (OSError, ValueError) as error:
                record["status"] = "unavailable"
                record["reason"] = str(error)
                continue
            try:
                alternate = verify_report(data, record)
            except ValueError as error:
                record["status"] = "invalid-edition"
                record["reason"] = str(error)
                continue
            record.update(status="archived", alternateUrl=alternate)
    for language, catalog in catalogs.items():
        alternate_catalog = catalogs["fr" if language == "en" else "en"]
        for row in catalog.values():
            other = alternate_catalog.get(row.get("alternateUrl"), {})
            if other.get("alternateUrl") == row["url"]:
                row["verifiedAlternateUrl"] = other["url"]
    records = [row for catalog in catalogs.values() for row in catalog.values()]
    coverage = {language: {"indexed": len(catalog), "archived": sum(row["status"] == "archived" for row in catalog.values()),
                          "unavailable": sum(row["status"] in ("unavailable", "invalid-edition") for row in catalog.values()),
                          "verifiedLanguageLinks": sum("verifiedAlternateUrl" in row for row in catalog.values())}
                for language, catalog in catalogs.items()}
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "scope": "publisher-index-and-latest-year-report-html", "latestYear": year, "records": records,
            "coverage": coverage}


def verify_archive(output):
    raw = output.read_bytes()
    packet = json.loads(raw)
    sources = {row["url"]: row for row in packet["sources"]}
    root = output.parent / "sources"
    inventory = root / "inventories" / COLLECTION / (sha256(raw).hexdigest() + ".json")
    if inventory.read_bytes() != raw or len(sources) != len(packet["sources"]):
        raise ValueError("Invalid or duplicate archived OAG source receipts")
    unavailable = {row["url"]: row["reason"] for row in packet["records"] if row["status"] == "unavailable"}

    def replay(url):
        ref = sources.pop(url, None)
        if ref is None:
            if url in unavailable:
                raise OSError(unavailable[url])
            raise KeyError(url)
        digest = ref["sha256"]
        if not re.fullmatch(r"[0-9a-f]{64}", digest) or not 0 < ref["bytes"] <= MAX_HTML:
            raise RuntimeError("Invalid OAG byte receipt")
        path = root / "objects" / digest[:2] / digest
        if path.is_symlink() or not path.is_file() or path.stat().st_size != ref["bytes"]:
            raise RuntimeError("OAG source archive size differs")
        body = path.read_bytes()
        if len(body) != ref["bytes"] or sha256(body).hexdigest() != digest:
            raise RuntimeError("OAG source archive checksum differs")
        return body

    replayed = collect(None, replay)
    replayed["observedAt"] = packet["observedAt"]
    if sources or replayed != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("OAG catalogue differs from offline replay")
    return {"collection": COLLECTION, "manifestSha256": sha256(raw).hexdigest(),
            "latestYear": packet["latestYear"], "coverage": packet["coverage"], "sources": len(packet["sources"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--output", type=Path)
    action.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        if args.verify_archive:
            print(json.dumps(verify_archive(args.verify_archive)))
        else:
            packet = archive_inventory(args.output, None, collect, fetch_url)
            print(f"Archived {len(packet['records'])} OAG publication index entries.")
    except (OSError, RuntimeError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
