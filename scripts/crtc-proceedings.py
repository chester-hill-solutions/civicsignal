#!/usr/bin/env python3
"""Archive a bounded bilingual window from the CRTC daily Atom feeds."""

import argparse
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urlsplit
from xml.etree import ElementTree

from lib.parliament_intake import archive_inventory


COLLECTION = "crtc-proceedings"
HOST = "crtc.gc.ca"
PUBLISHER_HOST = "www.crtc.gc.ca"
FEEDS = {"en": f"https://{HOST}/eng/rss/daily.xml", "fr": f"https://{HOST}/fra/rss/daily.xml"}
ATOM = "{http://www.w3.org/2005/Atom}"
MAX_FEED_BYTES = 512 * 1024
MAX_ENTRIES = 500
MAX_PUBLICATIONS_PER_FEED = 8
MAX_ORIGINAL_BYTES = 4 * 1024**2
MAX_AGE_DAYS = 30
ARCHIVE_PATH = re.compile(r"/(?P<year>[0-9]{4})/(?P<number>[0-9]{4}-[0-9]+)\.htm$")


class SourceUnavailable(ValueError):
    """CRTC did not serve an original publication anonymously."""


def timestamp(value):
    instant = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if instant.utcoffset() is None:
        raise ValueError("CRTC Atom timestamp is missing its timezone")
    return instant


def normalized(value):
    return " ".join(value.split())


def official_feed_url(url):
    if url not in FEEDS.values():
        raise ValueError(f"Unexpected CRTC Atom feed: {url}")
    return "application/atom+xml", MAX_FEED_BYTES


def publication_identity(url):
    p = urlsplit(url)
    match = ARCHIVE_PATH.search(p.path)
    if (p.scheme not in ("http", "https") or p.hostname not in (HOST, PUBLISHER_HOST)
            or p.username or p.password or p.query or p.fragment or not match):
        raise ValueError(f"Unrecognized CRTC archive publication URL: {url}")
    return match["year"], match["number"]


def source_policy(url):
    if url in FEEDS.values():
        return "application/atom+xml", MAX_FEED_BYTES
    if publication_identity(url):
        return "text/html", MAX_ORIGINAL_BYTES
    raise ValueError(f"Unexpected CRTC source URL: {url}")


def fetch(url):
    media, limit = source_policy(url)
    try:
        response = subprocess.run([
            "curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https",
            "--connect-timeout", "5", "--max-time", "18", "--max-filesize", str(limit),
            "--fail", "--write-out", "%{stderr}\\n%{http_code} %{content_type}", url,
        ], capture_output=True, timeout=20)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise SourceUnavailable(f"Could not acquire CRTC source {url}: {error}") from error
    details = response.stderr.decode("utf-8", errors="replace").strip().splitlines()
    status, _, actual = (details[-1] if details else "").partition(" ")
    allowed_media = {media, "text/xml"} if media == "application/atom+xml" else {media, "application/xhtml+xml"}
    if response.returncode or status != "200" or actual.partition(";")[0].strip().lower() not in allowed_media:
        raise SourceUnavailable(f"CRTC source unavailable anonymously: {url} (HTTP {status or 'no response'})")
    if not 0 < len(response.stdout) <= limit:
        raise SourceUnavailable(f"CRTC source is empty or exceeds byte bound: {url}")
    return response.stdout


def feed_rows(body, language):
    if not 0 < len(body) <= MAX_FEED_BYTES:
        raise ValueError(f"Empty or oversized CRTC {language} feed")
    text = body.decode("utf-8-sig")
    if re.search(r"<!\s*(?:DOCTYPE|ENTITY)\b", text, re.I):
        raise ValueError("CRTC Atom feed contains a forbidden declaration")
    root = ElementTree.fromstring(text)
    expected_title = {"en": "CRTC News of the day", "fr": "CRTC Nouvelles du jour"}[language]
    self_links = [link.get("href") for link in root.findall(f"{ATOM}link") if link.get("rel") == "self"]
    if (root.tag != f"{ATOM}feed" or root.findtext(f"{ATOM}title") != expected_title
            or len(self_links) != 1 or self_links[0] != FEEDS[language]):
        raise ValueError(f"Invalid CRTC {language} Atom feed identity")
    updated = root.findtext(f"{ATOM}updated", "")
    timestamp(updated)
    entries = root.findall(f"{ATOM}entry")
    if not entries or len(entries) > MAX_ENTRIES:
        raise ValueError(f"Empty or oversized CRTC {language} feed entry window")
    parsed = []
    for entry in entries:
        title = normalized(entry.findtext(f"{ATOM}title", ""))
        publisher_id = normalized(entry.findtext(f"{ATOM}id", ""))
        date = normalized(entry.findtext(f"{ATOM}updated", ""))
        timestamp(date)
        links = [link.get("href", "") for link in entry.findall(f"{ATOM}link") if link.get("rel", "alternate") == "alternate"]
        summary_node = entry.find(f"{ATOM}summary")
        summary = normalized(" ".join(summary_node.itertext())) if summary_node is not None else ""
        if not title or not publisher_id or len(links) > 1:
            raise ValueError(f"Incomplete CRTC {language} Atom entry identity")
        href = links[0] if links else None
        candidate = publisher_id if ARCHIVE_PATH.search(urlsplit(publisher_id).path) else href
        number = None
        if candidate and ARCHIVE_PATH.search(urlsplit(candidate).path):
            year, number = publication_identity(candidate)
            if date[:4] != year:
                raise ValueError(f"CRTC feed publication year conflicts with updated timestamp: {candidate}")
            parts = urlsplit(candidate)
            candidate = f"https://{PUBLISHER_HOST}{parts.path}"
            href = candidate
        parsed.append({"title": title, "publisherId": publisher_id, "sourceUrl": href,
                       "updatedAt": date, "summaryAsPublished": summary, "publicationNumber": number})
    return parsed, updated


def classify(row, language):
    folded = row["title"].casefold()
    if row["publicationNumber"]:
        return "publication"
    if ("anticipated releases" in folded or "publications prévues" in folded
            or row["sourceUrl"] and urlsplit(row["sourceUrl"]).path.endswith(("/decisions.htm", "/decisions.htm"))):
        return "anticipated"
    if "news of the day" in folded or "nouvelles du jour" in folded:
        return "daily-status"
    return "other"


def record_key(row, kind, updated):
    if row["publicationNumber"]:
        return "publication-" + row["publicationNumber"]
    if kind == "anticipated":
        return "anticipated-" + updated[:10]
    if kind == "daily-status":
        return "daily-status-" + updated[:10]
    return "feed-entry-" + sha256(row["publisherId"].encode()).hexdigest()[:20]


def collect(_unused, acquire):
    feeds, merged, gaps = {}, {}, []
    observed_feed_times = []
    for language, url in FEEDS.items():
        rows, updated = feed_rows(acquire(url), language)
        feeds[language] = {"url": url, "updatedAt": updated, "entryCount": len(rows)}
        observed_feed_times.append(timestamp(updated))
        cutoff = timestamp(updated) - timedelta(days=MAX_AGE_DAYS)
        recent_publications = 0
        for row in rows:
            kind = classify(row, language)
            entry_date = timestamp(row["updatedAt"])
            if kind == "publication":
                if entry_date < cutoff or recent_publications >= MAX_PUBLICATIONS_PER_FEED:
                    continue
                recent_publications += 1
            elif kind == "anticipated":
                if entry_date < cutoff:
                    continue
            elif kind == "daily-status":
                if entry_date < cutoff:
                    continue
            else:
                continue
            key = record_key(row, kind, row["updatedAt"])
            group = merged.setdefault(key, {"key": key, "kind": kind, "publicationNumber": row["publicationNumber"], "editions": {}})
            if language in group["editions"]:
                raise ValueError(f"Duplicate {language} CRTC edition identity: {key}")
            edition = {**row, "language": language, "originalStatus": "metadata-only"}
            if kind == "publication":
                try:
                    original = acquire(row["sourceUrl"])
                    if not original.rstrip().lower().endswith((b"</html>", b"</body>")):
                        raise ValueError("CRTC original is incomplete or not static HTML")
                    edition.update(originalStatus="archived", originalSha256=sha256(original).hexdigest(),
                                   originalBytes=len(original))
                except (SourceUnavailable, ValueError) as error:
                    edition["originalStatus"] = "unavailable" if isinstance(error, SourceUnavailable) else "invalid"
                    edition["originalGap"] = str(error)[:800]
                    gaps.append({"key": key, "language": language, "url": row["sourceUrl"],
                                 "reason": "original-" + edition["originalStatus"], "detail": edition["originalGap"]})
            group["editions"][language] = edition
    records = [merged[key] for key in sorted(merged)]
    expected_languages = set(FEEDS)
    for record in records:
        if record["kind"] == "publication" and set(record["editions"]) != expected_languages:
            gaps.append({"key": record["key"], "reason": "bilingual-feed-edition-unlisted",
                         "listedLanguages": sorted(record["editions"])})
    return {"schemaVersion": 1, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "feeds": feeds, "scope": {"maxAgeDays": MAX_AGE_DAYS,
                "maxPublicationEntriesPerLanguage": MAX_PUBLICATIONS_PER_FEED,
                "languages": sorted(FEEDS), "publicationOriginals": "opportunistic"}, "records": records,
            "coverage": {"feedEntries": {language: row["entryCount"] for language, row in feeds.items()},
                "recentPublications": sum(r["kind"] == "publication" for r in records),
                "anticipatedNotices": sum(r["kind"] == "anticipated" for r in records),
                "bilingualPublications": sum(r["kind"] == "publication" and set(r["editions"]) == expected_languages for r in records),
                "archivedPublicationEditions": sum(e["originalStatus"] == "archived" for r in records for e in r["editions"].values() if r["kind"] == "publication"),
                "gaps": gaps, "originalsComplete": not gaps, "complete": bool(records)}}


def verify_archive(output):
    raw = output.read_bytes()
    packet = json.loads(raw)
    root = output.parent / "sources"
    digest = sha256(raw).hexdigest()
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw:
        raise ValueError("CRTC manifest differs from its archived inventory")
    if timestamp(packet["observedAt"]).utcoffset() is None:
        raise ValueError("CRTC manifest observedAt timestamp lacks timezone")
    receipts = {row["url"]: row for row in packet["sources"]}
    if len(receipts) != len(packet["sources"]):
        raise ValueError("Duplicate CRTC source receipt")
    failures = {gap["url"]: gap["detail"] for gap in packet["coverage"]["gaps"] if gap.get("url")}

    def replay(url):
        _, limit = source_policy(url)
        source = receipts.pop(url, None)
        if source is None:
            if url in failures:
                raise SourceUnavailable(failures[url])
            raise ValueError(f"Missing CRTC source receipt: {url}")
        key, size = source["sha256"], source["bytes"]
        path = root / "objects" / key[:2] / key
        if (not re.fullmatch(r"[a-f0-9]{64}", key) or type(size) is not int or not 0 < size <= limit
                or path.is_symlink() or not path.is_file() or path.stat().st_size != size):
            raise ValueError(f"Invalid retained CRTC source: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != key:
            raise ValueError(f"CRTC source hash mismatch: {url}")
        return body

    reproduced = collect(None, replay)
    reproduced["observedAt"] = packet["observedAt"]
    if receipts or reproduced != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("CRTC manifest does not reproduce from archived publisher bytes")
    return packet


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--output", type=Path)
    modes.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        packet = verify_archive(args.verify_archive) if args.verify_archive else archive_inventory(args.output, None, collect, fetch)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))
    path = args.verify_archive or args.output
    print(json.dumps({"collection": COLLECTION, "coverage": packet["coverage"],
        "manifestSha256": sha256(path.read_bytes()).hexdigest(), "sources": len(packet["sources"])}, ensure_ascii=False))


if __name__ == "__main__":
    main()
