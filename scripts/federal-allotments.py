#!/usr/bin/env python3
"""Archive Treasury Board allotment annexes and the 2026 Public Accounts portfolio statement."""

import argparse
from collections import Counter
import csv
from datetime import datetime, timezone
from io import StringIO
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urljoin

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "federal-allotments"
EN = "https://www.canada.ca/en/treasury-board-secretariat/services/planned-government-spending/supplementary-estimates/"
FR = "https://www.canada.ca/fr/secretariat-conseil-tresor/services/depenses-prevues/budgets-supplementaires/"
DAM = "https://www.canada.ca/content/dam/tbs-sct/documents/planned-government-spending/supplementary-estimates/"
ACCOUNTS = "https://www.tpsgc-pwgsc.gc.ca/recgen/cpc-pac/2026/vol2/sct-tbs/"
FROZEN = {
    "en": (EN + "supplementary-estimates-c-2025-26/frozen-allotments-voted-authorities.html",
           DAM + "frozen-allotments-supplementary-estimates-c-2025-26.csv"),
    "fr": (FR + "budget-supplementaire-depenses-c-2025-2026/affectations-bloquees-autorisations-votees.html",
           DAM + "affectations-bloques-budget-supplementaire-depenses-c-2025-2026.csv"),
}
CENTRAL = {
    "en": (EN + "supplementary-estimates-b-2026-27/allocations-central-votes.html",
           DAM + "allocations-central-votes-supplementary-estimates-b-2026-27.csv"),
    "fr": (FR + "budget-supplementaire-depenses-b-2026-2027/affectations-credits-centraux.html",
           DAM + "affectations-credits-centraux-budget-supplementaire-depenses-b-2026-2027.csv"),
}
PORTFOLIO = {"en": ACCOUNTS + "dba-bda-eng.html", "fr": ACCOUNTS + "dba-bda-fra.html"}
FROZEN_PRINTED_DATE = {"en": "February 5, 2026", "fr": "5 février 2026"}
CENTRAL_VOTE = r"(?:Vote|Crédit) (\d+)\b"
FROZEN_FIELDS = ("reprofileCad", "transferOrReallocationCad", "reductionCad", "otherCad", "totalCad")
ACCOUNT_FIELDS = ("allotmentsCad", "expendituresCad", "lapsedOrOverexpendedCad", "availableForFutureYearsCad")


def byte_limit(url):
    allowed = {*PORTFOLIO.values(), *(url for series in (FROZEN, CENTRAL) for pair in series.values() for url in pair)}
    if url not in allowed:
        raise ValueError(f"Unexpected allotment source: {url}")
    return 500_000


def fetch(url):
    limit = byte_limit(url)
    command = ["curl", "--silent", "--show-error", "--proto", "=https", "--max-time", "40",
               "--max-filesize", str(limit), "--user-agent", UA, "--write-out", "\n%{http_code}", url]
    if url in PORTFOLIO.values():
        # The Receiver General sends only its leaf. Supply the documented issuer
        # while retaining certificate and hostname verification.
        command[1:1] = ["--cacert", str(Path(__file__).with_name("lib") / "entrust-ov-tls-issuing-rsa-ca-2.pem")]
    result = subprocess.run(command, capture_output=True, timeout=45)
    raw, _, status = result.stdout.rpartition(b"\n")
    if result.returncode or status != b"200" or not 0 < len(raw) <= limit:
        raise ValueError(f"Incomplete allotment source: {url}, curl {result.returncode}, status {status!r}")
    return raw


def money(cell):
    value = re.sub(r"[,\s]", "", cell)
    if value in {"–", "—"}:
        return None
    if re.fullmatch(r"\((?:negative)?\d+\)", value):
        return -int(value.strip("()").removeprefix("negative"))
    if re.fullmatch(r"\d+", value):
        return int(value)
    raise ValueError(f"Unexpected printed allotment amount: {cell}")


def page(get, url, lang):
    result = tree(get(url).decode("utf-8-sig"))
    html = result.find(lambda node: node.tag == "html")
    if html is None or html.attrs.get("lang", "").split("-")[0] != lang:
        raise ValueError(f"Allotment source language differs: {url}")
    return result


def table_rows(table):
    return [[node for node in row.children if node.tag in {"th", "td"}]
            for row in table.findall(lambda node: node.tag == "tr")]


def published_annex(get, series, lang):
    url, csv_url = series[lang]
    result = page(get, url, lang)
    other_source = series["fr" if lang == "en" else "en"][0]
    if not result.find(lambda node: node.tag == "link" and node.attrs.get("hreflang") and node.attrs.get("href") == other_source):
        raise ValueError(f"Missing reciprocal allotment annex: {url}")
    if not result.find(lambda node: node.tag == "a" and urljoin(url, node.attrs.get("href", "")) == csv_url):
        raise ValueError(f"Missing official CSV link for allotment annex: {url}")
    raw = get(csv_url)
    csv_rows = list(csv.reader(StringIO(raw.decode("cp1252"), newline=""), strict=True))
    return result, csv_rows


def financial_csv_rows(csv_rows, width):
    for row in csv_rows:
        if len(row) != width:
            raise ValueError("Allotment CSV column count differs")
        if re.fullmatch(r"[0-9,\s]+", row[-1]) and row[-1].strip():
            yield row


def frozen_allotments(get, lang):
    source, csv_rows = published_annex(get, FROZEN, lang)
    if not source.find(lambda node: node.tag == "p" and FROZEN_PRINTED_DATE[lang] in node.text()):
        raise ValueError(f"Frozen allotment annex has an unexpected as-of date: {lang}")
    tables = source.findall(lambda node: node.tag == "table")
    if len(tables) != 1:
        raise ValueError(f"Frozen allotment annex has an unexpected table count: {lang}")
    organization = None
    records = []
    numeric = []
    for columns in table_rows(tables[0])[1:]:
        first = columns[0]
        label = first.text()
        if len(columns) == 1 and first.tag == "th":
            organization = label
        if len(columns) != 6:
            continue
        amounts = tuple(money(cell.text()) for cell in columns[1:])
        if sum(amounts[:-1]) != amounts[-1]:
            raise ValueError(f"Frozen allotment amounts do not sum: {lang}, {label}")
        numeric.append((" ".join(label.split()), amounts))
        if label != "Total":
            vote = re.match(r"(\d+)\s+[–-]", label)
            if not organization or vote is None:
                raise ValueError(f"Frozen allotment lacks organization or vote: {lang}, {label}")
            records.append({"organization": organization, "recipientVote": int(vote[1]), "voteLabel": label,
                            **dict(zip(FROZEN_FIELDS, amounts, strict=True))})
    from_csv = [(" ".join(row[0].split()), tuple(money(cell) for cell in row[1:]))
                for row in financial_csv_rows(csv_rows, 6)]
    if not records or numeric != from_csv or numeric[-1][0] != "Total":
        raise ValueError(f"Frozen allotment HTML and CSV amounts differ: {lang}")
    totals = dict(zip(FROZEN_FIELDS, numeric[-1][1], strict=True))
    if totals != {field: sum(row[field] for row in records) for field in FROZEN_FIELDS}:
        raise ValueError(f"Frozen allotment totals disagree with the sum of published rows: {lang}")
    return records, totals


def csv_label(text):
    # The French Windows-1252 CSV represents this typographic apostrophe as a question mark.
    return " ".join(text.replace("ʼ", "?").split())


def central_votes(get, lang):
    source, csv_rows = published_annex(get, CENTRAL, lang)
    records = {}
    published_totals = {}
    for heading in source.findall(lambda node: node.tag == "h2"):
        title = heading.text()
        vote = re.match(CENTRAL_VOTE, title)
        if vote:
            amount = re.search(r"(?:\$([\d,]+)|([\d\s]+)\$)$", title)
            if amount is None or vote[1] in published_totals:
                raise ValueError(f"Unexpected central vote headline: {lang}, {title}")
            published_totals[vote[1]] = money(next(value for value in amount.groups() if value is not None))
    numeric = []
    for table in source.findall(lambda node: node.tag == "table"):
        caption = table.find(lambda node: node.tag == "caption")
        vote = re.search(CENTRAL_VOTE, caption.text() if caption is not None else "")
        if vote is None or vote[1] in records:
            raise ValueError(f"Unexpected central vote table: {lang}")
        data = table_rows(table)
        detail_column = {"en": ("Authority", "Vote"), "fr": ("Autorisation", "Crédit")}[lang]
        detail_header = data[0][1].text()
        if detail_header not in detail_column:
            raise ValueError(f"Unexpected central allocation table meaning: {lang}, {detail_header}")
        records[vote[1]] = []
        for columns in data[1:-1]:
            organization, detail, printed_amount = (node.text() for node in columns)
            amount = money(printed_amount)
            numeric.append((csv_label(organization), amount))
            record = {"organization": organization, "amountCad": amount}
            if detail_header == detail_column[0]:
                record["printedAuthority"] = detail
            else:
                if not re.fullmatch(r"[0-9]+", detail):
                    raise ValueError(f"Unexpected central allocation recipient vote: {lang}, {detail}")
                record["recipientVote"] = int(detail)
            records[vote[1]].append(record)
        summary_label, summary_amount = (node.text() for node in data[-1])
        total = money(summary_amount)
        numeric.append((csv_label(summary_label), total))
        if total != sum(row["amountCad"] for row in records[vote[1]]) or total != published_totals[vote[1]]:
            raise ValueError(f"Central vote totals differ: {lang}, vote {vote[1]}")
    from_csv = [(csv_label(row[0]), money(row[-1])) for row in financial_csv_rows(csv_rows, 3)]
    if not records or numeric != from_csv or set(records) != {vote for vote, total in published_totals.items() if total}:
        raise ValueError(f"Central vote HTML and CSV rows differ: {lang}")
    return records, published_totals


def portfolio_allotments(get, lang):
    source = page(get, PORTFOLIO[lang], lang)
    tables = source.findall(lambda node: node.tag == "table" and node.attrs.get("id", "").endswith(("treallote", "treallotf")))
    if len(tables) != 1:
        raise ValueError(f"Treasury Board portfolio allotment statement is absent: {lang}")
    records = []
    headings = {}
    for columns in table_rows(tables[0])[1:]:
        first = columns[0]
        row_id = first.attrs.get("id")
        if first.tag != "th" or not row_id:
            continue
        level = next((tag for tag in first.attrs.get("class", "").split() if tag.startswith("indent")), None)
        parent_ids = first.attrs.get("headers", "").split()[1:]
        parents = [headings[ref] for ref in parent_ids]
        label = first.text()
        record = {"anchor": row_id, "label": label, "level": level, "parentLabels": parents}
        if len(columns) == 1:
            headings[row_id] = label
        else:
            printed = [node.text() for node in columns[1:]]
            record["printedAmounts"] = printed
            record.update(zip(ACCOUNT_FIELDS, map(money, printed), strict=True))
        records.append(record)
    if not records or not any("lapsedOrOverexpendedCad" in row for row in records):
        raise ValueError(f"Empty Treasury Board portfolio allotment statement: {lang}")
    return records


def collect(_scope, get):
    results = {}
    for lang in FROZEN:
        frozen, frozen_totals = frozen_allotments(get, lang)
        central, central_totals = central_votes(get, lang)
        results[lang] = {"frozen": frozen, "frozenTotals": frozen_totals, "central": central, "centralTotals": central_totals,
                         "portfolio": portfolio_allotments(get, lang)}
    en, fr = results["en"], results["fr"]
    frozen_roles = ("recipientVote", *FROZEN_FIELDS)
    for key in ("frozenTotals", "centralTotals"):
        if en[key] != fr[key]:
            raise ValueError(f"Bilingual allotment totals differ: {key}")
    if Counter(tuple(row[k] for k in frozen_roles) for row in en["frozen"]) != Counter(
            tuple(row[k] for k in frozen_roles) for row in fr["frozen"]):
        raise ValueError("Bilingual frozen allotment vote and amount counts differ")
    for vote, rows in en["central"].items():
        fields = ("recipientVote", "amountCad")
        if Counter(tuple(row.get(key) for key in fields) for row in rows) != Counter(
                tuple(row.get(key) for key in fields) for row in fr["central"][vote]):
            raise ValueError(f"Bilingual central allocation counts or amounts differ: vote {vote}")
    account_roles = ("level", *ACCOUNT_FIELDS)
    if [tuple(row.get(k) for k in account_roles) for row in en["portfolio"]] != [
            tuple(row.get(k) for k in account_roles) for row in fr["portfolio"]]:
        raise ValueError("Bilingual portfolio statement amounts or hierarchy differ")
    counts = {lang: {"frozenVoteRows": len(result["frozen"]),
                     "centralVoteRows": sum(map(len, result["central"].values())),
                     "yearEndPortfolioAmountRows": sum("allotmentsCad" in row for row in result["portfolio"])}
              for lang, result in results.items()}
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "frozenAnnexAsOf": "2026-02-05",
            "sourcesByScope": {"frozenEstimatesC2025to26": {lang: list(urls) for lang, urls in FROZEN.items()},
                               "centralEstimatesB2026to27": {lang: list(urls) for lang, urls in CENTRAL.items()},
                               "publicAccountsTreasuryBoardPortfolio2026": PORTFOLIO},
            "editions": results,
            "coverage": {"complete": True, "scope": "2025–26 frozen allotments, 2026–27 central allocations and 2026 Treasury Board portfolio",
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
