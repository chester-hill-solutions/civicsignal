#!/usr/bin/env python3
"""Archive bounded bilingual House and Senate current parliamentarian directories."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from urllib.request import Request, urlopen
from urllib.parse import parse_qsl, urlsplit

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory

COLLECTION = "parliamentarian-directories"
HOUSE = {
    "en": "https://www.ourcommons.ca/Members/en/search?currentOnly=true",
    "fr": "https://www.noscommunes.ca/deputes/fr/recherche?currentOnly=true",
}
SENATE = {lang: f"https://sencanada.ca/umbraco/surface/SenatorsAjax/GetSenators?Lang={lang}&displayFor=senatorslist" for lang in ("en", "fr")}
SOURCES = {**{f"house-{k}": v for k, v in HOUSE.items()}, **{f"senate-{k}": v for k, v in SENATE.items()}}
MAX_HTML = 8 * 1024 * 1024
HOUSE_HOSTS = {"www.ourcommons.ca", "www.noscommunes.ca"}


def policy(url):
    if url in SOURCES.values(): return MAX_HTML
    raise ValueError(f"Unexpected parliamentarian source URL: {url}")


def fetch(url):
    limit = policy(url)
    request = Request(url, headers={"Accept": "text/html", "User-Agent": "CivicSignal parliamentarian roster intake/1.0"})
    try:
        with urlopen(request, timeout=20) as response:
            effective = response.geturl(); body = response.read(limit + 1); typ = response.headers.get_content_type()
            if response.status != 200 or effective != url or typ != "text/html" or not 0 < len(body) <= limit:
                raise OSError(f"Parliamentarian source unavailable or invalid: {url} (HTTP {response.status})")
            return body
    except OSError as error:
        raise OSError(f"Parliamentarian source unavailable or invalid: {url}: {error}") from error


def parse_page(body, lang):
    if not 0 < len(body) <= MAX_HTML: raise ValueError("Empty or oversized parliamentarian roster")
    root = tree(body.decode("utf-8-sig")); html = root.find(lambda n: n.tag == "html")
    if html and html.attrs.get("lang") and html.attrs["lang"].split("-", 1)[0] != lang: raise ValueError("Roster language conflicts with requested edition")
    return root


def house_records(body, lang):
    root = parse_page(body, lang); rows = []
    for card in root.findall(lambda n: n.tag == "div" and "ce-mip-mp-tile-container" in n.attrs.get("class", "").split()):
        match = re.fullmatch(r"mp-tile-person-id-([0-9]+)", card.attrs.get("id", ""))
        link = card.find(lambda n: n.tag == "a" and "ce-mip-mp-tile-link" in n.attrs.get("class", "").split())
        name_node = card.find(lambda n: "ce-mip-mp-name" in n.attrs.get("class", "").split())
        party_node = card.find(lambda n: "ce-mip-mp-party" in n.attrs.get("class", "").split())
        seat_node = card.find(lambda n: "ce-mip-mp-constituency" in n.attrs.get("class", "").split())
        region_node = card.find(lambda n: "ce-mip-mp-province" in n.attrs.get("class", "").split())
        role_node = card.find(lambda n: "ce-mip-mp-honourable" in n.attrs.get("class", "").split())
        if not all((match, link, name_node, party_node, seat_node, region_node)): continue
        href = link.attrs.get("href", ""); p = urlsplit(href)
        path = p.path if p.scheme else href
        profile = re.fullmatch(r"/(?:Members/en|deputes/fr)/[^/]+\(([0-9]+)\)/?", path, re.I)
        if not profile or profile.group(1) != match.group(1): raise ValueError("House roster native ID conflicts with member profile link")
        host = "www.ourcommons.ca" if lang == "en" else "www.noscommunes.ca"
        rows.append({"chamber": "house", "language": lang, "nativeId": match.group(1), "name": name_node.text(),
                     "office": "Member of Parliament", "constituency": seat_node.text(), "provinceOrTerritory": region_node.text(),
                     "party": party_node.text(), "roleLabels": [role_node.text()] if role_node and role_node.text() else [],
                     "sourceProfileUrl": f"https://{host}{path}", "sourceUrl": HOUSE[lang]})
    if not rows: raise ValueError(f"House current-member roster has no qualified records ({lang})")
    ids = [r["nativeId"] for r in rows]
    if len(ids) != len(set(ids)): raise ValueError(f"House roster repeats native IDs ({lang})")
    declared = root.find(lambda n: n.attrs.get("id") == "ce-mip-results-length")
    if not declared or not declared.text().isdigit() or int(declared.text()) != len(rows):
        raise ValueError(f"House roster count does not reconcile to publisher total ({lang})")
    return rows


def senate_records(body, lang):
    root = parse_page(body, lang)
    table = root.find(lambda n: n.tag == "table" and n.attrs.get("id") == "senator-list-view-table")
    if not table: raise ValueError(f"Senate current-senator table missing ({lang})")
    trs = table.findall(lambda n: n.tag == "tr")
    if not trs: raise ValueError(f"Senate current-senator table empty ({lang})")
    header = [c.text().lower() for c in trs[0].findall(lambda n: n.tag in ("th", "td"))]
    if not any("name" in h or "nom" in h for h in header) or not any("province" in h or "province" in h for h in header):
        raise ValueError("Senate roster headers changed")
    rows = []
    for tr in trs[1:]:
        cells = tr.findall(lambda n: n.tag in ("th", "td"))
        if len(cells) < 6: continue
        a = cells[0].find(lambda n: n.tag == "a" and n.attrs.get("href"))
        if not a: continue
        href = a.attrs["href"]; p = urlsplit(href if href.startswith("http") else "https://sencanada.ca" + href)
        if p.scheme != "https" or p.netloc != "sencanada.ca" or not re.fullmatch(r"/(?:en/senators|fr/senateurs)/[a-z0-9-]+/?", p.path): raise ValueError("Senate roster profile link is outside official senator route")
        native = p.path.rstrip("/").rsplit("/", 1)[-1]
        # Some rows are honorific section headers; retain only complete official profile rows.
        name = a.text()
        if not name or name.lower() in ("the honourable", "l'honorable", "l’honorable"): continue
        rows.append({"chamber": "senate", "language": lang, "nativeId": native, "name": name,
                     "office": "Senator", "designation": cells[2].text(), "affiliation": cells[1].text(),
                     "dateOfNomination": cells[3].text(), "dateOfRetirement": cells[4].text(),
                     "appointedOnAdviceOf": cells[5].text(), "sourceProfileUrl": p.geturl(), "sourceUrl": SENATE[lang]})
    if not rows: raise ValueError(f"Senate current-senator roster has no qualified records ({lang})")
    ids = [r["nativeId"] for r in rows]
    if len(ids) != len(set(ids)): raise ValueError(f"Senate roster repeats native IDs ({lang})")
    return rows


def collect(_session, acquire):
    records = []; counts = {}
    for key, url in SOURCES.items():
        lang = key.rsplit("-", 1)[1]; body = acquire(url)
        rows = house_records(body, lang) if key.startswith("house-") else senate_records(body, lang)
        records.extend(rows); counts[key] = len(rows)
    languages = {lang: {"house": counts[f"house-{lang}"], "senate": counts[f"senate-{lang}"]} for lang in ("en", "fr")}
    ids = {(chamber, lang): {r["nativeId"] for r in records if r["chamber"] == chamber and r["language"] == lang}
           for chamber in ("house", "senate") for lang in ("en", "fr")}
    parity = {chamber: len(ids[(chamber, "en")] ^ ids[(chamber, "fr")]) for chamber in ("house", "senate")}
    # Senate's publisher profile slugs are localized (e.g. P.C./C.P.); preserve each edition's exact slug without guessing joins.
    complete = all(v["house"] > 0 and v["senate"] > 0 for v in languages.values())
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "sourcePages": SOURCES, "scope": {"chambers": ["house", "senate"], "languages": ["en", "fr"], "completeAppliesTo": "qualified current official House and Senate roster pages in both languages", "excludes": ["committee assignments", "contact history"]},
            "coverage": {"languages": languages, "crossLanguageNativeIdDifferences": parity, "complete": complete}, "records": records}


def verify_archive(output):
    raw = output.read_bytes(); packet = json.loads(raw); root = output.parent / "sources"; digest = sha256(raw).hexdigest()
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw: raise ValueError("Manifest differs from archived inventory")
    receipts = {x["url"]: x for x in packet["sources"]}
    def replay(url):
        limit = policy(url); rec = receipts.pop(url, None)
        if rec is None: raise ValueError(f"Missing source receipt: {url}")
        key, size = rec["sha256"], rec["bytes"]; path = root / "objects" / key[:2] / key
        if not re.fullmatch(r"[a-f0-9]{64}", key) or not 0 < size <= limit or path.is_symlink() or not path.is_file() or path.stat().st_size != size: raise ValueError(f"Invalid source object: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != key: raise ValueError(f"Source hash mismatch: {url}")
        return body
    expected = collect(None, replay); expected["observedAt"] = packet["observedAt"]
    if receipts or expected != {k: v for k, v in packet.items() if k != "sources"}: raise ValueError("Manifest differs from replayed publisher evidence")
    return {"collection": COLLECTION, "manifestSha256": digest, "coverage": packet["coverage"], "sourcesVerified": len(packet["sources"])}


def main():
    p = argparse.ArgumentParser(description=__doc__); g = p.add_mutually_exclusive_group(required=True); g.add_argument("--output", type=Path); g.add_argument("--verify-archive", type=Path); a = p.parse_args()
    try:
        result = verify_archive(a.verify_archive) if a.verify_archive else archive_inventory(a.output, None, collect, fetch)
        print(json.dumps(result if a.verify_archive else result["coverage"]))
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as e: p.error(str(e))


if __name__ == "__main__": main()
