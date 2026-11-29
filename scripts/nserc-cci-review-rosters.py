#!/usr/bin/env python3
"""Archive the bilingual CCI roster inventory and current NSERC review policies."""

import argparse
from collections import Counter
from datetime import datetime, timezone
from importlib import import_module
import json
from pathlib import Path
import re
from unicodedata import normalize
from urllib.parse import urljoin
from urllib.request import Request, build_opener

from lib.html_tree import cls
from lib.parliament_intake import archive_inventory, replay_inventory


base = import_module("nserc-review-committees")
COLLECTION = "nserc-cci-review-rosters"
ROSTER_PATHS = {"en": "/en/funding/review-committee/", "fr": "/fr/financement/comite-evaluation/"}
GUIDE_PATHS = {"en": "/en/funding-opportunity/", "fr": "/fr/possibilite-de-financement/"}
ADDITIONAL_GUIDES = {
    "en": ("college-and-community-social-innovation-fund-grants", "mobilize-grants"),
    "fr": ("subventions-du-fonds-dinnovation-sociale-destine-aux-colleges-et-aux", "subventions-de-mobilisation"),
}
POLICIES = {
    "membership": {
        "en": "/en/guidelines-governing-membership-nsercs-peer-review-committees",
        "fr": "/fr/lignes-directrices-sur-la-composition-des-comites-devaluation-par-les-pairs-du-crsng",
    },
    "conflict-of-interest": {
        "en": "/en/conflict-interest-and-confidentiality-agreement-review-committee-members-external-reviewers-and",
        "fr": "/fr/accord-sur-les-conflits-dinterets-et-la-confidentialite-pour-les-membres-des-comites-devaluation",
    },
    "appeals": {
        "en": "/en/appeals-nserc-funding-decisions",
        "fr": "/fr/appel-dune-decision-relative-une-demande-de-financement-du-crsng",
    },
}
ROLES = {
    "en": {"chair": "chair", "co-chair": "co-chair", "member": "member", "members": "member", "staff": "staff",
           "program officers": "program-officer"},
    "fr": {"président(e)": "chair", "président": "chair", "co-président(e)": "co-chair", "membre": "member",
           "membres": "member", "membre du personnel": "staff", "administratrices de programme": "program-officer"},
}
CAPTIONS = {"en": "Peer Review Committee membership", "fr": "Composition du comité d’évaluation par les pairs"}
FIELDS = {
    "en": ("Competition year", "Committee ID", "Program type", "College and Community Innovation"),
    "fr": ("Année de l’appel d’offres compétitif", "Identification du comité", "Type de programme",
           "Programme d’innovation dans les collèges et la communauté"),
}


def listed_route(url, path):
    return bool(re.fullmatch(re.escape(base.ORIGIN + path) + r"[a-z0-9-]+", url))


def byte_limit(url):
    if (url in base.REVIEWERS.values() or any(url == base.ORIGIN + path for paths in POLICIES.values() for path in paths.values())
            or any(listed_route(url, path) for path in (*ROSTER_PATHS.values(), *GUIDE_PATHS.values()))):
        return base.MAX_PAGE_BYTES
    raise ValueError(f"Unexpected NSERC CCI source: {url}")


def fetch(url):
    bound = byte_limit(url)
    request = Request(url, headers={"Accept": "text/html", "User-Agent": "CivicSignal NSERC CCI intake/1.0"})
    with build_opener(base.NoRedirect()).open(request, timeout=30) as response:
        if response.status != 200 or response.geturl() != url or response.headers.get_content_type() != "text/html":
            raise ValueError(f"Unexpected NSERC CCI response: {url}")
        raw = response.read(bound + 1)
    if not 0 < len(raw) <= bound:
        raise ValueError(f"NSERC CCI response is empty or too large: {url}")
    return raw


def linked_pages(main, url, path):
    links = {}
    for node in main.findall(lambda item: item.tag in ("a", "gcds-link") and item.attrs.get("href")):
        target = urljoin(url, node.attrs["href"])
        if listed_route(target, path):
            label = node.text()
            if not label:
                raise ValueError(f"NSERC CCI link has no label: {target}")
            labels = links.setdefault(target, [])
            if label not in labels:
                labels.append(label)
    return links


def person(name, label, affiliation, language):
    role = ROLES[language].get(label.casefold())
    if not role or not name:
        raise ValueError("NSERC CCI roster has an unsupported role or missing name")
    return {"name": name, "role": role, "publisherRole": label, "affiliation": affiliation or None}


def table_members(table, language):
    members = []
    role_remaining = affiliation_remaining = 0
    role = affiliation = None
    for row in table.findall(lambda item: item.tag == "tr"):
        cells = [cell for cell in row.children if cell.tag in ("th", "td")]
        if cells and all(cell.tag == "th" and cell.attrs.get("scope") == "col" for cell in cells):
            continue
        if role_remaining == 0:
            if not cells or cells[0].tag != "th":
                raise ValueError("NSERC CCI roster table row has no role")
            heading = cells.pop(0)
            role, role_remaining = heading.text(), int(heading.attrs.get("rowspan", "1"))
        if len(cells) != (1 if affiliation_remaining else 2) or any(cell.tag != "td" for cell in cells):
            raise ValueError("NSERC CCI roster table row has an invalid name or affiliation column")
        if affiliation_remaining == 0:
            affiliation, affiliation_remaining = cells[1].text(), int(cells[1].attrs.get("rowspan", "1"))
        if role_remaining < 1 or affiliation_remaining < 1:
            raise ValueError("Invalid NSERC CCI role or affiliation row span")
        members.append(person(cells[0].text(), role, affiliation, language))
        role_remaining -= 1
        affiliation_remaining -= 1
    if role_remaining or affiliation_remaining:
        raise ValueError("NSERC CCI roster table ends within a row span")
    return members


def roster_members(main, language):
    labels = main.findall(lambda item: item.tag == "span" and cls(item, "label"))
    tables = [table for table in main.findall(lambda item: item.tag == "table")
              if (caption := table.find(lambda item: item.tag == "caption")) and caption.text() == CAPTIONS[language]]
    if (labels and tables) or len(tables) > 1:
        raise ValueError("Ambiguous NSERC CCI roster layout")
    if tables:
        members = table_members(tables[0], language)
    else:
        members = []
        for label in labels:
            card = label.parent
            names = [child for child in card.children if child.tag == "b"] if card and card.tag == "p" else []
            if len(names) != 1:
                raise ValueError("NSERC CCI roster contains a malformed person card")
            # The main paragraph contains the name and label before the affiliation line.
            affiliation = card.text().removeprefix(names[0].text()).strip()
            if not affiliation.startswith(label.text()):
                raise ValueError("NSERC CCI roster has an unexpected role position")
            affiliation = affiliation.removeprefix(label.text()).strip(" \n,;—–")
            members.append(person(names[0].text(), label.text(), affiliation, language))
    if not members or len(member_ids(members)) != len(members):
        raise ValueError("NSERC CCI roster has no members or has duplicate person-role rows")
    return members


def member_ids(rows):
    return {(" ".join(normalize("NFC", row["name"]).split()), row["role"]) for row in rows}


def roster(raw, url, language, label):
    root, main, alternates, modified = base._page(raw, url, language)
    year_field, id_field, type_field, program = FIELDS[language]
    year = base._field_value(main, year_field)
    committee_id = base._field_value(main, id_field)
    program_type = base._field_value(main, type_field)
    title = root.find(lambda item: item.tag == "span" and cls(item, "field--name-title"))
    if (not year or not re.fullmatch(r"20\d{2}", year) or not title or program not in title.text()
            or not committee_id or not program_type or program not in program_type):
        raise ValueError(f"NSERC CCI roster lacks published program, year or identity: {url}")
    return {"url": url, "labelInIndex": label, "title": title.text(), "publisherCommitteeId": committee_id,
            "competitionYear": int(year), "programType": program_type, "modifiedDate": modified,
            "alternates": alternates, "programGuideLinks": linked_pages(main, url, GUIDE_PATHS[language]),
            "members": roster_members(main, language)}


def policy(raw, url, language):
    root, main, alternates, modified = base._page(raw, url, language)
    title = root.find(lambda item: item.tag == "title")
    if not title or len(main.text()) < 400:
        raise ValueError(f"NSERC policy or guide returned no complete publisher content: {url}")
    return {"url": url, "title": title.text(), "modifiedDate": modified, "alternates": alternates}


def program_guide(raw, url, language):
    _, main, _, _ = base._page(raw, url, language)
    return {**policy(raw, url, language), "rosterLinks": linked_pages(main, url, ROSTER_PATHS[language])}


def collect(_scope, acquire):
    indexes, editions = {}, {}
    for language, url in base.REVIEWERS.items():
        raw = acquire(url)
        _, main, _, _ = base._page(raw, url, language)
        listed = linked_pages(main, url, ROSTER_PATHS[language])
        if not listed:
            raise ValueError(f"NSERC CCI reviewer index contains no roster links: {url}")
        indexes[language] = {**base._reviewers(raw, url, language), "listedRosters": listed}
        editions[language] = {link: roster(acquire(link), link, language, labels[0]) for link, labels in listed.items()}
    remaining = dict(editions["fr"])
    pairs = []
    for url, english in editions["en"].items():
        french = remaining.pop(english["alternates"].get("fr"), None)
        if not french or french["alternates"].get("en") != url or english["competitionYear"] != french["competitionYear"]:
            raise ValueError(f"NSERC CCI roster lacks a reciprocal same-year source: {url}")
        if member_ids(english["members"]) != member_ids(french["members"]):
            raise ValueError(f"NSERC CCI language editions have different person-role records: {url}")
        pairs.append({"competitionYear": english["competitionYear"], "editions": {"en": english, "fr": french}})
    if remaining:
        raise ValueError("The French NSERC CCI roster index has unmatched roster links")

    rules = {}
    for kind, paths in POLICIES.items():
        rules[kind] = {lang: policy(acquire(base.ORIGIN + path), base.ORIGIN + path, lang) for lang, path in paths.items()}
        english, french = rules[kind]["en"], rules[kind]["fr"]
        if english["alternates"].get("fr") != french["url"] or french["alternates"].get("en") != english["url"]:
            raise ValueError(f"NSERC policies lack reciprocal publisher language links: {kind}")
    guides = {}
    for pair in pairs:
        for lang, row in pair["editions"].items():
            for url in row["programGuideLinks"]:
                if url not in guides:
                    guides[url] = program_guide(acquire(url), url, lang)
    for lang, slugs in ADDITIONAL_GUIDES.items():
        for slug in slugs:
            url = base.ORIGIN + GUIDE_PATHS[lang] + slug
            if url not in guides:
                guides[url] = program_guide(acquire(url), url, lang)
    for url, guide in guides.items():
        if any(not guides.get(alt) or url not in guides[alt]["alternates"].values() for alt in guide["alternates"].values()):
            raise ValueError(f"Published CCI roster program guide lacks its reciprocal edition: {url}")
    counts = {lang: dict(Counter(member["role"] for row in editions[lang].values() for member in row["members"]))
              for lang in editions}
    no_affiliation = {lang: sum(member["affiliation"] is None for row in editions[lang].values() for member in row["members"])
                      for lang in editions}
    return {"collection": COLLECTION, "schemaVersion": 1, "observedAt": datetime.now(timezone.utc).isoformat(),
            "coverage": {"complete": True, "bilingualRosterPairs": len(pairs),
                         "competitionYears": sorted({row["competitionYear"] for row in pairs}),
                         "rolesByLanguage": counts, "missingAffiliationsByLanguage": no_affiliation,
                         "bilingualPolicyPairs": len(rules), "programGuideEditions": len(guides)},
            "reviewerIndexes": indexes, "rosters": pairs, "currentPublisherPolicies": rules, "currentProgramGuides": guides}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--output", type=Path)
    modes.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        if args.output:
            archive_inventory(args.output, None, collect, fetch, retain_complete=True)
        checked = replay_inventory(args.output or args.verify_archive, COLLECTION, collect, byte_limit)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))
    print(json.dumps(checked, ensure_ascii=False))


if __name__ == "__main__":
    main()
