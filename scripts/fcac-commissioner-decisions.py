#!/usr/bin/env python3
"""Archive both languages of FCAC decisions and summaries as listed by the publisher."""

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re
from urllib.parse import urljoin
from urllib.request import Request, urlopen

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "fcac-commissioner-decisions"
ORIGIN = "https://www.canada.ca"
BASE = {
    "en": ORIGIN + "/en/financial-consumer-agency/services/industry/commissioner-decisions",
    "fr": ORIGIN + "/fr/agence-consommation-matiere-financiere/services/industrie/decisions-commissaire",
}
CURRENT = {lang: url + ".html" for lang, url in BASE.items()}
HISTORICAL = {"en": BASE["en"] + "/archived-decisions.html", "fr": BASE["fr"] + "/decisions-archivees.html"}
COURT = {"en": BASE["en"] + "/court-decisions.html", "fr": BASE["fr"] + "/decisions-judiciaires.html"}
LABEL = re.compile(r"^(?:decision|décision|summary of proceeding|résumé de la procédure)\s*(?:#|n[o°])\s*([\da-z-]+)$", re.I)
SLUG = re.compile(r"(decision(?:-commissaire)?|commissioner-decision|summary-proceeding|resume-procedure)-([\da-z-]+)\.html", re.I)
MONTHS = {
    "en": "January February March April May June July August September October November December".lower().split(),
    "fr": "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split(),
}


def case_route(url, lang):
    prefix = BASE[lang] + "/"
    match = SLUG.fullmatch(url.removeprefix(prefix)) if url.startswith(prefix) else None
    if match is None:
        return None
    kind = "summary" if match[1] in {"summary-proceeding", "resume-procedure"} else "decision"
    return kind, match[2].upper()


def byte_limit(url):
    if (url in {*CURRENT.values(), *HISTORICAL.values(), *COURT.values()}
            or any(case_route(url, lang) for lang in BASE)):
        return 2_000_000
    raise ValueError(f"Unexpected FCAC source: {url}")


def fetch(url):
    limit = byte_limit(url)
    request = Request(url, headers={"User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
    with urlopen(request, timeout=35) as response:
        data = response.read(limit + 1)
        if response.status != 200 or response.geturl() != url or not 0 < len(data) <= limit:
            raise ValueError(f"Invalid FCAC response: {url}")
        return data


def document(body, lang, url):
    page = tree(body.decode("utf-8-sig"))
    html = page.find(lambda n: n.tag == "html")
    main = page.find(lambda n: n.tag == "main")
    heading = main.find(lambda n: n.tag == "h1") if main else None
    if html is None or html.attrs.get("lang") != lang or heading is None:
        raise ValueError(f"FCAC page language or main heading is missing: {url}")
    return page, main, heading.text()


def posted_date(anchor, lang):
    paragraph = anchor
    while paragraph and paragraph.tag != "p":
        paragraph = paragraph.parent
    if paragraph is None:
        return None, None
    siblings = paragraph.parent.children
    offset = siblings.index(paragraph) + 1
    next_node = siblings[offset] if offset < len(siblings) else None
    first = next_node.find(lambda n: n.tag == "li") if next_node and next_node.tag == "ul" else None
    raw = first.text() if first else None
    if raw is None:
        return None, None
    months = "|".join(MONTHS[lang])
    pattern = rf"({months}) (\d{{1,2}}), (\d{{4}})" if lang == "en" else rf"(\d{{1,2}})(?:er)? ({months}) (\d{{4}})"
    if match := re.search(pattern, raw.casefold()):
        month, day, year = match.groups() if lang == "en" else (match[2], match[1], match[3])
        return date(int(year), MONTHS[lang].index(month) + 1, int(day)).isoformat(), raw
    if match := re.fullmatch(r"(?:posted in|publi[ée]e? en) (\d{4})", raw, re.I):
        return match[1], raw
    return None, raw


def index(body, lang, url):
    _, main, _ = document(body, lang, url)
    entries = {}
    unlabelled = set()
    for anchor in main.findall(lambda n: n.tag == "a" and n.attrs.get("href")):
        target = urljoin(url, anchor.attrs["href"])
        key = case_route(target, lang)
        label = anchor.text()
        match = LABEL.fullmatch(label)
        if key is None:
            if match:
                raise ValueError(f"Unexpected route for a numbered FCAC case: {target}")
            continue
        if not label:
            unlabelled.add(target)
            continue
        # The English historical index prints this identifier with a truncated prefix.
        if lang == "en" and key == ("decision", "55719-512Q304") and label == "ecision #55719-512Q304":
            match = LABEL.fullmatch("D" + label)
        if not match or match[1].upper() != key[1] or key in entries:
            raise ValueError(f"FCAC index label or identity is inconsistent: {lang}, {label}, {target}")
        posted, raw = posted_date(anchor, lang)
        entries[key] = {"url": target, "indexLabel": label, "posted": posted, "printedDate": raw}
    links = {urljoin(url, a.attrs["href"]) for a in main.findall(lambda n: n.tag == "a" and n.attrs.get("href"))}
    if (not entries or not unlabelled <= {e["url"] for e in entries.values()}
            or (url == CURRENT[lang] and not {HISTORICAL[lang], COURT[lang]} <= links)):
        raise ValueError(f"Incomplete FCAC catalogue: {url}")
    return entries


def court_index(body, lang, url):
    _, main, _ = document(body, lang, url)
    cases = {}
    for anchor in main.findall(lambda n: n.tag == "a" and n.attrs.get("href")):
        label = anchor.text()
        if match := re.search(r"\b(20\d{2})\s+(?:FC|CF)\s+(\d+)\b", label):
            citation = f"{match[1]} FC {match[2]}"
            if citation in cases:
                raise ValueError(f"Duplicate court link in the FCAC index: {citation}")
            cases[citation] = {"label": label, "url": urljoin(url, anchor.attrs["href"])}
    if not cases:
        raise ValueError(f"The FCAC court index is empty: {url}")
    return cases


def original(body, lang, key, entry, other):
    url = entry["url"]
    page, main, title = document(body, lang, url)
    title_id = re.search(r"(?<![\w-])" + re.escape(key[1]) + r"(?![\w-])", title, re.I)
    alternates = {n.attrs["hreflang"]: n.attrs.get("href") for n in page.findall(
        lambda n: n.tag == "link" and n.attrs.get("hreflang"))}
    if not title_id or alternates.get(other) is None or len(main.text()) < 180:
        raise ValueError(f"The FCAC original does not corroborate its numbered identity: {url}")
    return {**entry, "title": title, "publishedAlternateUrl": alternates[other]}


def collect(_scope, get):
    indexed = {era: {lang: index(get(url), lang, url) for lang, url in pages.items()}
               for era, pages in (("current", CURRENT), ("historical", HISTORICAL))}
    court = {lang: court_index(get(url), lang, url) for lang, url in COURT.items()}
    if court["en"].keys() != court["fr"].keys():
        raise ValueError("The FCAC court catalogues disagree")
    decisions = []
    recorded = set()
    for era, editions in indexed.items():
        if editions["en"].keys() != editions["fr"].keys() or recorded & editions["en"].keys():
            raise ValueError(f"FCAC index coverage differs between languages or periods: {era}")
        recorded.update(editions["en"])
        for key in sorted(editions["en"]):
            originals = {}
            for lang, other in (("en", "fr"), ("fr", "en")):
                entry = editions[lang][key]
                originals[lang] = original(get(entry["url"]), lang, key, entry, other)
                if originals[lang]["publishedAlternateUrl"] != editions[other][key]["url"]:
                    raise ValueError(f"The FCAC original links a different language edition: {entry['url']}")
            dates = {lang: e["posted"] for lang, e in originals.items()}
            decisions.append({"kind": key[0], "authorityId": key[1], "period": era, "editions": originals,
                              "indexDatesAgree": dates["en"] == dates["fr"]})
    counts = Counter(f"{r['period']}-{r['kind']}" for r in decisions)
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "publications": decisions, "courtCitations": court,
            "coverage": {"complete": True, "scope": "Published FCAC current and historical decision and proceeding-summary originals plus court-index metadata",
                         "publicationsPerLanguage": len(decisions), "countsPerLanguage": dict(counts),
                         "courtReferencesPerLanguage": len(court["en"]),
                         "differingIndexedDates": sum(not r["indexDatesAgree"] for r in decisions)}}


def acquire(output):
    cached = {url: fetch(url) for url in (*CURRENT.values(), *HISTORICAL.values(), *COURT.values())}
    urls = sorted({entry["url"] for pages in (CURRENT, HISTORICAL) for lang, url in pages.items()
                   for entry in index(cached[url], lang, url).values()})
    with ThreadPoolExecutor(5) as pool:
        cached.update(zip(urls, pool.map(fetch, urls), strict=True))
    return archive_inventory(output, None, collect, cached.__getitem__, retain_complete=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    if args.output:
        print(json.dumps(acquire(args.output)["coverage"], ensure_ascii=False))
    else:
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit), ensure_ascii=False))


if __name__ == "__main__":
    main()
