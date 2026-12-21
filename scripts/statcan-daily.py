#!/usr/bin/env python3
"""Archive Statistics Canada's bilingual Daily feeds and a bounded set of recent articles."""

import argparse
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urlsplit
from xml.etree import ElementTree

from lib.html_tree import tree
from lib.http_retry import retry_http
from lib.parliament_intake import archive_inventory


COLLECTION = "statcan-daily"
HOST = "www150.statcan.gc.ca"
FEED_HOST = "www.statcan.gc.ca"
LANGUAGES = {"en": "eng", "fr": "fra"}
FEED_TITLES = {"en": "Statistics Canada, The Daily", "fr": "Statistique Canada, Le Quotidien"}
ARTICLE_TITLE_PREFIXES = {"en": "The Daily — ", "fr": "Le Quotidien — "}
FEEDS = {language: f"https://{HOST}/n1/rss/dai-quo/0-{code}.atom" for language, code in LANGUAGES.items()}
ATOM = "{http://www.w3.org/2005/Atom}"
ARTICLE_PATH = re.compile(r"(?P<prefix>/n1)?/daily-quotidien/(?P<day>[0-9]{6})/dq(?P=day)(?P<suffix>[a-z]{1,3})-(?P<code>eng|fra)\.htm")
MAX_FEED_BYTES = 2 * 1024**2
MAX_ARTICLE_BYTES = 2 * 1024**2
MAX_FEED_ENTRIES = 1_000
ARTICLE_WINDOW_DAYS = 7
MAX_ARTICLE_GROUPS = 12


class ArchiveIntegrityError(RuntimeError):
    """A retained source differs from its archive receipt."""


def article_identity(url):
    parts = urlsplit(url)
    match = ARTICLE_PATH.fullmatch(parts.path)
    if parts.scheme != "https" or parts.query or parts.fragment or not match:
        raise ValueError(f"Unrecognized Statistics Canada release URL: {url}")
    expected_host = HOST if match["prefix"] else FEED_HOST
    if parts.netloc != expected_host or url != f"https://{expected_host}{parts.path}":
        raise ValueError(f"Unrecognized Statistics Canada release origin: {url}")
    stamp = match["day"]
    release_date = date(2000 + int(stamp[:2]), int(stamp[2:4]), int(stamp[4:])).isoformat()
    canonical = f"https://{HOST}/n1/daily-quotidien/{stamp}/dq{stamp}{match['suffix']}-{match['code']}.htm"
    return f"dq{stamp}{match['suffix']}", release_date, match["code"], canonical


def source_policy(url):
    if url in FEEDS.values():
        return "application/atom+xml", MAX_FEED_BYTES
    if article_identity(url)[3] != url:
        raise ValueError(f"Statistics Canada acquisition requires a canonical article URL: {url}")
    return "text/html", MAX_ARTICLE_BYTES


def fetch_url(url):
    try:
        return retry_http(url, lambda: fetch_once(url), attempts=2,
                          retryable=(TimeoutError, ConnectionError, subprocess.TimeoutExpired))
    except (OSError, ValueError) as error:
        raise OSError(f"Could not acquire Statistics Canada source {url}: {error}") from error


def fetch_once(url):
    media, limit = source_policy(url)
    response = subprocess.run(["curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https",
                               "--connect-timeout", "5", "--max-time", "12", "--max-filesize", str(limit),
                               "--fail", "--write-out", "%{stderr}\n%{http_code} %{content_type}", url],
                              capture_output=True, timeout=15)
    details = response.stderr.decode("utf-8", errors="replace").strip().splitlines()
    status, _, content_type = (details[-1] if details else "").partition(" ")
    if re.fullmatch(r"[1-5][0-9]{2}", status) and status != "200":
        raise OSError(f"Publisher returned HTTP {status}")
    if response.returncode:
        detail = " ".join(details[:-1]) or f"curl exited {response.returncode}"
        if response.returncode == 28:
            raise TimeoutError(detail)
        if response.returncode in (7, 35, 56):
            raise ConnectionError(detail)
        raise OSError(detail)
    if status != "200" or content_type.partition(";")[0].strip().lower() != media or not 0 < len(response.stdout) <= limit:
        raise OSError(f"Expected a nonempty HTTP 200 {media} response of at most {limit} bytes")
    return response.stdout


def timestamp(value):
    instant = datetime.fromisoformat(value)
    if instant.utcoffset() is None:
        raise ValueError("Statistics Canada feed time is missing a timezone")
    return value


def normalized_text(value):
    return " ".join(value.split())


def feed_rows(raw, language):
    markup = raw.decode("utf-8-sig")
    if not 0 < len(raw) <= MAX_FEED_BYTES or re.search(r"<!\s*(?:DOCTYPE|ENTITY)\b", markup, re.I):
        raise ValueError(f"Unrecognized {language} Statistics Canada Atom XML")
    root = ElementTree.fromstring(markup)
    code = LANGUAGES[language]
    allowed_self = {FEEDS[language], f"https://{HOST}/n1/{language}/rss/dai-quo/0-{code}.atom"}
    self_links = [link.get("href") for link in root.findall(f"{ATOM}link") if link.get("rel") == "self"]
    if (root.tag != f"{ATOM}feed" or root.findtext(f"{ATOM}title") != FEED_TITLES[language]
            or root.findtext(f"{ATOM}id") != f"https://{FEED_HOST}/rss/dai-quo/0-{code}.atom"
            or len(self_links) != 1 or self_links[0] not in allowed_self):
        raise ValueError(f"Invalid {language} Statistics Canada feed identity")
    feed_updated = timestamp(root.findtext(f"{ATOM}updated", ""))
    entries = root.findall(f"{ATOM}entry")
    if not 0 < len(entries) <= MAX_FEED_ENTRIES:
        raise ValueError(f"Empty or oversized {language} Statistics Canada feed window")
    rows = {}
    for entry in entries:
        publisher_id = entry.findtext(f"{ATOM}id", "")
        targets = [link.get("href", "") for link in entry.findall(f"{ATOM}link") if link.get("rel", "alternate") == "alternate"]
        title_node = entry.find(f"{ATOM}title")
        title = normalized_text("".join(title_node.itertext())) if title_node is not None else ""
        if len(targets) != 1 or not title:
            raise ValueError("Statistics Canada feed item is missing its original title or release link")
        key, release_date, article_code, url = article_identity(targets[0])
        if key in rows or article_code != code or article_identity(publisher_id) != (key, release_date, code, url):
            raise ValueError(f"Duplicate or conflicting {language} Statistics Canada release identity: {publisher_id}")
        updated = timestamp(entry.findtext(f"{ATOM}updated", ""))
        record = {"publisherId": publisher_id, "feedUrl": targets[0], "sourceUrl": url, "language": language,
                  "title": title, "releaseDate": release_date, "feedUpdatedAt": updated}
        published = entry.findtext(f"{ATOM}published")
        if published is not None:
            record["feedPublishedAt"] = timestamp(published)
            if datetime.fromisoformat(published).date().isoformat() != release_date:
                raise ValueError(f"Statistics Canada published date conflicts with article identity: {publisher_id}")
        rows[key] = record
    return rows, feed_updated


def verify_article(raw, row):
    if not 0 < len(raw) <= MAX_ARTICLE_BYTES:
        raise ValueError("Statistics Canada article is empty or exceeds its byte bound")
    markup = raw.decode("utf-8-sig")
    root = tree(markup)
    html = root.find(lambda node: node.tag == "html")
    head = root.find(lambda node: node.tag == "head")
    main = root.find(lambda node: node.tag == "main")
    language = row["language"]
    if (not markup.rstrip().lower().endswith("</html>") or not all((html, head, main))
            or html.attrs.get("lang", "").split("-", 1)[0] != language):
        raise ValueError("Statistics Canada article body or language is invalid")
    canonical = [node.attrs.get("href") for node in head.findall(lambda n: n.tag == "link" and n.attrs.get("rel") == "canonical")]
    heading = main.find(lambda node: node.tag == "h1" and node.attrs.get("id") == "wb-cont")
    title = normalized_text(heading.text()) if heading else ""
    if canonical != [row["sourceUrl"]] or not title:
        raise ValueError("Statistics Canada article canonical URL or title is invalid")

    def meta(name):
        return [node.attrs.get("content") for node in head.findall(
            lambda node: node.tag == "meta" and node.attrs.get("name") == name)]

    if meta("dcterms.language") != [LANGUAGES[language]] or meta("dcterms.issued") != [row["releaseDate"]]:
        raise ValueError("Statistics Canada article issuance date or metadata language conflicts with the feed")
    if title != row["title"] and [normalized_text(value or "") for value in meta("dcterms.title")] != [
        ARTICLE_TITLE_PREFIXES[language] + title
    ]:
        raise ValueError("Statistics Canada article title differs from the feed without corroborating page metadata")
    modified = meta("dcterms.modified")
    evidence = {"status": "archived", "sha256": sha256(raw).hexdigest(), "bytes": len(raw),
                "issuedDate": row["releaseDate"], "title": title}
    if len(modified) == 1 and modified[0]:
        evidence["modifiedDate"] = date.fromisoformat(modified[0]).isoformat()
    return evidence


def collect(_unused, acquire):
    feeds = {language: feed_rows(acquire(url), language) for language, url in FEEDS.items()}
    rows_by_language = {language: rows for language, (rows, _) in feeds.items()}
    merged = {key: row["releaseDate"] for rows in rows_by_language.values() for key, row in rows.items()}
    latest = max(merged.values())
    first = (date.fromisoformat(latest) - timedelta(days=ARTICLE_WINDOW_DAYS - 1)).isoformat()
    ordered = sorted(merged, key=lambda key: (-date.fromisoformat(merged[key]).toordinal(), len(key), key))
    recent = [key for key in ordered if merged[key] >= first]
    selected = set(recent[:MAX_ARTICLE_GROUPS])
    records, gaps = [], []
    for key in ordered:
        editions = {}
        for language, rows in rows_by_language.items():
            if key not in rows:
                gaps.append({"key": key, "language": language, "reason": "feed-edition-unlisted"})
                continue
            row = rows[key]
            article = {"status": "metadata-only"}
            if key in selected:
                try:
                    article = verify_article(acquire(row["sourceUrl"]), row)
                except (OSError, ValueError) as error:
                    article = {"status": "unavailable" if isinstance(error, OSError) else "invalid"}
                    gaps.append({"key": key, "language": language, "url": row["sourceUrl"],
                                 "reason": f"article-{article['status']}", "detail": str(error)[-1200:]})
            editions[language] = {**row, "article": article}
        records.append({"key": key, "releaseDate": merged[key], "editions": editions})
    coverage = {"feedEntries": {language: len(rows) for language, rows in rows_by_language.items()},
                "feedBilingualReleases": sum(len(row["editions"]) == len(LANGUAGES) for row in records),
                "listedReleases": len(records), "oldestReleaseDate": min(merged.values()), "latestReleaseDate": latest,
                "articleWindow": {"fromDate": first, "throughDate": latest, "listedReleases": len(recent),
                                  "selectedReleases": len(selected), "releaseLimit": MAX_ARTICLE_GROUPS,
                                  "deferredByLimit": len(recent) - len(selected)},
                "archivedBilingualArticles": sum(len(row["editions"]) == len(LANGUAGES) and all(
                    item["article"]["status"] == "archived" for item in row["editions"].values()) for row in records),
                "archivedArticleEditions": sum(item["article"]["status"] == "archived" for row in records
                                               for item in row["editions"].values()),
                "articleTitleDifferences": sum(item["article"].get("title", item["title"]) != item["title"]
                                               for row in records for item in row["editions"].values()),
                "gaps": gaps, "complete": not gaps}
    return {"schemaVersion": 1, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "feeds": {language: {"url": FEEDS[language], "updatedAt": updated} for language, (_, updated) in feeds.items()},
            "coverage": coverage, "records": records}


def verify_archive(output):
    raw = output.read_bytes()
    digest = sha256(raw).hexdigest()
    packet = json.loads(raw)
    root = output.parent / "sources"
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw:
        raise ValueError("Statistics Canada manifest differs from the retained inventory")
    timestamp(packet["observedAt"])
    receipts = {row["url"]: row for row in packet["sources"]}
    if len(receipts) != len(packet["sources"]):
        raise ValueError("Duplicate Statistics Canada source URL")
    errors = {gap["url"]: gap["detail"] for gap in packet["coverage"]["gaps"] if gap["reason"] == "article-unavailable"}

    def replay(url):
        _, ceiling = source_policy(url)
        row = receipts.pop(url, None)
        if row is None and url in errors:
            raise OSError(errors[url])
        if row is None or not re.fullmatch(r"[a-f0-9]{64}", row["sha256"]):
            raise ArchiveIntegrityError(f"Missing Statistics Canada source receipt: {url}")
        key, size = row["sha256"], row["bytes"]
        path = root / "objects" / key[:2] / key
        try:
            if type(size) is not int or not 0 < size <= ceiling or path.stat().st_size != size:
                raise ArchiveIntegrityError(f"Statistics Canada source size differs from its receipt: {url}")
            body = path.read_bytes()
        except OSError as error:
            raise ArchiveIntegrityError(f"Could not read retained Statistics Canada source: {url}") from error
        if sha256(body).hexdigest() != key:
            raise ArchiveIntegrityError(f"Statistics Canada source hash differs from its receipt: {url}")
        return body

    expected = collect(None, replay)
    expected["observedAt"] = packet["observedAt"]
    if receipts or expected != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("Statistics Canada manifest differs from replayed publisher evidence")
    return {"collection": COLLECTION, "manifestSha256": digest, "observedAt": packet["observedAt"],
            "coverage": packet["coverage"], "sourcesVerified": len(packet["sources"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    operation = parser.add_mutually_exclusive_group(required=True)
    operation.add_argument("--output", type=Path)
    operation.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        if args.verify_archive:
            print(json.dumps(verify_archive(args.verify_archive)))
            return
        packet = archive_inventory(args.output, None, collect, fetch_url)
        print(json.dumps(packet["coverage"]))
    except (OSError, ValueError, KeyError, TypeError, ArchiveIntegrityError, ElementTree.ParseError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
