#!/usr/bin/env python3
"""Archive Finance Canada's budget and fiscal update catalogues and newest bilingual editions."""

import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import cls, tree
from lib.parliament_intake import archive_inventory


COLLECTION = "finance-fiscal-releases"
ORIGIN = "https://www.budget.canada.ca"
LANGUAGES = ("en", "fr")
# These are the JSON catalogues selected by the publisher's /archives.js.
CATALOGUES = {"budget": ORIGIN + "/budget.json", "fiscal-update": ORIGIN + "/update-miseajour/fiscal.json"}
MAX_CATALOGUE_BYTES = 512 * 1024
MAX_HTML_BYTES = 2 * 1024**2
MAX_PDF_BYTES = 16 * 1024**2
MAX_RUN_BYTES = 128 * 1024**2
MAX_EDITION_FILES = 8


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def official_url(value, *, media):
    url = urljoin(ORIGIN + "/", value)
    parts = urlsplit(url)
    hosts = {"www.budget.canada.ca", "budget.canada.ca", "www.canada.ca"}
    extensions = {"text/html": ".html", "application/pdf": ".pdf", "application/json": ".json"}
    if (parts.scheme != "https" or parts.netloc not in hosts or parts.query or parts.fragment
            or not parts.path.lower().endswith(extensions[media])):
        raise ValueError(f"Unrecognized Finance Canada publication URL: {url}")
    return url


def source_policy(url):
    if url in CATALOGUES.values():
        return "application/json", MAX_CATALOGUE_BYTES
    if urlsplit(url).path.lower().endswith(".pdf"):
        official_url(url, media="application/pdf")
        return "application/pdf", MAX_PDF_BYTES
    official_url(url, media="text/html")
    return "text/html", MAX_HTML_BYTES


def fetch_url(url):
    media, limit = source_policy(url)
    request = Request(url, headers={"Accept": media, "User-Agent": "CivicSignal Finance Canada intake/1.0"})
    with build_opener(NoRedirect()).open(request, timeout=30) as response:
        if response.status != 200 or response.headers.get_content_type() != media:
            raise ValueError(f"Unexpected Finance Canada response: {url}")
        body = response.read(limit + 1)
    if not 0 < len(body) <= limit:
        raise ValueError(f"Finance Canada source is empty or exceeds its {limit}-byte bound: {url}")
    return body


def parse_catalogue(body, family):
    entries = json.loads(body)["data"]
    if not isinstance(entries, list) or not entries:
        raise ValueError(f"The Finance Canada {family} catalogue is empty or malformed")
    releases = {}
    for row in entries:
        raw_date = row["date"]
        if not re.fullmatch(r"[0-9]{4}/[0-9]{2}/[0-9]{2}", raw_date):
            raise ValueError(f"Invalid Finance Canada release date: {raw_date}")
        release_date = datetime.strptime(raw_date, "%Y/%m/%d").date().isoformat()
        if release_date in releases:
            raise ValueError(f"Duplicate Finance Canada {family} release date: {release_date}")
        language_records = {}
        for language in LANGUAGES:
            title = row["title"][language].strip()
            website = (row.get("website") or {}).get(language)
            assets = [{"title": file["title"].strip(), "url": official_url(file["path"], media="application/pdf")}
                      for file in row["publications"][language]]
            if not title or not assets or any(not asset["title"] for asset in assets):
                raise ValueError(f"Missing {language} Finance Canada release title or documents: {release_date}")
            language_records[language] = {"title": title,
                                          "website": official_url(website, media="text/html") if website else None,
                                          "assets": assets}
        releases[release_date] = {"key": f"{family}:{release_date}", "family": family, "releaseDate": release_date,
                                  "catalogueUrl": CATALOGUES[family], "editions": language_records}
    return releases


def edition_main(body, language):
    document = tree(body.decode("utf-8-sig"))
    html = document.find(lambda node: node.tag == "html")
    main = document.find(lambda node: node.tag == "main")
    if not main and html:
        main = document.find(lambda node: node.attrs.get("role") == "main")
    if not html or html.attrs.get("lang", "").split("-", 1)[0] != language or not main:
        raise ValueError(f"Missing {language} Finance Canada edition content")
    return main


def html_heading(main):
    heading = main.find(lambda node: node.tag == "h1")
    return heading.text() if heading else ""


def title_token(value):
    return "".join(character for character in value.casefold() if character.isalnum())


def asset_receipt(url, body):
    return {"url": url, "sha256": sha256(body).hexdigest(), "bytes": len(body)}


def current_edition(edition, language, fetch):
    website = edition["website"]
    if website:
        raw = fetch(website)
        main = edition_main(raw, language)
        titles = {title_token(edition["title"]), title_token(edition["title"].replace(" de ", " "))}
        if title_token(html_heading(main)) not in titles:
            raise ValueError(f"Finance Canada release website differs from its advertised {language} edition: {website}")
        anchors = main.findall(lambda item: item.tag == "a" and item.attrs.get("href"))
        listed = {urljoin(website, item.attrs["href"]) for item in anchors}
        if any(asset["url"] not in listed for asset in edition["assets"]):
            raise ValueError(f"Finance Canada release website does not corroborate its PDF listings: {website}")
        outline = [urljoin(website, item.attrs["href"]) for item in anchors if cls(item, "btn-view")]
        site = {"landingPage": asset_receipt(website, raw)}
        if outline:
            toc = urljoin(website, f"report-rapport/toc-tdm-{language}.html")
            if outline != [toc]:
                raise ValueError(f"Finance Canada release outlines differ from the {language} release path: {website}")
            body = fetch(toc)
            if title_token(html_heading(edition_main(body, language))) not in {"tableofcontents", "tabledesmatières"}:
                raise ValueError(f"Finance Canada release outline has no matching heading: {toc}")
            site["contentsPage"] = asset_receipt(toc, body)
        edition["html"] = site
    for asset in edition["assets"]:
        body = fetch(asset["url"])
        if not body.startswith(b"%PDF-") or not body.rstrip().endswith(b"%%EOF"):
            raise ValueError(f"Finance Canada asset is not a complete PDF: {asset['url']}")
        asset.update(asset_receipt(asset["url"], body))


def collect(_unused, fetch):
    remaining = MAX_RUN_BYTES
    retained = {}

    def bounded(url):
        nonlocal remaining
        if url not in retained:
            _, limit = source_policy(url)
            if remaining < limit:
                raise ValueError("Finance Canada release acquisition exhausted its byte budget")
            body = fetch(url)
            if not 0 < len(body) <= limit:
                raise ValueError(f"Finance Canada source is empty or exceeds its {limit}-byte bound: {url}")
            retained[url] = body
            remaining -= len(body)
        return retained[url]

    coverage, records = {}, []
    for family, url in CATALOGUES.items():
        releases = parse_catalogue(bounded(url), family)
        latest = max(releases)
        edition = releases[latest]["editions"]
        for language, record in edition.items():
            if len(record["assets"]) > MAX_EDITION_FILES:
                raise ValueError(f"Too many Finance Canada assets for one latest language edition: {family} {language}")
            current_edition(record, language, bounded)
        coverage[family] = {"listedReleases": len(releases), "earliestReleaseDate": min(releases), "latestReleaseDate": latest,
                            "releasesWithBilingualWebsites": sum(all(side["website"] for side in row["editions"].values())
                                                                 for row in releases.values()),
                            "latestVerifiedPdfs": {language: len(record["assets"]) for language, record in edition.items()},
                            "latestVerifiedHtml": {language: len(record.get("html", {})) for language, record in edition.items()}}
        records.extend(releases[day] for day in sorted(releases, reverse=True))
    return {"schemaVersion": 1, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "coverage": {"complete": True, "families": coverage, "policy": "latest-bilingual-assets-historical-catalogue"},
            "records": records}


def verify_archive(output):
    raw = output.read_bytes()
    packet = json.loads(raw)
    root = output.parent / "sources"
    digest = sha256(raw).hexdigest()
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw:
        raise ValueError("Finance Canada manifest differs from the archived inventory")
    if datetime.fromisoformat(packet["observedAt"]).utcoffset() is None:
        raise ValueError("Finance Canada observation must include a timezone")
    sources = {row["url"]: row for row in packet["sources"]}
    if len(sources) != len(packet["sources"]):
        raise ValueError("Duplicate Finance Canada source URL")

    def replay(url):
        row = sources.pop(url, None)
        _, limit = source_policy(url)
        if not row or not re.fullmatch(r"[a-f0-9]{64}", row["sha256"]):
            raise ValueError(f"Missing Finance Canada source receipt: {url}")
        key, count = row["sha256"], row["bytes"]
        path = root / "objects" / key[:2] / key
        if type(count) is not int or not 0 < count <= limit or path.stat().st_size != count:
            raise ValueError(f"Invalid retained Finance Canada source size: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != key:
            raise ValueError(f"Invalid retained Finance Canada source hash: {url}")
        return body

    expected = collect(None, replay)
    expected["observedAt"] = packet["observedAt"]
    if sources or expected != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("Finance Canada manifest differs from a replay of archived publisher evidence")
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
        print(f"Archived latest bilingual assets and {len(packet['records'])} Finance Canada release records")
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
