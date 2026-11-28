#!/usr/bin/env python3
"""Archive current-fiscal-year PBO publication metadata and public main PDF editions."""

import argparse
from collections import Counter
from datetime import date, datetime, timezone
from functools import partial
from hashlib import sha256
from http.client import IncompleteRead
import json
from pathlib import Path
import re
import time
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory

COLLECTION = "pbo-publications"
LANGUAGES = ("en", "fr")
SITE = "https://www.pbo-dpb.ca"
INDEXES = {language: f"{SITE}/{language}/publications" for language in LANGUAGES}
API = "https://rest-393962616e6b.pbo-dpb.ca/"
DISTRIBUTION = "https://distribution-a617274656661637473.pbo-dpb.ca/"
SERIES = {
    "ADM": "administrative-report", "ES": "cost-estimate", "LEG": "legislative-costing-note",
    "NT": "note", "OA": "other-analysis", "RP": "report",
}
IDENTITY = re.compile(r"([A-Z]{2,3})-[0-9]{4}-[0-9]{3}(?:-[A-Z])?")
SLUG = re.compile(r"[A-Za-z0-9-]+")
DIGEST = r"[0-9a-f]{64}"
ARTIFACT_URL = re.compile(re.escape(DISTRIBUTION) + DIGEST)
MAX_INDEX_BYTES = 2 * 1024**2
MAX_PDF_BYTES = 12 * 1024**2
MAX_DOCUMENTS = 96
MAX_DOCUMENT_BYTES = 96 * 1024**2
MAX_PAGES = 36
MAX_RUNTIME = 210


def fiscal_year(value):
    match = re.fullmatch(r"([2-9][0-9]{3})-([0-9]{2})", value)
    if not match or int(match[2]) != (int(match[1]) + 1) % 100:
        raise ValueError("Use an April–March fiscal year such as 2026-27")
    return int(match[1])


def catalogue_url(year, page):
    pairs = [("page", page), ("period[]", f"{year}-04"), ("period[]", f"{year + 1}-03"),
             ("tags", ""), ("types", ",".join(SERIES))]
    return API + "publications?" + urlencode(pairs)


def source_kind(url):
    if url in INDEXES.values():
        return "text/html"
    if url.startswith(API + "publications?"):
        return "application/json"
    if ARTIFACT_URL.fullmatch(url):
        return "application/pdf"
    raise ValueError("Unexpected PBO source URL")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class ArtifactGap(ValueError):
    def __init__(self, reason, http_status=None):
        super().__init__(reason)
        self.reason = reason
        self.http_status = http_status

    def evidence(self):
        return {"reason": self.reason, **({"httpStatus": self.http_status} if self.http_status is not None else {})}


def transport():
    deadline = time.monotonic() + MAX_RUNTIME
    remaining = MAX_DOCUMENT_BYTES
    opener = build_opener(NoRedirect)

    def fetch(url):
        nonlocal remaining
        media = source_kind(url)
        document = media == "application/pdf"
        limit = min(MAX_PDF_BYTES, remaining) if document else MAX_INDEX_BYTES
        timeout = min(20, deadline - time.monotonic())
        if timeout <= 0 or limit <= 0:
            raise ArtifactGap("acquisition-budget")
        request = Request(url, headers={"Accept": media, "User-Agent": "CivicSignal PBO catalogue/1.0"})
        try:
            with opener.open(request, timeout=timeout) as response:
                if response.status != 200 or response.headers.get_content_type() != media:
                    raise ArtifactGap("unexpected-media")
                body = response.read(limit + 1)
        except HTTPError as error:
            error.close()
            raise ArtifactGap("publisher-http", error.code) from error
        except (OSError, IncompleteRead) as error:
            raise ArtifactGap("transport-unavailable") from error
        if document:
            remaining -= len(body)
        if not 0 < len(body) <= limit:
            raise ArtifactGap("acquisition-budget" if document else "unexpected-media")
        if document and not is_pdf(body):
            raise ArtifactGap("invalid-pdf")
        return body

    return fetch


def is_pdf(body):
    return body.startswith(b"%PDF-") and body.rstrip().endswith(b"%%EOF")


def verify_index(body, language):
    root = tree(body.decode("utf-8-sig"))
    html = root.find(lambda node: node.tag == "html")
    component = root.find(lambda node: node.tag == "cms-publications")
    if (not html or html.attrs.get("lang", "").split("-", 1)[0] != language
            or html.attrs.get("data-apiroot") != API or not component or component.attrs.get("rest-api-prefix") != API):
        raise ValueError(f"The official {language} PBO index does not declare the qualified public catalogue")


def timestamp(value):
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.utcoffset() is None:
        raise ValueError("PBO publication timestamp is missing a timezone")
    return parsed


def page_rows(body, page, expected):
    packet = json.loads(body)
    meta, rows = packet["meta"], packet["data"]
    last, per_page, total = (meta[key] for key in ("last_page", "per_page", "total"))
    if (any(type(value) is not int for value in (last, per_page, total, meta["current_page"]))
            or meta["current_page"] != page or not 1 <= last <= MAX_PAGES or not 1 <= per_page <= 100
            or not 0 <= total <= MAX_PAGES * per_page or last != max(1, (total + per_page - 1) // per_page)
            or (expected is not None and expected != (last, per_page, total)) or not isinstance(rows, list)):
        raise ValueError("PBO catalogue pagination is inconsistent or exceeds its bounds")
    first = (page - 1) * per_page + 1
    end = min(page * per_page, total)
    if (len(rows) != max(0, end - first + 1)
            or (meta["from"], meta["to"]) != ((first, end) if rows else (None, None))):
        raise ValueError("PBO catalogue page row count does not match the publisher total")
    return rows, (last, per_page, total)


def bill_references(values):
    references = {}
    for value in values:
        parliament, session, number = value["parliament"], value["session"], value["bill_num"]
        if (type(parliament) is not int or type(session) is not int or min(parliament, session) < 1
                or not re.fullmatch(r"[CS]-[1-9][0-9]*", number)
                or value["legisid"] != f"{parliament}_{session}_{number}"):
            raise ValueError("PBO publication link has an invalid LEGISinfo bill identity")
        key = f"{parliament}-{session}/{number}"
        references[key] = {"session": f"{parliament}-{session}", "billNumber": number}
    return [references[key] for key in sorted(references)]


def edition(row, language):
    title = row.get(f"title_{language}")
    link = (row.get("permalinks") or {}).get(language) or {}
    url = link.get("website")
    expected = f"{SITE}/{language}/publications/{row['slug']}"
    if url is not None and url != expected:
        raise ValueError(f"PBO publisher permalink disagrees with its record identity: {row['id']}")
    item = {"title": title.strip() if isinstance(title, str) else None, "url": url}
    item["status"] = "published" if item["title"] and url else "edition-gap"
    artifact = ((row.get("artifacts") or {}).get("main") or {}).get(language) or {}
    document_url = artifact.get("public")
    if document_url is None:
        item["document"] = {"status": "not-listed"}
    elif not isinstance(document_url, str) or not ARTIFACT_URL.fullmatch(document_url):
        item["document"] = {"status": "unverified-url"}
    else:
        item["document"] = {"url": document_url}
    return item


def metadata(row, year):
    identity = IDENTITY.fullmatch(row["id"])
    slug = row["slug"]
    date_value = timestamp(row["release_date"])
    timestamp(row["is_published"])
    if (not identity or row["internal_id"] != row["id"] or row["type"] not in SERIES
            or row["type"] != identity[1] or not SLUG.fullmatch(slug) or not slug.startswith(row["id"] + "--")
            or not date(year, 4, 1) <= date_value.date() < date(year + 1, 4, 1)):
        raise ValueError(f"Unrecognized published PBO record identity or fiscal scope: {row['id']}")
    if row.get("last_revised_date"):
        timestamp(row["last_revised_date"])
    return {"key": row["id"], "series": SERIES[row["type"]], "type": row["type"],
            "publicationDate": row["release_date"], "revisionDate": row.get("last_revised_date"),
            "bills": bill_references(row["bills"]),
            "editions": {language: edition(row, language) for language in LANGUAGES}}


def artifact_evidence(records, get):
    seen = {}
    for row in records:
        for item in row["editions"].values():
            document = item["document"]
            url = document.get("url")
            if not url:
                continue
            if url not in seen:
                try:
                    if len(seen) >= MAX_DOCUMENTS:
                        raise ArtifactGap("acquisition-budget")
                    body = get(url)
                    if not is_pdf(body):
                        raise ValueError("Archived PBO document is not a verified PDF")
                    seen[url] = {"url": url, "status": "archived", "sha256": sha256(body).hexdigest(), "bytes": len(body)}
                except ArtifactGap as error:
                    seen[url] = {"url": url, "status": "unavailable", **error.evidence()}
            item["document"] = seen[url]


def coverage(records):
    counts = Counter(edition["document"]["status"] for row in records for edition in row["editions"].values())
    return {
        "records": len(records),
        "bilingualRecords": sum(all(item["status"] == "published" for item in row["editions"].values()) for row in records),
        "series": dict(sorted(Counter(row["series"] for row in records).items())),
        "documents": dict(sorted(counts.items())),
    }


def collect(_unused, get, *, scope):
    year = fiscal_year(scope)
    for language, url in INDEXES.items():
        verify_index(get(url), language)
    records = {}
    expected = None
    for page in range(1, MAX_PAGES + 1):
        rows, expected = page_rows(get(catalogue_url(year, page)), page, expected)
        for row in rows:
            record = metadata(row, year)
            if record["key"] in records:
                raise ValueError(f"PBO catalogue repeats publication {record['key']}")
            records[record["key"]] = record
        if page == expected[0]:
            break
    if expected is None or len(records) != expected[2]:
        raise ValueError("PBO catalogue records do not reconcile to the published total")
    ordered = sorted(records.values(), key=lambda record: (record["publicationDate"], record["key"]), reverse=True)
    artifact_evidence(ordered, get)
    return {"schemaVersion": 1, "collection": COLLECTION, "fiscalYear": scope,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "records": ordered, "coverage": coverage(ordered)}


def verify_archive(output):
    raw = output.read_bytes()
    packet = json.loads(raw)
    root = output.parent / "sources"
    inventory = root / "inventories" / COLLECTION / f"{sha256(raw).hexdigest()}.json"
    if inventory.read_bytes() != raw:
        raise ValueError("PBO inventory differs from its retained manifest")
    timestamp(packet["observedAt"])
    sources = {row["url"]: row for row in packet["sources"]}
    if len(sources) != len(packet["sources"]):
        raise ValueError("Duplicate archived PBO source URL")
    gaps = {}
    for row in packet["records"]:
        for edition in row["editions"].values():
            document = edition["document"]
            if document["status"] == "unavailable":
                gap = ArtifactGap(document["reason"], document.get("httpStatus"))
                if document["reason"] not in {"acquisition-budget", "publisher-http", "transport-unavailable", "invalid-pdf", "unexpected-media"}:
                    raise ValueError("Unrecognized PBO artifact coverage gap")
                if (gap.reason == "publisher-http" and (type(gap.http_status) is not int or not 300 <= gap.http_status <= 599)
                        or gap.reason != "publisher-http" and gap.http_status is not None):
                    raise ValueError("Invalid PBO artifact gap status")
                if gaps.setdefault(document["url"], gap).evidence() != gap.evidence():
                    raise ValueError("Conflicting PBO artifact coverage gap")

    def replay(url):
        source = sources.pop(url, None)
        if url in gaps and source is None:
            raise gaps[url]
        media = source_kind(url)
        limit = MAX_PDF_BYTES if media == "application/pdf" else MAX_INDEX_BYTES
        if not source or not re.fullmatch(DIGEST, source["sha256"]) or type(source["bytes"]) is not int:
            raise ValueError("PBO publisher original is missing or its receipt is invalid")
        digest, size = source["sha256"], source["bytes"]
        original = root / "objects" / digest[:2] / digest
        if not 0 < size <= limit or original.stat().st_size != size:
            raise ValueError("PBO publisher original does not match its archived size")
        body = original.read_bytes()
        if sha256(body).hexdigest() != digest:
            raise ValueError("PBO publisher original does not match its archived hash")
        return body

    verified = collect(None, replay, scope=packet["fiscalYear"])
    verified["observedAt"] = packet["observedAt"]
    if sources or verified != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("PBO manifest differs from the archived publisher replay")
    return {"collection": COLLECTION, "manifestSha256": sha256(raw).hexdigest(),
            "fiscalYear": packet["fiscalYear"], "observedAt": packet["observedAt"],
            "sources": len(packet["sources"]), **packet["coverage"]}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path, help="Acquire and archive the official catalogue and available main PDFs.")
    mode.add_argument("--verify-archive", type=Path, help="Replay and verify an archive without publisher requests.")
    parser.add_argument("--fiscal-year", help="April–March scope, defaulting to the current fiscal year.")
    args = parser.parse_args(argv)
    try:
        if args.verify_archive:
            if args.fiscal_year:
                parser.error("--verify-archive uses the fiscal year retained in the archive")
            print(json.dumps(verify_archive(args.verify_archive)))
            return
        today = datetime.now(timezone.utc).date()
        year = today.year if today.month >= 4 else today.year - 1
        scope = args.fiscal_year or f"{year}-{(year + 1) % 100:02d}"
        fiscal_year(scope)
        result = archive_inventory(args.output, None, partial(collect, scope=scope), transport())
    except (AttributeError, OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))
    print(f"Wrote {len(result['records'])} PBO publications and {len(result['sources'])} source receipts to {args.output}")


if __name__ == "__main__":
    main()
