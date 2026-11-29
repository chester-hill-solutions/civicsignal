#!/usr/bin/env python3
"""Archive the House Speaker's bilingual 45-1 rulings catalogue."""

import argparse
from datetime import date, datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.parse import urldefrag, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import cls, tree
from lib.library_summary_documents import MONTHS
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "house-speaker-rulings"
SESSION = "45-1"
PAGES = {"en": "https://www.ourcommons.ca/speaker/en/rulings",
         "fr": "https://www.noscommunes.ca/speaker/fr/decisions"}
HEADINGS = {"en": "45th Parliament, 1st Session", "fr": "45e législature, 1re session"}
CITATION = re.compile(r"https://www\.(?:ourcommons|noscommunes)\.ca/DocumentViewer/(en|fr)/(\d+)#Int-(\d+)")
MAX_BYTES = 512_000
MAX_ORIGINAL_BYTES = 7_000_000


def source_limit(url):
    if url not in PAGES.values():
        raise ValueError("Unexpected House Speaker rulings source")
    return MAX_BYTES


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch(url):
    limit = source_limit(url)
    request = Request(url, headers={"User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
    with build_opener(NoRedirect()).open(request, timeout=30) as response:
        body = response.read(limit + 1)
        if response.status != 200 or not 0 < len(body) <= limit:
            raise ValueError("Invalid House Speaker rulings response")
    return body


def ruling_date(text, language):
    if language == "en":
        match = re.fullmatch(r"(?P<month>[^\W\d_]+) (?P<day>\d{1,2}), (?P<year>\d{4})", text)
    else:
        match = re.fullmatch(r"(?P<day>\d{1,2})(?:er)? (?P<month>[^\W\d_]+) (?P<year>\d{4})", text)
    if not match:
        raise ValueError(f"Unrecognized {language} ruling date: {text}")
    month = MONTHS[language].index(match["month"].casefold()) + 1
    return date(int(match["year"]), month, int(match["day"])).isoformat()


def catalogue(body, language):
    page = tree(body.decode("utf-8-sig"))
    expected_heading = "".join(HEADINGS[language].split())
    sections = page.findall(lambda node: node.tag == "h2" and "".join(node.text().split()) == expected_heading)
    if len(sections) != 1:
        raise ValueError(f"Missing or ambiguous {language} House rulings session")
    section = sections[0]
    siblings = section.parent.children
    records = {}
    for panel in siblings[siblings.index(section) + 1:]:
        if panel.tag == "h2":
            break
        for entry in panel.findall(lambda node: cls(node, "ruling-entry")):
            link = entry.find(lambda node: node.tag == "a" and cls(node, "ruling-link"))
            date_node = entry.find(lambda node: cls(node, "ruling-date"))
            url = link.attrs.get("href", "") if link else ""
            citation = CITATION.fullmatch(url)
            if not citation or citation[1] != language or not link.text() or not date_node:
                raise ValueError(f"Unverified {language} House ruling citation")
            identity = citation[3]
            if identity in records:
                raise ValueError(f"Repeated {language} House ruling intervention {identity}")
            records[identity] = {"speechInterventionId": identity, "publisherPublicationId": citation[2],
                                 "date": ruling_date(date_node.text(), language), "title": link.text(), "citationUrl": url}
    if not records:
        raise ValueError(f"Empty {language} House rulings catalogue")
    return records


def collect(_scope, acquire):
    editions = {language: catalogue(acquire(url), language) for language, url in PAGES.items()}
    en, fr = editions["en"], editions["fr"]
    if en.keys() != fr.keys() or any((record["date"], record["publisherPublicationId"]) !=
            (fr[key]["date"], fr[key]["publisherPublicationId"]) for key, record in en.items()):
        raise ValueError("House Speaker rulings editions disagree on source identity or date")
    dates = [value["date"] for value in en.values()]
    return {"collection": COLLECTION, "schemaVersion": 1, "session": SESSION,
            "observedAt": datetime.now(timezone.utc).isoformat(), "catalogueUrls": PAGES, "editions": editions,
            "coverage": {"complete": True, "scope": "Publisher 45-1 catalogue and cited intervention IDs",
                         "rulingsByLanguage": {lang: len(entries) for lang, entries in editions.items()},
                         "firstRuling": min(dates), "lastRuling": max(dates)}}


def verify_citations(manifest, controls):
    packet = json.loads(manifest.read_bytes())
    expected = {}
    for language, records in packet["editions"].items():
        for row in records.values():
            url, anchor = urldefrag(row["citationUrl"])
            expected.setdefault((language, row["publisherPublicationId"], url), set()).add(anchor)
    sitting_by_publication = {}
    checked = 0
    for source in json.loads(controls.read_bytes())["sources"]:
        identity = (source["language"], source["publisherPublicationId"], source["originalUrl"])
        anchors = expected.pop(identity, None)
        digest = source["sha256"]
        if not anchors or not re.fullmatch(r"[a-f0-9]{64}", digest):
            raise ValueError("Unknown or repeated House ruling source receipt")
        original = controls.parent / (digest + ".html")
        if (original.is_symlink() or not 0 < source["bytes"] <= MAX_ORIGINAL_BYTES
                or original.stat().st_size != source["bytes"]):
            raise ValueError("Unexpected House ruling original size")
        body = original.read_bytes()
        present = set(re.findall(rb'\bid=["\'](Int-\d+)["\']', body, re.I))
        if sha256(body).hexdigest() != digest or not {anchor.encode() for anchor in anchors} <= present:
            raise ValueError("House ruling citation is absent from the retained original")
        resolved = urlsplit(source["resolvedUrl"])
        if resolved.scheme != "https" or resolved.netloc not in {"www.ourcommons.ca", "www.noscommunes.ca"}:
            raise ValueError("House ruling source resolved outside the official publisher")
        match = re.fullmatch(rf"/documentviewer/{identity[0]}/45-1/(?:house|chambre)/(?:sitting|seance)-(\d+)/(?:hansard|debats)/?",
                             resolved.path, re.I)
        if not match or sitting_by_publication.setdefault(identity[1], int(match[1])) != int(match[1]):
            raise ValueError("House ruling source resolved to a different chamber sitting")
        checked += len(anchors)
    if expected:
        raise ValueError("Some House ruling citations lack a publisher original")
    return {"citedEditions": checked, "originalsVerified": len(sitting_by_publication) * len(PAGES),
            "sittingsVerified": len(set(sitting_by_publication.values()))}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--output", type=Path)
    modes.add_argument("--verify-archive", type=Path)
    parser.add_argument("--citation-control", type=Path, help="Also verify archived publisher originals on replay")
    args = parser.parse_args()
    if args.citation_control and args.verify_archive is None:
        parser.error("--citation-control requires --verify-archive")
    if args.output:
        value = archive_inventory(args.output, None, collect, fetch)
        print(json.dumps(value["coverage"], ensure_ascii=False))
    else:
        result = replay_inventory(args.verify_archive, COLLECTION, collect, source_limit)
        if args.citation_control:
            result["citationReplay"] = verify_citations(args.verify_archive, args.citation_control)
        print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
