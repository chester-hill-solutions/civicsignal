#!/usr/bin/env python3
"""Reconcile archived bill-to-division links from both chambers for one session."""

import argparse
import gzip
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import json
import re
from urllib.parse import parse_qs, urlsplit
from xml.etree import ElementTree

from lib.html_tree import tree
from lib.parliament_intake import save_atomic


LANGUAGES = ("en", "fr")
BILL = re.compile(r"[CS]-[1-9][0-9]*[A-Z]?")
RELATED = {"en": "Related Bill", "fr": "Projet de loi connexe"}
YEAS = {"en": "YEAS", "fr": "POUR"}


def load(path):
    data = path.read_bytes()
    return json.loads(data), sha256(data).hexdigest()


def source_body(root, ref, *, compressed=False):
    digest, size = ref["sha256"], ref["bytes"]
    if not re.fullmatch(r"[a-f0-9]{64}", digest) or type(size) is not int or not 0 < size <= 16 * 1024**2:
        raise ValueError(f"Invalid archived source reference: {ref['url']}")
    path = root / "objects" / digest[:2] / digest
    if path.stat().st_size != size:
        raise ValueError(f"Unexpected archived source size: {ref['url']}")
    body = path.read_bytes()
    if sha256(body).hexdigest() != digest:
        raise ValueError(f"Archived source failed SHA-256 verification: {ref['url']}")
    if compressed:
        with gzip.GzipFile(fileobj=BytesIO(body)) as stream:
            body = stream.read(6 * 1024**2 + 1)
        if not 0 < len(body) <= 6 * 1024**2:
            raise ValueError(f"Invalid compressed Senate detail size: {ref['url']}")
    return body


def editions(rows, identity):
    result = {(row["language"], row[identity]): row for row in rows}
    if len(result) != len(rows) or not rows or {lang for lang, _ in result} != set(LANGUAGES):
        raise ValueError("Expected unique bilingual editions")
    if {key for lang, key in result if lang == "en"} != {key for lang, key in result if lang == "fr"}:
        raise ValueError("Language editions carry different identities")
    return result


def house_codes(path, packet, votes):
    routes = {"en": "/Members/en/votes/xml", "fr": "/deputes/fr/votes/xml"}
    codes = {}
    session = packet["session"]
    for language, route in routes.items():
        url = f"https://www.ourcommons.ca{route}?s={session}"
        matches = [row for row in packet["sources"] if row["url"] == url]
        if len(matches) != 1:
            raise ValueError(f"Expected the exact archived bilingual House export: {url}")
        xml = ElementTree.fromstring(source_body(path.parent / "sources", matches[0]))
        for row in xml.findall("Vote"):
            if f"{row.findtext('ParliamentNumber')}-{row.findtext('SessionNumber')}" != session:
                raise ValueError(f"Unexpected House vote session in {url}")
            key = language, row.findtext("DecisionDivisionNumber")
            code = row.findtext("BillNumberCode") or None
            if key not in votes or key in codes or (code and not BILL.fullmatch(code)):
                raise ValueError(f"Invalid or duplicate House bill code: {key} {code}")
            codes[key] = (code, url)
    if codes.keys() != votes.keys():
        raise ValueError("Archived House exports have a different division inventory")
    return codes


def related_bill(body, language):
    related = re.compile(rf"{RELATED[language]}\s*:\s*([CS]-[1-9][0-9]*[A-Z]?)")
    links = []
    for node in tree(body.decode("utf-8-sig")).findall(lambda item: item.tag == "a" and item.attrs.get("href")):
        label = node.text()
        if match := related.fullmatch(label):
            url = node.attrs["href"]
            part = urlsplit(url)
            query = parse_qs(part.query)
            ids = query.get("billId", [])
            if (part.scheme not in {"http", "https"} or part.netloc != "www.parl.ca" or part.fragment
                    or part.path.casefold() != "/legisinfo/billdetails.aspx" or query.get("Language") != [language]
                    or len(ids) != 1 or not re.fullmatch(r"[1-9][0-9]*", ids[0])):
                raise ValueError(f"Unexpected Senate related bill citation: {url}")
            links.append((match[1], int(ids[0]), url))
    if len(links) > 1:
        raise ValueError("Multiple explicit bill relationships on one Senate detail")
    return links[0] if links else (None, None, None)


def link_house(votes, codes, bills, journals):
    relations = {}
    for key, vote in votes.items():
        number, source = codes[key]
        if not number:
            continue
        language, _ = key
        bill = bills[language, number.lower()]
        journal = journals[key]
        if journal["voteUrl"] != vote["url"] or journal["decisionDate"] != vote["date"]:
            raise ValueError(f"House Journal linkage does not match division provenance: {key}")
        relations[key] = {"bill": number.lower(), "legisInfoId": bill["details"]["legisInfoId"],
                          "billUrl": bill["url"], "publishedBillEvidence": source,
                          "division": key[1], "language": language, "journalUrl": journal["journalUrl"],
                          "divisionUrl": vote["url"], "decisionDate": vote["date"]}
    return relations


def corroborate_senate_bill(record, journal, bill):
    passages = record["details"]["passages"]
    markers = [i for i, item in enumerate(passages)
               if item["text"].upper().strip(" .:;()") == YEAS[record["language"]]]
    ordinal = journal["rollCallOrdinal"]
    if not 0 < ordinal <= len(markers):
        return None
    end = markers[ordinal - 1]
    # Use the motion immediately preceding the uniquely matched Journal tally.
    # A title elsewhere in the sitting does not establish this relationship.
    start = max(markers[ordinal - 2] + 1 if ordinal > 1 else 0, end - 8)
    code = re.compile(rf"\b{re.escape(bill['key'])}\b", re.I)
    title = " ".join(bill["title"].split()).casefold().rstrip(".")
    matches = [item for item in passages[start:end] if code.search(item["text"])
               and title in " ".join(item["text"].split()).casefold()]
    return matches[0] if len(matches) == 1 and matches[0]["url"] == journal["journalUrl"] else None


def link_senate(votes, bills, journals, journal_records, path, packet):
    sources = {row["url"]: row for row in packet["sources"]}
    if len(sources) != len(packet["sources"]) or set(sources) != {row["url"] for row in votes.values()}:
        raise ValueError("Archived Senate named-vote sources do not match the standing inventory")
    compressed = packet.get("sourceCompression") == "gzip"
    root = path.parent / "sources"
    if not compressed:
        root /= "senate-roll-calls"
    relations, conflicts = {}, []
    for key, vote in votes.items():
        language, _ = key
        number, identity, source = related_bill(source_body(root, sources[vote["url"]], compressed=compressed), language)
        if not number:
            continue
        bill = bills[language, number.lower()]
        journal = journals[key]
        if (journal["voteUrl"] != vote["url"] or journal["date"] != vote["date"]
                or journal["tallies"] != {name: vote["details"][name] for name in ("yeas", "nays", "abstentions")}):
            raise ValueError(f"Senate Journal provenance was inconsistent: {key}")
        entry = {"bill": number.lower(), "legisInfoId": bill["details"]["legisInfoId"], "billUrl": bill["url"],
                 "publishedBillEvidence": source, "division": key[1], "language": language,
                 "journalUrl": journal["journalUrl"], "divisionUrl": vote["url"], "decisionDate": vote["date"]}
        if entry["legisInfoId"] != identity:
            matched = corroborate_senate_bill(journal_records[language, journal["journalIssue"]], journal, bill)
            conflict = {**entry, "publishedLegisInfoId": identity, "verifiedFromJournalMotion": matched is not None}
            conflicts.append(conflict)
            if not matched:
                continue
            entry = {**conflict, "journalMotion": matched["text"], "journalRollCallOrdinal": journal["rollCallOrdinal"]}
        relations[key] = entry
    return relations, conflicts


def signature(relations, language):
    return {key: (item["bill"], item["legisInfoId"]) for (lang, key), item in relations.items() if lang == language}


def reconcile(args):
    inputs = {name: load(getattr(args, name)) for name in
              ("bills", "house_votes", "house_journals", "senate_votes", "senate_rolls", "senate_journals",
               "senate_journal_archive")}
    catalogue, house, house_journals, senate, senate_rolls, senate_journals, journal_archive = (v[0] for v in inputs.values())
    session = catalogue["session"]
    if any(packet["session"] != session for packet in (house, senate, senate_rolls, senate_journals, journal_archive)):
        raise ValueError("Choose bill and division archives for the same session")
    bill_editions = editions(catalogue["records"], "key")
    house_votes = editions(house["records"], "key")
    senate_votes = editions(senate["records"], "key")
    house_matches = editions(house_journals["recordedVotes"]["matches"], "vote")
    senate_matches = editions(senate_journals["tallyConcordance"]["uniqueLocalizedMatches"], "id")
    if house_matches.keys() != house_votes.keys() or senate_matches.keys() != senate_votes.keys():
        raise ValueError("The Journal matches do not cover both full vote catalogues")
    if inputs["senate_journal_archive"][1] != senate_journals["journals"]["replay"]["manifestSha256"]:
        raise ValueError("Senate Journal archive identity differs from the dated tally receipt")
    senate_links, conflicts = link_senate(senate_votes, bill_editions, senate_matches,
                                         editions(journal_archive["records"], "key"), args.senate_rolls, senate_rolls)
    links = {
        "house": link_house(house_votes, house_codes(args.house_votes, house, house_votes), bill_editions, house_matches),
        "senate": senate_links,
    }
    coverage = {}
    by_bill = {}
    for chamber, relations in links.items():
        if signature(relations, "en") != signature(relations, "fr"):
            raise ValueError(f"Localized bill relationships differ for the {chamber}")
        by_bill[chamber] = {item["bill"] for item in relations.values()}
        coverage[chamber] = {
            "divisionsByLanguage": {lang: len(signature(relations, lang)) for lang in LANGUAGES},
            "inventoryByLanguage": {lang: sum(key[0] == lang for key in (house_votes if chamber == "house" else senate_votes))
                                    for lang in LANGUAGES},
            "distinctBills": len(by_bill[chamber]),
        }
    return {
        "session": session, "inputSha256": {name: val[1] for name, val in inputs.items()}, "coverage": coverage,
        "publisherLinkConflicts": conflicts,
        "billsWithRecordedDecisionsInBothChambers": sorted(by_bill["house"] & by_bill["senate"]),
        "relationships": {chamber: sorted(rows.values(), key=lambda r: (int(r["division"]), r["language"]))
                          for chamber, rows in links.items()},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("bills", "house-votes", "house-journals", "senate-votes", "senate-rolls", "senate-journals",
                 "senate-journal-archive", "output"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    args = parser.parse_args()
    save_atomic(args.output, reconcile(args))


if __name__ == "__main__":
    main()
