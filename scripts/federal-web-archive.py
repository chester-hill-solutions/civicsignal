#!/usr/bin/env python3
"""Archive a bounded set of official Canadian federal web history and recovery controls."""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urljoin, urlsplit
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "federal-web-archive"
PORTAL = "https://webarchiveweb.bac-lac.canada.ca"
WAYBACK = "https://webarchiveweb.wayback.bac-lac.canada.ca"
GUIDE = "https://www.canada.ca/en/library-archives/services/government/web-social-media-preservation-program/search-web-archive.html"
CISTI = "http://cisti-icist.nrc-cnrc.gc.ca/"
BUDGET = "https://budget.canada.ca/"
CROPS = {
    "en": "https://agriculture.canada.ca/en/sector/crops/reports-statistics/canada-outlook-principal-field-crops-2026-08-20",
    "fr": "https://agriculture.canada.ca/fr/secteur/cultures/rapports-statistiques/canada-perspectives-principales-grandes-cultures-2026-08-20",
}
CROPS_PDF = ("https://agriculture.canada.ca/sites/default/files/documents/2026-08/"
             "Canada%20perspectives%20des%20principales%20grandes%20cultures_202608.pdf")
CONTROLS = {
    "cisti": ("20071116000948", CISTI, "en/fr", "Canada Institute for Scientific"),
    "cisti-en": ("20071116000530", CISTI + "main_e.html", "en", "Canada Institute for Scientific"),
    "cisti-fr": ("20071116000829", CISTI + "main_f.html", "fr", "information scientifique et technique"),
    "budget-en": ("20250106160149", BUDGET + "home-accueil-en.html", "en", "Federal Budget"),
    "budget-fr": ("20250106160233", BUDGET + "home-accueil-fr.html", "fr", "Budget fédéraux"),
    "crops-fr": ("20261121044131", CROPS["fr"], "fr", "2026-08-20"),
}
CALENDARS = {"cisti": CISTI, "budget-en": BUDGET + "home-accueil-en.html", "crops-en": CROPS["en"], "crops-fr": CROPS["fr"]}


def capture_url(timestamp, original):
    return f"{WAYBACK}/web/{timestamp}/{original}"


def calendar_url(original):
    return f"{WAYBACK}/*/{original}"


def cdx_url(original):
    return f"{WAYBACK}/web/timemap/cdx?url={original}"


def byte_limit(url):
    allowed = {PORTAL + "/", PORTAL + "/fr/", GUIDE}
    allowed.update(capture_url(stamp, original) for stamp, original, _, _ in CONTROLS.values())
    allowed.update(calendar_url(original) for original in CALENDARS.values())
    allowed.update(cdx_url(original) for original in CALENDARS.values())
    if url in allowed:
        return 2_000_000
    if url == CROPS_PDF:
        return 4_000_000
    raise ValueError(f"Unexpected federal web archive source: {url}")


class ExactURL(HTTPRedirectHandler):
    def redirect_request(self, *_args):
        return None


def fetch(url):
    limit = byte_limit(url)
    request = Request(url, headers={"User-Agent": UA})
    try:
        with build_opener(ExactURL()).open(request, timeout=35) as response:
            raw = response.read(limit + 1)
            size = response.headers.get("Content-Length")
            if response.status != 200 or (size and int(size) != len(raw)):
                raise ValueError(f"Invalid federal web archive response: {url}")
    except HTTPError as error:
        with error:
            if url != calendar_url(CROPS["en"]) or error.code != 404:
                raise
            raw = error.read(limit + 1)
    if not 0 < len(raw) <= limit:
        raise ValueError(f"Federal web archive response is empty or exceeds the limit: {url}")
    return raw


def checked_capture(raw, stamp, original, lang, title_prefix):
    decoded = raw.decode("utf-8-sig", errors="replace")
    if f'wbinfo.url = "{original}";' not in decoded or f'wbinfo.timestamp = "{stamp}";' not in decoded:
        raise ValueError(f"Archive capture does not identify the requested original and timestamp: {original}")
    page = tree(decoded)
    title = page.find(lambda node: node.tag == "title")
    if title is None or title_prefix.casefold() not in title.text().casefold():
        raise ValueError(f"Archive capture title differs from the federal page: {original}")
    captured = datetime.strptime(stamp, "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc)
    return {"title": title.text(), "captureAt": captured.isoformat(), "archiveTimestamp": stamp,
            "originalUrl": original, "archiveUrl": capture_url(stamp, original), "language": lang}, page


def read_cdx(raw, origin):
    rows = set()
    aliases = {urlsplit(origin).hostname, "www." + urlsplit(origin).hostname}
    for line in raw.decode("utf-8").splitlines():
        fields = line.split(maxsplit=6)
        if len(fields) < 6 or not re.fullmatch(r"\d{14}", fields[1]):
            raise ValueError(f"Invalid public archive capture-index row: {origin}")
        stamp, observed, media, status = fields[1:5]
        url = urlsplit(observed)
        if url.scheme not in {"http", "https"} or url.hostname not in aliases or url.path != urlsplit(origin).path:
            raise ValueError(f"Archive capture index includes an unexpected original identity: {observed}")
        rows.add((stamp, observed, media, status))
    if not rows:
        raise ValueError(f"An advertised archive capture index is empty: {origin}")
    return [list(row) for row in sorted(rows)]


def read_calendar(get, origin):
    url = calendar_url(origin)
    page = tree(get(url).decode("utf-8-sig"))
    title = page.find(lambda node: node.tag == "title")
    if title is not None and title.text() == "Rate limit reached":
        raise ValueError(f"LAC archive rate limit reached: {url}")
    text = page.text()
    if "This page has not been preserved here." in text:
        return {"originalUrl": origin, "calendarUrl": url, "routeStatus": "no capture at checked URL"}
    found = page.find(lambda node: node.tag == "a" and node.attrs.get("href") == cdx_url(origin))
    if found is None:
        raise ValueError(f"Public archive calendar has no linked capture index: {origin}")
    rows = read_cdx(get(found.attrs["href"]), origin)
    return {"originalUrl": origin, "calendarUrl": url, "cdxUrl": found.attrs["href"], "routeStatus": "captures listed",
            "captureIndexRows": rows}


def crop_original(get, crop):
    stamp, original, _, _ = CONTROLS["crops-fr"]
    archive_path = f"/web/{stamp}/{CROPS_PDF}"
    if not crop.find(lambda node: node.tag == "a" and node.attrs.get("href") == archive_path):
        raise ValueError(f"Recovered crop outlook does not link the original PDF: {original}")
    raw = get(CROPS_PDF)
    if not raw.startswith(b"%PDF-") or not raw.rstrip().endswith(b"%%EOF"):
        raise ValueError("Recovered crop outlook link no longer returns a PDF")
    result = subprocess.run(["pdftotext", "-f", "1", "-l", "1", "-enc", "UTF-8", "-", "-"],
                            input=raw, capture_output=True, check=True, timeout=20)
    cover = " ".join(result.stdout.decode("utf-8").lower().split())
    if "perspectives des principales grandes cultures" not in cover or "20 août 2026" not in cover:
        raise ValueError("Recovered crop outlook PDF has an unexpected edition identity")
    return {"language": "fr", "publicationDate": "2026-08-20", "originalPdfUrl": CROPS_PDF,
            "discoveredFromCapture": capture_url(stamp, original)}


def collect(_scope, get):
    introductions = {lang: tree(get(url).decode("utf-8-sig"))
                     for lang, url in (("en", PORTAL + "/"), ("fr", PORTAL + "/fr/"))}
    guide = tree(get(GUIDE).decode("utf-8-sig"))
    if "Exact URL search" not in guide.text():
        raise ValueError("LAC search guide lacks its exact-URL recovery instructions")
    published = introductions["en"].findall(lambda node: node.tag == "a" and node.attrs.get("href"))
    published_links = {urljoin(PORTAL, node.attrs["href"]) for node in published}
    for key in ("cisti", "budget-en"):
        stamp, original, _, _ = CONTROLS[key]
        if capture_url(stamp, original) not in published_links:
            raise ValueError(f"LAC portal no longer cites the pinned control: {key}")
    calendars = {key: read_calendar(get, original) for key, original in CALENDARS.items()}
    captures = {}
    pages = {}
    for key, (stamp, original, lang, expected) in CONTROLS.items():
        captures[key], pages[key] = checked_capture(get(capture_url(stamp, original)), stamp, original, lang, expected)
        if key in calendars and not any(stamp == row[0] and original == row[1] and row[3] == "200"
                                        for row in calendars[key].get("captureIndexRows", [])):
            raise ValueError(f"Pinned capture lacks its public index entry: {key}")
    for parent, keys in (("cisti", ("cisti-en", "cisti-fr")), ("budget-en", ("budget-fr",))):
        anchors = pages[parent].findall(lambda node: node.tag == "a" and node.attrs.get("href"))
        links = {urljoin(WAYBACK, node.attrs["href"]) for node in anchors}
        for key in keys:
            expected = capture_url(CONTROLS[parent][0], CONTROLS[key][1])
            if expected not in links:
                raise ValueError(f"Archive control did not cite the linked language edition: {key}")
    recovered = crop_original(get, pages["crops-fr"])
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "portal": PORTAL, "guide": GUIDE, "calendarRoutes": calendars, "captures": captures, "recoveredCropEdition": recovered,
            "coverage": {"complete": True, "scope": "Pinned federal web captures and exact-URL archive lookup controls",
                         "exactUrlLookups": len(calendars), "capturePagesVerified": len(captures),
                         "originalPdfsRecovered": 1}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    if args.output:
        result = archive_inventory(args.output, None, collect, fetch, retain_complete=True)
        print(json.dumps(result["coverage"], ensure_ascii=False))
    else:
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit), ensure_ascii=False))


if __name__ == "__main__":
    main()
