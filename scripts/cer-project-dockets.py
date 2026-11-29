#!/usr/bin/env python3
"""Archive CER's bilingual project indexes, a bounded docket sample, and participation information."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
from html import unescape
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import unquote, urljoin, urlsplit

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory

COLLECTION = "cer-project-dockets"
ORIGIN = "https://www.cer-rec.gc.ca"
INDEXES = {
    "en": f"{ORIGIN}/en/applications-hearings/view-applications-projects/",
    "fr": f"{ORIGIN}/fr/demandes-audiences/voir-demandes-projets/index.html",
}
PARTICIPATION = {
    "en": f"{ORIGIN}/en/applications-hearings/participate-hearing/participant-funding/",
    "fr": f"{ORIGIN}/fr/demandes-audiences/participer-audience/aide-financiere-participants/",
}
REGDOCS_RECENT = "https://apps.cer-rec.gc.ca/REGDOCS/Search/RecentDecisions/?p=4"
SOURCES = {**{f"index-{k}": v for k, v in INDEXES.items()},
           **{f"participation-{k}": v for k, v in PARTICIPATION.items()},
           "regdocs-recent": REGDOCS_RECENT}
MAX_HTML = 4 * 1024 * 1024
MAX_DETAIL_PAGES = 2


class SourceHTTPError(OSError):
    def __init__(self, url, status):
        super().__init__(f"HTTP {status} at {url}")
        self.status = status


def policy(url):
    if url in SOURCES.values(): return MAX_HTML
    p = urlsplit(url)
    lang_prefix = {"en": "/en/applications-hearings/view-applications-projects/",
                   "fr": "/fr/demandes-audiences/voir-demandes-projets/"}
    if p.scheme == "https" and p.netloc == "www.cer-rec.gc.ca" and not p.query and not p.fragment and any(p.path.startswith(prefix) for prefix in lang_prefix.values()):
        return MAX_HTML
    raise ValueError(f"Unexpected CER docket source URL: {url}")


def fetch(url):
    limit = policy(url)
    r = subprocess.run(["curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https", "--connect-timeout", "5", "--max-time", "20", "--max-filesize", str(limit), "--fail", "--write-out", "%{stderr}\\n%{http_code} %{content_type}", url], capture_output=True, timeout=23)
    lines = r.stderr.decode("utf8", "replace").strip().splitlines(); status, _, typ = (lines[-1] if lines else "").partition(" ")
    if r.returncode or status != "200":
        if status.isdigit(): raise SourceHTTPError(url, int(status))
        raise OSError(f"CER source unavailable: {url} (HTTP {status or 'no response'})")
    if typ.partition(";")[0].lower().strip() != "text/html" or not 0 < len(r.stdout) <= limit:
        raise OSError(f"CER source has unexpected content: {url}")
    return r.stdout


def norm(s): return " ".join(unescape(s or "").replace("\xa0", " ").split())


def parse_page(body, lang):
    if not 0 < len(body) <= MAX_HTML: raise ValueError("Empty or oversized CER HTML source")
    root = tree(body.decode("utf-8-sig")); html = root.find(lambda n: n.tag == "html")
    if html and html.attrs.get("lang") and html.attrs["lang"].split("-", 1)[0] != lang: raise ValueError("CER page language conflicts with configured edition")
    return root


def project_category(anchor):
    node = anchor
    while node:
        if node.tag == "details":
            h = node.find(lambda n: n.tag in ("h2", "h3", "h4"))
            if h and norm(h.text()): return norm(h.text())
        node = node.parent
    return None


def index_records(body, lang):
    root = parse_page(body, lang)
    heading = root.find(lambda n: n.tag == "h1" and n.attrs.get("id") == "wb-cont")
    if not heading or not re.search(r"(?i)(applications and projects|demandes et projets)", norm(heading.text())):
        raise ValueError(f"CER project index identity not found ({lang})")
    prefix = "/en/applications-hearings/view-applications-projects/" if lang == "en" else "/fr/demandes-audiences/voir-demandes-projets/"
    rows = []
    for a in root.findall(lambda n: n.tag == "a" and n.attrs.get("href")):
        href = a.attrs["href"]
        p = urlsplit(urljoin(ORIGIN + "/", href))
        if p.scheme != "https" or p.netloc != "www.cer-rec.gc.ca" or not p.path.startswith(prefix) or p.query or p.fragment:
            continue
        tail = p.path[len(prefix):].strip("/")
        if not tail or tail == "archive" or tail.startswith("images/") or a.parent.tag not in ("li", "div"):
            continue
        title = norm(a.text())
        if not title or title.lower().startswith(("français", "english")): continue
        rows.append({"language": lang, "title": title, "projectUrl": p.geturl(), "category": project_category(a),
                     "evidenceType": "direct-index-link", "sourceUrl": INDEXES[lang]})
    # Preserve first display order while removing duplicate references to the same URL.
    unique = []; seen = set()
    for row in rows:
        if row["projectUrl"] not in seen: seen.add(row["projectUrl"]); unique.append(row)
    if not unique: raise ValueError(f"CER project index has no linked projects ({lang})")
    return unique


def docket_refs(root):
    refs = []
    for a in root.findall(lambda n: n.tag == "a" and n.attrs.get("href")):
        href = a.attrs["href"]; p = urlsplit(urljoin("https://apps.cer-rec.gc.ca/", href))
        decoded = unquote(p.path)
        if p.scheme != "https" or p.netloc != "apps.cer-rec.gc.ca" or not decoded.upper().startswith("/REGDOCS/"):
            continue
        label = norm(a.text())
        path_ids = re.findall(r"(?i)/(?:View|Filing|Dépôt)/([A-Za-z0-9-]+)(?:/|$)", decoded)
        identifiers = list(dict.fromkeys(re.findall(r"\b(?:[A-Z]{1,3}-\d{3}-\d{4}|C\d{4,6}|[A-Z]{1,3}-\d{3,4}-[A-Z0-9-]+|\d{6,8})\b", label, re.I) + path_ids))
        refs.append({"label": label or None, "url": p.geturl(), "nativeIdentifiers": identifiers, "evidenceType": "direct-linked-reference"})
    unique = []; seen = set()
    for ref in refs:
        if ref["url"] not in seen: seen.add(ref["url"]); unique.append(ref)
    return unique


def detail_record(body, row):
    lang = row["language"]; root = parse_page(body, lang)
    h1 = root.find(lambda n: n.tag == "h1" and n.attrs.get("id") == "wb-cont")
    if not h1: raise ValueError("CER project detail has no publisher title")
    title = norm(h1.text())
    if not title: raise ValueError("CER project detail title is empty")
    text = norm(root.text())
    hearings = list(dict.fromkeys(re.findall(r"\b[A-Z]{1,3}-\d{3}-\d{4}\b", text)))
    original_hash = sha256(body).hexdigest()
    return {"recordType": "project-detail-original", "language": lang, "title": title,
            "projectUrl": row["projectUrl"], "indexTitle": row["title"], "category": row.get("category"),
            "hearingReferences": hearings, "regdocsReferences": docket_refs(root),
            "original": {"status": "archived", "sha256": original_hash, "bytes": len(body)},
            "sourceUrl": row["projectUrl"], "sourceIndexUrl": INDEXES[lang],
            "evidenceNote": "REGDOCS links are published direct references; their targets are not claimed as archived originals."}


def participation_record(body, lang):
    root = parse_page(body, lang)
    h1 = root.find(lambda n: n.tag == "h1" and n.attrs.get("id") == "wb-cont")
    if not h1 or not re.search(r"(?i)(participant funding program|programme d'aide financière aux participants)", norm(h1.text())):
        raise ValueError(f"CER participant funding page identity not found ({lang})")
    tables = []
    for table in root.findall(lambda n: n.tag == "table"):
        trs = table.findall(lambda n: n.tag == "tr")
        rows = [[norm(c.text()) for c in tr.findall(lambda n: n.tag in ("th", "td"))] for tr in trs]
        if rows and any(re.search(r"(?i)(funding opportunity|possibilité d['’]aide financière)", c) for c in rows[0]):
            tables = rows; break
    opportunities = []
    if tables:
        headers = tables[0]
        for cells in tables[1:]:
            if len(cells) >= 2 and any(cells): opportunities.append({headers[i] if i < len(headers) else f"column{i+1}": cells[i] for i in range(len(cells))})
    return {"recordType": "participation-funding-source", "language": lang, "title": norm(h1.text()),
            "sourceUrl": PARTICIPATION[lang], "displayedOpportunities": opportunities,
            "evidenceNote": "Opportunity titles and dates are transcribed as displayed; no current/expired status is inferred."}


def choose_detail(rows):
    # Prefer an explicitly named hearing docket; otherwise use the first detail in publisher display order.
    return next((r for r in rows if re.search(r"\b[A-Z]{1,3}-\d{3}-\d{4}\b", r["title"])), rows[0])


def collect(_session, acquire):
    records = []; index_counts = {}; indexes = {}; details = {}; detail_gaps = []; participation = {}; optional_regdocs = {"url": REGDOCS_RECENT, "status": "not-attempted"}
    index_raw = {}
    for lang, url in INDEXES.items():
        raw = acquire(url); index_raw[lang] = raw
        rows = index_records(raw, lang); indexes[lang] = {"url": url, "linkedProjects": len(rows)}; index_counts[lang] = len(rows); records.extend(rows)
    for lang in ("en", "fr"):
        sample = choose_detail([r for r in records if r.get("evidenceType") == "direct-index-link" and r["language"] == lang])
        try:
            body = acquire(sample["projectUrl"]); detail = detail_record(body, sample); records.append(detail)
            details[lang] = {"status": "archived", "url": sample["projectUrl"], "hearingReferences": len(detail["hearingReferences"]), "regdocsReferences": len(detail["regdocsReferences"])}
        except (OSError, ValueError) as e:
            detail_gaps.append({"url": sample["projectUrl"], "status": getattr(e, "status", None), "detail": str(e)[:400]})
            details[lang] = {"status": "unavailable", "url": sample["projectUrl"]}
    pfp_ok = True
    for lang, url in PARTICIPATION.items():
        try:
            record = participation_record(acquire(url), lang); records.append(record)
            participation[lang] = {"url": url, "status": "archived", "displayedOpportunities": len(record["displayedOpportunities"])}
        except (OSError, ValueError) as e:
            pfp_ok = False
            participation[lang] = {"url": url, "status": "unavailable", "httpStatus": getattr(e, "status", None), "detail": str(e)[:400]}
    regdocs_links = [a.attrs["href"] for a in parse_page(index_raw["en"], "en").findall(lambda n: n.tag == "a" and n.attrs.get("href")) if "REGDOCS/Search/RecentDecisions" in a.attrs["href"]]
    if regdocs_links:
        try:
            raw = acquire(REGDOCS_RECENT); docroot = parse_page(raw, "en"); refs = docket_refs(docroot)
            optional_regdocs = {"url": REGDOCS_RECENT, "status": "archived", "linkedDocuments": len(refs), "evidenceType": "direct-index-linked-source"}
            records.append({"recordType": "regdocs-recent-decisions-index", "language": "en", "sourceUrl": REGDOCS_RECENT,
                            "documentReferences": refs, "original": {"status": "archived", "sha256": sha256(raw).hexdigest(), "bytes": len(raw)}})
        except (OSError, ValueError) as e:
            optional_regdocs = {"url": REGDOCS_RECENT, "status": "unavailable", "httpStatus": getattr(e, "status", None), "detail": str(e)[:400]}
    complete = len(index_counts) == 2 and all(n > 0 for n in index_counts.values()) and pfp_ok
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "indexes": indexes, "scope": {"languages": ["en", "fr"], "projectDetailSamplePerLanguage": 1,
            "completeAppliesTo": "bilingual CER project indexes and participant funding source snapshots; project originals are one linked sample per language",
            "REGDOCSOriginalTargets": "direct filing/item links are preserved as references, not represented as archived document bodies"},
            "coverage": {"indexProjects": index_counts, "indexesComplete": True, "projectDetailSamples": details,
                         "projectDetailGaps": detail_gaps, "participationSources": participation,
                         "regdocsRecentDecisions": optional_regdocs, "complete": complete}, "records": records}


def verify_archive(output):
    raw = output.read_bytes(); packet = json.loads(raw); root = output.parent / "sources"; digest = sha256(raw).hexdigest()
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw: raise ValueError("Manifest differs from archived inventory")
    receipts = {x["url"]: x for x in packet["sources"]}
    gaps = {x.get("url"): {"detail": x.get("detail", ""), "status": x.get("status")} for x in packet["coverage"]["projectDetailGaps"]}
    for value in packet["coverage"]["participationSources"].values():
        if value.get("status") == "unavailable": gaps[value["url"]] = {"detail": value.get("detail", ""), "status": value.get("httpStatus")}
    recent = packet["coverage"]["regdocsRecentDecisions"]
    if recent.get("status") == "unavailable": gaps[recent["url"]] = {"detail": recent.get("detail", ""), "status": recent.get("httpStatus")}
    def replay(url):
        limit = policy(url); rec = receipts.pop(url, None)
        if rec is None:
            if url in gaps:
                if gaps[url]["status"] is not None: raise SourceHTTPError(url, gaps[url]["status"])
                raise OSError(gaps[url]["detail"])
            raise ValueError(f"Missing source receipt: {url}")
        key, size = rec["sha256"], rec["bytes"]; path = root / "objects" / key[:2] / key
        if not re.fullmatch(r"[a-f0-9]{64}", key) or not 0 < size <= limit or path.is_symlink() or not path.is_file() or path.stat().st_size != size: raise ValueError(f"Invalid source object: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != key: raise ValueError(f"Source hash mismatch: {url}")
        return body
    expected = collect(None, replay); expected["observedAt"] = packet["observedAt"]
    if receipts or expected != {k: v for k, v in packet.items() if k != "sources"}: raise ValueError("Manifest differs from replayed publisher evidence")
    return {"collection": COLLECTION, "manifestSha256": digest, "coverage": packet["coverage"], "sourcesVerified": len(packet["sources"])}


def main():
    p = argparse.ArgumentParser(description=__doc__); g = p.add_mutually_exclusive_group(required=True); g.add_argument("--output", type=Path); g.add_argument("--verify-archive", type=Path); a = p.parse_args()
    try:
        result = verify_archive(a.verify_archive) if a.verify_archive else archive_inventory(a.output, None, collect, fetch)
        print(json.dumps(result if a.verify_archive else result["coverage"]))
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as e: p.error(str(e))


if __name__ == "__main__": main()
