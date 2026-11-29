#!/usr/bin/env python3
"""Archive CICS recent conference decisions and releases in both official languages."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urljoin, urlsplit
from xml.etree import ElementTree

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "intergovernmental-conferences"
BASE = "https://scics.ca"
INDEXES = {"en": f"{BASE}/en/newsroom/", "fr": f"{BASE}/fr/salle-de-presse/"}
PATH = re.compile(r"/(en|fr)/(conference|product-produit)/[a-z0-9][a-z0-9-]*/")
SITEMAP_PATH = re.compile(r"/(en|fr)/(?:sitemap_index|conference-sitemap([0-9]+)?)\.xml")
SITEMAP_NS = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
MAX_HTML = 2 * 1024 * 1024
DETAIL_LIMIT = 6
PRODUCT_LIMIT = 4


def source_path(url):
    parts = urlsplit(url)
    if parts.scheme == "https" and parts.netloc == "scics.ca" and not parts.query and not parts.fragment:
        return PATH.fullmatch(parts.path)
    return None


def byte_limit(url):
    if url not in INDEXES.values() and not source_path(url) and not sitemap_path(url):
        raise ValueError(f"Unexpected CICS source URL: {url}")
    return MAX_HTML


def sitemap_path(url):
    parts = urlsplit(url)
    if parts.scheme == "https" and parts.netloc == "scics.ca" and not parts.query and not parts.fragment:
        return SITEMAP_PATH.fullmatch(parts.path)
    return None


def fetch(url):
    limit = byte_limit(url)
    sitemap = bool(sitemap_path(url))
    accept = "application/xml, text/xml" if sitemap else "text/html"
    result = subprocess.run(
        ("curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https",
         "--connect-timeout", "6", "--max-time", "24", "--max-filesize", str(limit), "--fail",
         "--header", f"Accept: {accept}", "--write-out", "%{stderr}\\n%{http_code} %{content_type}", url),
        capture_output=True, timeout=26,
    )
    lines = result.stderr.decode("utf-8", "replace").strip().splitlines()
    status, _, media = (lines[-1] if lines else "").partition(" ")
    media_type = media.partition(";")[0].lower()
    if result.returncode or status != "200" or not 0 < len(result.stdout) <= limit:
        raise OSError(f"CICS source unavailable: {url} (HTTP {status or 'no response'}, {media_type or 'no content type'})")
    if not sitemap and media_type != "text/html":
        raise ValueError(f"CICS newsroom or publication did not return HTML: {url} ({media_type or 'no content type'})")
    if sitemap and not re.match(rb"\s*(?:<\?xml\b|<(?:\w+:)?(?:sitemapindex|urlset)\b)", result.stdout):
        raise ValueError(f"CICS sitemap did not return XML: {url} ({media_type or 'no content type'})")
    return result.stdout


def has_class(node, name):
    return name in node.attrs.get("class", "").split()


def page(body, lang):
    root = tree(body.decode("utf-8-sig"))
    html = root.find(lambda n: n.tag == "html")
    declared = html.attrs.get("lang", "").lower().split("-", 1)[0] if html else ""
    if declared not in ({"en", "enh"} if lang == "en" else {"fr"}):
        raise ValueError(f"CICS source did not identify the {lang} edition")
    return root


def text_of(root, name):
    node = root.find(lambda n: has_class(n, name))
    return node.text() if node else None


def links(root, url, lang, kind):
    entries = {}
    for a in root.findall(lambda n: n.tag == "a" and "href" in n.attrs):
        target = urljoin(url, a.attrs["href"])
        match = source_path(target)
        if match and match.groups() == (lang, kind) and a.text():
            entries[target] = a.text()
    return entries


def recent(body, url, lang):
    root = page(body, lang)
    heading = root.find(lambda n: n.tag == "h2" and
                        n.text().casefold() in ("recent conferences", "conférences récentes"))
    window = root.find(lambda n: n.attrs.get("id") == "postWrapper" or has_class(n, "recentConferences"))
    if heading and (window is None or not window.find(lambda n: has_class(n, "conferenceItem"))):
        window = heading.parent
    if window is None:
        title = root.find(lambda n: n.tag in ("h1", "title") and n.text())
        raise ValueError(f"Missing CICS recent conferences window ({lang}, page title: {title.text()[:140] if title else 'absent'})")
    rows = []
    for card in window.findall(lambda n: has_class(n, "conferenceItem")):
        candidates = links(card, url, lang, "conference")
        if len(candidates) != 1 or not text_of(card, "conferenceDates"):
            raise ValueError(f"Invalid CICS recent conference listing ({lang})")
        target, title = next(iter(candidates.items()))
        rows.append({"recordType": "listing", "language": lang, "title": title, "url": target,
                     "postedDates": text_of(card, "conferenceDates"), "location": text_of(card, "conferenceCity"),
                     "sourceUrl": url})
    if not rows or len({row["url"] for row in rows}) != len(rows):
        raise ValueError(f"CICS recent conferences window is empty or contains duplicate entries ({lang})")
    return rows


def sitemap_rows(body, element):
    document = body.lstrip()
    if re.search(rb"<!\s*(?:DOCTYPE|ENTITY)\b", document, re.I):
        raise ValueError("Unexpected CICS sitemap declaration")
    try:
        root = ElementTree.fromstring(document)
    except ElementTree.ParseError as error:
        raise ValueError("Malformed CICS publisher sitemap") from error
    return [(node.findtext("sm:loc", namespaces=SITEMAP_NS), node.findtext("sm:lastmod", namespaces=SITEMAP_NS))
            for node in root.findall(f"sm:{element}", SITEMAP_NS)]


def sitemap_recent(acquire, lang):
    index_url = f"{BASE}/{lang}/sitemap_index.xml"
    partitions = []
    for url, _ in sitemap_rows(acquire(index_url), "sitemap"):
        match = sitemap_path(url) if url else None
        if match and match[1] == lang and "/conference-sitemap" in url:
            partitions.append((int(match[2] or 1), url))
    if not partitions:
        raise ValueError(f"CICS sitemap index has no {lang} conference partition")
    _, partition = max(partitions)
    entries = {}
    for url, timestamp in sitemap_rows(acquire(partition), "url"):
        match = source_path(url) if url else None
        if not match or match.groups() != (lang, "conference") or not timestamp or url in entries:
            raise ValueError(f"Unexpected item in CICS conference sitemap: {partition}")
        modified = datetime.fromisoformat(timestamp)
        if modified.utcoffset() is None:
            raise ValueError(f"CICS sitemap modification has no timezone: {url}")
        entries[url] = (modified, timestamp)
    if not entries:
        raise ValueError(f"Empty CICS conference sitemap: {partition}")
    newest = sorted(entries, key=lambda url: (entries[url][0], url), reverse=True)[:DETAIL_LIMIT]
    return [{"recordType": "sitemap-entry", "language": lang, "url": url, "sourceUrl": partition,
             "sitemapLastModified": entries[url][1]} for url in newest]


def detail(body, row):
    lang = row["language"]
    root = page(body, lang)
    intro = root.find(lambda n: has_class(n, "conferenceIntro"))
    reference = text_of(intro, "confID") if intro else None
    if not reference or not re.fullmatch(r"[0-9]{3}-[0-9]{3}", reference):
        raise ValueError(f"Missing CICS publisher reference: {row['url']}")
    heading = intro.find(lambda n: n.tag == "h2")
    if not heading or not heading.text().removesuffix(reference).strip():
        raise ValueError(f"Missing CICS conference title: {row['url']}")
    target_language = "fr" if lang == "en" else "en"
    alternate = root.find(lambda n: n.tag == "link" and n.attrs.get("hreflang") == target_language)
    alternate_url = alternate.attrs.get("href") if alternate else None
    alternate_path = source_path(alternate_url) if alternate_url else None
    return {
        **row, "recordType": "conference", "conferenceReference": reference,
        "title": heading.text().removesuffix(reference).strip(),
        "postedDates": text_of(intro, "conferenceDates"), "location": text_of(intro, "conferenceCity"),
        "translationUrl": alternate_url if alternate_path and alternate_path.groups() == (target_language, "conference") else None,
        "products": links(intro, row["url"], lang, "product-produit"),
    }


def product(body, url, lang, reference, label):
    root = page(body, lang)
    canonical = root.find(lambda n: n.tag == "link" and n.attrs.get("rel") == "canonical")
    if not canonical or canonical.attrs.get("href") != url:
        raise ValueError(f"CICS product canonical URL differs from the conference link: {url}")
    content = root.find(lambda n: has_class(n, "col-md-9") and has_class(n, "col-lg-8") and
                        n.find(lambda child: child.tag == "p" and child.text()))
    if not content or not content.text():
        raise ValueError(f"Missing CICS product publication body: {url}")
    published_links = []
    for a in content.findall(lambda n: n.tag == "a" and "href" in n.attrs):
        target = urljoin(url, a.attrs["href"])
        target_parts = urlsplit(target)
        if target_parts.scheme == "https" and target_parts.hostname and a.text():
            published_links.append({"title": a.text(), "url": target})
    return {"recordType": "publication", "language": lang, "conferenceReference": reference,
            "title": label, "url": url, "publishedLinks": published_links}


def collect(_session, acquire):
    windows, discovery = {}, {}
    for lang, url in INDEXES.items():
        body = acquire(url)
        try:
            windows[lang] = recent(body, url, lang)
            discovery[lang] = "newsroom"
        except ValueError:
            windows[lang] = sitemap_recent(acquire, lang)
            discovery[lang] = "official-conference-sitemap"
    urls = {row["url"]: row for window in windows.values() for row in window}
    candidates = dict.fromkeys(row["url"] for window in windows.values() for row in window[:DETAIL_LIMIT])
    details = {url: detail(acquire(url), urls[url]) for url in candidates}
    paired = set()
    products = []
    for url, meeting in details.items():
        translated = details.get(meeting["translationUrl"])
        if translated and translated["translationUrl"] == url:
            if meeting["conferenceReference"] != translated["conferenceReference"]:
                raise ValueError("Reciprocal conference editions disagree on the official reference")
            paired.add(meeting["conferenceReference"])
        for path, label in list(meeting["products"].items())[:PRODUCT_LIMIT]:
            products.append(product(acquire(path), path, meeting["language"], meeting["conferenceReference"], label))
    if not paired:
        raise ValueError("No recent conferences could be matched by official translation and reference")
    return {
        "schemaVersion": 1, "collection": COLLECTION,
        "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "sourceIndexes": INDEXES,
        "records": [*urls.values(), *details.values(), *products],
        "coverage": {
            "recentListings": {lang: len(window) for lang, window in windows.items()},
            "discovery": discovery,
            "conferenceDetails": len(details), "pairedConferenceReferences": len(paired), "publicationOriginals": len(products),
            "detailsPerLanguageLimit": DETAIL_LIMIT, "productsPerConferenceEditionLimit": PRODUCT_LIMIT, "complete": True,
        },
    }


def verify_archive(output):
    return replay_inventory(output, COLLECTION, collect, byte_limit)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--output", type=Path)
    action.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        result = verify_archive(args.verify_archive) if args.verify_archive else archive_inventory(args.output, None, collect, fetch)["coverage"]
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as error:
        parser.error(str(error))
    print(json.dumps(result))


if __name__ == "__main__":
    main()
