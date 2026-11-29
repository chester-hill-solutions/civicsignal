#!/usr/bin/env python3
"""Probe and archive the Canada Gazette Part I published comments interface.

The collector follows only links published by the official closed consultations
index and a small, fixed proposal cohort. It records interface evidence without
mistaking regulatory impact statement summaries for submitted comments.
"""
import argparse
from datetime import datetime, timezone
import gzip
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.error import URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory


COLLECTION = "gazette-consultation-comments"
ORIGIN = "https://gazette.gc.ca"
INDEXES = {"en": ORIGIN + "/consult/consult3-eng.html", "fr": ORIGIN + "/consult/consult3-fra.html"}
MAX_HTML_BYTES = 4 * 1024**2
MAX_CLIENT_BYTES = 2 * 1024**2
MAX_PROPOSALS = 6
PROPOSAL_PATH = re.compile(r"/rp-pr/p1/(?P<year>[0-9]{4})/(?P<date>[0-9]{4}-[0-9]{2}-[0-9]{2})/html/(?P<num>reg[0-9]+)-(?P<lang>eng|fra)\.html?")
COMMENT_PATH = re.compile(r"/rp-pr/p1/[0-9]{4}/[0-9]{4}-[0-9]{2}-[0-9]{2}/html/reg[0-9]+-comment/(?:orcs_published|manifest\.json|section-[0-9]+-(?:meta|p[0-9]+)\.json\.gz)")
MAX_RECORDS_PER_PROPOSAL = 250
MAX_PAGES_PER_SECTION = 25
MAX_COMMENT_CHARS = 50_000
MAX_DECOMPRESSED_BYTES = 8 * 1024**2
MAX_MANIFEST_BYTES = 64 * 1024**2


class SourceUnavailable(ValueError):
    """Official publisher resource could not be retrieved anonymously."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def allowed_url(url):
    p = urlsplit(url)
    if p.scheme != "https" or p.netloc != "gazette.gc.ca" or p.query or p.fragment:
        raise ValueError(f"Unexpected Canada Gazette source URL: {url}")
    if url in INDEXES.values():
        return "index"
    if p.path.startswith("/rp-pr/p1/") and PROPOSAL_PATH.fullmatch(p.path):
        return "proposal"
    if COMMENT_PATH.fullmatch(p.path):
        return "comment-data"
    if p.path.startswith("/orcs/react/build/static/js/") and p.path.endswith(".js"):
        return "client"
    raise ValueError(f"Unrecognized official Canada Gazette route: {url}")


def fetch(url):
    kind = allowed_url(url)
    limit = MAX_CLIENT_BYTES if kind == "client" else MAX_HTML_BYTES
    request = Request(url, headers={"Accept": "text/html,application/javascript,application/json,application/gzip,*/*;q=0.1",
                                    "User-Agent": "CivicSignal Gazette published comments intake/1.0"})
    try:
        with build_opener(NoRedirect()).open(request, timeout=20) as response:
            body = response.read(limit + 1)
            media = response.headers.get_content_type()
            expected = {"client": ("application/javascript", "text/javascript"),
                        "comment-data": ("application/json", "application/x-gzip", "application/octet-stream", "text/plain", ""),
                        "proposal": ("text/html",), "index": ("text/html",)}[kind]
            if response.status != 200 or media not in expected or not 0 < len(body) <= limit:
                raise SourceUnavailable(f"Unexpected {kind} response from Canada Gazette: {url}")
    except (URLError, OSError) as exc:
        raise SourceUnavailable(f"Canada Gazette did not return {url}: {exc}") from exc
    return body


def source_links(body, base):
    if not 0 < len(body) <= MAX_HTML_BYTES:
        raise ValueError(f"Empty or oversized Canada Gazette HTML: {base}")
    markup = decode_html(body)
    if "</html>" not in markup.lower():
        raise ValueError(f"Incomplete Canada Gazette HTML: {base}")
    root = tree(markup)
    html = root.find(lambda n: n.tag == "html")
    if not html:
        raise ValueError(f"Missing HTML document: {base}")
    lang = html.attrs.get("lang", "").split("-", 1)[0]
    links = []
    for node in root.findall(lambda n: n.tag in ("a", "script")):
        ref = node.attrs.get("href" if node.tag == "a" else "src", "")
        if not ref:
            continue
        target = urljoin(base, ref)
        path = urlsplit(target).path
        if node.tag == "a" and path.startswith("/rp-pr/p1/") and PROPOSAL_PATH.fullmatch(path):
            if target not in [item["url"] for item in links]:
                links.append({"url": target, "title": node.text(), "language": lang or ("fr" if path.endswith("-fra.html") else "en")})
    scripts = []
    for node in root.findall(lambda n: n.tag == "script" and n.attrs.get("src")):
        target = urljoin(base, node.attrs["src"])
        if (urlsplit(target).netloc == "gazette.gc.ca" and "/orcs/react/build/static/js/" in target
                and target.endswith(".js") and target not in scripts):
            scripts.append(target)
    return lang, links, scripts, markup


def inspect_proposal(body, row):
    markup = decode_html(body)
    root = tree(markup)
    html = root.find(lambda n: n.tag == "html")
    if not html or html.attrs.get("lang", "").split("-", 1)[0] != row["language"]:
        raise ValueError(f"Proposal language does not match official index: {row['url']}")
    heading = root.find(lambda n: n.tag == "h1")
    if not heading or not heading.text():
        raise ValueError(f"Proposal is missing its title: {row['url']}")
    path = urlsplit(row["url"]).path
    match = PROPOSAL_PATH.fullmatch(path)
    directory = path.rsplit("/", 1)[0] + "/" + match["num"] + "-comment/"
    return {"title": heading.text(), "commentDirectory": directory, "registrationId": "publisher-page-hidden-field"}


def decode_html(body):
    try:
        return body.decode("utf-8-sig")
    except UnicodeDecodeError:
        # Canada Gazette legacy HTML commonly declares ISO-8859-1.
        return body.decode("cp1252")


def decode_json(body, url):
    try:
        data = gzip.decompress(body) if url.endswith(".gz") else body
        if len(data) > MAX_DECOMPRESSED_BYTES:
            raise ValueError("decompressed JSON exceeds the configured byte bound")
        return json.loads(data.decode("utf-8-sig"))
    except (OSError, UnicodeError, json.JSONDecodeError, ValueError) as exc:
        raise ValueError(f"Invalid official Gazette comment data: {url}") from exc


def comments_for(body, row, acquire):
    directory = row["commentDirectory"]
    manifest_url = urljoin(ORIGIN, directory + "manifest.json")
    manifest = decode_json(acquire(manifest_url), manifest_url)
    sections = manifest.get("sectionList")
    if not isinstance(sections, list) or not sections or len(sections) > 100 or any(
            not re.fullmatch(r"section-[0-9]+", section) for section in sections):
        raise ValueError(f"Invalid Gazette published comments section manifest: {manifest_url}")
    records, gaps, seen = [], [], set()
    for section in sections:
        meta_url = urljoin(ORIGIN, directory + f"{section}-meta.json.gz")
        meta = decode_json(acquire(meta_url), meta_url)
        total = meta.get("total")
        page_keys = sorted((key for key in meta if re.fullmatch(r"p[1-9][0-9]*", key)),
                           key=lambda key: int(key[1:]))
        if (type(total) is not int or total < 0 or not page_keys
                or page_keys != [f"p{i}" for i in range(1, len(page_keys) + 1)]
                or any(type(meta[key]) is not int or meta[key] < 0 for key in page_keys)
                or sum(meta[key] for key in page_keys) != total):
            gaps.append({"section": section, "reason": "invalid-or-over-limit-section-metadata"})
            continue
        if total > MAX_RECORDS_PER_PROPOSAL:
            gaps.append({"section": section, "reason": "record-limit-exceeded", "reported": total})
            continue
        if len(records) + total > MAX_RECORDS_PER_PROPOSAL:
            gaps.append({"section": section, "reason": "proposal-record-limit-exceeded",
                         "reportedProposalTotal": len(records) + total})
            continue
        page_count = len(page_keys) if total else 0
        if page_count > MAX_PAGES_PER_SECTION:
            gaps.append({"section": section, "reason": "page-limit-exceeded", "reportedPages": page_count})
            continue
        count = 0
        for page_no in range(1, page_count + 1):
            page_url = urljoin(ORIGIN, directory + f"{section}-p{page_no}.json.gz")
            page = decode_json(acquire(page_url), page_url)
            if not isinstance(page, list):
                raise ValueError(f"Invalid Gazette comments page: {page_url}")
            if len(page) != meta[f"p{page_no}"]:
                gaps.append({"section": section, "reason": "page-record-count-mismatch", "page": page_no,
                             "reported": meta[f"p{page_no}"], "archived": len(page)})
            for item in page:
                if not isinstance(item, dict) or not isinstance(item.get("comment"), str) or not item["comment"].strip():
                    gaps.append({"section": section, "reason": "invalid-comment-record"})
                    continue
                # Only publisher-displayed author labels are retained. Account IDs
                # and any private identity fields are not present in these files.
                comment = item["comment"]
                if len(comment) > MAX_COMMENT_CHARS:
                    gaps.append({"section": section, "reason": "comment-character-limit-exceeded"})
                    continue
                author = item.get("author", "Anonymous individual")
                date = item.get("date")
                identity = sha256(json.dumps([directory, section, author, date, comment], ensure_ascii=False,
                                             separators=(",", ":")).encode()).hexdigest()
                if identity in seen:
                    gaps.append({"section": section, "reason": "duplicate-stable-identity"})
                    continue
                seen.add(identity)
                records.append({"id": identity, "sourceUrl": row["url"], "sectionId": section,
                                "editionLanguage": row["language"], "languageAsSubmitted": None,
                                "authorAsPublished": author,
                                "submittedAt": date, "textAsSubmitted": comment,
                                "groupByCount": item.get("groupByCount"),
                                "attachments": {"status": "not-exposed-in-public-comment-record"}})
                count += 1
        if count != total:
            gaps.append({"section": section, "reason": "reported-record-count-mismatch", "reported": total, "archived": count})
    return records, gaps, manifest


def collect(_unused, acquire):
    upstream = acquire
    cache = {}

    def acquire_once(url):
        if url not in cache:
            cache[url] = upstream(url)
        return cache[url]

    acquire = acquire_once
    indexes, proposals, clients = {}, {}, {}
    for language, url in INDEXES.items():
        body = acquire(url)
        actual, links, scripts, markup = source_links(body, url)
        if actual != language:
            raise ValueError(f"Official {language} consultation index served unexpected language")
        if not links:
            raise ValueError(f"No Part I consultation links found in {language} index")
        indexes[language] = {"url": url, "listedProposals": len(links)}
        for client_url in scripts:
            try:
                raw = acquire(client_url)
            except SourceUnavailable:
                continue
            clients[client_url] = {"bytes": len(raw), "sha256": sha256(raw).hexdigest(),
                                   "commentRouteTokens": len(re.findall(rb"(?i)comment|consult", raw))}
        # Each language is an explicit bounded cohort: newest six linked proposals.
        for row in links[:MAX_PROPOSALS]:
            proposal = PROPOSAL_PATH.fullmatch(urlsplit(row["url"]).path)
            key = f"{proposal['year']}-{proposal['date']}-{proposal['num']}"
            proposals.setdefault(key, {"key": key, "editions": {}})
            try:
                page = acquire(row["url"])
                checked = inspect_proposal(page, row)
                directory = checked["commentDirectory"]
                published_url = urljoin(ORIGIN, directory + "orcs_published")
                marker = acquire(published_url).decode("utf-8-sig", errors="replace").strip()
                if marker != "This suppose to be empty":
                    raise ValueError("Official ORCS publication marker did not match the client sentinel")
                comment_records, comment_gaps, manifest = comments_for(page, checked | row, acquire)
                proposals[key]["editions"][language] = {"sourceUrl": row["url"], "title": checked["title"],
                    "manifest": manifest, "publicationMarker": "This suppose to be empty",
                    "comments": comment_records, "gaps": comment_gaps,
                    "interfaceEvidence": {"status": "records-found" if comment_records else "no-records-found",
                                          "submittedCommentRecords": len(comment_records),
                                          "attachmentStatus": "not-exposed-in-public-comment-record"}}
            except (SourceUnavailable, ValueError) as exc:
                proposals[key]["editions"][language] = {"sourceUrl": row["url"], "interfaceEvidence": {
                    "submittedCommentRecords": 0,
                    "attachmentStatus": "unavailable", "status": "unavailable", "detail": str(exc)[:800]}}
    records = list(proposals.values())
    editions = [edition for record in records for edition in record["editions"].values()]
    gaps = []
    for record in records:
        for language, edition in record["editions"].items():
            if edition["interfaceEvidence"]["status"] != "records-found":
                gaps.append({"proposal": record["key"], "language": language, "reason": edition["interfaceEvidence"]["status"]})
            gaps.extend({"proposal": record["key"], "language": language, **gap} for gap in edition.get("gaps", []))
    return {"schemaVersion": 1, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "publisherRoute": {"indexes": indexes, "clientResources": clients,
                               "routeFinding": "publisher-client GETs {proposal-directory}regN-comment/manifest.json and gzipped section files"},
            "scope": {"maxProposalsPerLanguage": MAX_PROPOSALS, "languages": sorted(INDEXES),
                      "selectedProposalEditions": len(editions)},
            "records": records,
            "coverage": {"selectedProposalEditions": len(editions), "submittedCommentRecords": len({
                comment["id"] for record in records for edition in record["editions"].values()
                for comment in edition.get("comments", [])}),
                         "attachmentStatusKnown": 0, "gaps": gaps, "complete": not gaps and bool(records)}}


def verify_archive(output):
    if not output.is_file() or output.is_symlink() or not 0 < output.stat().st_size <= MAX_MANIFEST_BYTES:
        raise ValueError("Invalid Gazette comments manifest size or path")
    raw = output.read_bytes()
    packet = json.loads(raw)
    digest = sha256(raw).hexdigest()
    root = output.parent / "sources"
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw:
        raise ValueError("Gazette comments manifest differs from its archived inventory")
    if datetime.fromisoformat(packet["observedAt"].replace("Z", "+00:00")).utcoffset() is None:
        raise ValueError("Gazette comments timestamp lacks a timezone")
    receipts = {row["url"]: row for row in packet["sources"]}
    if len(receipts) != len(packet["sources"]):
        raise ValueError("Duplicate Gazette source receipt")

    def replay(url):
        kind = allowed_url(url)
        item = receipts.pop(url, None)
        if not item:
            raise SourceUnavailable(f"No publisher bytes archived for {url}")
        key, size = item["sha256"], item["bytes"]
        limit = MAX_CLIENT_BYTES if kind == "client" else MAX_HTML_BYTES
        path = root / "objects" / key[:2] / key
        if not re.fullmatch(r"[a-f0-9]{64}", key) or type(size) is not int or not 0 < size <= limit or path.stat().st_size != size:
            raise ValueError(f"Invalid archived Gazette source receipt: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != key:
            raise ValueError(f"Archived Gazette source hash mismatch: {url}")
        return body

    reproduced = collect(None, replay)
    reproduced["observedAt"] = packet["observedAt"]
    if receipts or reproduced != {k: v for k, v in packet.items() if k != "sources"}:
        raise ValueError("Gazette comments manifest does not reproduce from archived publisher bytes")
    return packet


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--output", type=Path)
    modes.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        packet = verify_archive(args.verify_archive) if args.verify_archive else archive_inventory(args.output, None, collect, fetch)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        parser.error(str(exc))
    path = args.verify_archive or args.output
    print(json.dumps({"collection": COLLECTION, "coverage": packet["coverage"],
                      "manifestSha256": sha256(path.read_bytes()).hexdigest(), "sources": len(packet["sources"])}, ensure_ascii=False))


if __name__ == "__main__":
    main()
