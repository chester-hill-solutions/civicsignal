#!/usr/bin/env python3
"""Archive the public bilingual active-case indexes of Canada's Copyright Board."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urljoin, urlsplit

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory

COLLECTION = "copyright-board-cases"
INDEXES = {
    "en": "https://cb-cda.gc.ca/en/cases-tariffs/active-cases",
    "fr": "https://cb-cda.gc.ca/fr/dossiers-et-tarifs/dossiers-actifs",
}
BOARD_HOST = "cb-cda.gc.ca"
DECISIONS_HOST = "decisions.cb-cda.gc.ca"
MAX_INDEX = 3 * 1024 * 1024
MAX_DETAIL = 2 * 1024 * 1024
MAX_CASE_ROWS_PER_INDEX = 100
MAX_ORIGINALS_PER_DETAIL = 5
CASE_ID = re.compile(r"\b(PT\d{2}-\d{2})\b", re.I)
ITEM_ID = re.compile(r"/item/(\d+)(?:/|$)")
DATE = re.compile(r"\b(?:20\d{2}-\d{2}-\d{2}|(?:January|February|March|April|May|June|July|August|September|October|November|December|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\s+\d{1,2},?\s+20\d{2}|\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\s+20\d{2})\b", re.I)
PERIOD = re.compile(r"\b20\d{2}\s*[-–—]\s*20\d{2}\b")


def policy(url):
    p = urlsplit(url)
    if url in INDEXES.values():
        return "text/html", MAX_INDEX
    if p.scheme != "https" or p.username or p.password or p.query and p.hostname != DECISIONS_HOST:
        raise ValueError(f"Unexpected Copyright Board source URL: {url}")
    if p.hostname == DECISIONS_HOST and p.path.startswith("/cb-cda/case-details/") and p.path.endswith("/index.do"):
        return "text/html", MAX_DETAIL
    if p.hostname == BOARD_HOST and p.path.startswith(("/",)) and p.path.lower().endswith((".pdf", ".doc", ".docx", ".html", ".htm")):
        return "application/pdf" if p.path.lower().endswith(".pdf") else "text/html", MAX_DETAIL
    if p.hostname == DECISIONS_HOST and p.path.startswith("/cb-cda/") and p.path.lower().endswith((".pdf", ".doc", ".docx")):
        return "application/pdf" if p.path.lower().endswith(".pdf") else "application/octet-stream", MAX_DETAIL
    raise ValueError(f"Unrecognized Copyright Board linked source: {url}")


def fetch(url):
    media, limit = policy(url)
    try:
        r = subprocess.run(["curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https",
                            "--connect-timeout", "5", "--max-time", "20", "--max-filesize", str(limit),
                            "--fail", "--write-out", "%{stderr}\\n%{http_code} %{content_type}", url],
                           capture_output=True, timeout=23)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise OSError(f"Copyright Board source unavailable anonymously: {url}: {e}") from e
    lines = r.stderr.decode("utf-8", "replace").strip().splitlines()
    status, _, actual = (lines[-1] if lines else "").partition(" ")
    allowed = {media, "application/xhtml+xml"} if media == "text/html" else {media, "application/octet-stream"}
    if r.returncode or status != "200" or actual.partition(";")[0].strip().lower() not in allowed or not 0 < len(r.stdout) <= limit:
        raise OSError(f"Copyright Board source unavailable or invalid: {url} (HTTP {status or 'no response'})")
    return r.stdout


def norm(s):
    return " ".join((s or "").split())


def page_title(root):
    n = root.find(lambda x: x.tag == "title")
    return n.text() if n else ""


def index_rows(raw, language):
    if not 0 < len(raw) <= MAX_INDEX:
        raise ValueError("Empty or oversized Copyright Board active-case index")
    root = tree(raw.decode("utf-8-sig"))
    rows = {}
    # Drupal's active-case page places the stable PT identifier in a table cell
    # beside (not inside) the linked matter title. Scope extraction to each data row.
    for tr in root.findall(lambda n: n.tag == "tr"):
        cells = tr.findall(lambda n: n.tag in ("td", "th"))
        row_text = norm(" ".join(cell.text() for cell in cells))
        match = CASE_ID.search(row_text)
        if not match:
            continue
        case_id = match.group(1).upper()
        anchors = tr.findall(lambda n: n.tag == "a" and n.attrs.get("href"))
        linked = []
        for a in anchors:
            candidate = urljoin(INDEXES[language], a.attrs["href"])
            p = urlsplit(candidate)
            if p.scheme == "https" and p.hostname == DECISIONS_HOST and "/case-details/" in p.path:
                linked.append((a, candidate))
        if not linked:
            continue
        # Each rendered row stays distinct; don't deduplicate repeated IDs.
        a, url = linked[0]
        p = urlsplit(url)
        cell_headers = {}
        for cell in cells:
            header_ids = cell.attrs.get("headers", "").split()
            for header_id in header_ids:
                heading = root.find(lambda n: n.tag == "th" and n.attrs.get("id") == header_id)
                if heading and cell.text():
                    cell_headers[norm(heading.text())] = cell.text()
        published_dates = []
        for field, value in cell_headers.items():
            for date in DATE.findall(value):
                published_dates.append({"fieldAsPublished": field, "valueAsPublished": date})
        rows.setdefault(case_id, []).append({"caseId": case_id, "title": norm(a.text()), "rowText": row_text,
                                             "caseUrl": url, "documentItemId": (ITEM_ID.search(p.path).group(1) if ITEM_ID.search(p.path) else None),
                                             "language": language, "tariffRow": row_text,
                                             "proceduralDatesAsPublished": published_dates})
    if not rows:
        raise ValueError(f"No Copyright Board case IDs found in {language} active-case index")
    if sum(len(items) for items in rows.values()) > MAX_CASE_ROWS_PER_INDEX:
        raise ValueError(f"Copyright Board {language} active-case index exceeds the configured row bound")
    return page_title(root), rows


def detail(body, url, language):
    if not body or len(body) > MAX_DETAIL:
        raise ValueError("Empty or oversized linked Copyright Board document")
    if body[:5] == b"%PDF-":
        return {"status": "archived", "sha256": sha256(body).hexdigest(), "bytes": len(body), "mediaType": "application/pdf", "linkedUrls": []}
    root = tree(body.decode("utf-8-sig", "replace"))
    title = page_title(root)
    html = root.find(lambda n: n.tag == "html")
    actual_lang = html.attrs.get("lang", "").split("-", 1)[0] if html else ""
    if actual_lang and actual_lang != language:
        raise ValueError("Linked case detail language conflicts with index edition")
    content_nodes = root.findall(lambda n: n.tag in ("main", "article"))
    text = norm(" ".join(node.text() for node in content_nodes)) if content_nodes else norm(root.text())
    # Explicit dates only: preserve the literal publisher text and do not infer a procedural meaning.
    dates = sorted(set(DATE.findall(text)))
    linked = []
    for a in root.findall(lambda n: n.tag == "a" and n.attrs.get("href")):
        candidate = urljoin(url, a.attrs["href"])
        try:
            kind, _ = policy(candidate)
        except ValueError:
            continue
        if candidate != url and kind in ("application/pdf", "application/octet-stream"):
            linked.append(candidate)
    return {"status": "archived", "sha256": sha256(body).hexdigest(), "bytes": len(body),
            "mediaType": "text/html", "title": title or None,
            "titlePeriodsAsPublished": PERIOD.findall(title),
            "explicitDatesAsPublished": dates, "linkedUrls": list(dict.fromkeys(linked))[:MAX_ORIGINALS_PER_DETAIL]}


def collect(_session, acquire):
    merged, index_evidence, gaps, source_cache = {}, {}, [], {}
    for language, url in INDEXES.items():
        raw = acquire(url)
        title, rows = index_rows(raw, language)
        index_evidence[language] = {"url": url, "title": title, "sha256": sha256(raw).hexdigest(), "bytes": len(raw), "listedCaseIds": sorted(rows)}
        for case_id, editions in rows.items():
            record = merged.setdefault(case_id, {"caseId": case_id, "editions": {}})
            record["editions"][language] = editions
            for row in editions:
                row["titlePeriodsAsPublished"] = PERIOD.findall(row["title"])
                row["linkedSources"] = []
                try:
                    linked = source_cache.get(row["caseUrl"])
                    if linked is None:
                        linked = acquire(row["caseUrl"])
                        source_cache[row["caseUrl"]] = linked
                    parsed_detail = detail(linked, row["caseUrl"], language)
                    row["linkedSources"].append({"url": row["caseUrl"], **{k: v for k, v in parsed_detail.items() if k != "linkedUrls"}})
                    # Preserve source-listed original documents, with a strict five-document per detail bound.
                    for document_url in parsed_detail.get("linkedUrls", []):
                        try:
                            document = source_cache.get(document_url)
                            if document is None:
                                document = acquire(document_url)
                                source_cache[document_url] = document
                            row["linkedSources"].append({"url": document_url, **detail(document, document_url, language)})
                        except (OSError, ValueError) as e:
                            gap = {"caseId": case_id, "language": language, "url": document_url, "reason": "linked-original-unavailable", "detail": str(e)[:500]}
                            row["linkedSources"].append({"url": document_url, "status": "unavailable", "detail": gap["detail"]})
                            gaps.append(gap)
                except (OSError, ValueError) as e:
                    gap = {"caseId": case_id, "language": language, "url": row["caseUrl"], "reason": "linked-document-unavailable", "detail": str(e)[:500]}
                    row["linkedSources"].append({"url": row["caseUrl"], "status": "unavailable", "detail": gap["detail"]})
                    gaps.append(gap)
    records = [merged[k] for k in sorted(merged)]
    if not records:
        raise ValueError("Copyright Board collector produced no records")
    coverage = {"indexCaseIds": {k: v["listedCaseIds"] for k, v in index_evidence.items()},
                "caseRecords": len(records), "distinctPendingRows": sum(len(rows) for r in records for rows in r["editions"].values()),
                "archivedLinkedDocuments": sum(x["status"] == "archived" for r in records for editions in r["editions"].values() for row in editions for x in row["linkedSources"]),
                "linkedDocumentGaps": len(gaps), "gaps": gaps, "complete": True}
    return {"schemaVersion": 1, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "indexes": index_evidence,
            "scope": {"languages": ["en", "fr"], "indexes": list(INDEXES.values()), "maxCaseRowsPerIndex": MAX_CASE_ROWS_PER_INDEX, "linkedCasePages": f"index-linked case detail pages and up to {MAX_ORIGINALS_PER_DETAIL} linked originals per detail page", "completeAppliesTo": "both active index snapshots; linked documents may be unavailable"},
            "coverage": coverage, "records": records}


def verify_archive(output):
    raw = output.read_bytes(); packet = json.loads(raw); root = output.parent / "sources"; digest = sha256(raw).hexdigest()
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw:
        raise ValueError("Copyright Board manifest differs from archived inventory")
    receipts = {x["url"]: x for x in packet["sources"]}
    if len(receipts) != len(packet["sources"]): raise ValueError("Duplicate Copyright Board source receipt")
    gaps = {x["url"]: x["detail"] for x in packet["coverage"]["gaps"]}
    def replay(url):
        _, limit = policy(url); receipt = receipts.pop(url, None)
        if receipt is None:
            if url in gaps: raise OSError(gaps[url])
            raise ValueError(f"Missing Copyright Board source receipt: {url}")
        key, size = receipt["sha256"], receipt["bytes"]; path = root / "objects" / key[:2] / key
        if not re.fullmatch(r"[a-f0-9]{64}", key) or type(size) is not int or not 0 < size <= limit or path.is_symlink() or not path.is_file() or path.stat().st_size != size:
            raise ValueError(f"Invalid archived Copyright Board source: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != key: raise ValueError(f"Copyright Board source hash mismatch: {url}")
        return body
    expected = collect(None, replay); expected["observedAt"] = packet["observedAt"]
    if receipts or expected != {k: v for k, v in packet.items() if k != "sources"}:
        raise ValueError("Copyright Board manifest differs from source-byte parser replay")
    return {"collection": COLLECTION, "manifestSha256": digest, "coverage": packet["coverage"], "sourcesVerified": len(packet["sources"])}


def main():
    p = argparse.ArgumentParser(description=__doc__); g = p.add_mutually_exclusive_group(required=True)
    g.add_argument("--output", type=Path); g.add_argument("--verify-archive", type=Path); a = p.parse_args()
    try:
        result = verify_archive(a.verify_archive) if a.verify_archive else archive_inventory(a.output, None, collect, fetch)
        print(json.dumps(result if a.verify_archive else result["coverage"]))
    except (OSError, ValueError, KeyError, TypeError) as e: p.error(str(e))


if __name__ == "__main__": main()
