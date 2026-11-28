#!/usr/bin/env python3
"""Archive the Library of Parliament's bilingual HillNotes feeds and publisher catalogue."""

import argparse
from datetime import date, datetime, timezone
from email.utils import parsedate_to_datetime
from hashlib import sha256
from html import unescape
import json
from pathlib import Path
import re
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree

from lib.html_tree import cls, tree
from lib.parliament_intake import archive_inventory


COLLECTION = "library-hillnotes"
SCOPE = "publisher-catalogues-and-current-bilingual-rss-articles"
ORIGINS = {"en": "https://hillnotes.ca", "fr": "https://notesdelacolline.ca"}
FEEDS = {language: origin + "/feed/" for language, origin in ORIGINS.items()}
FEED_TITLES = {"en": "HillNotes", "fr": "Notes de la Colline"}
TRANSLATION_LABELS = {"en": "disponible en français", "fr": "available in english"}
ARTICLE_PATH = re.compile(r"/(\d{4})/(\d{2})/(\d{2})/[a-z0-9%][a-z0-9._%~-]*/", re.I)
CATALOGUE_PATH = "/wp-json/wp/v2/posts"
PAGE_SIZE = 100
MAX_PAGES = 12
MAX_FEED_ITEMS = 50
MAX_SOURCE_BYTES = 3 * 1024**2
MAX_MANIFEST_BYTES = 4 * 1024**2
WP_POST_ID = "{com-wordpress:feed-additions:1}post-id"
ATOM_LINK = "{http://www.w3.org/2005/Atom}link"


class SourceUnavailable(ValueError):
    """The publisher did not return a usable response to an anonymous request."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def catalogue_url(language, page):
    return (f"{ORIGINS[language]}{CATALOGUE_PATH}?per_page={PAGE_SIZE}&page={page}"
            "&_fields=id,date_gmt,modified_gmt,link,title")


def article_url(url, language):
    parts = urlsplit(url)
    match = ARTICLE_PATH.fullmatch(parts.path)
    if (f"{parts.scheme}://{parts.netloc}" != ORIGINS[language] or parts.query or parts.fragment or not match):
        raise ValueError(f"Unrecognized {language} HillNotes article URL: {url}")
    date(*(int(part) for part in match.groups()))
    return url


def source_kind(url):
    if url in FEEDS.values():
        return "application/rss+xml"
    parts = urlsplit(url)
    for language, origin in ORIGINS.items():
        if f"{parts.scheme}://{parts.netloc}" != origin:
            continue
        if parts.path == CATALOGUE_PATH:
            match = re.search(r"&page=([1-9]\d?)&", parts.query)
            if match and int(match[1]) <= MAX_PAGES and url == catalogue_url(language, int(match[1])):
                return "application/json"
        article_url(url, language)
        return "text/html"
    raise ValueError(f"Unexpected HillNotes source: {url}")


def fetch(url):
    media = source_kind(url)
    request = Request(url, headers={"Accept": media, "User-Agent": "CivicSignal HillNotes intake/1.0"})
    try:
        with build_opener(NoRedirect()).open(request, timeout=20) as response:
            body = response.read(MAX_SOURCE_BYTES + 1)
            if response.status != 200 or response.headers.get_content_type() != media or not 0 < len(body) <= MAX_SOURCE_BYTES:
                raise SourceUnavailable(f"Unexpected HillNotes response: {url}")
    except HTTPError as exc:
        if media == "application/json" and exc.code == 400 and exc.headers.get_content_type() == media:
            with exc:
                body = exc.read(MAX_SOURCE_BYTES + 1)
            if 0 < len(body) <= MAX_SOURCE_BYTES:
                return body
        raise SourceUnavailable(f"HillNotes returned HTTP {exc.code}: {url}") from exc
    except (URLError, OSError) as exc:
        raise SourceUnavailable(f"HillNotes did not respond: {url}") from exc
    return body


def timestamp(value, *, wordpress_gmt=False):
    time = datetime.fromisoformat(value) if wordpress_gmt else value
    if time.tzinfo is None:
        if not wordpress_gmt:
            raise ValueError("HillNotes timestamp has no timezone")
        time = time.replace(tzinfo=timezone.utc)
    return time.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def title_text(value):
    return " ".join(unescape(value).split())


def publisher_id(language, post_id):
    return f"{ORIGINS[language]}/?p={post_id}"


def feed_rows(body, language):
    if not 0 < len(body) <= MAX_SOURCE_BYTES:
        raise ValueError("Unbounded or unrecognized HillNotes feed XML")
    markup = body.decode("utf-8-sig")
    if re.search(r"<!\s*(?:DOCTYPE|ENTITY)\b", markup, re.I):
        raise ValueError("Unrecognized HillNotes feed XML declaration")
    root = ElementTree.fromstring(markup)
    channel = root.find("channel")
    if (root.tag != "rss" or root.get("version") != "2.0" or channel is None
            or channel.findtext("title") != FEED_TITLES[language]
            or channel.findtext("language", "").split("-", 1)[0].lower() != language
            or channel.findtext("link") != ORIGINS[language] + "/"
            or [node.get("href") for node in channel.findall(ATOM_LINK) if node.get("rel") == "self"] != [FEEDS[language]]):
        raise ValueError(f"Invalid {language} HillNotes feed identity")
    items = channel.findall("item")
    if not 0 < len(items) <= MAX_FEED_ITEMS:
        raise ValueError(f"Empty or oversized {language} HillNotes feed window")
    rows, ids, urls = [], set(), set()
    for item in items:
        value = item.findtext(WP_POST_ID, "")
        if not re.fullmatch(r"[1-9]\d{0,11}", value):
            raise ValueError(f"Missing {language} HillNotes publisher post ID")
        key = publisher_id(language, int(value))
        url = article_url(item.findtext("link", ""), language)
        title = title_text(item.findtext("title", ""))
        if not title or item.findtext("guid") != key or key in ids or url in urls:
            raise ValueError(f"Invalid or duplicate HillNotes feed item: {key}")
        rows.append({"publisherId": key, "postId": int(value), "language": language, "title": title, "url": url,
                     "publishedAt": timestamp(parsedate_to_datetime(item.findtext("pubDate", "")))})
        ids.add(key)
        urls.add(url)
    return rows


def catalogue_rows(body, language, page):
    data = json.loads(body)
    if (page > 1 and isinstance(data, dict) and data.get("code") == "rest_post_invalid_page_number"
            and data.get("data") == {"status": 400}):
        return []
    if not isinstance(data, list) or not 0 < len(data) <= PAGE_SIZE:
        raise ValueError(f"Unrecognized {language} HillNotes catalogue page {page}")
    rows = []
    for record in data:
        number = record["id"]
        title = title_text(record["title"]["rendered"])
        if type(number) is not int or number < 1 or not title:
            raise ValueError(f"Invalid {language} HillNotes catalogue identifier or title")
        rows.append({"publisherId": publisher_id(language, number), "postId": number, "language": language,
                     "title": title, "url": article_url(record["link"], language),
                     "publishedAt": timestamp(record["date_gmt"], wordpress_gmt=True),
                     "modifiedAt": timestamp(record["modified_gmt"], wordpress_gmt=True)})
    return rows


def catalogue(acquire, language):
    rows, ids, urls = [], set(), set()
    for page in range(1, MAX_PAGES + 1):
        try:
            original = acquire(catalogue_url(language, page))
        except SourceUnavailable:
            return rows, page - 1, "catalogue-unavailable"
        try:
            batch = catalogue_rows(original, language, page)
        except (KeyError, TypeError, ValueError):
            return rows, page - 1, "catalogue-identity-invalid"
        keys = {row["publisherId"] for row in batch}
        links = {row["url"] for row in batch}
        days = [row["publishedAt"] for row in batch]
        if (len(keys) != len(batch) or len(links) != len(batch) or keys & ids or links & urls
                or days != sorted(days, reverse=True) or (rows and days and rows[-1]["publishedAt"] < days[0])):
            return rows, page - 1, "catalogue-pagination-conflict"
        rows.extend(batch)
        ids.update(keys)
        urls.update(links)
        if len(batch) < PAGE_SIZE:
            return rows, page, None
    return rows, MAX_PAGES, "catalogue-page-limit"


def verify_article(body, row):
    language, url = row["language"], row["url"]
    markup = body.decode("utf-8-sig")
    root = tree(markup)
    html = root.find(lambda node: node.tag == "html")
    head = root.find(lambda node: node.tag == "head")
    article = root.find(lambda node: node.tag == "article" and node.attrs.get("id") == f"post-{row['postId']}")
    if (not markup.rstrip().lower().endswith("</html>") or not html or not head or not article
            or html.attrs.get("lang", "").split("-", 1)[0].lower() != language):
        raise ValueError(f"Missing HillNotes article or language identity: {url}")
    titles = [title_text(node.text()) for node in article.findall(lambda node: node.tag == "h1" and cls(node, "posttitle"))]
    canonical = [node.attrs.get("href") for node in head.findall(lambda node: node.tag == "link" and node.attrs.get("rel") == "canonical")]
    published = head.findall(lambda node: node.tag == "meta" and node.attrs.get("property") == "article:published_time")
    entry = article.find(lambda node: node.tag == "section" and cls(node, "entry"))
    if (titles != [row["title"]] or canonical != [url] or len(published) != 1 or not entry
            or timestamp(datetime.fromisoformat(published[0].attrs.get("content", ""))) != row["publishedAt"]
            or not entry.find(lambda node: node.tag == "p" and node.text())):
        raise ValueError(f"HillNotes canonical article metadata differs from its feed: {url}")

    other = "fr" if language == "en" else "en"
    alternate = [node.attrs.get("href", "") for node in head.findall(lambda node: node.tag == "link")
                 if node.attrs.get("rel") == "alternate" and node.attrs.get("hreflang", "").split("-", 1)[0].lower() == other]
    alternate += [node.attrs.get("href", "") for node in entry.findall(lambda node: node.tag == "a")
                  if node.text().casefold().rstrip(".") == TRANSLATION_LABELS[language]]
    if not alternate:
        return None, "translation-link-missing"
    try:
        links = {article_url(urljoin(url, target), other) for target in alternate}
    except ValueError:
        return None, "translation-link-invalid"
    if len(links) != 1:
        return None, "translation-link-conflict"
    return next(iter(links)), None


def collect(_unused, acquire):
    feeds = {language: feed_rows(acquire(url), language) for language, url in FEEDS.items()}
    records, history, gaps, coverage = [], [], [], {}
    for language, rows in feeds.items():
        discovered, pages, reason = catalogue(acquire, language)
        if reason:
            gaps.append({"language": language, "reason": reason})
        by_id = {row["publisherId"]: row for row in discovered}
        if not reason and any({**row, "modifiedAt": by_id.get(row["publisherId"], {}).get("modifiedAt")}
                              != by_id.get(row["publisherId"]) for row in rows):
            reason = "catalogue-feed-disagrees"
            gaps.append({"language": language, "reason": reason})
        history.extend(discovered)
        coverage[language] = {"feedItems": len(rows), "archived": 0, "catalogueItems": len(discovered),
                              "cataloguePages": pages, "catalogueComplete": reason is None,
                              "latestPublishedAt": max(row["publishedAt"] for row in rows)}
        for row in rows:
            key = {"language": language, "publisherId": row["publisherId"]}
            try:
                original = acquire(row["url"])
            except SourceUnavailable:
                records.append({**row, "status": "feed-only"})
                gaps.append({**key, "reason": "article-unavailable"})
                continue
            try:
                translation, reason = verify_article(original, row)
            except ValueError:
                records.append({**row, "status": "feed-only"})
                gaps.append({**key, "reason": "article-identity-invalid"})
                continue
            coverage[language]["archived"] += 1
            records.append({**row, "status": "verified", "translationUrl": translation})
            if reason:
                gaps.append({**key, "reason": reason})

    by_url = {row["url"]: row for row in records}
    pairs = []
    for row in records:
        target = row.get("translationUrl")
        if target is None:
            continue
        other = by_url.get(target)
        if other is not None and other.get("translationUrl") == row["url"]:
            if row["language"] == "en":
                pairs.append({"en": row["publisherId"], "fr": other["publisherId"]})
            continue
        reason = "translation-outside-feed-window" if other is None else "translation-link-not-reciprocal"
        gaps.append({"language": row["language"], "publisherId": row["publisherId"], "reason": reason})
    return {"schemaVersion": 1, "collection": COLLECTION, "scope": SCOPE,
            "observedAt": timestamp(datetime.now(timezone.utc)), "feedUrls": FEEDS,
            "records": records, "catalogueRecords": history, "translationPairs": pairs,
            "coverage": {**coverage, "bilingualPairs": len(pairs), "gaps": gaps}}


def verify_archive(path):
    if not path.is_file() or path.is_symlink() or not 0 < path.stat().st_size <= MAX_MANIFEST_BYTES:
        raise ValueError("Invalid HillNotes manifest")
    raw = path.read_bytes()
    packet = json.loads(raw)
    root = path.parent / "sources"
    inventory = root / "inventories" / COLLECTION / f"{sha256(raw).hexdigest()}.json"
    if inventory.read_bytes() != raw or datetime.fromisoformat(packet["observedAt"]).utcoffset() is None:
        raise ValueError("HillNotes manifest differs from its archived publication")
    sources = {row["url"]: row for row in packet["sources"]}
    if len(sources) != len(packet["sources"]):
        raise ValueError("Duplicate HillNotes archive source URL")

    def replay(url):
        source_kind(url)
        row = sources.pop(url, None)
        if row is None:
            raise SourceUnavailable(f"No HillNotes publisher response was archived: {url}")
        digest, size = row["sha256"], row["bytes"]
        if not re.fullmatch(r"[a-f0-9]{64}", digest) or type(size) is not int or not 0 < size <= MAX_SOURCE_BYTES:
            raise ValueError(f"Invalid HillNotes archive source reference: {url}")
        blob = root / "objects" / digest[:2] / digest
        if not blob.is_file() or blob.is_symlink() or blob.stat().st_size != size:
            raise ValueError(f"Missing or invalid HillNotes archive source: {url}")
        body = blob.read_bytes()
        if sha256(body).hexdigest() != digest:
            raise ValueError(f"HillNotes archive source hash differs: {url}")
        return body

    verified = collect(None, replay)
    verified["observedAt"] = packet["observedAt"]
    if sources or verified != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("HillNotes manifest does not reproduce from archived originals")
    return packet


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--output", type=Path, help="Acquire and archive the public publisher feeds and catalogue")
    modes.add_argument("--verify-archive", type=Path, help="Replay a local archive from the publisher originals")
    args = parser.parse_args()
    path = args.output or args.verify_archive
    try:
        packet = (archive_inventory(path, None, collect, fetch) if args.output else verify_archive(path))
    except (ElementTree.ParseError, OSError, ValueError, KeyError, TypeError) as exc:
        parser.error(str(exc))
    print(json.dumps({"collection": COLLECTION, "scope": packet["scope"], "coverage": packet["coverage"],
                      "manifestSha256": sha256(path.read_bytes()).hexdigest(), "sources": len(packet["sources"])},
                     ensure_ascii=False))


if __name__ == "__main__":
    main()
