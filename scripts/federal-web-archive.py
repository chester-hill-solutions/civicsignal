#!/usr/bin/env python3
"""Archive a bounded set of official Canadian federal web history and recovery controls."""

import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urljoin, urlsplit
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.http_retry import retry_http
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
RATE_LIMIT_MARKER = b"<title>Rate limit reached</title>"
# A replay reads the acquisition clock from the manifest so timestamps stay
# identical; every other byte still comes from the retained source objects.
_OBSERVED_AT = None


class RateLimited(ValueError):
    """LAC answered the exact-URL lookup with its rate-limit notice."""

    def __init__(self, url, body, status=200):
        self.url, self.body, self.status = url, body, status
        super().__init__(f"LAC archive rate limit reached: {url}")


def now():
    return _OBSERVED_AT or datetime.now(timezone.utc).isoformat()


def reject_rate_limit(raw, url, status=200):
    if RATE_LIMIT_MARKER in raw[:4000]:
        raise RateLimited(url, raw, status)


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


def fetch_bounded(url):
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
            raw = error.read(limit + 1)
        if error.code in (429, 503) and RATE_LIMIT_MARKER in raw[:4000]:
            raise RateLimited(url, raw, error.code) from error
        if url != calendar_url(CROPS["en"]) or error.code != 404:
            raise
    if not 0 < len(raw) <= limit:
        raise ValueError(f"Federal web archive response is empty or exceeds the limit: {url}")
    return raw


def fetch(url):
    return retry_http(url, lambda: fetch_bounded(url))


def checked_capture(raw, stamp, original, lang, title_prefix):
    reject_rate_limit(raw, capture_url(stamp, original))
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
    reject_rate_limit(raw, cdx_url(origin))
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
    raw = get(url)
    reject_rate_limit(raw, url)
    page = tree(raw.decode("utf-8-sig"))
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


def throttle_receipt(url, error, observed, **extra):
    return {**extra, "status": "throttled", "checkedAt": observed, "throttledUrl": error.url,
            "responseStatus": error.status, "responseSha256": sha256(error.body).hexdigest(),
            "responseBytes": len(error.body)}


def lookup_calendar(get, original, observed):
    try:
        result = read_calendar(get, original)
    except RateLimited as error:
        return throttle_receipt(error.url, error, observed, originalUrl=original,
                                calendarUrl=calendar_url(original), routeStatus="throttled")
    return {**result, "checkedAt": observed}


def lookup_capture(get, key, observed):
    stamp, original, lang, expected = CONTROLS[key]
    url = capture_url(stamp, original)
    try:
        capture, page = checked_capture(get(url), stamp, original, lang, expected)
    except RateLimited as error:
        return throttle_receipt(error.url, error, observed, originalUrl=original,
                                archiveUrl=url, language=lang), None
    return {**capture, "checkedAt": observed}, page


def collect(_scope, get):
    observed = now()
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
    calendars = {key: lookup_calendar(get, original, observed) for key, original in CALENDARS.items()}
    captures = {}
    pages = {}
    for key in CONTROLS:
        stamp, original, lang, _ = CONTROLS[key]
        captures[key], pages[key] = lookup_capture(get, key, observed)
        rows = calendars[key].get("captureIndexRows") if key in calendars else None
        if rows is not None and not any(stamp == row[0] and original == row[1] and row[3] == "200" for row in rows):
            raise ValueError(f"Pinned capture lacks its public index entry: {key}")
    for parent, keys in (("cisti", ("cisti-en", "cisti-fr")), ("budget-en", ("budget-fr",))):
        if pages.get(parent) is None:
            continue
        anchors = pages[parent].findall(lambda node: node.tag == "a" and node.attrs.get("href"))
        links = {urljoin(WAYBACK, node.attrs["href"]) for node in anchors}
        for key in keys:
            expected = capture_url(CONTROLS[parent][0], CONTROLS[key][1])
            if expected not in links:
                raise ValueError(f"Archive control did not cite the linked language edition: {key}")
    if pages.get("crops-fr") is None:
        recovered = {"language": "fr", "publicationDate": "2026-08-20", "expectedPdfUrl": CROPS_PDF,
                     "status": "throttled", "checkedAt": observed,
                     "reason": "archived French crop capture was not served"}
    else:
        try:
            recovered = {**crop_original(get, pages["crops-fr"]), "status": "recovered", "checkedAt": observed}
        except RateLimited as error:
            recovered = throttle_receipt(error.url, error, observed, language="fr", publicationDate="2026-08-20",
                                         expectedPdfUrl=CROPS_PDF,
                                         reason="live crop outlook PDF was not served")
    throttled = [key for key, row in calendars.items() if row["routeStatus"] == "throttled"]
    verified = [key for key, row in captures.items() if "archiveTimestamp" in row]
    recovered_ok = recovered["status"] == "recovered"
    coverage = {
        "complete": not throttled and len(verified) == len(CONTROLS) and recovered_ok,
        "scope": "Pinned federal web captures and exact-URL archive lookup controls",
        "exactUrlLookups": len(calendars),
        "exactUrlLookupsServed": len(calendars) - len(throttled),
        "lookups": [{"key": key, "status": calendars[key]["routeStatus"],
                     "checkedAt": calendars[key]["checkedAt"]} for key in CALENDARS],
        "capturePagesVerified": len(verified),
        "capturePagesThrottled": [key for key in CONTROLS if key not in verified],
        "originalPdfsRecovered": int(recovered_ok),
    }
    if throttled:
        coverage["degradedReason"] = (
            f"LAC rate limited {len(throttled)} of {len(calendars)} exact-URL lookups at {observed}")
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": observed,
            "portal": PORTAL, "guide": GUIDE, "calendarRoutes": calendars, "captures": captures,
            "recoveredCropEdition": recovered, "coverage": coverage}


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
        global _OBSERVED_AT
        _OBSERVED_AT = json.loads(args.verify_archive.read_bytes()).get("observedAt")
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit), ensure_ascii=False))


if __name__ == "__main__":
    main()
