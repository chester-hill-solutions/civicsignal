#!/usr/bin/env python3
"""Archive current bilingual House and Senate legislative business status."""

import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory


COLLECTION = "parliament-business-status"
SCOPE = "current-45-1-bilingual-house-and-senate-business-status"
SENATE_SCOPE = "current-45-1-bilingual-senate-progress-of-legislation"
CHAMBERS = {"both", "senate"}
ORIGIN = "https://www.ourcommons.ca"
SENATE = "https://sencanada.ca"
HOUSE_URLS = {
    "en": ORIGIN + "/documentviewer/en/45-1/house/status-business/page-1",
    "fr": ORIGIN + "/documentviewer/fr/45-1/chambre/etat-travaux/page-1",
}
SENATE_URLS = {
    "en": SENATE + "/en/in-the-chamber/progress/45-1",
    "fr": SENATE + "/fr/dans-la-chambre/progres/45-1",
}
HOUSE_TITLES = {"en": "Status of House Business", "fr": "État des travaux de la Chambre"}
SENATE_TITLES = {"en": "PROGRESS OF LEGISLATION", "fr": "PROGRÈS DE LA LÉGISLATION"}
MAX_PAGE_BYTES = 6 * 1024 * 1024
MAX_MANIFEST_BYTES = 8 * 1024 * 1024
MAX_HOUSE_PAGES = 32
BILL = re.compile(r"\b[CS]-[0-9]{1,3}\b")
SENATE_BILL = re.compile(r"\b[CS]-[1-9][0-9]{0,3}(?:[A-Z])?\b")


class SourceUnavailable(ValueError):
    """The public parliamentary source could not be acquired."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def source_identity(url):
    for language, base in HOUSE_URLS.items():
        if url == base:
            return "house", language
    for language, base in SENATE_URLS.items():
        if url == base:
            return "senate", language
    match = re.fullmatch(r"(https://www\.ourcommons\.ca/(?:documentviewer|DocumentViewer)/(en|fr)/45-1/(?:house/status-business|chambre/etat-travaux)/page-([1-9][0-9]*))(?:\?col=2)?", url)
    if match:
        return "house", match.group(2)
    raise ValueError(f"Unexpected parliamentary business-status source: {url}")


def fetch(url):
    source_identity(url)
    try:
        with build_opener(NoRedirect()).open(Request(url, headers={
            "Accept": "text/html", "User-Agent": "CivicSignal parliamentary status intake/1.0"}), timeout=30) as response:
            body = response.read(MAX_PAGE_BYTES + 1)
            if response.status != 200 or response.geturl() != url or response.headers.get_content_type() != "text/html":
                raise SourceUnavailable(f"Unexpected parliamentary business-status response: {url}")
    except HTTPError as error:
        raise SourceUnavailable(f"Parliamentary business-status source returned HTTP {error.code}: {url}") from error
    except (OSError, URLError) as error:
        raise SourceUnavailable(f"Parliamentary business-status source failed: {url}: {error}") from error
    if not 0 < len(body) <= MAX_PAGE_BYTES or not body.rstrip().lower().endswith(b"</html>"):
        raise SourceUnavailable(f"Incomplete or oversized parliamentary business-status page: {url}")
    return body


def normalized_page(body, family, language, url, *, schema_version=2):
    if not 0 < len(body) <= MAX_PAGE_BYTES or not body.rstrip().lower().endswith(b"</html>"):
        raise ValueError(f"Incomplete or oversized parliamentary business-status page: {url}")
    root = tree(body.decode("utf-8-sig"))
    html = root.find(lambda node: node.tag == "html")
    heading = root.find(lambda node: node.tag == "h1")
    text = root.find(lambda node: node.tag == "body")
    if not html or html.attrs.get("lang", "").split("-", 1)[0] != language or not heading or not text:
        raise ValueError(f"Missing publication heading or language identity: {url}")
    main_text = text.text()
    if family == "house":
        if heading.text() != HOUSE_TITLES[language]:
            raise ValueError(f"Wrong House business publication identity: {url}")
    else:
        if heading.text().upper() != "DÉBATS DU SÉNAT (HANSARD)" and language == "fr":
            raise ValueError(f"Wrong Senate progress publication heading: {url}")
        if language == "en" and heading.text() != "Debates of the Senate (Hansard)":
            raise ValueError(f"Wrong Senate progress publication heading: {url}")
        labels = ("PROGRESS OF LEGISLATION", "1st Session, 45th Parliament") if language == "en" else (
            "PROGRÈS DE LA LÉGISLATION", "1re Session, 45e Législature")
        if not all(label.casefold() in main_text.casefold() for label in labels):
            raise ValueError(f"Senate publication does not identify progress and session 45-1: {url}")
    bill_pattern = SENATE_BILL if family == "senate" and schema_version == 2 else BILL
    bill_mentions = [match for node in text.walk() for segment in node.segments if isinstance(segment, str)
                     for match in bill_pattern.findall(segment)]
    bill_ids = sorted(set(bill_mentions))
    if not bill_ids:
        raise ValueError(f"Business-status publication contains no recognizable bill substance: {url}")
    return {"url": url, "family": family, "language": language,
            "title": heading.text(), "session": "45-1", "billIds": bill_ids,
            "publisherBillMentions": len(bill_mentions), "bytes": len(body),
            "sha256": sha256(body).hexdigest()}


def house_pages(language, acquire):
    current = HOUSE_URLS[language]
    pages, all_ids, mentions = [], set(), 0
    has_next = True
    visited = set()
    for number in range(1, MAX_HOUSE_PAGES + 1):
        if not has_next:
            break
        url = current
        if url in visited:
            raise ValueError(f"House business-status pagination contains a cycle: {url}")
        visited.add(url)
        body = acquire(url)
        root = tree(body.decode("utf-8-sig"))
        heading = root.find(lambda node: node.tag == "h1")
        body_node = root.find(lambda node: node.tag == "body")
        if not heading or heading.text() != HOUSE_TITLES[language] or body_node is None:
            raise ValueError(f"Wrong House business publication identity: {url}")
        text = body_node.text()
        if number == 1:
            session_forms = ("45th Parliament", "1st Session") if language == "en" else ("45e législature", "1re session")
            if not all(fragment.casefold() in text.casefold() for fragment in session_forms):
                raise ValueError(f"House publication does not identify session 45-1: {url}")
        ids = [match for node in body_node.walk() for segment in node.segments if isinstance(segment, str)
               for match in BILL.findall(segment)]
        if not ids:
            raise ValueError(f"House business-status page contains no bill substance: {url}")
        pages.append(normalized_page(body, "house", language, url))
        all_ids.update(ids)
        mentions += len(ids)
        next_labels = {"next page", "page suivante"}
        next_links = [node for node in root.findall(lambda n: n.tag == "a" and n.attrs.get("href"))
                      if node.text().strip().casefold() in next_labels]
        from urllib.parse import urljoin
        next_targets = {urljoin(url, node.attrs["href"]) for node in next_links}
        if len(next_targets) > 1:
            raise ValueError(f"House business-status page has conflicting next-page links: {url}")
        has_next = bool(next_targets)
        if has_next:
            current = next(iter(next_targets))
            next_family, next_language = source_identity(current)
            if next_family != "house" or next_language != language:
                raise ValueError(f"House business-status pagination leaves its language-specific publication: {url}")
    else:
        raise ValueError(f"House business-status pagination exceeds {MAX_HOUSE_PAGES} pages")
    if not pages:
        raise ValueError(f"House business-status has no pages for {language}")
    return {"pages": pages, "billIds": sorted(all_ids), "publisherBillMentions": mentions,
            "pageCount": len(pages)}


def collect(chamber, acquire, *, schema_version=2):
    if chamber not in CHAMBERS:
        raise ValueError("Unsupported parliamentary business-status chamber scope")
    editions = {}
    families = (("senate", SENATE_URLS),) if chamber == "senate" else (("house", HOUSE_URLS), ("senate", SENATE_URLS))
    for family, urls in families:
        for language, url in urls.items():
            if family == "house":
                edition = house_pages(language, acquire)
            else:
                body = acquire(url)
                page = normalized_page(body, family, language, url, schema_version=schema_version)
                edition = {"pages": [page], "billIds": page["billIds"],
                           "publisherBillMentions": page["publisherBillMentions"], "pageCount": 1}
            editions[family + "." + language] = edition
    records = []
    for key, edition in editions.items():
        family, language = key.split(".")
        records.extend({"id": f"{family}:{language}:page-{index}", "family": family,
                        "language": language, "session": "45-1", "source": page}
                       for index, page in enumerate(edition["pages"], 1))
    return {"schemaVersion": schema_version, "collection": COLLECTION,
            "scope": SENATE_SCOPE if chamber == "senate" else SCOPE, "chamber": chamber,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "editions": editions,
            "coverage": {"chamber": chamber, "requiredEditions": len(families) * 2,
                         "archivedEditions": len(editions), "complete": len(editions) == len(families) * 2,
                         "editionKeys": list(editions)},
            "records": records}


def verify_archive(path):
    path = Path(path)
    if not path.is_file() or path.is_symlink() or not 0 < path.stat().st_size <= MAX_MANIFEST_BYTES:
        raise ValueError("Invalid parliamentary business-status manifest")
    data = path.read_bytes()
    packet = json.loads(data)
    chamber = packet.get("chamber")
    schema_version = packet.get("schemaVersion")
    if type(schema_version) is not int or schema_version not in (1, 2):
        raise ValueError("Unsupported parliamentary business-status archive version")
    expected_scope = SENATE_SCOPE if chamber == "senate" else SCOPE
    if chamber not in CHAMBERS or packet.get("scope") != expected_scope:
        raise ValueError("Unsupported or inconsistent parliamentary business-status archive scope")
    root = path.parent / "sources"
    inventory = root / "inventories" / COLLECTION / (sha256(data).hexdigest() + ".json")
    if inventory.read_bytes() != data or datetime.fromisoformat(packet["observedAt"]).utcoffset() is None:
        raise ValueError("Business-status manifest differs from its archived publication")
    sources = {row["url"]: row for row in packet["sources"]}
    if len(sources) != len(packet["sources"]):
        raise ValueError("Duplicate business-status archived source URL")

    def replay(url):
        source_identity(url)
        row = sources.pop(url, None)
        if row is None:
            raise SourceUnavailable(f"No business-status publisher response was archived: {url}")
        digest, count = row["sha256"], row["bytes"]
        if not re.fullmatch(r"[a-f0-9]{64}", digest) or type(count) is not int or not 0 < count <= MAX_PAGE_BYTES:
            raise ValueError(f"Invalid business-status source reference: {url}")
        blob = root / "objects" / digest[:2] / digest
        if blob.is_symlink() or not blob.is_file() or blob.stat().st_size != count:
            raise ValueError(f"Missing or invalid business-status archived source: {url}")
        original = blob.read_bytes()
        if sha256(original).hexdigest() != digest:
            raise ValueError(f"Business-status archived source hash differs: {url}")
        return original

    verified = collect(chamber, replay, schema_version=schema_version)
    verified["observedAt"] = packet["observedAt"]
    if sources or verified != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("Business-status manifest does not reproduce from publisher originals")
    return packet


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--output", type=Path, help="Acquire current official bilingual chamber publications")
    modes.add_argument("--verify-archive", type=Path, help="Replay the local publisher-byte archive")
    parser.add_argument("--chamber", choices=sorted(CHAMBERS), default="both",
                        help="Limit acquisition to an independently complete chamber scope (default: both)")
    args = parser.parse_args()
    path = args.output or args.verify_archive
    try:
        result = archive_inventory(path, args.chamber, collect, fetch) if args.output else verify_archive(path)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))
    print(json.dumps({"collection": COLLECTION, "scope": result["scope"], "chamber": result["chamber"],
                      "coverage": result["coverage"],
                      "editions": {key: {"pages": value["pageCount"], "bills": len(value["billIds"])}
                                   for key, value in result["editions"].items()},
                      "manifestSha256": sha256(path.read_bytes()).hexdigest(),
                      "sources": len(result["sources"])}, ensure_ascii=False))


if __name__ == "__main__":
    main()
