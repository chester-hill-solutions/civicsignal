#!/usr/bin/env python3
"""Archive Health Canada's weekly compliance extract and nightly notice API."""

import argparse
from collections import Counter
import csv
from datetime import date, datetime, timezone
from io import BytesIO, TextIOWrapper
import json
from pathlib import Path
import re
from urllib.parse import urljoin
from urllib.request import Request, urlopen
from zipfile import ZipFile

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "health-canada-notices-of-compliance"
ORIGIN = "https://www.canada.ca"
BASE = {
    "en": ORIGIN + "/en/health-canada/services/drugs-health-products/drug-products/notice-compliance/database/",
    "fr": ORIGIN + "/fr/sante-canada/services/medicaments-produits-sante/medicaments/avis-conformite/base-donnees/",
}
INDEX = {"en": BASE["en"] + "data-extract.html", "fr": BASE["fr"] + "extrait-donnees.html"}
SCHEMA = {"en": BASE["en"] + "read-file.html", "fr": BASE["fr"] + "fichier-lisez.html"}
BUNDLE = ORIGIN + "/content/dam/hc-sc/documents/services/drugs-health-products/drug-products/notice-compliance/database/noc_files.zip"
API = "https://health-products.canada.ca/api/notice-of-compliance/"
MEMBERS = {
    "QRY_MAIN": "noc_main.txt", "QRY_BRAND": "noc_brand.txt", "QRY_DIN_PRODUCT": "noc_din_product.txt",
    "QRY_PRODUCT_INGREDIENT": "noc_product_ingredient.txt", "QRY_PRODUCT_FORM": "noc_product_form.txt",
    "QRY_PRODUCT_ROUTE": "noc_product_route.txt", "QRY_VET_SPECIES": "noc_vet_species.txt",
}
LAST_UPDATE_PLACEHOLDER = "1111-11-11"


def api_url(kind, lang, identifier=None):
    base = f"{API}{kind}/?lang={lang}&type=json"
    return base if identifier is None else f"{base}&id={identifier}"


def byte_limit(url):
    if url in INDEX.values() or url in SCHEMA.values():
        return 2_000_000
    if url == BUNDLE:
        return 16_000_000
    if re.fullmatch(re.escape(API) + r"(?:noticeofcompliancemain|drugproduct)/\?lang=(?:en|fr)&type=json", url):
        return 64_000_000
    if re.fullmatch(re.escape(API) + r"noticeofcompliancemain/\?lang=(?:en|fr)&type=json&id=[1-9]\d*", url):
        return 50_000
    raise ValueError(f"Unexpected Health Canada compliance source: {url}")


def fetch(url):
    limit = byte_limit(url)
    request = Request(url, headers={"User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
    with urlopen(request, timeout=60) as response:
        body = response.read(limit + 1)
        if response.status != 200 or response.geturl() != url or not 0 < len(body) <= limit:
            raise ValueError(f"Invalid Health Canada compliance response: {url}")
    return body


def document(body, lang):
    page = tree(body.decode("utf-8-sig"))
    html = page.find(lambda node: node.tag == "html")
    if html is None or html.attrs.get("lang") != lang:
        raise ValueError(f"Unexpected Health Canada HTML language: {lang}")
    return page


def extract_index(body, lang):
    page = document(body, lang)
    dates = [m[0] for node in page.findall(lambda n: n.tag == "h2")
             if (m := re.search(r"\d{4}-\d{2}-\d{2}$", node.text()))]
    links = {urljoin(INDEX[lang], node.attrs["href"]) for node in page.findall(
        lambda n: n.tag == "a" and n.attrs.get("href"))}
    if len(dates) != 1 or not {BUNDLE, SCHEMA[lang]} <= links:
        raise ValueError(f"Incomplete Health Canada extract index: {lang}")
    return date.fromisoformat(dates[0]).isoformat()


def parse_schema(body, lang):
    page = document(body, lang)
    result = {}
    for table in page.findall(lambda n: n.tag == "table"):
        caption = table.find(lambda n: n.tag == "caption")
        if caption is None or caption.text() not in MEMBERS:
            continue
        rows = table.findall(lambda n: n.tag == "tr")
        fields = [row.children[0].text() for row in rows[1:] if row.children]
        if not fields or fields[0] != "NOC_NUMBER" or len(set(fields)) != len(fields):
            raise ValueError(f"Invalid extract table schema: {caption.text()}")
        result[caption.text()] = fields
    if result.keys() != MEMBERS.keys():
        raise ValueError(f"Incomplete extract schema: {lang}")
    return result


def notice_id(value):
    if not re.fullmatch(r"[1-9]\d*", str(value)):
        raise ValueError(f"Invalid Notice of Compliance number: {value}")
    return int(value)


def extract_date(value, edition):
    if not re.fullmatch(r"\d{2}-\d{2}-\d{2}", value):
        raise ValueError("Unknown extract authorization date format")
    prefix = "20" if int(value[:2]) <= int(edition[2:4]) else "19"
    return date.fromisoformat(prefix + value).isoformat()


def parse_zip(body, schema, edition):
    rows = {}
    with ZipFile(BytesIO(body)) as archive:
        if set(archive.namelist()) != set(MEMBERS.values()) or len(archive.infolist()) != len(MEMBERS):
            raise ValueError("Weekly compliance archive has missing or duplicate members")
        if sum(member.file_size for member in archive.infolist()) > 100_000_000:
            raise ValueError("Weekly compliance archive exceeds its expanded size bound")
        for name, member in MEMBERS.items():
            width = len(schema[name]) + (name == "QRY_BRAND")
            with TextIOWrapper(archive.open(member), encoding="utf-8-sig", newline="") as source:
                records = list(csv.reader(source, strict=True))
            if not records or any(len(row) != width for row in records):
                raise ValueError(f"Weekly compliance archive row width disagrees with schema: {member}")
            if name == "QRY_BRAND" and any(row[-1] for row in records):
                raise ValueError("Unexpected values in the weekly extract's undocumented brand column")
            rows[name] = records
    notices = {notice_id(r[0]): (extract_date(r[1], edition), r[3], r[15]) for r in rows["QRY_MAIN"]}
    if len(notices) != len(rows["QRY_MAIN"]) or any(d > edition or d < "1994-01-01" or c not in {"Y", "N"}
                                                    or s not in {"0", "1"} for d, c, s in notices.values()):
        raise ValueError("Weekly extract has duplicate notice IDs or invalid dates or flags")
    brands = {(notice_id(r[0]), notice_id(r[1])): r[2] for r in rows["QRY_BRAND"]}
    products = {(notice_id(r[0]), notice_id(r[1])): (notice_id(r[2]), r[3]) for r in rows["QRY_DIN_PRODUCT"]}
    if (len(brands) != len(rows["QRY_BRAND"]) or len(products) != len(rows["QRY_DIN_PRODUCT"])
            or any((notice, brand) not in brands for (notice, _), (brand, _) in products.items())):
        raise ValueError("Weekly extract product and brand relationships disagree")
    if any(notice_id(row[0]) not in notices for table in rows.values() for row in table):
        raise ValueError("Weekly extract contains rows with unknown notice IDs")
    for name in ("QRY_PRODUCT_INGREDIENT", "QRY_PRODUCT_FORM", "QRY_PRODUCT_ROUTE"):
        if any((notice_id(row[0]), notice_id(row[1])) not in products for row in rows[name]):
            raise ValueError(f"Weekly extract references missing product IDs: {name}")
    summary = {
        "edition": edition, "noticeDateRange": [min(x[0] for x in notices.values()), max(x[0] for x in notices.values())],
        "tableRows": {MEMBERS[n]: len(table) for n, table in rows.items()},
        "identicalSourceRows": {MEMBERS[n]: len(table) - len({tuple(r) for r in table}) for n, table in rows.items()},
        "undocumentedEmptyBrandColumnRows": len(brands),
    }
    return notices, products, summary


def parse_api(body, kind):
    """Parse one nightly API inventory. An empty list is an honest gap, not a
    crash: the caller records it and marks coverage incomplete."""
    items = json.loads(body)
    if not isinstance(items, list):
        raise ValueError(f"Expected a notice API inventory list: {kind}")
    records = {}
    for item in items:
        key = notice_id(item["noc_number"])
        if kind == "drugproduct":
            key = (key, notice_id(item["noc_br_product_id"]))
            notice_id(item["noc_br_brand_id"])
            if not isinstance(item["noc_br_din"], str) or not isinstance(item["noc_br_brandname"], str):
                raise ValueError("The nightly product API did not return its printed text fields")
        else:
            date.fromisoformat(item["noc_date"])
            date.fromisoformat(item["noc_last_update_date"])
            if item["noc_active_status"] not in {"0", "1"} or item["noc_status_with_conditions"] not in {"Y", "N"}:
                raise ValueError("The nightly notice API returned an unsupported notice status")
        if key in records:
            raise ValueError(f"Duplicate nightly compliance record: {key}")
        records[key] = item
    return records


def degraded_fields(empty):
    """Coverage fields for an honest degraded inventory: the gap is named and
    the packet is never marked complete."""
    if not empty:
        return {}
    return {"reason": "empty nightly API inventory: " + ", ".join(empty), "emptyApiInventories": empty}


def cross_check_inventories(api_records):
    """Compare the four nightly inventories. Empty inventories are a recorded
    gap, never a silent completion; disagreement between populated editions is
    still an error."""
    en = api_records["noticeofcompliancemain"]["en"]
    fr = api_records["noticeofcompliancemain"]["fr"]
    products = api_records["drugproduct"]["en"]
    empty = sorted(f"{kind}/{lang}" for kind, by_language in api_records.items()
                   for lang, records in by_language.items() if not records)
    if en and fr and (en.keys() != fr.keys() or any(status_fields(en[k]) != status_fields(fr[k]) for k in en)):
        raise ValueError("Bilingual nightly inventories or product links disagree")
    if en and fr and products and (products != api_records["drugproduct"]["fr"] or any(k[0] not in en for k in products)):
        raise ValueError("Bilingual nightly inventories or product links disagree")
    return en, fr, products, empty


def status_fields(row):
    return row["noc_date"], row["noc_status_with_conditions"], row["noc_active_status"]


def collect(_scope, get):
    editions = {lang: extract_index(get(url), lang) for lang, url in INDEX.items()}
    schemas = {lang: parse_schema(get(url), lang) for lang, url in SCHEMA.items()}
    if editions["en"] != editions["fr"] or schemas["en"] != schemas["fr"]:
        raise ValueError("Bilingual weekly extract dates or schemas disagree")
    old, old_products, weekly = parse_zip(get(BUNDLE), schemas["en"], editions["en"])
    api_records = {kind: {lang: parse_api(get(api_url(kind, lang)), kind) for lang in INDEX}
                   for kind in ("noticeofcompliancemain", "drugproduct")}
    en, fr, products, empty = cross_check_inventories(api_records)
    degraded = bool(empty)
    newest = max(en, key=lambda k: (en[k]["noc_date"], k)) if en else None
    lookup_sources = []
    for ident in (sorted({min(en), newest}) if en and fr else []):
        for lang, records in (("en", en), ("fr", fr)):
            url = api_url("noticeofcompliancemain", lang, ident)
            if json.loads(get(url)) != records[ident]:
                raise ValueError(f"Exact notice lookup disagrees with its nightly inventory: {url}")
            lookup_sources.append(url)
    shared_notices = old.keys() & en.keys()
    shared_products = old_products.keys() & products.keys()
    changed_products = []
    for key in sorted(shared_products):
        weekly_brand, weekly_din = old_products[key]
        server = products[key]
        if (weekly_brand, weekly_din) != (notice_id(server["noc_br_brand_id"]), server["noc_br_din"]):
            changed_products.append({"noticeNumber": key[0], "productId": key[1], "weeklyBrandId": weekly_brand,
                                     "nightlyBrandId": server["noc_br_brand_id"], "weeklyDin": weekly_din,
                                     "nightlyDin": server["noc_br_din"]})
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "weekly": weekly, "nightlyExactLookupSources": lookup_sources,
            "noticeInventory": [{"noticeNumber": key, "authorizationDate": en[key]["noc_date"],
                                 "active": en[key]["noc_active_status"] == "1",
                                 "withConditions": en[key]["noc_status_with_conditions"] == "Y"}
                                for key in sorted(en)] if en else [],
            "crossEditionDifferences": {"nightlyOnlyNotices": sorted(en.keys() - old.keys()),
                                        "weeklyOnlyNotices": sorted(old.keys() - en.keys()),
                                        "changedNoticeDatesOrFlags": [k for k in sorted(shared_notices)
                                                                       if old[k] != status_fields(en[k])],
                                        "nightlyOnlyProducts": sorted([*key] for key in products.keys() - old_products.keys()),
                                        "weeklyOnlyProducts": sorted([*key] for key in old_products.keys() - products.keys()),
                                        "sharedProductFieldDifferences": changed_products},
            "coverage": {"complete": not degraded,
                         "scope": "Health Canada weekly extract and nightly public notice and drug-product API inventories",
                         "weeklyNotices": len(old), "weeklyProducts": len(old_products),
                         "nightlyNoticesPerLanguage": len(en), "nightlyProductsPerLanguage": len(products),
                         "nightlyNoticeDateRange": [min(r["noc_date"] for r in en.values()), en[newest]["noc_date"]] if en else None,
                         "nightlyNoticesByActiveStatus": dict(Counter(row["noc_active_status"] for row in en.values())),
                         "nightlyPlaceholderUpdateDates": sum(r["noc_last_update_date"] == LAST_UPDATE_PLACEHOLDER
                                                               for r in en.values()),
                         **degraded_fields(empty)}}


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
