#!/usr/bin/env python3
"""Archive Finance Canada's bilingual draft-legislation indexes and linked originals."""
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

COLLECTION = "finance-draft-legislation"
INDEXES = {
    "en": "https://www.canada.ca/en/department-finance/corporate/laws-regulations/draft-legislation.html",
    "fr": "https://www.canada.ca/fr/ministere-finances/organisation/lois-reglements/avant-projets-loi.html",
}
CATALOGUES = {"en": "https://www.canada.ca/content/dam/fin/drleg-apl/draft-legislation-en.json",
              "fr": "https://www.canada.ca/content/dam/fin/drleg-apl/draft-legislation-fr.json"}
METADATA_HOSTS = {"www.canada.ca", "www.fin.canada.ca", "fin.canada.ca", "www.fin.gc.ca", "fin.gc.ca", "budget.canada.ca", "www.budget.gc.ca",
                  "webarchiveweb.wayback.bac-lac.canada.ca"}
FETCH_HOSTS = {"www.canada.ca", "www.fin.canada.ca", "fin.canada.ca", "www.fin.gc.ca", "fin.gc.ca", "budget.canada.ca", "www.budget.gc.ca"}
MAX_HTML = 2 * 1024 * 1024
MAX_PDF = 16 * 1024 * 1024
MAX_RUN = 128 * 1024 * 1024
MAX_RECORDS = 12
MAX_LINKS_PER_RECORD = 12


def document_type(title, default):
    label = title.casefold()
    if "ways and means" in label or "voies et moyens" in label:
        return "ways-and-means-motion"
    if "explanatory note" in label or "notes explicatives" in label:
        return "explanatory-notes"
    if "legislative proposal" in label or "propositions législatives" in label:
        return "draft-legislation"
    return default


def checked_url(url):
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.netloc not in FETCH_HOSTS or parts.query or parts.fragment or not parts.path:
        raise ValueError(f"Unrecognized Finance Canada draft legislation URL: {url}")
    ext = Path(parts.path).suffix.lower()
    if ext not in {".html", ".htm", ".pdf", ".json"}:
        raise ValueError(f"Unrecognized Finance Canada draft legislation document: {url}")
    if ext == ".json":
        return "application/json", MAX_HTML
    if ext == ".pdf":
        return "application/pdf", MAX_PDF
    return "text/html", MAX_HTML


def fetch_url(url):
    media, limit = checked_url(url)
    try:
        result = subprocess.run(["curl", "--disable", "--silent", "--show-error", "--retry", "2", "--retry-delay", "1",
                                 "--retry-all-errors", "--max-time", "60",
                                 "--max-filesize", str(limit), "-H", f"Accept: {media}",
                                 "-w", "\nCS_META:%{http_code}|%{content_type}", url],
                                capture_output=True, check=False)
    except OSError as error:
        raise ValueError("curl is required to retrieve Finance Canada originals") from error
    try:
        body, meta = result.stdout.rsplit(b"\nCS_META:", 1)
        status_text, content_type = meta.decode().split("|", 1)
        status = int(status_text)
    except (ValueError, TypeError) as error:
        raise ValueError(f"Finance Canada source request returned no HTTP status: {url}: {result.stderr.decode(errors='replace').strip()}") from error
    if result.returncode or status != 200:
        raise ValueError(f"Finance Canada source request failed: {url}: HTTP {status}; {result.stderr.decode(errors='replace').strip()}")
    if content_type.split(";", 1)[0].strip().lower() != media:
        raise ValueError(f"Finance Canada source returned unexpected MIME type {content_type}: {url}")
    if not 0 < len(body) <= limit:
        raise ValueError(f"Finance Canada source is empty or exceeds its byte bound: {url}")
    return body


def parse_index(body, language, index_url):
    try:
        data = json.loads(body)
    except (ValueError, UnicodeDecodeError) as error:
        raise ValueError(f"Malformed Finance Canada {language} catalogue") from error
    if not isinstance(data, list) or not data:
        raise ValueError(f"Empty Finance Canada {language} catalogue")
    records = []
    seen = set()
    for row in data:
        if not isinstance(row, dict) or not row.get("title") or not row.get("year") or type(row.get("display_order")) is not int:
            raise ValueError("Malformed Finance Canada catalogue row")
        raw_url = row.get("url") or None
        order = row["display_order"]
        if order in seen:
            raise ValueError(f"Duplicate Finance Canada {language} display order: {order}")
        seen.add(order)
        if raw_url:
            parts = urlsplit(raw_url)
            if not raw_url.startswith("#") and (parts.scheme != "https" or parts.netloc not in METADATA_HOSTS):
                raise ValueError(f"Unrecognized Finance Canada publisher metadata link: {raw_url}")
        records.append({"key": f"{language}:{order}", "language": language, "title": row["title"],
                        "titleHtml": row.get("title_html") or row["title"],
                        "order": row.get("display_order"), "publicationDate": row.get("publication_date") or row["year"],
                        "year": row["year"],
                        "status": "archived" if row.get("archived") else "current",
                        "recordType": document_type(row["title"], "draft-legislation"),
                        "indexUrl": index_url, "landingUrl": raw_url,
                        "landingStatus": "unavailable" if not raw_url else "metadata-only-unretrievable-link" if raw_url.startswith("#") else "listed",
                        "newsReleaseUrl": row.get("news_release_url") or None})
    records.sort(key=lambda item: int(item["order"]), reverse=True)
    return records


def assert_original(body, url, media):
    if media == "application/pdf" and (not body.startswith(b"%PDF-") or not body.rstrip().endswith(b"%%EOF")):
        raise ValueError(f"Finance Canada document is not a complete PDF: {url}")


def linked_documents(body, landing, record_title):
    main = tree(body.decode("utf-8-sig")).find(lambda node: node.tag == "main" or node.attrs.get("role") == "main")
    if not main:
        raise ValueError(f"Finance Canada draft landing page has no main content: {landing}")
    links = {}
    for anchor in main.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
        url = urljoin(landing, anchor.attrs["href"])
        if url == landing or url in links:
            continue
        try:
            media, _ = checked_url(url)
        except ValueError:
            continue
        label = anchor.text().strip() or record_title
        if label.casefold().startswith(("previous", "next", "table of contents", "précédent", "suivant", "table des matières")):
            continue
        kind = document_type(label, "original-document")
        download_link = "gc-dwnld-lnk" in anchor.attrs.get("class", "").split()
        if media != "application/pdf" and not (download_link or kind != "original-document"):
            continue
        links[url] = {"title": label, "url": url, "mediaType": media, "sourceType": kind}
    return links


def collect(_unused, fetch):
    retained, remaining = {}, MAX_RUN
    def bounded(url):
        nonlocal remaining
        if url not in retained:
            _, bound = checked_url(url)
            if remaining <= 0:
                raise ValueError("Finance Canada source byte budget exhausted")
            body = fetch(url)
            if not 0 < len(body) <= min(bound, remaining):
                raise ValueError(f"Finance Canada source exceeds bound: {url}")
            retained[url] = body
            remaining -= len(body)
        return retained[url]
    records, details = [], {}
    for language, index in INDEXES.items():
        bounded(index)
        parsed = parse_index(bounded(CATALOGUES[language]), language, index)
        linked_count = 0
        selected = parsed[:MAX_RECORDS]
        for record in parsed:
            record["originalsSelected"] = record in selected
            if record not in selected and record["landingUrl"]:
                record["landingStatus"] = "metadata-only"
        for record in selected:
            landing = record["landingUrl"]
            if not landing:
                record["landingStatus"] = "unavailable"
                record["links"] = []
                continue
            try:
                media, _ = checked_url(landing)
            except ValueError:
                record["landingStatus"] = "metadata-only-unretrievable-link"
                record["links"] = []
                continue
            page = bounded(landing)
            record["landingStatus"] = "archived"
            assert_original(page, landing, media)
            links = linked_documents(page, landing, record["title"]) if media == "text/html" else {}
            news_url = record.get("newsReleaseUrl")
            if news_url:
                try:
                    news_media, _ = checked_url(news_url)
                    links[news_url] = {"title": "Associated news release", "url": news_url,
                                       "mediaType": news_media, "sourceType": "news-release"}
                except ValueError:
                    record["newsReleaseStatus"] = "metadata-only-unretrievable-link"
            if len(links) > MAX_LINKS_PER_RECORD:
                raise ValueError(f"Too many linked documents for a Finance Canada record: {landing}")
            record["landing"] = {"url": landing, "sha256": sha256(page).hexdigest(), "bytes": len(page)}
            record["links"] = list(links.values())
            for link in record["links"]:
                body = bounded(link["url"])
                assert_original(body, link["url"], link["mediaType"])
                link.update(sha256=sha256(body).hexdigest(), bytes=len(body))
                linked_count += 1
        for record in parsed:
            record["originalsArchived"] = record.get("landingStatus") == "archived"
        records.extend(parsed)
        details[language] = {"indexUrl": index, "catalogueUrl": CATALOGUES[language], "catalogueRecords": len(parsed),
                             "originalsSelected": len(selected),
                             "originalsArchived": sum(record["originalsArchived"] for record in selected),
                             "selectionOrderCutoff": selected[-1]["order"],
                             "latestPublicationLabel": selected[0]["publicationDate"], "linkedDocuments": linked_count}
    return {"schemaVersion": 1, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "coverage": {"complete": True, "policy": "all-catalogue-rows-plus-retrievable-originals-for-first-12-ordered-rows-per-current-language-index",
                         "indexes": details, "limitations": ["Linked originals are bounded to the first 12 ordered rows per language; historical and malformed publisher links remain metadata-only.",
                         "English and French rows are retained independently; no cross-language identity is inferred."]}, "records": records}


def verify_archive(output):
    raw = output.read_bytes(); packet = json.loads(raw); root = output.parent / "sources"
    digest = sha256(raw).hexdigest()
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw:
        raise ValueError("Finance Canada manifest differs from archived inventory")
    if datetime.fromisoformat(packet["observedAt"].replace("Z", "+00:00")).utcoffset() is None:
        raise ValueError("Finance Canada observation must include timezone")
    sources = {row["url"]: row for row in packet["sources"]}
    def replay(url):
        row = sources.pop(url, None); _, bound = checked_url(url)
        if not row or not re.fullmatch(r"[a-f0-9]{64}", row["sha256"]): raise ValueError(f"Missing source receipt: {url}")
        path = root / "objects" / row["sha256"][:2] / row["sha256"]
        body = path.read_bytes()
        if type(row["bytes"]) is not int or not 0 < row["bytes"] <= bound or len(body) != row["bytes"] or sha256(body).hexdigest() != row["sha256"]:
            raise ValueError(f"Invalid retained source: {url}")
        return body
    expected = collect(None, replay); expected["observedAt"] = packet["observedAt"]
    if sources or expected != {k: v for k, v in packet.items() if k != "sources"}:
        raise ValueError("Finance Canada manifest differs from archived publisher evidence")
    return {"collection": COLLECTION, "manifestSha256": digest, "coverage": packet["coverage"],
            "sourcesVerified": len(packet["sources"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    op = parser.add_mutually_exclusive_group(required=True); op.add_argument("--output", type=Path); op.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        if args.verify_archive: print(json.dumps(verify_archive(args.verify_archive)))
        else:
            packet = archive_inventory(args.output, None, collect, fetch_url)
            print(f"Archived {len(packet['records'])} Finance Canada draft legislation records")
    except (OSError, ValueError, KeyError, TypeError) as error: parser.error(str(error))

if __name__ == "__main__": main()
