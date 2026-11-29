#!/usr/bin/env python3
"""Archive the bilingual OSB licensing and professional conduct decision index."""

import argparse
from collections import Counter
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re
from urllib.parse import urldefrag, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "insolvency-decisions"
EN = "https://ised-isde.canada.ca/site/office-superintendent-bankruptcy/en/"
FR = "https://ised-isde.canada.ca/site/bureau-surintendant-faillites/fr/"
INDEX = {"en": EN + "protecting-public/conservatory-measures-professional-conduct-and-licensing-decisions",
         "fr": FR + "protection-public/mesures-conservatoires-conduite-professionnelle-decisions-matiere-licences"}
CONTROLS = {
    "1162867": {"date": "2026-09-23", "en": EN + "professional-conduct-decisions/jean-lelievre-and-jean-lelievre-syndic-september-23-2026",
                "fr": FR + "decisions-conduite-professionnelle/jean-lelievre-jean-lelievre-syndic-23-septembre-2026"},
    "1014326": {"date": "2024-10-09", "courtFile": "T-2987-24",
                "en": EN + "professional-conduct-decisions/professional-conduct-decision-jean-lelievre-october-9-2024",
                "fr": FR + "decisions-conduite-professionnelle/decision-sur-la-conduite-professionnelle-jean-lelievre-9-octobre-2024"},
}
MONTHS = {
    "en": "january february march april may june july august september october november december".split(),
    "fr": "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split(),
}
TYPE = {"Conservatory Measures": "conservatory-measures", "Mesures conservatoires": "conservatory-measures",
        "Professional Conduct Decision": "professional-conduct", "Décision sur la conduite professionnelle": "professional-conduct",
        "Cancellation or suspension of LIT licence": "licence-cancellation-or-suspension",
        "Annulation ou suspension de la licence d’un SAI": "licence-cancellation-or-suspension"}
DATE_EN = re.compile(r"([a-z]+) (\d{1,2}), (\d{4})(?!\d)", re.I)
DATE_FR = re.compile(r"(\d{1,2})(?:er)? ([a-zéûè]+) (\d{4})(?!\d)", re.I)
FILE_LABEL = {"en": r"(?:OSB )?File No\.\s*:\s*(\d+)", "fr": r"No de dossier(?: du BSF)?\s*:\s*(\d+)"}


def byte_limit(url):
    if url in INDEX.values() or any(url in (item["en"], item["fr"]) for item in CONTROLS.values()):
        return 1_000_000
    raise ValueError(f"Unexpected insolvency publisher source: {url}")


class ExactURL(HTTPRedirectHandler):
    def redirect_request(self, *_args):
        return None


def fetch(url):
    limit = byte_limit(url)
    with build_opener(ExactURL()).open(Request(url, headers={"User-Agent": UA}), timeout=35) as response:
        raw = response.read(limit + 1)
        size = response.headers.get("Content-Length")
        if response.status != 200 or not 0 < len(raw) <= limit or (size and int(size) != len(raw)):
            raise ValueError(f"Incomplete insolvency publisher source: {url}")
    return raw


def page(get, url, lang, counterpart):
    doc = tree(get(url).decode("utf-8-sig"))
    html = doc.find(lambda n: n.tag == "html")
    main = doc.find(lambda n: n.tag == "main")
    if (html is None or html.attrs.get("lang", "").split("-")[0] != lang or main is None
            or not doc.find(lambda n: n.tag == "link" and n.attrs.get("hreflang") and n.attrs.get("href") == counterpart)):
        raise ValueError(f"Insolvency document does not identify its official counterpart: {url}")
    return main


def printed_date(text):
    text = " ".join(text.casefold().split())
    en = DATE_EN.search(text)
    fr = DATE_FR.search(text)
    try:
        if en and en[1] in MONTHS["en"]:
            return date(int(en[3]), MONTHS["en"].index(en[1]) + 1, int(en[2])).isoformat()
        if fr:
            # One French index row retains an English month in the otherwise French date order.
            for names in MONTHS.values():
                if fr[2] in names:
                    return date(int(fr[3]), names.index(fr[2]) + 1, int(fr[1])).isoformat()
    except ValueError:
        return None
    return None


def index_rows(main, lang, url):
    table = main.find(lambda n: n.tag == "table" and n.attrs.get("id") == "osb-decisions-table")
    if table is None:
        raise ValueError(f"Missing the official OSB decision register: {url}")
    headers, *rows = table.findall(lambda n: n.tag == "tr")
    expected = ("Decision", "Date", "Type") if lang == "en" else ("Décision", "Date", "Type")
    if tuple(n.text() for n in headers.children if n.tag == "th") != expected or not rows:
        raise ValueError(f"Unexpected OSB index columns: {url}")
    records = []
    for ordinal, row in enumerate(rows, 1):
        decision, issued, kind = (node for node in row.children if node.tag == "td")
        links = [{"label": n.text(), "url": urljoin(url, n.attrs["href"])} for n in decision.findall(
                 lambda node: node.tag == "a" and node.attrs.get("href"))]
        category = TYPE.get(kind.text())
        if not decision.text() or not issued.text() or not category or not links or any(
                urlsplit(link["url"]).scheme not in {"http", "https"} for link in links):
            raise ValueError(f"Incomplete OSB index record: {url}, row {ordinal}")
        records.append({"indexRow": ordinal, "printedTitle": decision.text(), "printedDate": issued.text(),
                        "decisionDate": printed_date(issued.text()), "publisherSortDate": issued.attrs.get("data-order"),
                        "printedType": kind.text(), "category": category, "links": links})
    return records


def control(get, file_id, ref, records, lang, other):
    url = ref[lang]
    matching = [row for row in records if any(urldefrag(link["url"]).url == url for link in row["links"])]
    if len(matching) != 1 or matching[0]["decisionDate"] != ref["date"]:
        raise ValueError(f"Specified OSB decision is absent or has a different printed date: {url}")
    body = page(get, url, lang, ref[other])
    title = body.find(lambda n: n.tag == "h1")
    labels = set(re.findall(FILE_LABEL[lang], body.text(), re.I))
    if title is None or labels != {file_id} or printed_date(title.text()) != ref["date"]:
        raise ValueError(f"OSB decision original has a different file identity or date: {url}")
    result = {"url": url, "title": title.text(), "indexRow": matching[0]["indexRow"], "printedDate": ref["date"],
              "publisherSortDate": matching[0]["publisherSortDate"]}
    if "courtFile" in ref:
        note = body.find(lambda n: n.tag == "p" and ref["courtFile"] in n.text())
        if note is None or ref["courtFile"] not in matching[0]["printedTitle"]:
            raise ValueError(f"OSB index or original lost the published judicial-review note: {url}")
        result.update({"reviewFile": ref["courtFile"], "publisherReviewNote": note.text()})
    return result


def collect(_scope, get):
    editions, counts, cases = {}, {}, {file_id: {} for file_id in CONTROLS}
    for lang, url in INDEX.items():
        other = "fr" if lang == "en" else "en"
        body = page(get, url, lang, INDEX[other])
        records = index_rows(body, lang, url)
        for file_id, ref in CONTROLS.items():
            cases[file_id][lang] = control(get, file_id, ref, records, lang, other)
        counts[lang] = {"decisionIndexRows": len(records), "categories": dict(Counter(row["category"] for row in records)),
                        "unparsedPrintedDateRows": [row["indexRow"] for row in records if row["decisionDate"] is None],
                        "sortDateDisagreementRows": [row["indexRow"] for row in records
                                                     if row["decisionDate"] and row["decisionDate"] != row["publisherSortDate"]]}
        editions[lang] = {"url": url, "decisions": records}
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "indexEditions": editions, "verifiedFileIds": cases,
            "coverage": {"complete": True, "scope": "OSB public decisions index and two file-number verified controls",
                         "languages": counts, "pairedDecisionOriginals": len(cases)}}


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
