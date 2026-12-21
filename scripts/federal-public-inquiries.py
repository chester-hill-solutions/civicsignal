#!/usr/bin/env python3
"""Archive the PCO commission register and selected official inquiry link indexes."""

import argparse
from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import re
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "federal-public-inquiries"
PCO = {"en": "https://www.canada.ca/en/privy-council/services/commissions-inquiry.html",
       "fr": "https://www.canada.ca/fr/conseil-prive/services/commissions-enquete.html"}
ORDER = {"en": "https://publicorderemergencycommission.ca/final-report/",
         "fr": "https://commissionsurletatdurgence.ca/rapport-final/"}
HOGUE = {
    "en": {
        "home": "https://foreigninterferencecommission.ca/",
        "mandate": "/about/commission-mandate",
        "procedure": "/documents/procedural-documents",
        "hearings": "/public-hearings",
        "report": "/reports/final-report",
        "response": "https://www.canada.ca/en/democratic-institutions/news/2025/01/statement-from-minister-sahota-and-minister-mcguinty-on-the-final-report-from-the-commissioner-for-the-public-inquiry-into-foreign-interference-in-.html",
        "release": "/news/article/commission-releases-final-report-on-foreign-interference",
    },
    "fr": {
        "home": "https://commissioningerenceetrangere.ca/",
        "mandate": "/a-propos/mandat-de-la-commission",
        "procedure": "/documents/documents-proceduraux",
        "hearings": "/audiences-publiques",
        "report": "/rapports/rapport-final",
        "response": "https://www.canada.ca/fr/institutions-democratiques/nouvelles/2025/01/declaration-de-la-ministre-sahota-et-du-ministre-mcguinty-sur-le-rapport-final-de-la-commissaire-chargee-de-lenquete-publique-sur-lingerence-etrang.html",
        "release": "/nouvelles/article/la-commission-publie-son-rapport-final-sur-ingerence-etrangere",
    },
}
FIELDS = ("commission", "report", "printedDate", "chair", "commissioners", "printedLanguage",
          "originalCommissionName", "notes")
# The publisher dropped the Commissioners and Original commission name columns;
# both generations are accepted so retained archives still replay.
LAYOUTS = {
    "en": (
        (("Name of commission", "Title of report", "Date", "Chair", "Commissioners", "Language",
          "Original commission name", "Notes"), FIELDS),
        (("Name of commission", "Title of report", "Date", "Chair", "Language", "Notes"),
         ("commission", "report", "printedDate", "chair", "printedLanguage", "notes")),
    ),
    "fr": (
        (("Nom de la commission", "Titre du rapport", "Date", "Président(e)", "Commissaires", "Langue",
          "Titre original de la commission", "Notes"), FIELDS),
        (("Nom de la commission", "Titre du rapport", "Date", "Président(e)", "Langue", "Notes"),
         ("commission", "report", "printedDate", "chair", "printedLanguage", "notes")),
    ),
}
PROCEDURES = {"en": "/Procedural_Documents/", "fr": "/Documents_proceduraux/"}
HEARING_PATTERN = {"en": r"Day (\d+) - (.+)", "fr": r"Jour (\d+) - (.+)"}
HEARING_CONTROLS = {
    "en": {"21": ("/public-hearings/day-21-september-24", "September 24, 2024", "2024-09-24")},
    "fr": {"7": ("/audiences-publiques/jour-6-28-mars", "28 mars 2024", "2024-03-28"),
           "9": ("/audiences-publiques/jour-8-2-avril-1", "3 avril", "2024-04-03"),
           "21": ("/audiences-publiques/jour-21-21-septembre", "24 septembre, 2024", "2024-09-24")},
}


def hogue_url(lang, kind):
    return urljoin(HOGUE[lang]["home"], HOGUE[lang][kind])


def byte_limit(url):
    hearing_pages = {urljoin(HOGUE[lang]["home"], control[0])
                     for lang, controls in HEARING_CONTROLS.items() for control in controls.values()}
    if url in (*PCO.values(), *ORDER.values(), *hearing_pages) or any(
            url == hogue_url(lang, kind) for lang in HOGUE for kind in HOGUE[lang] if kind != "release"):
        return 1_000_000
    raise ValueError(f"Unexpected inquiry source: {url}")


class ExactURL(HTTPRedirectHandler):
    def redirect_request(self, *_args):
        return None


def fetch(url):
    limit = byte_limit(url)
    with build_opener(ExactURL()).open(Request(url, headers={"User-Agent": UA}), timeout=35) as response:
        raw = response.read(limit + 1)
        length = response.headers.get("Content-Length")
        if response.status != 200 or not 0 < len(raw) <= limit or (length and int(length) != len(raw)):
            raise ValueError(f"Incomplete inquiry response: {url}")
    return raw


def official_page(get, url, lang, heading="h1"):
    page = tree(get(url).decode("utf-8-sig"))
    html = page.find(lambda node: node.tag == "html")
    title = page.find(lambda node: node.tag == heading)
    if html is None or html.attrs.get("lang", "").split("-")[0] != lang or title is None or not title.text():
        raise ValueError(f"Inquiry source lost its title or language: {url}")
    return page


def links(node, url):
    found = node.findall(lambda a: a.tag == "a" and a.attrs.get("href"))
    return [{"label": a.text(), "citationUrl": urljoin(url, a.attrs["href"])} for a in found
            if urlsplit(urljoin(url, a.attrs["href"])).scheme in {"http", "https"}]


def catalogue(get, lang):
    url = PCO[lang]
    page = official_page(get, url, lang)
    other = PCO["fr" if lang == "en" else "en"]
    if not page.find(lambda n: n.tag == "link" and n.attrs.get("hreflang") and n.attrs.get("href") == other):
        raise ValueError(f"PCO index is missing its other language: {url}")
    table = page.find(lambda n: n.tag == "table" and "wb-tables" in n.attrs.get("class", "").split())
    if table is None:
        raise ValueError("Missing PCO commission register")
    header, *rows = table.findall(lambda n: n.tag == "tr")
    labels = tuple(c.text() for c in header.children if c.tag == "th")
    fields = next((fields for expected, fields in LAYOUTS[lang] if labels == expected), None)
    if fields is None or not rows:
        raise ValueError(f"PCO index layout changed: {url}")
    absent = tuple(field for field in FIELDS if field not in fields)
    records = []
    for ordinal, row in enumerate(rows, 1):
        cells = [c for c in row.children if c.tag == "td"]
        # The register closes with one table-wide endnote row, not a publication.
        if (len(cells) == 1 and cells[0].attrs.get("colspan") == str(len(fields))
                and cells[0].text().startswith(("Endnote", "Note de bas de page"))):
            continue
        record = {**{field: "" for field in absent}, **dict(zip(fields, (cell.text() for cell in cells), strict=True))}
        if not record["commission"] or not record["printedDate"]:
            raise ValueError(f"PCO index is missing identity fields: {lang}, row {ordinal}")
        citations = [dict(link, field=field) for field, cell in zip(fields, cells, strict=True)
                     for link in links(cell, url)]
        records.append(dict(record, indexRow=ordinal, links=citations))
    return records, absent


def report_identity(url):
    """Pair LAC's explicit original report stems, plus the reciprocally linked emergency report."""
    if url in ORDER.values():
        return "public-order-emergency-commission-final-report"
    source = urlsplit(url)
    if source.hostname != "epe.lac-bac.gc.ca":
        return None
    match = re.fullmatch(r"(.*/)([^/]+?)-(?:eng|fra|ef)/\2-(?:eng|fra)\.htm", source.path)
    return match[1] + match[2] if match else None


def pair_catalogues(records):
    candidates = {}
    for lang, rows in records.items():
        candidates[lang] = {}
        for row in rows:
            identities = {report_identity(link["citationUrl"]) for link in row["links"]}
            for identity in identities - {None}:
                candidates[lang].setdefault(identity, []).append(row["indexRow"])
    pairs = {}
    for identity in sorted(candidates["en"].keys() & candidates["fr"].keys()):
        en, fr = (candidates[lang][identity] for lang in PCO)
        if len(en) == len(fr) == 1:
            pairs[identity] = {"en": en[0], "fr": fr[0]}
    return pairs


def volume_links(page, url, pattern, total):
    volumes = {}
    for link in links(page, url):
        pdf = link["citationUrl"]
        match = re.search(pattern, urlsplit(pdf).path, re.IGNORECASE)
        if match is None or urlsplit(pdf).hostname != urlsplit(url).hostname:
            continue
        number = int(match[1])
        if number in volumes and volumes[number] != pdf:
            raise ValueError(f"Inquiry lists competing final volumes: {url}, {number}")
        volumes[number] = pdf
    if set(volumes) != set(range(1, total + 1)):
        raise ValueError(f"Inquiry final report volume links are incomplete: {url}")
    return {str(number): volumes[number] for number in sorted(volumes)}


def published_hearings(page, url, lang):
    hearings = {}
    for link in links(page, url):
        label = re.fullmatch(HEARING_PATTERN[lang], link["label"])
        if label is None or not link["citationUrl"].startswith(url + "/"):
            continue
        number = int(label[1])
        if number in hearings:
            raise ValueError(f"Duplicate printed hearing day: {lang}, {number}")
        slug = urlsplit(link["citationUrl"]).path.rsplit("/", 1)[-1]
        slug_day = re.match(r"(?:day|jour)-(\d+)(?:-|$)", slug)
        hearings[number] = dict(link, indexDateLabel=label[2], slugDay=int(slug_day[1]) if slug_day else None)
    if set(hearings) != set(range(1, 40)):
        raise ValueError(f"Official index no longer lists all 39 hearing days: {lang}")
    return {str(number): hearings[number] for number in sorted(hearings)}


def hogue_index(get, lang):
    urls = {kind: hogue_url(lang, kind) for kind in HOGUE[lang]}
    pages = {kind: official_page(get, url, lang) for kind, url in urls.items() if kind != "release"}
    home = {link["citationUrl"]: link["label"] for link in links(pages["home"], urls["home"])}
    if not {urls[k] for k in ("mandate", "procedure", "hearings", "report", "release")} <= home.keys():
        raise ValueError(f"Public inquiry home no longer cites all selected source indexes: {lang}")
    release_date = "January 28, 2025" if lang == "en" else "28 janvier 2025"
    issued = pages["response"].find(lambda n: n.tag == "meta" and n.attrs.get("name") == "dcterms.issued")
    if (release_date not in home[urls["release"]] or issued is None or issued.attrs.get("content") != "2025-01-28"
            or urls["report"] not in {link["citationUrl"] for link in links(pages["response"], urls["response"])}):
        raise ValueError(f"The official final release and response no longer reconcile: {lang}")
    mandate = {}
    for link in links(pages["mandate"], urls["mandate"]):
        decree = re.search(r"20\d{2}-\d{4}", link["label"])
        if decree and urlsplit(link["citationUrl"]).hostname in {"orders-in-council.canada.ca", "decrets.canada.ca"}:
            mandate[decree[0]] = link["citationUrl"]
    if not {"2023-0882", "2024-1210"} <= mandate.keys():
        raise ValueError(f"Missing establishing or final amending order: {lang}")
    procedures = [link for link in links(pages["procedure"], urls["procedure"])
                  if PROCEDURES[lang] in link["citationUrl"] and link["citationUrl"].lower().endswith(".pdf")]
    if not procedures or len(procedures) != len({link["citationUrl"] for link in procedures}):
        raise ValueError(f"Inquiry procedure index is empty or duplicated: {lang}")
    volumes = volume_links(pages["report"], urls["report"], r"/(?:[^/]*vol[._]+|(?:report|rapport)_volume_)(\d+)[^/]*\.pdf$", 7)
    hearings = published_hearings(pages["hearings"], urls["hearings"], lang)
    return {"sourceUrls": urls, "finalReportReleasedAt": "2025-01-28", "mandateOrders": mandate,
            "procedureLinks": procedures, "hearingDays": hearings, "finalReportVolumeLinks": volumes}


def check_hearing_routes(get, hogue):
    headings = {"en": "Day {} of Public Hearings", "fr": "Jour {} des Audiences publiques"}
    for lang, controls in HEARING_CONTROLS.items():
        other = "fr" if lang == "en" else "en"
        for number, (route, date_label, day) in controls.items():
            row = hogue[lang]["hearingDays"][number]
            url = urljoin(HOGUE[lang]["home"], route)
            if row["citationUrl"] != url:
                raise ValueError(f"Controlled hearing route changed: {lang}, {number}")
            page = official_page(get, url, lang, heading="h2")
            partner = hogue[other]["hearingDays"][number]["citationUrl"]
            if (not page.find(lambda n: n.tag == "h2" and n.text() == headings[lang].format(number))
                    or not page.find(lambda n: n.tag == "link" and n.attrs.get("hreflang") and n.attrs.get("href") == partner)):
                raise ValueError(f"Hearing page identity or official counterpart differs: {url}")
            transcripts = [link for link in links(page, url) if link["citationUrl"].lower().endswith(".pdf")
                           and f"Volume {number} " in link["label"] and date_label in link["label"]]
            if len(transcripts) != 3 or len({link["citationUrl"] for link in transcripts}) != 3:
                raise ValueError(f"Controlled hearing page lacks its three transcript citations: {url}")
            row.update({"verifiedHearingDate": day, "publisherCounterpartUrl": partner, "transcriptLinks": transcripts})


def collect(_scope, get):
    records, order, hogue = {}, {}, {}
    absent_fields = {}
    for lang in PCO:
        records[lang], absent_fields[lang] = catalogue(get, lang)
        if not any(link["citationUrl"] == ORDER[lang] for row in records[lang] for link in row["links"]):
            raise ValueError(f"Public Order Emergency Commission final report is not cited by PCO: {lang}")
        page = official_page(get, ORDER[lang], lang)
        other = ORDER["fr" if lang == "en" else "en"]
        if not page.find(lambda n: n.tag == "link" and n.attrs.get("hreflang") and n.attrs.get("href") == other):
            raise ValueError(f"Public Order Emergency Commission index lost its counterpart: {lang}")
        order[lang] = volume_links(page, ORDER[lang], r"/Final-Report/Vol-(\d+)-[^/]+\.pdf$", 5)
        hogue[lang] = hogue_index(get, lang)
    if len(records["en"]) != len(records["fr"]):
        raise ValueError("The two PCO registers disagree on the publication row count")
    if hogue["en"]["mandateOrders"].keys() != hogue["fr"]["mandateOrders"].keys():
        raise ValueError("Official inquiry mandate order IDs differ across languages")
    check_hearing_routes(get, hogue)
    pairs = pair_catalogues(records)
    counts = {}
    for lang, rows in records.items():
        link_count = Counter(link["citationUrl"] for row in rows for link in row["links"])
        counts[lang] = {"registerRows": len(rows), "linkedRegisterRows": sum(bool(row["links"]) for row in rows),
                        "registerLinkOccurrences": sum(link_count.values()), "distinctRegisterLinks": len(link_count),
                        **({"registerFieldsAbsent": list(absent_fields[lang])} if absent_fields[lang] else {}),
                        "emergencyReportVolumes": len(order[lang]), "hogueFinalReportVolumes": len(hogue[lang]["finalReportVolumeLinks"]),
                        "hogueProcedureDocuments": len(hogue[lang]["procedureLinks"]),
                        "hogueHearingDays": len(hogue[lang]["hearingDays"]),
                        "hogueHearingDetailControls": len(HEARING_CONTROLS[lang]),
                        "hogueHearingSlugDayDisagreements": [int(number) for number, row in hogue[lang]["hearingDays"].items()
                                                            if int(number) != row["slugDay"]]}
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "registerUrls": PCO, "register": records, "registerReportPairs": pairs, "emergencyReportIndexUrls": ORDER,
            "emergencyReportVolumeLinks": order, "hogue": hogue,
            "coverage": {"complete": True, "scope": "The PCO register and two named inquiry publication indexes",
                         "languages": counts, "registerSourceReportPairs": len(pairs)}}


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
