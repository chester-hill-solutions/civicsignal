#!/usr/bin/env python3
"""Archive the PMPRB docket indexes and reconcile the official Procysbi record."""

import argparse
from datetime import datetime, timezone
from decimal import Decimal
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urljoin, urlsplit

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "pmprb-proceedings"
EN = "https://www.canada.ca/en/patented-medicine-prices-review/services/"
FR = "https://www.canada.ca/fr/examen-prix-medicaments-brevetes/services/"
INDEX = {"en": EN + "hearings/decisions-and-orders.html", "fr": FR + "audiences/decisions-et-ordonnances.html"}
STATUS = {"en": EN + "hearings/status-ongoing-proceedings.html", "fr": FR + "audiences/etat-avancement-affaires-cours.html"}
ORDERS = {"en": EN + "hearings/decisions-and-orders/board-order-procysbi.html",
          "fr": FR + "audiences/decisions-et-ordonnances/ordonnance-conseil-procysbi.html"}
NOTICES = {"en": "https://www.pmprb-cepmb.gc.ca/view.asp?ccid=1422",
           "fr": "https://www.pmprb-cepmb.gc.ca/view.asp?ccid=1422&lang=fr"}
ANNUALS = {year: {"en": EN + f"annual-reports/annual-report-{year}.html",
                  "fr": FR + f"rapports-annuels/rapport-annuel-{year}.html"} for year in (2022, 2025)}
MERITS = "https://www.canada.ca/content/dam/pmprb-cepmb/documents/hearings/decisions-and-orders/PMPRB-Procysbi-Merits-Decision-Public-Version-EN.pdf"
DATES = {"en": ("January 14, 2019", "September 1, 2022", "October 13, 2022"),
         "fr": ("14 janvier 2019", "1er septembre 2022", "13 octobre 2022")}
ORDER_DATE = {"en": "13th day of October, 2022", "fr": "13e jour du mois d’octobre 2022"}
EMPTY = {"", "-", "–", "—"}


def byte_limit(url):
    if url == MERITS:
        return 2_000_000
    if any(url in group.values() for group in (INDEX, STATUS, ORDERS, NOTICES, *ANNUALS.values())):
        return 1_000_000
    raise ValueError(f"Unexpected PMPRB publisher source: {url}")


def fetch(url):
    limit = byte_limit(url)
    result = subprocess.run(["curl", "--silent", "--show-error", "--proto", "=https", "--max-time", "40",
                             "--max-filesize", str(limit), "--user-agent", UA, "--write-out", "\n%{http_code}", url],
                            capture_output=True, timeout=45)
    body, _, status = result.stdout.rpartition(b"\n")
    if result.returncode or status != b"200" or not 0 < len(body) <= limit:
        raise ValueError(f"PMPRB publisher response is incomplete: {url}, curl {result.returncode}, status {status!r}")
    return body


def plain(text):
    return " ".join(text.split())


def page(get, url, lang):
    raw = get(url)
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        if url not in NOTICES.values():
            raise
        text = raw.decode("cp1252")
    doc = tree(text)
    html = doc.find(lambda node: node.tag == "html")
    title = doc.find(lambda node: node.tag == "title")
    if html is None or html.attrs.get("lang", "").split("-")[0] != lang or title is None or not title.text():
        raise ValueError(f"PMPRB language or title differs: {url}")
    return doc


def link_inventory(doc, url):
    main = doc.find(lambda node: node.tag == "main")
    cases = []
    current = None
    for node in main.walk():
        if node.tag == "h2":
            current = None
        if node.tag == "h3":
            current = {"printedTitle": node.text(), "anchor": node.attrs.get("id"), "links": []}
            cases.append(current)
        if current is not None and node.tag == "a":
            href = node.attrs.get("href", "")
            link = urljoin(url, href)
            if href and not href.startswith("#") and urlsplit(link).scheme in {"http", "https"}:
                current["links"].append({"label": node.text(), "url": link})
    if not cases or len({item["printedTitle"] for item in cases}) != len(cases):
        raise ValueError(f"The decisions index has missing or repeated case headings: {url}")
    return cases


def table_rows(doc, first_header=None):
    main = doc.find(lambda node: node.tag == "main")
    for table in main.findall(lambda node: node.tag == "table"):
        rows = []
        for row in table.findall(lambda node: node.tag == "tr"):
            if any(cell.tag == "td" for cell in row.children):
                rows.append([cell.text() for cell in row.children if cell.tag in {"th", "td"}])
        first = table.find(lambda node: node.tag == "th")
        if first_header is None or first.text() == first_header:
            yield rows


def listed_status(doc, header=None):
    groups = list(table_rows(doc, header))
    if not groups or not all(groups):
        raise ValueError("Missing PMPRB status tables or explicit empty markers")
    return [[row for row in group if any(cell not in EMPTY for cell in row)] for group in groups]


def recovery_amount(printed, lang):
    pattern = r"\$([0-9][0-9,]*\.[0-9]{2})" if lang == "en" else r"([0-9][0-9 ]*,[0-9]{2}) ?\$"
    amounts = re.findall(pattern, plain(printed))
    if not amounts:
        raise ValueError(f"Missing PMPRB monetary amount: {lang}")
    return [Decimal(value.replace(",", "")) if lang == "en" else Decimal(value.replace(" ", "").replace(",", "."))
            for value in amounts]


def case_control(get, case, lang):
    index_links = {link["url"].replace("http://www.pmprb-cepmb.gc.ca/", "https://www.pmprb-cepmb.gc.ca/", 1): link["label"]
                   for link in case["links"]}
    if not {MERITS, ORDERS[lang], NOTICES[lang]} <= index_links.keys():
        raise ValueError(f"Procysbi case is missing official decision, order or hearing links: {lang}")
    if lang == "fr" and "anglais seulement" not in index_links[MERITS]:
        raise ValueError("French decisions index no longer declares an English-only merits document")
    notice = page(get, NOTICES[lang], lang)
    title = notice.find(lambda node: node.tag == "title")
    if "Procysbi" not in title.text():
        raise ValueError(f"Unexpected Procysbi hearing notice: {lang}")
    order = page(get, ORDERS[lang], lang).find(lambda node: node.tag == "main")
    body = plain(order.text())
    if DATES[lang][1] not in body or ORDER_DATE[lang] not in body:
        raise ValueError(f"Procysbi order date or decision relationship differs: {lang}")
    payment = "shall make a payment" if lang == "en" else "paiera"
    parts = [recovery_amount(node.text(), lang)[0] for node in order.findall(lambda n: n.tag == "li" and payment in n.text())]
    if len(parts) != 3:
        raise ValueError(f"The Procysbi order no longer lists three payments: {lang}")
    report = page(get, ANNUALS[2022][lang], lang)
    rows = [row for table in table_rows(report) for row in table if row and "Procysbi" in row[0]]
    row = next((row for row in rows if len(row) == 5 and DATES[lang][0] in plain(row[3])), None)
    if row is None or any(value not in plain(row[-1]) for value in DATES[lang][1:]) or recovery_amount(row[-1], lang) != [sum(parts)]:
        raise ValueError(f"The annual report does not reconcile the Procysbi order and amounts: {lang}")
    return {"noticeUrl": NOTICES[lang], "orderUrl": ORDERS[lang], "reportUrl": ANNUALS[2022][lang],
            "paymentsCad": [str(amount) for amount in parts], "totalOrderedCad": str(sum(parts))}


def collect(_scope, get):
    editions = {}
    for lang in INDEX:
        cases = link_inventory(page(get, INDEX[lang], lang), INDEX[lang])
        scoped = [item for item in cases if item["anchor"] == "procysbi" and item["printedTitle"] == "Procysbi"]
        if len(scoped) != 1:
            raise ValueError(f"Procysbi case heading is absent or duplicated: {lang}")
        ongoing = listed_status(page(get, STATUS[lang], lang))
        annual = listed_status(page(get, ANNUALS[2025][lang], lang), "Medicine" if lang == "en" else "Médicament")
        if len(ongoing) != 4 or len(annual) != 3:
            raise ValueError(f"PMPRB status sections differ from the scoped editions: {lang}")
        editions[lang] = {"decisionsIndexUrl": INDEX[lang], "statusUrl": STATUS[lang], "annualStatusUrl": ANNUALS[2025][lang],
                          "decisions": cases, "ongoingStatusRows": ongoing, "annualStatusRows": annual,
                          "procysbi": case_control(get, scoped[0], lang)}
    raw = get(MERITS)
    if not raw.startswith(b"%PDF-") or not raw.rstrip().endswith(b"%%EOF"):
        raise ValueError("The Procysbi merits decision is not a complete PDF")
    result = subprocess.run(["pdftotext", "-enc", "UTF-8", "-", "-"], input=raw, capture_output=True, check=True, timeout=30)
    text = plain(result.stdout.decode())
    if not all(term in text for term in ("Horizon Pharma", "the trade name Procysbi", "Hearing on the Merits",
                                          "Dated at Ottawa, this 1st day of September, 2022.")):
        raise ValueError("The Procysbi merits PDF does not identify the expected dated decision")
    en, fr = (editions[lang]["procysbi"] for lang in INDEX)
    if en["paymentsCad"] != fr["paymentsCad"]:
        raise ValueError("Procysbi published payment amounts differ by language")
    counts = {lang: {"decisionIndexHeadings": len(item["decisions"]),
                     "ongoingStatusRows": sum(map(len, item["ongoingStatusRows"])),
                     "annual2025ProceedingRows": sum(map(len, item["annualStatusRows"]))} for lang, item in editions.items()}
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "editions": editions, "procysbi": {"officialNoticeReference": "1422", "noticeIssuedOn": "2019-01-14",
                "decisionDate": "2022-09-01", "orderDate": "2022-10-13", "meritsUrl": MERITS, "meritsLanguages": ["en"],
                "totalOrderedCad": en["totalOrderedCad"]},
            "coverage": {"complete": True, "scope": "PMPRB published indexes and Procysbi notice, merits and order",
                         "languages": counts}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    if args.output:
        result = archive_inventory(args.output, None, collect, fetch, retain_complete=True)
    else:
        result = replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
