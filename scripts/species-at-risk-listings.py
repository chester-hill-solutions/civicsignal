#!/usr/bin/env python3
"""Reconcile the bilingual Species at Risk Act schedules and related registry evidence."""

import argparse
from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen
from xml.etree import ElementTree

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "species-at-risk-listings"
JUSTICE = "https://laws-lois.justice.gc.ca"
XML = {"en": f"{JUSTICE}/eng/XML/S-15.3.xml", "fr": f"{JUSTICE}/fra/XML/S-15.3.xml"}
INDEX = {"en": f"{JUSTICE}/eng/acts/S-15.3/", "fr": f"{JUSTICE}/fra/lois/S-15.3/"}
REGISTRY = {
    "en": "https://www.canada.ca/en/environment-climate-change/services/species-risk-public-registry.html",
    "fr": "https://www.canada.ca/fr/environnement-changement-climatique/services/registre-public-especes-peril.html",
}
ORDER = {lang: f"https://gazette.gc.ca/rp-pr/p2/2026/2026-11-04/html/si-tr61-{code}.html"
         for lang, code in (("en", "eng"), ("fr", "fra"))}
REG_NUMBER = {"en": "SI/2026-61", "fr": "TR/2026-61"}
REGISTRY_ORIGIN = {"en": "species-registry.canada.ca", "fr": "registre-especes.canada.ca"}
LIMS = "{http://justice.gc.ca/lims}"
XML_LANG = "{http://www.w3.org/XML/1998/namespace}lang"
PARTS = {1: (1, 2, 3, 4), 2: (1, 2), 3: (0,)}
SCHEDULE_ONE_CLASSIFICATION = {1: "extirpated", 2: "endangered", 3: "threatened", 4: "special concern"}


def byte_limit(url):
    if url in {*XML.values(), *INDEX.values(), *REGISTRY.values(), *ORDER.values()}:
        return 3_000_000
    raise ValueError(f"Unexpected Species at Risk Act source: {url}")


def fetch(url):
    maximum = byte_limit(url)
    request = Request(url, headers={"User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
    with urlopen(request, timeout=40) as response:
        data = response.read(maximum + 1)
        if response.status != 200 or response.geturl() != url or not 0 < len(data) <= maximum:
            raise ValueError(f"Invalid Species at Risk Act response: {url}")
    return data


def plain_xml(element):
    return " ".join("".join(element.itertext()).split())


def name_identity(value):
    # The XML prints the scientific parenthetical in the primary language only.
    text = re.sub(r"\([^()]*\)", "", value.casefold()).replace("œ", "oe")
    return "".join(c for c in unicodedata.normalize("NFKD", text) if c.isalnum())


def paired_names(schedule, part, en, fr):
    en, fr = name_identity(en), name_identity(fr)
    # The endorsed English and French XML editions differ in word order for this listing.
    if (schedule, part, en, fr) == (1, 3, "wolffishspotted", "louptachete"):
        en = "spottedwolffish"
    # This scientific spelling is printed inline in the primary label rather than parenthesized.
    salamander = ("ambystomaunisexualjeffersonsalamanderdependentpopulation",
                  "ambystomaunisexuepopulationdependantedelasalamandredejefferson")
    taxon = "ambystomalateralejeffersonianum"
    if (schedule, part) == (1, 2) and (en.replace(taxon, ""), fr.replace(taxon, "")) == salamander:
        en, fr = salamander
    if not en or not fr:
        raise ValueError("Empty listing name after matching normalization")
    return schedule, part, en, fr


def parse_schedulenum(label, kind):
    match = re.fullmatch(r"(?:SCHEDULE|ANNEXE|PART|PARTIE) ([1-4])", label)
    if not match:
        raise ValueError(f"Invalid {kind} printed heading: {label}")
    return int(match[1])


def parse_xml(body, lang):
    statute = ElementTree.fromstring(body)
    if statute.tag != "Statute" or statute.attrib.get(XML_LANG) != lang:
        raise ValueError(f"Unexpected Species at Risk Act XML original: {lang}")
    metadata = {"sourceUrl": XML[lang], "lastAmended": statute.attrib[LIMS + "lastAmendedDate"],
                "xmlCurrentDate": statute.attrib[LIMS + "current-date"], "editionId": statute.attrib[LIMS + "id"]}
    rows = {}
    blocks = {}
    for schedule in statute.findall("Schedule"):
        heading = schedule.find("ScheduleFormHeading/Label")
        number = parse_schedulenum(plain_xml(heading), "schedule")
        if number in blocks:
            raise ValueError(f"Repeated Species at Risk Act schedule: {number}")
        groups = schedule.findall("./DocumentInternal/Group")
        parts = {parse_schedulenum(plain_xml(g.find("GroupHeading/Label")), "part"): g for g in groups} if groups else {0: schedule}
        if tuple(parts) != PARTS[number] or (groups and len(parts) != len(groups)):
            raise ValueError(f"Unrecognized Species at Risk Act parts: {number}, {lang}")
        blocks[number] = {"printedHeading": plain_xml(heading), "sourceId": schedule.attrib[LIMS + "id"]}
        for part, section in parts.items():
            part_label = (section.find("GroupHeading/TitleText") if part else schedule.find("ScheduleFormHeading/TitleText"))
            for group in section.iter("BilingualGroup"):
                taxon_group = plain_xml(group.find("TitleText"))
                printed = [node for node in group if node.tag in {"BilingualItemEn", "BilingualItemFr"}]
                if len(printed) % 2:
                    raise ValueError(f"Unpaired listing in schedule {number}, part {part}, language {lang}")
                for ordinal, (a, b) in enumerate(zip(printed[::2], printed[1::2], strict=True), 1):
                    if a.tag != ("BilingualItemEn" if lang == "en" else "BilingualItemFr") or a.tag == b.tag:
                        raise ValueError(f"Invalid Species at Risk Act language pair: {number}, {part}, {lang}")
                    labels = {node.tag[-2:].lower(): plain_xml(node) for node in (a, b)}
                    identity = paired_names(number, part, labels["en"], labels["fr"])
                    if identity in rows:
                        raise ValueError(f"Repeated wildlife listing in schedule {number}, part {part}, language {lang}")
                    rows[identity] = {"printedLabels": labels, "taxonomicGroup": taxon_group,
                                      "printedClass": plain_xml(part_label), "sourceGroupId": group.attrib[LIMS + "id"],
                                      "ordinalWithinSourceGroup": ordinal}
    if tuple(blocks) != tuple(PARTS):
        raise ValueError(f"Missing Species at Risk Act schedules for {lang}")
    return rows, {**metadata, "schedules": {str(k): v for k, v in blocks.items()}}


def html_page(body):
    # Some Gazette boilerplate contains invalid UTF-8 bytes outside the dated decision text.
    return tree(body.decode("utf-8-sig", errors="replace"))


def justice_index(body, lang):
    page = html_page(body)
    root = page.find(lambda n: n.tag == "html")
    links = {urljoin(INDEX[lang], node.attrs["href"]) for node in page.findall(
        lambda n: n.tag == "a" and n.attrs.get("href"))}
    # The HTML edition states its consolidation horizon separately from XML's embedded date.
    if not root or not root.attrs.get("lang", "").startswith(lang) or XML[lang].casefold() not in {u.casefold() for u in links}:
        raise ValueError(f"Justice index does not cite the correct XML publication: {lang}")
    date_label = next((n.text() for n in page.findall(lambda node: node.tag == "p")
                       if re.search(r"\d{4}-\d{2}-\d{2}.*\d{4}-\d{2}-\d{2}", n.text())
                       and ("current to" in n.text().casefold() or "à jour" in n.text().casefold())), None)
    return {"url": INDEX[lang], "printedEditionDate": date_label}


def registry_reference(body, lang):
    main = html_page(body).find(lambda n: n.tag == "main")
    matches = [n for n in main.findall(lambda n: n.tag == "a" and n.attrs.get("href"))
               if REG_NUMBER[lang] in n.text()]
    if len(matches) != 1:
        raise ValueError(f"The public registry does not uniquely identify the selected decision: {lang}")
    link = matches[0]
    url = link.attrs["href"]
    address = urlsplit(url)
    ident = re.fullmatch(r"/(?:documents|documents-dossiers)/([A-Za-z0-9]+)", address.fragment)
    if (address.scheme != "https" or address.netloc != REGISTRY_ORIGIN[lang] or ident is None
            or "2026-11-04" not in link.parent.text()):
        raise ValueError(f"Unexpected species registry document route: {url}")
    return {"url": url, "registryId": ident[1], "indexTitle": link.text()}


def order_edition(body, lang):
    main = html_page(body).find(lambda n: n.tag == "main")
    heading = main.find(lambda n: n.tag == "h1")
    decision = "decides not to add" if lang == "en" else "décide de ne pas inscrire"
    dates = {"en": ("November 4, 2026", "October 23, 2026"), "fr": ("4 novembre 2026", "23 octobre 2026")}
    paragraphs = [n.text() for n in main.findall(lambda n: n.tag == "p")]
    published = any(REG_NUMBER[lang] in text and dates[lang][0] in text for text in paragraphs)
    approval = any("2026-1017" in text and dates[lang][1] in text for text in paragraphs)
    operative = [n.text() for n in main.findall(lambda n: n.tag == "li")
                 if decision in n.text().casefold() and "Morone saxatilis" in n.text()]
    if heading is None or REG_NUMBER[lang] not in heading.text() or not published or not approval or not operative:
        raise ValueError(f"Gazette order identity or decision clause disagrees: {lang}")
    return {"url": ORDER[lang], "title": heading.text(), "printedRegistration": REG_NUMBER[lang]}


def collect(_scope, get):
    en, english = parse_xml(get(XML["en"]), "en")
    fr, french = parse_xml(get(XML["fr"]), "fr")
    if en.keys() != fr.keys() or english["lastAmended"] != french["lastAmended"]:
        raise ValueError("English and French Species at Risk Act listings or amendments disagree")
    index = {lang: justice_index(get(url), lang) for lang, url in INDEX.items()}
    refs = {lang: registry_reference(get(url), lang) for lang, url in REGISTRY.items()}
    if refs["en"]["registryId"] != refs["fr"]["registryId"]:
        raise ValueError("The public registry language editions name different documents")
    editions = {lang: order_edition(get(url), lang) for lang, url in ORDER.items()}
    rows = []
    counts = Counter()
    classified = Counter()
    for identity in sorted(en):
        schedule, part, _, _ = identity
        item = {"schedule": schedule, "part": part, "editions": {"en": en[identity], "fr": fr[identity]}}
        if schedule == 1:
            item["listedClassification"] = SCHEDULE_ONE_CLASSIFICATION[part]
            classified[item["listedClassification"]] += 1
        rows.append(item)
        counts[schedule] += 1
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "actId": "S-15.3", "xmlEditions": {"en": english, "fr": french}, "actIndexes": index,
            "scheduleEntries": rows, "selectedRegistryDecision": {"registration": "SI/2026-61",
                "decision": "Do not add to Schedule 1", "orderInCouncil": "2026-1017", "decisionDate": "2026-10-23",
                "publicationDate": "2026-11-04", "registryEditions": refs, "gazetteEditions": editions},
            "coverage": {"complete": True, "scope": "All three legislative schedules and the selected bilingual registry decision",
                         "scheduleEntriesPerLanguage": {str(k): v for k, v in sorted(counts.items())},
                         "scheduleOneClassificationsPerLanguage": dict(classified),
                         "selectedRegistryDecisionEditions": len(editions)}}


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
