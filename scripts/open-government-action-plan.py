#!/usr/bin/env python3
"""Archive Canada’s sixth Open Government Action Plan reporting dataset and trackers."""

import argparse
from collections import Counter, defaultdict
import csv
from datetime import datetime, timezone
from hashlib import md5
from io import StringIO
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import cls, tree
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "open-government-action-plan"
PORTAL = "https://open.canada.ca/data"
PACKAGE = "059f7416-cfb3-44e9-a6f8-4c5f74bd5b4f"
RESOURCE = "c515847c-9209-4841-8207-1afc412b5791"
CATALOGUE = f"{PORTAL}/api/action/package_show?id={PACKAGE}"
# The schema family has moved in both directions; fetch the generation the catalogue lists.
SCHEMA_GENERATIONS = (f"{PORTAL}/recombinant/published-schema/nap6.json",
                      f"{PORTAL}/recombinant-published-schema/nap6.json")
DATA = f"{PORTAL}/dataset/{PACKAGE}/resource/{RESOURCE}/download/nap6.csv"
TRACKERS = {"en": "https://search.open.canada.ca/nap6/", "fr": "https://rechercher.ouvert.canada.ca/pan6/"}
PERIOD = r"[0-9]{4}-(?:0[1-9]|1[0-2])"
INDICATOR = r"C[0-9]{2}\.[0-9]+\.[0-9]+"
DETAIL = re.compile(rf"record/({PERIOD}),({INDICATOR})")
PAGE_SIZE = 10


def byte_limit(url):
    if url in {CATALOGUE, DATA, *SCHEMA_GENERATIONS}:
        return 2_000_000
    for tracker in TRACKERS.values():
        if url.startswith(tracker):
            suffix = url.removeprefix(tracker)
            if not suffix or re.fullmatch(r"\?page=[1-9][0-9]*", suffix) or DETAIL.fullmatch(suffix):
                return 400_000
    raise ValueError(f"Unexpected open-government publication source: {url}")


class PortalResourceRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, stream, code, message, headers, target):
        if request.full_url in SCHEMA_GENERATIONS and target in SCHEMA_GENERATIONS:
            return super().redirect_request(request, stream, code, message, headers, target)
        address = urlsplit(target)
        expected = ("https", "opencanada.blob.core.windows.net", f"/opengovprod/resources/{RESOURCE}/nap6.csv")
        if request.full_url != DATA or (address.scheme, address.netloc, address.path) != expected:
            raise ValueError("Open-government publication redirected outside its registered download")
        return super().redirect_request(request, stream, code, message, headers, target)


def fetch(url):
    cap = byte_limit(url)
    with build_opener(PortalResourceRedirect()).open(Request(url, headers={"User-Agent": UA}), timeout=45) as response:
        body = response.read(cap + 1)
        length = response.headers.get("Content-Length")
        if response.status != 200 or not 0 < len(body) <= cap or (length and int(length) != len(body)):
            raise ValueError(f"Invalid or partial open-government publication: {url}")
    return body


def publisher_resources(body):
    payload = json.loads(body)
    result = payload["result"]
    resources = {item["id"]: item for item in result["resources"]}
    data = resources[RESOURCE]
    urls = {item["url"].rstrip("/") for item in resources.values()}
    expected = {*(tracker.rstrip("/") for tracker in TRACKERS.values())}
    schema_url = next((url for url in SCHEMA_GENERATIONS if url.rstrip("/") in urls), None)
    if (payload.get("success") is not True or result["id"] != PACKAGE or result["organization"]["name"] != "tbs-sct"
            or len(resources) != len(result["resources"]) or data["url"] != DATA or data["format"] != "CSV"
            or set(data["language"]) != set(TRACKERS) or schema_url is None or not expected <= urls):
        raise ValueError("Treasury Board catalogue lacks the expected Open Government Plan resources")
    return data, {"packageId": PACKAGE, "resourceId": RESOURCE, "licence": result["license_id"],
                  "declaredFrequency": result["frequency"], "resourceLastModified": data["last_modified"]}, schema_url


def checked_rows(raw, resource, fields):
    if len(raw) != resource["size"] or md5(raw, usedforsecurity=False).hexdigest() != resource["hash"]:
        raise ValueError("Open Government Plan CSV differs from the publisher’s declared size or checksum")
    choices = {name: fields[name]["choices"] for name in ("reporting_period", "commitments", "milestones", "indicators", "status")}
    reader = csv.DictReader(StringIO(raw.decode("utf-8-sig"), newline=""), strict=True)
    if (reader.fieldnames is None or len(reader.fieldnames) != len(fields)
            or set(reader.fieldnames) != fields.keys()):
        raise ValueError("Open Government Plan CSV columns differ from the published schema")
    histories = defaultdict(dict)
    for row in reader:
        if None in row or None in row.values() or any(row[field] not in allowed for field, allowed in choices.items()):
            raise ValueError("Open Government Plan CSV has an incomplete or unknown field")
        period = row["reporting_period"]
        key = row["indicators"]
        commitment, milestone, _ = key.split(".")
        indicator = choices["indicators"][key]
        leads = indicator["lead_dept"]
        lead_codes = [leads] if isinstance(leads, str) else leads
        if (not re.fullmatch(PERIOD, period) or not re.fullmatch(INDICATOR, key)
                or row["commitments"] != commitment or row["milestones"] != f"{commitment}.{milestone}"
                or period in histories[key] or row["indicator_lead_dept"].split(",") != lead_codes
                or not row["owner_org"] or not row["owner_org_title"]):
            raise ValueError(f"Invalid indicator identity, lead department or reporting period: {key}, {period}")
        for lang in TRACKERS:
            if row[f"indicator_{lang}"] != indicator[lang] or row[f"indicator_deadline_{lang}"] != indicator["deadline"][lang]:
                raise ValueError(f"Indicator label or deadline differs from publisher schema: {key}, {lang}")
        histories[key][period] = row
    if histories.keys() != choices["indicators"].keys():
        raise ValueError("Open Government Plan CSV does not cover all indicators in the published schema")
    return histories, choices


def language_page(body, lang):
    page = tree(body.decode("utf-8-sig"))
    html = page.find(lambda node: node.tag == "html")
    if html is None or html.attrs.get("lang") != lang:
        raise ValueError(f"Unexpected Open Government Plan page language: {lang}")
    return page


def tracker_index(lang, get, histories, status_labels):
    root = TRACKERS[lang]
    prefix = urlsplit(root).path
    page_count = (len(histories) + PAGE_SIZE - 1) // PAGE_SIZE
    entries = {}
    for number in range(1, page_count + 1):
        url = root if number == 1 else f"{root}?page={number}"
        page = language_page(get(url), lang)
        count = page.find(lambda node: node.attrs.get("data-testid") == "itemsfound")
        active = page.find(lambda node: node.attrs.get("aria-current") == "page" and "data-page" in node.attrs)
        if (count is None or count.text() != str(len(histories))
                or (page_count > 1 and (active is None or active.attrs["data-page"] != str(number)))):
            raise ValueError(f"Open Government tracker reports an unexpected count or current page: {url}")
        links = page.findall(lambda node: node.tag == "a" and node.attrs.get("href", "").startswith(prefix + "record/"))
        if len(links) != min(PAGE_SIZE, len(histories) - (number - 1) * PAGE_SIZE):
            raise ValueError(f"Open Government tracker page is incomplete: {url}")
        for link in links:
            suffix = link.attrs["href"].removeprefix(prefix)
            match = DETAIL.fullmatch(suffix)
            if match is None:
                raise ValueError(f"Unexpected Open Government tracker record path: {suffix}")
            period, key = match.groups()
            badge = link.parent.parent.parent.find(lambda node: cls(node, "label"))
            latest = max(histories.get(key, {}), default=None)
            if (key in entries or period != latest or badge is None
                    or badge.text() != status_labels[histories[key][period]["status"]][lang]):
                raise ValueError(f"Open Government tracker entry differs from the latest CSV row: {key}, {lang}")
            entries[key] = root + suffix
    if entries.keys() != histories.keys():
        raise ValueError(f"Open Government tracker misses CSV indicators: {lang}")
    return entries, page_count


def detail_controls(lang, get, histories, status_labels):
    key = min(histories, key=lambda indicator: (-len(histories[indicator]), indicator))
    expected = {period: status_labels[row["status"]][lang] for period, row in histories[key].items()}
    results = []
    for period in sorted({min(expected), max(expected)}):
        url = f"{TRACKERS[lang]}record/{period},{key}"
        page = language_page(get(url), lang)
        main = page.find(lambda node: node.tag == "main")
        heading = main.find(lambda node: node.tag == "h2" and cls(node, "panel-title")) if main else None
        if heading is None or not heading.text().startswith(key + " - "):
            raise ValueError(f"Open Government detail record identity differs: {url}")
        shown = {}
        for label in main.findall(lambda node: node.tag == "h5" and cls(node, "panel-title")):
            badge = label.parent.parent.find(lambda node: cls(node, "label"))
            if badge is None or label.text() in shown:
                raise ValueError(f"Open Government detail has an invalid reporting panel: {url}")
            shown[label.text()] = badge.text()
        if shown != expected:
            raise ValueError(f"Open Government detail history differs from the CSV: {url}")
        results.append({"indicator": key, "requestedPeriod": period, "displayedPeriods": sorted(shown), "url": url})
    return results


def collect(_scope, get):
    data_resource, catalogue, schema_url = publisher_resources(get(CATALOGUE))
    schema = json.loads(get(schema_url))
    if schema["dataset_type"] != "nap6" or len(schema["resources"]) != 1:
        raise ValueError("Unexpected Treasury Board NAP6 schema")
    fields = {field["id"]: field for field in schema["resources"][0]["fields"]}
    histories, choices = checked_rows(get(DATA), data_resource, fields)
    editions = {}
    references = {}
    for lang in TRACKERS:
        references[lang], pages = tracker_index(lang, get, histories, choices["status"])
        editions[lang] = {"index": TRACKERS[lang], "pages": pages, "indicators": len(references[lang]),
                          "exactDetailChecks": detail_controls(lang, get, histories, choices["status"])}
    periods = Counter(period for history in histories.values() for period in history)
    latest = {key: max(history) for key, history in histories.items()}
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "catalogue": catalogue, "editions": editions, "commitments": choices["commitments"],
            "milestones": choices["milestones"], "statuses": choices["status"],
            "indicators": {key: {"latestPeriod": latest[key], "updates": histories[key],
                                 "latestCitations": {lang: mapping[key] for lang, mapping in references.items()}}
                           for key in sorted(histories)},
            "coverage": {"complete": True, "scope": "Sixth Open Government Action Plan reporting CSV and both tracker indexes",
                         "commitments": len(choices["commitments"]), "milestones": len(choices["milestones"]),
                         "indicatorsPerLanguage": len(histories), "reportedUpdatesByPeriod": dict(sorted(periods.items())),
                         "latestIndicatorPeriods": dict(sorted(Counter(latest.values()).items())),
                         "latestStatuses": dict(sorted(Counter(histories[key][period]["status"] for key, period in latest.items()).items())),
                         "latestUpdatePeriod": max(periods)}}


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
