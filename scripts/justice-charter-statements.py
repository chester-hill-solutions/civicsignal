#!/usr/bin/env python3
"""Archive and verify Justice Canada's public Charter Statements by bill and session."""

import argparse
from datetime import date, datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import unicodedata
from urllib.error import URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.http_retry import retry_http
from lib.parliament_intake import archive_inventory


COLLECTION = "charter-statements"
ORIGIN = "https://www.justice.gc.ca"
PATHS = {"en": "/eng/csj-sjc/pl/charter-charte/", "fr": "/fra/sjc-csj/pl/charte-charter/"}
CATALOGUES = {language: ORIGIN + path + "index.html" for language, path in PATHS.items()}
MAX_HTML_BYTES = 2 * 1024**2
MAX_MANIFEST_BYTES = 4 * 1024**2
MAX_BILLS = 350
SESSION = re.compile(r"[1-9]\d{0,2}-[1-9]\d?")
SESSION_LABEL = {
    "en": re.compile(r"([1-9]\d{0,2})(?:st|nd|rd|th) Parliament, ([1-9]\d?)(?:st|nd|rd|th) Session", re.I),
    "fr": re.compile(r"([1-9]\d{0,2})(?:e|er|re) législature, ([1-9]\d?)(?:e|er|re) session", re.I),
}
BILL_LABEL = {
    "en": re.compile(r"^Bill\s+([CS])[-‐‑‒–—−]([1-9]\d*)\s*:\s*(.+)$", re.I),
    "fr": re.compile(r"^Projet de loi\s+([CS])[-‐‑‒–—−]([1-9]\d*)\s*:\s*(.+)$", re.I),
}
BILL_PATH = re.compile(r"([cs])-?([1-9]\d*)(?:_\d+|[a-z])?\.html", re.I)
CATALOGUE_HEADING = {"en": "charter statements", "fr": "énoncés concernant la charte"}
TABLE_HEADERS = {"en": ("Title", "Parliament/Session", "Potential effects identified"),
                 "fr": ("Titre", "Législature/Session", "Effets potentiels identifiés")}
EFFECTS = {"en": {"Yes": True, "No": False}, "fr": {"Oui": True, "Non": False}}
EXPLANATORY_NOTE = {"en": "explanatory note", "fr": "note explicative"}
TABLING = {
    "en": re.compile(r"Tabled in (the House of Commons|the Senate)(?:,| on)?\s+(.+)", re.I),
    "fr": re.compile(r"Déposé[e]? (à la Chambre des communes|(?:à la Déposé )?au Sénat)\s+le\s+(.+)", re.I),
}
TABLING_DATE = {
    "en": re.compile(r"(\w+) (\d{1,2}), (\d{4})", re.I),
    "fr": re.compile(r"(\d{1,2})(?:er)? (\w+),? (\d{4})", re.I),
}
MONTHS = {
    "en": "january february march april may june july august september october november december".split(),
    "fr": "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split(),
}


class SourceUnavailable(ValueError):
    """The official edition could not be retrieved with an anonymous request."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def publication_number(url, language):
    parts = urlsplit(url)
    path = PATHS[language]
    match = BILL_PATH.fullmatch(parts.path.removeprefix(path)) if parts.path.startswith(path) else None
    if (parts.scheme != "https" or parts.netloc != "www.justice.gc.ca"
            or parts.query or parts.fragment or not match):
        raise ValueError(f"Unrecognized {language} Charter Statement link: {url}")
    return f"{match[1].upper()}-{match[2]}"


def source_url(url):
    if url not in CATALOGUES.values():
        language = next((language for language, path in PATHS.items() if urlsplit(url).path.startswith(path)), None)
        if language is None:
            raise ValueError(f"Unexpected Charter Statement source URL: {url}")
        publication_number(url, language)


def fetch(url):
    return retry_http(url, lambda: fetch_once(url), retryable=(SourceUnavailable,))


def fetch_once(url):
    source_url(url)
    request = Request(url, headers={"Accept": "text/html", "User-Agent": "CivicSignal Charter Statements intake/1.0"})
    try:
        with build_opener(NoRedirect()).open(request, timeout=20) as response:
            body = response.read(MAX_HTML_BYTES + 1)
            if response.status != 200 or response.headers.get_content_type() != "text/html" or not 0 < len(body) <= MAX_HTML_BYTES:
                raise SourceUnavailable(f"Unexpected Charter Statement response: {url}")
    except (URLError, OSError) as exc:
        raise SourceUnavailable(f"The publisher did not return the Charter Statement: {url}") from exc
    return body


def document(body, language):
    if not 0 < len(body) <= MAX_HTML_BYTES:
        raise ValueError(f"Empty or oversized {language} Charter Statement HTML")
    markup = body.decode("utf-8-sig")
    root = tree(markup)
    html = root.find(lambda node: node.tag == "html")
    main = root.find(lambda node: node.tag == "main" and node.attrs.get("id") == "main-content")
    heading = main.find(lambda node: node.tag == "h1" and node.attrs.get("id") == "wb-cont") if main else None
    if (not markup.rstrip().lower().endswith("</html>") or not heading or not html
            or html.attrs.get("lang", "").split("-", 1)[0] != language):
        raise ValueError(f"Incomplete or wrong-language {language} Charter Statement HTML")
    return main, heading.text()


def bill_title(title, language):
    match = BILL_LABEL[language].fullmatch(title)
    if match is None:
        raise ValueError(f"Missing {language} Charter Statement bill identity: {title}")
    return f"{match[1].upper()}-{match[2]}", match[3]


def catalogue(body, session, language):
    main, title = document(body, language)
    table = main.find(lambda node: node.tag == "table" and node.attrs.get("id") == "dataset-filter")
    body = table.find(lambda node: node.tag == "tbody" and node.attrs.get("id") == "feedContent") if table else None
    if title.casefold() != CATALOGUE_HEADING[language] or not body:
        raise ValueError(f"Missing official {language} Charter Statements catalogue")
    header = tuple(node.text() for node in table.findall(lambda node: node.tag == "th"))
    if header != TABLE_HEADERS[language]:
        raise ValueError(f"Unexpected {language} Charter Statements catalogue columns")
    records = {}
    for row in body.children:
        if row.tag != "tr" or len(row.children) != 3 or any(cell.tag != "td" for cell in row.children):
            raise ValueError(f"Unrecognized {language} Charter Statements catalogue row")
        title_cell, session_cell, effects_cell = row.children
        row_session = SESSION_LABEL[language].fullmatch(session_cell.text())
        if row_session is None:
            raise ValueError(f"Unrecognized {language} Charter Statements session: {session_cell.text()}")
        if "-".join(row_session.groups()) != session:
            continue
        links = title_cell.findall(lambda node: node.tag == "a")
        bill, _ = bill_title(title_cell.text(), language)
        effects = effects_cell.text()
        if len(links) > 1 or effects not in EFFECTS[language] or bill in records:
            raise ValueError(f"Ambiguous {language} Charter Statements row for {session} {bill}")
        url, link_gap = None, "missing-publication-link"
        if links and links[0].attrs.get("href"):
            link = urljoin(CATALOGUES[language], links[0].attrs["href"])
            try:
                linked_bill = publication_number(link, language)
            except ValueError:
                link_gap = "unsupported-publication-link"
            else:
                if linked_bill == bill:
                    url, link_gap = link, None
                else:
                    link_gap = "publication-link-identity-disagrees"
        records[bill] = {"catalogueTitle": title_cell.text(), "url": url,
                         "potentialEffectsIdentified": EFFECTS[language][effects], "linkGap": link_gap}
    if not 0 < len(records) <= MAX_BILLS:
        raise ValueError(f"Missing or oversized {language} Charter Statements inventory for {session}")
    return records


def title_tokens(title):
    return re.findall(r"\w+", unicodedata.normalize("NFKC", title).casefold())


def tabling(main, language):
    evidence = set()
    for node in main.findall(lambda node: node.tag in ("p", "strong")):
        match = TABLING[language].fullmatch(node.text().rstrip("."))
        if not match:
            continue
        day_match = TABLING_DATE[language].fullmatch(match[2])
        if not day_match:
            raise ValueError(f"Unrecognized {language} tabling date: {match[2]}")
        month, day, year = day_match.groups() if language == "en" else (day_match[2], day_match[1], day_match[3])
        iso = date(int(year), MONTHS[language].index(month.casefold()) + 1, int(day)).isoformat()
        chamber = "senate" if match[1].casefold().endswith(("senate", "sénat")) else "house"
        evidence.add((chamber, iso))
    if len(evidence) > 1:
        raise ValueError(f"Conflicting {language} Charter Statement tabling events")
    if evidence:
        chamber, day = next(iter(evidence))
        return {"chamber": chamber, "date": day}
    return None


def edition(body, language, bill, entry):
    main, title = document(body, language)
    identity, description = bill_title(title, language)
    _, catalogue_description = bill_title(entry["catalogueTitle"], language)
    if identity != bill or title_tokens(description) != title_tokens(catalogue_description):
        raise ValueError(f"Wrong bill or catalogue title in {language} Charter Statement for {bill}")
    headings = {node.text().casefold() for node in main.findall(lambda node: node.tag == "h2")}
    if EXPLANATORY_NOTE[language] not in headings:
        raise ValueError(f"Missing explanatory note in {language} Charter Statement for {bill}")
    try:
        event = tabling(main, language)
    except ValueError:
        return {"title": title, "tabling": None, "tablingGap": "tabling-evidence-invalid"}
    return {"title": title, "tabling": event, "tablingGap": None if event else "tabling-date-unavailable"}


def collect(session, acquire):
    if SESSION.fullmatch(session) is None:
        raise ValueError("Use a parliamentary session such as 45-1")
    indexes = {language: catalogue(acquire(url), session, language) for language, url in CATALOGUES.items()}
    keys = indexes["en"].keys() | indexes["fr"].keys()
    verified_editions = {"en": 0, "fr": 0}
    records, gaps = [], []

    def gap(bill, language, reason):
        gaps.append({"billNumber": bill, "language": language, "reason": reason})

    for bill in sorted(keys, key=lambda number: (number[0], int(number[2:]))):
        editions = {}
        for language, index in indexes.items():
            entry = index.get(bill)
            if entry is None:
                gap(bill, language, "not-listed")
                continue
            editions[language] = {**{key: value for key, value in entry.items() if key != "linkGap"}, "status": "unavailable"}
            if entry["url"] is None:
                gap(bill, language, entry["linkGap"])
                continue
            try:
                original = acquire(entry["url"])
            except SourceUnavailable:
                gap(bill, language, "publisher-unavailable")
                continue
            try:
                checked = edition(original, language, bill, entry)
            except ValueError:
                gap(bill, language, "publication-identity-invalid")
                continue
            editions[language].update({key: value for key, value in checked.items() if key != "tablingGap"}, status="verified")
            verified_editions[language] += 1
            if checked["tablingGap"]:
                gap(bill, language, checked["tablingGap"])
        english, french = editions.get("en", {}), editions.get("fr", {})
        effect = english.get("potentialEffectsIdentified")
        if len(editions) == 2 and effect != french.get("potentialEffectsIdentified"):
            effect = None
            gap(bill, None, "potential-effects-disagree")
        if len(editions) == 1:
            effect = None
        en_tabling, fr_tabling = english.get("tabling"), french.get("tabling")
        if en_tabling and fr_tabling and en_tabling != fr_tabling:
            gap(bill, None, "tabling-date-or-chamber-disagree")
        records.append({"billNumber": bill, "potentialEffectsIdentified": effect,
                        "tabling": en_tabling if en_tabling == fr_tabling else None, "editions": editions})
    bilingual = sum(all(record["editions"].get(lang, {}).get("status") == "verified" for lang in indexes) for record in records)
    return {"schemaVersion": 1, "collection": COLLECTION, "session": session,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"), "catalogueUrls": CATALOGUES,
            "records": records, "coverage": {"listedBills": len(records), "catalogueCounts": {lang: len(rows) for lang, rows in indexes.items()},
            "verifiedLanguageEditions": verified_editions, "bilingualVerifiedBills": bilingual, "gaps": gaps}}


def verify_archive(manifest):
    if not manifest.is_file() or manifest.is_symlink() or not 0 < manifest.stat().st_size <= MAX_MANIFEST_BYTES:
        raise ValueError("Invalid Charter Statements manifest")
    body = manifest.read_bytes()
    packet = json.loads(body)
    root = manifest.parent / "sources"
    archived = root / "inventories" / COLLECTION / f"{sha256(body).hexdigest()}.json"
    if archived.read_bytes() != body or datetime.fromisoformat(packet["observedAt"]).utcoffset() is None:
        raise ValueError("Charter Statements manifest differs from its archived publication")
    by_url = {source["url"]: source for source in packet["sources"]}
    if len(by_url) != len(packet["sources"]):
        raise ValueError("Duplicate Charter Statements source URL")

    def replay(url):
        source_url(url)
        item = by_url.pop(url, None)
        if item is None:
            raise SourceUnavailable(f"No publisher bytes were archived for {url}")
        digest, size = item["sha256"], item["bytes"]
        if not re.fullmatch(r"[a-f0-9]{64}", digest) or type(size) is not int or not 0 < size <= MAX_HTML_BYTES:
            raise ValueError(f"Invalid Charter Statements archive source reference: {url}")
        path = root / "objects" / digest[:2] / digest
        if path.is_symlink() or not path.is_file() or path.stat().st_size != size:
            raise ValueError(f"Invalid Charter Statements archived source bytes: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != digest:
            raise ValueError(f"Incorrect Charter Statements archived source hash: {url}")
        return body

    verified = collect(packet["session"], replay)
    verified["observedAt"] = packet["observedAt"]
    if by_url or verified != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("Charter Statements manifest does not reproduce from archived publisher bytes")
    return packet


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--output", type=Path, help="Fetch and archive official statements")
    modes.add_argument("--verify-archive", type=Path, help="Reproduce a verified inventory from publisher originals")
    parser.add_argument("--session", help="Select a parliamentary session (45-1 by default for intake)")
    args = parser.parse_args()
    try:
        if args.verify_archive:
            packet = verify_archive(args.verify_archive)
            if args.session and args.session != packet["session"]:
                raise ValueError("The archived Charter Statements session differs from the requested session")
        else:
            packet = archive_inventory(args.output, args.session or "45-1", collect, fetch)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        parser.error(str(exc))
    print(json.dumps({"collection": COLLECTION, "session": packet["session"], "coverage": packet["coverage"],
                      "manifestSha256": sha256((args.verify_archive or args.output).read_bytes()).hexdigest(),
                      "sources": len(packet["sources"])}, ensure_ascii=False))


if __name__ == "__main__":
    main()
