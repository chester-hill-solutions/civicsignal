#!/usr/bin/env python3
"""Archive a bounded metadata-only slice of the Ethics Commissioner public registry and report index."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import parse_qs, urljoin, urlsplit

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory

COLLECTION = "public-ethics-declarations"
HOST = "www.ethicscanada.ca"
REGISTRY = {
    "en": "https://www.ethicscanada.ca/en/public-registry/",
    "fr": "https://www.ethiquecanada.ca/fr/registre-public/",
}
REPORT_INDEX = "https://www.ethicscanada.ca/en/report?type=inv&sort=date&dir=desc"
MAX_REGISTRY_BYTES = 256 * 1024
MAX_REPORT_INDEX_BYTES = 2 * 1024 * 1024
MAX_REGISTRY_CARDS = 30
MAX_REPORT_CARDS = 30
CLIENT_ID = re.compile(r"^[0-9a-f]{32}$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
REPORT_ID = re.compile(r"^[0-9a-f]{32}$", re.I)
MONTHS = {
    "january": "01", "janvier": "01", "february": "02", "février": "02", "march": "03", "mars": "03",
    "april": "04", "avril": "04", "may": "05", "mai": "05", "june": "06", "juin": "06",
    "july": "07", "juillet": "07", "august": "08", "août": "08", "september": "09", "septembre": "09",
    "october": "10", "octobre": "10", "november": "11", "novembre": "11", "december": "12", "décembre": "12",
}
DATE_EN_RE = re.compile(r"Modified on\s+([\wÀ-ÿ]+)\s+(\d{1,2}),?\s+(20\d{2})", re.I)
DATE_FR_RE = re.compile(r"Modifié le\s+(\d{1,2})\s+([\wÀ-ÿ]+)\s+(20\d{2})", re.I)
REPORT_DATE_RE = re.compile(r"Published on\s+([A-Za-z]+)\s+(\d{1,2}),\s+(20\d{2})", re.I)
RESULTS_RE = re.compile(r"([\d,\s\u00a0]+)\s+(?:Result\(s\)|Résultats).*?page\s+(\d+)\s+(?:of|de)\s+(\d+)", re.I | re.S)


def norm(value):
    return " ".join((value or "").split())


def policy(url):
    if url in REGISTRY.values():
        return "text/html", MAX_REGISTRY_BYTES
    if url == REPORT_INDEX:
        return "text/html", MAX_REPORT_INDEX_BYTES
    raise ValueError(f"Unexpected Ethics Commissioner public source URL: {url}")


def fetch(url):
    media, limit = policy(url)
    try:
        response = subprocess.run([
            "curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https",
            "--connect-timeout", "5", "--max-time", "22", "--max-filesize", str(limit),
            "--fail", "--write-out", "%{stderr}\\n%{http_code} %{content_type}", url,
        ], capture_output=True, timeout=25)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise OSError(f"Could not acquire official Ethics Commissioner source anonymously: {url}: {error}") from error
    details = response.stderr.decode("utf-8", "replace").strip().splitlines()
    status, _, actual = (details[-1] if details else "").partition(" ")
    if (response.returncode or status != "200"
            or actual.partition(";")[0].strip().lower() not in {media, "application/xhtml+xml"}
            or not 0 < len(response.stdout) <= limit):
        raise OSError(f"Ethics Commissioner public source unavailable or invalid: {url} (HTTP {status or 'no response'})")
    return response.stdout


def card_for(link):
    node = link
    while node and "card" not in node.attrs.get("class", "").split():
        node = node.parent
    return node


def normalized_date(raw_date):
    match = re.fullmatch(r"([\wÀ-ÿ]+)\s+(\d{1,2}),?\s+(20\d{2})", raw_date.strip(), re.I)
    if match:
        month_text, day, year = match.groups()
    else:
        french = re.fullmatch(r"(\d{1,2})\s+([\wÀ-ÿ]+)\s+(20\d{2})", raw_date.strip(), re.I)
        if not french:
            return None
        day, month_text, year = french.groups()
    month = MONTHS.get(month_text.casefold())
    if not month:
        return None
    return f"{year}-{month}-{int(day):02d}"


def result_window(root, language):
    status = root.find(lambda n: n.attrs.get("role") == "status")
    text = status.text() if status else ""
    match = RESULTS_RE.search(text)
    if not match:
        raise ValueError(f"Missing current result-window metadata on {language} Ethics Commissioner index")
    return {"reportedTotal": int(re.sub(r"[,\s\u00a0]", "", match.group(1))), "page": int(match.group(2)), "pageCount": int(match.group(3))}


def registry_index(raw, language):
    if not 0 < len(raw) <= MAX_REGISTRY_BYTES:
        raise ValueError(f"Empty or oversized {language} Ethics Commissioner registry index")
    root = tree(raw.decode("utf-8-sig", "replace"))
    expected_title = "Search - Ethics Canada" if language == "en" else "Rechercher - Ethique Canada"
    title_node = root.find(lambda n: n.tag == "title")
    if not title_node or norm(title_node.text()) != expected_title:
        raise ValueError(f"Unexpected {language} Ethics Commissioner registry title")
    form = root.find(lambda n: n.tag == "form" and n.attrs.get("id") == "filterForm")
    expected_index = "/en/public-registry" if language == "en" else "/fr/registre-public"
    if not form or form.attrs.get("data-index-url") != expected_index:
        raise ValueError(f"Unexpected {language} Ethics Commissioner registry route")
    cards = []
    for anchor in root.findall(lambda n: n.tag == "a" and n.attrs.get("href", "").startswith(f"/{language}/client?")):
        card = card_for(anchor)
        if card is None:
            continue
        p = urlsplit(urljoin(REGISTRY[language], anchor.attrs["href"]))
        params = parse_qs(p.query)
        client_ids = params.get("clientId", [])
        if p.netloc != urlsplit(REGISTRY[language]).netloc or p.path != f"/{language}/client" or len(client_ids) != 1 or not CLIENT_ID.fullmatch(client_ids[0]):
            raise ValueError("Unrecognized public registry profile identifier")
        body = card.find(lambda n: n.tag == "div" and "card-body" in n.attrs.get("class", "").split())
        if not body:
            raise ValueError("Public registry entry is missing its public office fields")
        public_fields = [norm(n.text()) for n in body.findall(lambda n: n.tag == "p") if norm(n.text())]
        if len(public_fields) < 2:
            # Not an office entry (for example a conflict-of-interest screen). Keep it
            # named and explained; one odd card must not fail the occurrence.
            cards.append({"recordId": "registry-" + client_ids[0].lower(), "clientId": client_ids[0].lower(),
                          "unparsable": f"card has {len(public_fields)} public office field(s); expected public office and organization",
                          "sourceUrl": p.geturl()})
            continue
        status = card.find(lambda n: n.tag == "span" and "badge" in n.attrs.get("class", "").split())
        regime = body.find(lambda n: n.tag == "div" and n.text().startswith(("Conflict of Interest Act", "Conflict of Interest Code for Members of the House of Commons",
                                                                                "Loi sur les conflits d", "Code régissant les conflits")))
        # Keep only role, public institution, status, and the public ethics regime.
        office = public_fields[0]
        institution = public_fields[1]
        footer = card.find(lambda n: n.tag == "div" and "card-footer" in n.attrs.get("class", "").split())
        footer_text = footer.text() if footer else ""
        en_date = DATE_EN_RE.search(footer_text)
        fr_date = DATE_FR_RE.search(footer_text)
        if not en_date and not fr_date:
            raise ValueError("Public registry entry is missing its publisher modification date")
        if en_date:
            raw_date = " ".join(en_date.groups())
        else:
            raw_date = f"{fr_date.group(1)} {fr_date.group(2)} {fr_date.group(3)}"
        date = normalized_date(raw_date)
        public_regime = regime.text() if regime else ""
        # The publisher profile ID is shared across EN/FR and may have several office entries.
        record_id = "registry-" + client_ids[0].lower()
        cards.append({"recordId": record_id, "clientId": client_ids[0].lower(), "publicOffice": office,
                      "publicInstitution": institution, "positionStatus": norm(status.text()) if status else None,
                      "publicRegime": public_regime or None, "modifiedDateAsPublished": raw_date,
                      "modifiedDate": date, "sourceUrl": p.geturl()})
    if not cards or len(cards) > MAX_REGISTRY_CARDS:
        raise ValueError(f"{language} Ethics Commissioner registry card window is empty or exceeds its bound")
    return result_window(root, language), cards


def report_index(raw):
    if not 0 < len(raw) <= MAX_REPORT_INDEX_BYTES:
        raise ValueError("Empty or oversized Ethics Commissioner investigation report index")
    root = tree(raw.decode("utf-8-sig", "replace"))
    form = root.find(lambda n: n.tag == "form" and n.attrs.get("id") == "filterForm")
    if not form or form.attrs.get("data-index-url") != "/en/report":
        raise ValueError("Unexpected Ethics Commissioner public report-index route")
    select = form.find(lambda n: n.tag == "select" and n.attrs.get("name") == "type")
    if not select or not any(o.attrs.get("selected") is not None and o.attrs.get("value") == "inv" for o in select.findall(lambda n: n.tag == "option")):
        # Some server-rendered versions do not mark the selected option; the canonical URL still scopes type.
        params = parse_qs(urlsplit(REPORT_INDEX).query)
        if params.get("type") != ["inv"]:
            raise ValueError("Report source is not scoped to investigation reports")
    cards = []
    for anchor in root.findall(lambda n: n.tag == "a" and re.fullmatch(r"/en/report/[0-9a-f]{32}", n.attrs.get("href", ""), re.I)):
        card = card_for(anchor)
        if not card:
            continue
        match = re.search(r"/([0-9a-f]{32})$", anchor.attrs["href"], re.I)
        footer = card.find(lambda n: n.tag == "div" and "card-footer" in n.attrs.get("class", "").split())
        footer_text = footer.text() if footer else ""
        date_match = REPORT_DATE_RE.search(footer_text)
        category_match = re.search(r"Category:\s*(.+)$", footer_text)
        if not match or not date_match or not category_match:
            raise ValueError("Public investigation report card is missing its identifier, category, or publication date")
        raw_date = " ".join(date_match.groups())
        cards.append({"reportId": match.group(1).lower(), "reportType": norm(category_match.group(1)),
                      "publishedDateAsPublished": raw_date, "publishedDate": normalized_date(raw_date),
                      "sourceUrl": f"https://{HOST}{anchor.attrs['href']}"})
    if not cards or len(cards) > MAX_REPORT_CARDS:
        raise ValueError("Public investigation report index is empty or exceeds its configured first-page bound")
    return result_window(root, "en"), cards


def collect(_session, acquire):
    registry, pages = {}, {}
    for language, url in REGISTRY.items():
        raw = acquire(url)
        window, cards = registry_index(raw, language)
        registry[language] = {"url": url, "sourceSha256": sha256(raw).hexdigest(), "sourceBytes": len(raw),
                              "resultWindow": window, "capturedCards": len(cards)}
        pages[language] = cards
    report_raw = acquire(REPORT_INDEX)
    report_window, reports = report_index(report_raw)
    report_source = {"url": REPORT_INDEX, "sourceSha256": sha256(report_raw).hexdigest(), "sourceBytes": len(report_raw),
                     "resultWindow": report_window, "capturedCards": len(reports)}
    merged = {}
    for language, cards in pages.items():
        for card in cards:
            entry = merged.setdefault(card["recordId"], {"recordId": card["recordId"], "clientId": card["clientId"], "editions": {}})
            entry["editions"].setdefault(language, []).append({k: v for k, v in card.items() if k not in ("recordId", "clientId")})
    record_rows = [{"recordId": key, **{k: v for k, v in value.items() if k != "recordId"}} for key, value in sorted(merged.items())]
    if not record_rows or not reports:
        raise ValueError("Ethics Commissioner metadata archive produced no records")
    unparsable = [card for rows in pages.values() for card in rows if card.get("unparsable")]
    coverage = {"registryCards": {language: len(rows) for language, rows in pages.items()},
                "registryProfiles": len({card["clientId"] for rows in pages.values() for card in rows}),
                "investigationReports": len(reports),
                "registryGaps": [{"sourceUrl": card["sourceUrl"], "reason": card["unparsable"]} for card in unparsable],
                "reportGaps": [], "complete": not unparsable}
    if unparsable:
        coverage["reason"] = f"{len(unparsable)} registry card(s) could not be parsed; see registryGaps"
    return {"schemaVersion": 1, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "registryIndexes": registry, "investigationReportIndex": report_source,
            "scope": {"languages": ["en", "fr"], "registryCardsPerLanguage": MAX_REGISTRY_CARDS,
                      "reportCards": MAX_REPORT_CARDS, "pageScope": "publisher-rendered first page of each configured index",
                      "declarationDetails": "not acquired; individual profile pages can include declaration content",
                      "reportDetails": "not separately acquired; report index cards supply stable IDs, categories, and publication dates",
                      "sourceByteRetention": "exact public HTML snapshots are retained for replay; registry HTML includes displayed registrant names and the report index embeds full report cards, while parsed metadata omits names, report titles, summaries, and declaration narratives; no individual registry profile page is requested",
                      "includedFields": ["public office", "public institution", "position status", "public ethics regime", "public source identifiers", "publisher dates"],
                      "excludedFields": ["individual names", "contact details", "declaration narratives", "asset or interest details", "report titles and summaries"],
                      "completeAppliesTo": "the three configured first-page HTML snapshots and their metadata-only extraction"},
            "coverage": coverage,
            "records": [{"recordType": "registry", **record} for record in record_rows]
                       + [{"recordType": "investigation-report", **report} for report in reports]}


def verify_archive(output):
    raw = output.read_bytes()
    packet = json.loads(raw)
    root = output.parent / "sources"
    digest = sha256(raw).hexdigest()
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw:
        raise ValueError("Ethics Commissioner manifest differs from archived inventory")
    receipts = {row["url"]: row for row in packet["sources"]}
    if len(receipts) != len(packet["sources"]):
        raise ValueError("Duplicate Ethics Commissioner source receipt")

    def replay(url):
        _, limit = policy(url)
        receipt = receipts.pop(url, None)
        if receipt is None:
            raise ValueError(f"Missing Ethics Commissioner source receipt: {url}")
        key, size = receipt["sha256"], receipt["bytes"]
        path = root / "objects" / key[:2] / key
        if (not re.fullmatch(r"[a-f0-9]{64}", key) or type(size) is not int or not 0 < size <= limit
                or path.is_symlink() or not path.is_file() or path.stat().st_size != size):
            raise ValueError(f"Invalid Ethics Commissioner source object: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != key:
            raise ValueError(f"Ethics Commissioner source hash mismatch: {url}")
        return body

    expected = collect(None, replay)
    expected["observedAt"] = packet["observedAt"]
    if receipts or expected != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("Ethics Commissioner manifest differs from source-byte parser replay")
    return {"collection": COLLECTION, "manifestSha256": digest, "coverage": packet["coverage"],
            "sourcesVerified": len(packet["sources"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--output", type=Path)
    group.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        result = verify_archive(args.verify_archive) if args.verify_archive else archive_inventory(args.output, None, collect, fetch)
        print(json.dumps(result if args.verify_archive else result["coverage"]))
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
