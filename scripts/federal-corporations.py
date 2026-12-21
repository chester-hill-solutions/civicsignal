#!/usr/bin/env python3
"""Archive and reconcile the registered federal corporation bulk and transaction editions."""

import argparse
from collections import Counter
import csv
from datetime import date, datetime, timezone
from io import BytesIO, TextIOWrapper
from itertools import zip_longest
import json
from pathlib import Path
import re
from unicodedata import combining, normalize
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.http_retry import retry_http
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "federal-corporations"
PACKAGE_ID = "0032ce54-c5dd-4b66-99a0-320a7b5e99f2"
CATALOGUE = "https://open.canada.ca/data/api/action/package_show?id=" + PACKAGE_ID
ISSUER = "https://ised-isde.canada.ca/site/corporations-canada/"
MONTHLY = {"en": ISSUER + "en/data-services/monthly-transactions",
           "fr": ISSUER + "fr/services-donnees/transactions-mensuelles"}
MONTH_NAMES = {"en": ("January", "February", "March", "April", "May", "June", "July", "August",
                      "September", "October", "November", "December"),
               "fr": ("Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août",
                      "Septembre", "Octobre", "Novembre", "Décembre")}
# The verified 2026-11-29 replay paired 1,582,665 registry numbers. The publisher
# moves corporations between scopes and adds new ones, so the count only grows:
# a decline means a truncated or partial publisher edition.
VERIFIED_PAIRED_FLOOR = 1_582_665
TRANSACTIONS = {
    "dissolution": {"en": "certificates-dissolution-cbca-section-212", "fr": "certificats-dissolution-lcsa-article-212"},
    "nameChange": {"en": "certificates-amendment-cbca-name-changes", "fr": "certificats-modification-lcsa-changements-nom"},
    "certificateNotice": {"en": "notices-correction-cancellation-certificates-cbca", "fr": "avis-rectifications-annulation-certificats-lcsa"},
}
CDN = "https://d4bf66bykfyaf.cloudfront.net/"
RESOURCES = {
    "activeCbca": {"en": ("7b6dd154-aa04-46ce-8880-ce4a5fa0a680", "corporations-active-cbca-en.csv"),
                   "fr": ("a1cbafa3-df2b-44c9-8488-833b31b76e01", "corporations-actives-lcsa-fr.csv")},
    "activeOther": {"en": ("eb1a8f01-b85b-4190-9aa7-65dde7c623b9", "corporations-active-non-cbca-en.csv"),
                    "fr": ("7801dcbb-c2d1-4928-b78d-fd32c32d90c3", "corporations-actives-non-lcsa-fr.csv")},
    "inactiveCbca": {"en": ("95b36c01-e21b-4a8a-8bdf-0c128928dc27", "corporations-inactive-or-dissolved-cbca-en.csv"),
                     "fr": ("b84ce3e2-8c56-4736-bb4b-06ca5042a598", "corporations-inactives-ou-dissoutes-lcsa-fr.csv")},
    "inactiveOther": {"en": ("e9f89fec-428d-4a30-a9e8-fc8e42d91bf6", "corporations-inactive-or-dissolved-non-cbca-en.csv"),
                      "fr": ("96b12d9e-f562-4fbd-bf42-d200e496e3d7", "corporations-inactives-ou-dissoutes-non-lcsa-fr.csv")},
}
IDENTITY_FIELDS = {"en": ("Corporation number", "Business number (BN)", "Corporate name - form 1", "Corporate name - form 2",
                          "Governing legislation", "Status", "Status Detail"),
                   "fr": ("Numéro de société", "Numéro d’entreprise (NE)", "Dénomination sociale - version 1", "Dénomination sociale - version 2",
                          "Régime législatif", "Statut", "Détail du statut")}
STATUS_PAIRS = {"Active": "Actif", "Inactive": "Inactif", "Dissolved": "Dissoute", "": ""}
NOTICE_NUMBER = {"en": r"corporate number\s*([0-9]+-[0-9])", "fr": r"numéro de société\s*([0-9]+-[0-9])"}
CERTIFICATE_DATE = re.compile(r"\b(?:19|20)[0-9]{2}-[0-9]{2}-[0-9]{2}\b")


def month_identity(name):
    folded = normalize("NFD", name.casefold())
    return "".join(character for character in folded if not combining(character))


# A monthly edition URL is bounded to the publisher's own month names, so the
# rollover to a new edition does not need a collector change or a guessed URL.
MONTH_TOKENS = {lang: sorted({month_identity(name) for name in names} | {name.casefold() for name in names})
                for lang, names in MONTH_NAMES.items()}
MONTH_EDITION = {lang: re.compile("%s/(?:%s)-[0-9]{4}" % (
    re.escape(MONTHLY[lang]), "|".join(map(re.escape, tokens)))) for lang, tokens in MONTH_TOKENS.items()}


def month_number(lang, token):
    return next((number for number, name in enumerate(MONTH_NAMES[lang], start=1)
                 if token in (month_identity(name), name.casefold())), None)


def byte_limit(url):
    if any(url == CDN + name for pair in RESOURCES.values() for _, name in pair.values()):
        return 220_000_000
    if url == CATALOGUE or url in MONTHLY.values():
        return 6_000_000
    for lang in MONTHLY:
        if MONTH_EDITION[lang].fullmatch(url) or any(
                url == MONTHLY[lang] + "/" + row[lang] for row in TRANSACTIONS.values()):
            return 6_000_000
    raise ValueError(f"Unexpected corporation publisher source: {url}")


class ExactURL(HTTPRedirectHandler):
    def redirect_request(self, *_args):
        return None


def fetch_bounded(url):
    limit = byte_limit(url)
    request = Request(url, headers={"User-Agent": UA, "Accept-Encoding": "identity"})
    with build_opener(ExactURL()).open(request, timeout=120) as response:
        raw = response.read(limit + 1)
        size = response.headers.get("Content-Length")
        if response.status != 200 or not 0 < len(raw) <= limit or (size and int(size) != len(raw)):
            raise ValueError(f"Incomplete corporation publisher source: {url}")
    return raw


def fetch(url):
    return retry_http(url, lambda: fetch_bounded(url))


def package(get):
    response = json.loads(get(CATALOGUE))
    info = response["result"]
    if (response.get("success") is not True or info["id"] != PACKAGE_ID or info["organization"]["name"] != "ic"
            or info["license_id"] != "ca-ogl-lgo" or info["frequency"] != "P1D"):
        raise ValueError("Unexpected federal corporation package, frequency or licence")
    csv_resources = [item for item in info["resources"] if item["format"] == "CSV"]
    registered = {item["id"]: item for item in csv_resources}
    if len(csv_resources) != 8 or len(registered) != len(csv_resources):
        raise ValueError("Official package no longer identifies eight distinct CSVs")
    sources = {}
    for scope, pair in RESOURCES.items():
        sources[scope] = {}
        for lang, (resource_id, path) in pair.items():
            item = registered[resource_id]
            if item["language"] != [lang] or item["url"] != CDN + path:
                raise ValueError(f"Registered corporation CSV reference differs: {resource_id}")
            sources[scope][lang] = {"resourceId": resource_id, "url": item["url"], "lastModified": item["last_modified"]}
    return sources, info["metadata_modified"]


def official_html(get, url, lang):
    page = tree(get(url).decode("utf-8-sig"))
    html = page.find(lambda node: node.tag == "html")
    if html is None or html.attrs.get("lang", "").split("-")[0] != lang:
        raise ValueError(f"Unexpected corporation document language: {url}")
    return page


def current_edition(page, lang):
    """Select the publisher's newest listed monthly edition from its own index."""
    base = MONTHLY[lang]
    listed = []
    for node in page.findall(lambda item: item.tag == "a"):
        href = node.attrs.get("href", "")
        if not href.startswith(base + "/"):
            continue
        token, _, year = href[len(base) + 1:].partition("-")
        month = month_number(lang, token)
        if month is None or not re.fullmatch(r"[0-9]{4}", year):
            continue
        label = f"{MONTH_NAMES[lang][month - 1]} {year}"
        if node.text() != label:
            raise ValueError(f"The publisher's month link no longer names its edition: {href}")
        listed.append(((int(year), month), href, label))
    if not listed:
        raise ValueError(f"The publisher lists no monthly transaction edition: {lang}")
    (year, month), href, label = max(listed, key=lambda item: item[0])
    return {"url": href, "label": label, "edition": f"{year:04d}-{month:02d}"}


def month_events(get, lang):
    base = MONTHLY[lang]
    listing = official_html(get, base, lang)
    selected = current_edition(listing, lang)
    month = official_html(get, selected["url"], lang)
    main = month.find(lambda node: node.tag == "main")
    destinations = [node.attrs["href"] for node in main.findall(lambda a: a.tag == "a" and
                    a.attrs.get("href", "").startswith(base + "/"))]
    tabs = {}
    for kind, paths in TRANSACTIONS.items():
        url = base + "/" + paths[lang]
        other = "fr" if lang == "en" else "en"
        peer = MONTHLY[other] + "/" + paths[other]
        if url not in destinations:
            raise ValueError(f"Missing transaction report on the official monthly index: {url}")
        page = official_html(get, url, lang)
        if not page.find(lambda n: n.tag == "link" and n.attrs.get("hreflang") == other and n.attrs.get("href") == peer):
            raise ValueError(f"Missing official translated transaction report: {url}")
        tabs[kind] = {"url": url, "events": transaction_rows(page, kind, lang)}
    return {"monthIndex": base, "edition": selected["edition"], "editionLabel": selected["label"],
            "editionUrl": selected["url"], "tables": tabs,
            "publishedCategoryLinks": len(destinations), "distinctCategoryLinks": len(set(destinations))}


def number(printed):
    digits = printed.replace("-", "")
    if not re.fullmatch(r"[0-9]{4,8}", digits) or not digits.lstrip("0"):
        raise ValueError(f"Invalid official corporation number: {printed}")
    return digits.lstrip("0")


def transaction_rows(page, kind, lang):
    main = page.find(lambda node: node.tag == "main")
    events = []
    if kind == "certificateNotice":
        for paragraph in main.findall(lambda n: n.tag == "p"):
            text = paragraph.text()
            identity = re.search(NOTICE_NUMBER[lang], text, re.I)
            if identity:
                dates = CERTIFICATE_DATE.findall(text)
                if len(dates) != 1:
                    raise ValueError(f"Certificate notice has ambiguous original dates: {lang}")
                events.append({"corporationNumber": number(identity[1]), "originalCertificateDate": date.fromisoformat(dates[0]).isoformat()})
    else:
        tables = main.findall(lambda node: node.tag == "table")
        if len(tables) != 1:
            raise ValueError(f"Missing unique corporation transaction table: {kind}, {lang}")
        rows = tables[0].findall(lambda node: node.tag == "tr")
        for row in rows[1:]:
            data = [field.text() for field in row.children if field.tag in {"td", "th"}]
            corporation, *names, when = data
            columns = ("legalName",) if kind == "dissolution" else ("oldLegalName", "newLegalName")
            if not all(names):
                raise ValueError(f"Missing name in corporation transaction: {kind}, {lang}, {corporation}")
            events.append({"corporationNumber": number(corporation), "effectiveDate": date.fromisoformat(when).isoformat(),
                           **dict(zip(columns, names, strict=True))})
    if not events or len(events) != len({tuple(event.values()) for event in events}):
        raise ValueError(f"Missing or duplicate corporation transactions: {kind}, {lang}")
    return events


def csv_stream(raw):
    return TextIOWrapper(BytesIO(raw), encoding="utf-8-sig", newline="")


def register(get, pair, seen, controls, scope):
    status = {lang: Counter() for lang in MONTHLY}
    source_rows = 0
    duplicate_rows = 0
    local = {}
    edition_gaps = []
    with csv_stream(get(pair["en"]["url"])) as english, csv_stream(get(pair["fr"]["url"])) as french:
        en, fr = (csv.reader(stream, strict=True) for stream in (english, french))
        headers = (next(en), next(fr))
        if not all(len(head) == 18 and tuple(head[:7]) == IDENTITY_FIELDS[lang] for lang, head in zip(MONTHLY, headers, strict=True)):
            raise ValueError(f"The corporation edition schema changed: {scope}")
        for a, b in zip_longest(en, fr):
            if a is None or b is None or len(a) != 18 or len(b) != 18 or a[:4] != b[:4] or not a[2]:
                raise ValueError(f"The bilingual snapshot differs in identity or row shape: {scope}, row {source_rows + 1}")
            entity = number(a[0])
            if b[5] != STATUS_PAIRS.get(a[5]):
                raise ValueError(f"Registry number or bilingual status conflict: {scope}, {a[0]}")
            if entity in local:
                # The publisher repeats some rows exactly; only a differing repeat is a conflict.
                if local[entity] != (tuple(a), tuple(b)):
                    raise ValueError(f"Registry number or bilingual status conflict: {scope}, {a[0]}")
                duplicate_rows += 1
                continue
            if entity in seen:
                raise ValueError(f"Registry number or bilingual status conflict: {scope}, {a[0]}")
            if (scope.startswith("active") and a[5] != "Active") or (scope.startswith("inactive") and a[5] == "Active"):
                raise ValueError(f"Scope does not agree with corporate status: {scope}, {a[0]}")
            local[entity] = (tuple(a), tuple(b))
            seen.add(entity)
            status["en"][a[5]] += 1
            status["fr"][b[5]] += 1
            source_rows += 1
            if not a[5]:
                edition_gaps.append({"corporationNumber": a[0], "field": "status", "languages": ["en", "fr"]})
            if entity in controls:
                controls[entity] = {"scope": scope, "publisherNumber": a[0], "legalNames": a[2:4],
                                    "status": {"en": a[5], "fr": b[5]}}
    if not source_rows:
        raise ValueError(f"Empty corporation scope: {scope}")
    facts = {"pairedRows": source_rows, "statuses": {lang: dict(counter) for lang, counter in status.items()},
             "publisherFieldGaps": edition_gaps}
    if duplicate_rows:
        facts["publisherDuplicateRows"] = duplicate_rows
    return facts


def collect(_scope, get):
    sources, modified = package(get)
    events = {lang: month_events(get, lang) for lang in MONTHLY}
    editions = {event["edition"] for event in events.values()}
    if len(editions) != 1:
        raise ValueError(f"Published bilingual monthly editions differ: {sorted(editions)}")
    en, fr = (events[lang]["tables"] for lang in MONTHLY)
    for kind in TRANSACTIONS:
        if en[kind]["events"] != fr[kind]["events"]:
            raise ValueError(f"Published bilingual corporation event identities differ: {kind}")
    controls = {event["corporationNumber"]: None for item in en.values() for event in item["events"]}
    seen = set()
    coverage = {scope: register(get, pair, seen, controls, scope) for scope, pair in sources.items()}
    if len(seen) < VERIFIED_PAIRED_FLOOR:
        raise ValueError(f"The paired corporation registry fell below its verified floor: "
                         f"{len(seen)} of {VERIFIED_PAIRED_FLOOR}")
    links, differences = {}, {}
    for kind, table in en.items():
        matching = unlinked = mismatched = 0
        for event in table["events"]:
            profile = controls[event["corporationNumber"]]
            if profile is None:
                unlinked += 1
            elif ((kind == "dissolution" and profile["status"]["en"] != "Dissolved") or
                    (kind == "nameChange" and event["newLegalName"] not in profile["legalNames"])):
                mismatched += 1
                differences.setdefault(kind, []).append({"event": event, "snapshot": profile})
            else:
                matching += 1
        check = "presentInSnapshot" if kind == "certificateNotice" else "snapshotAgrees"
        links[kind] = {check: matching, "absentFromSnapshot": unlinked, "snapshotDiffers": mismatched}
    return {"schemaVersion": 2, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "package": {"id": PACKAGE_ID, "metadataModified": modified, "licence": "ca-ogl-lgo", "frequency": "P1D",
                        "csvResources": sources},
            "monthly": {"edition": events["en"]["edition"], "languages": events, "snapshotComparisons": links,
                        "snapshotDifferences": differences,
                        "effectiveMonths": {kind: dict(Counter(event["effectiveDate"][:7] for event in tab["events"]))
                                            for kind, tab in en.items() if kind != "certificateNotice"}},
            "coverage": {"complete": True, "scope": ("Four bilingual bulk subsets and the "
                                                     f"{events['en']['editionLabel']} corporate transaction categories"),
                         "pairedCorporations": len(seen), "pairedFloor": VERIFIED_PAIRED_FLOOR, "bulkScopes": coverage,
                         "eventsPerLanguage": {kind: len(value["events"]) for kind, value in en.items()}}}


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
