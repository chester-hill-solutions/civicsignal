#!/usr/bin/env python3
"""Replay procedural bill references against official vote details and Journals."""

import argparse
from collections import Counter
from datetime import datetime, timezone
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import gzip
import json
import re
from urllib.parse import urlsplit

from lib.html_tree import tree
from lib.parliament_ballots import parse_roll, reconcile
from lib.parliament_intake import archive_inventory, replay_inventory


LANGUAGES = ("en", "fr")
SESSION = "44-1"
COLLECTION = "procedural-bill-votes"
SENATE_VOTE = "630159"
MAX_BYTES = 6 * 1024**2
CODES = re.compile(r"(?<![\w-])[CS]-[1-9][0-9]*[A-Z]?(?![\w-])")
HOUSE = {
    "en": ("Subject", "Government Business No.", " (amendment)", "Time allocation for", "Opposition Motion"),
    "fr": ("Sujet", "Affaires émanant du gouvernement no", " (amendement)", "Attribution de temps", "Motion de l’opposition"),
}
YEAS = {"en": "YEAS", "fr": "POUR"}
INPUTS = ("bills", "decision_receipt", "house_votes", "house_matches", "senate_receipt", "senate_journals")


def indexed(rows, key):
    index = {(row["language"], row[key]): row for row in rows}
    if len(index) != len(rows):
        raise ValueError(f"Duplicate bilingual identity for {key}")
    return index


def load_inputs(args):
    packets, hashes = {}, {}
    for name in INPUTS:
        data = getattr(args, name).read_bytes()
        packets[name] = json.loads(data)
        hashes[name] = sha256(data).hexdigest()
    for name in ("bills", "decision_receipt", "house_votes", "senate_receipt", "senate_journals"):
        if packets[name]["session"] != SESSION:
            raise ValueError(f"Unexpected session in {name}")
    senate = packets["senate_receipt"]
    if hashes["senate_journals"] != senate["journals"]["replay"]["manifestSha256"]:
        raise ValueError("Senate Journal archive does not match the tally receipt")
    links = packets["decision_receipt"]["sourceManifestHashes"]
    for name, source in (("bills", "bills"), ("house_votes", "house_votes"), ("house_matches", "house_journals"),
                         ("senate_receipt", "senate_journals"), ("senate_journals", "senate_journal_archive")):
        if hashes[name] != links[source]:
            raise ValueError(f"{name} does not match the dated decision receipt")
    return packets, hashes


def house_kind(language, subject):
    _, government, amendment, allocation, opposition = HOUSE[language]
    order = re.match(rf"{re.escape(government)}\s*([1-9][0-9]*)\b", subject)
    if order:
        return ("government-business-order-amendment" if subject.endswith(amendment)
                else "government-business-order", order[1])
    if subject.startswith(allocation):
        return "time-allocation", None
    if subject.startswith(opposition):
        return "opposition-motion", None
    raise ValueError(f"Unclassified procedural subject: {subject}")


def house_text(body, vote, join, code):
    language, number = vote["language"], vote["key"]
    doc = tree(body.decode("utf-8-sig"))
    heading = doc.find(lambda node: node.tag == "h2" and node.text() == HOUSE[language][0])
    motion = doc.find(lambda node: node.attrs.get("id") == "mip-vote-text-collapsible-text")
    if not heading or not motion:
        raise ValueError(f"House procedural subject or motion absent: {language} {number}")
    index = heading.parent.children.index(heading)
    subject = heading.parent.children[index + 1].text()
    if subject != vote["title"] or sorted(set(CODES.findall(subject))) != [code]:
        raise ValueError(f"House subject disagrees with the vote catalogue: {language} {number}")
    kind, order = house_kind(language, subject)
    cites = [node.attrs.get("href", "").strip()
             for node in motion.parent.findall(lambda n: n.tag == "a" and "DocumentViewer" in n.attrs.get("href", ""))]
    if len(cites) != 1:
        raise ValueError(f"House procedural vote lacks one Journal citation: {language} {number}")
    cite = urlsplit(cites[0])
    journal_doc = re.fullmatch(rf"/DocumentViewer/{language}/([1-9][0-9]*)", cite.path)
    if (not journal_doc or cite.scheme != "https" or cite.netloc != "www.ourcommons.ca"
            or cite.fragment != urlsplit(join["journalUrl"]).fragment or join["voteUrl"] != vote["url"]):
        raise ValueError(f"House procedural vote points to a different Journal anchor: {language} {number}")
    text = motion.text()
    if not text or (kind != "government-business-order-amendment" and code not in CODES.findall(text)):
        raise ValueError(f"The House motion does not substantiate its bill subject: {language} {number}")
    return {"kind": kind, "orderNumber": order, "text": text,
            "publishedJournalUrl": cites[0], "journalDocumentId": journal_doc[1]}


def complete_amendment_links(house):
    grouped = {}
    for row in house:
        order, doc = row["motion"]["orderNumber"], row["motion"]["journalDocumentId"]
        if row["motion"]["kind"] == "government-business-order":
            key = (row["language"], order, doc, row["bill"])
            if key in grouped:
                raise ValueError(f"Ambiguous parent order for {key}")
            grouped[key] = row
    for row in house:
        if row["motion"]["kind"] != "government-business-order-amendment":
            continue
        key = (row["language"], row["motion"]["orderNumber"], row["motion"]["journalDocumentId"], row["bill"])
        parent = grouped[key]
        if int(parent["division"]) <= int(row["division"]):
            raise ValueError(f"Government order was decided before its amendment: {key}")
        row["motion"]["parentOrderDivision"] = parent["division"]
        row["motion"]["parentOrderVoteUrl"] = parent["voteUrl"]


def senate_motion(join, journal, code):
    language = journal["language"]
    passages = journal["details"]["passages"]
    markers = [i for i, item in enumerate(passages)
               if item["text"].strip(" .:;()").upper() == YEAS[language]]
    ordinal = join["rollCallOrdinal"]
    if not 0 < ordinal <= len(markers):
        raise ValueError("The cited Senate Journal does not contain the matched roll call")
    stop = markers[ordinal - 1]
    motion = passages[max(0, stop - 11):stop]
    subject = [item for item in motion if code in CODES.findall(item["text"])]
    if len(subject) != 1 or subject[0]["url"] != join["journalUrl"]:
        raise ValueError(f"Senate motion has no distinct bill reference before its matched tally: {join['id']}")
    if not re.search(r"\bMoodie\b", " ".join(item["text"] for item in motion)):
        raise ValueError("The archived Senate motion does not identify the recorded amendment mover")
    return {"kind": "committee-of-the-whole-motion-amendment", "orderNumber": "152",
            "text": "\n".join(item["text"] for item in motion), "journalRollCallOrdinal": join["rollCallOrdinal"]}


def collect(session, fetch, *, packets, hashes):
    if session != SESSION:
        raise ValueError(f"This dated procedural vote selection requires {SESSION}")
    scope = packets["decision_receipt"]["subjectMentionsWithoutStructuralBillLink"]
    senate_scope = {(item["language"], item["division"], tuple(item["billCodes"])) for item in scope["senate"]}
    if len(scope["house"]) != 44 or senate_scope != {(lang, SENATE_VOTE, ("C-62",)) for lang in LANGUAGES}:
        raise ValueError("The dated procedural vote denominator has changed")
    house = indexed(packets["house_votes"]["records"], "key")
    house_matches = indexed(packets["house_matches"]["recordedVotes"]["matches"], "vote")
    bills = indexed(packets["bills"]["records"], "key")
    senate_matches = indexed(packets["senate_receipt"]["tallyConcordance"]["uniqueLocalizedMatches"], "id")
    senate_journals = indexed(packets["senate_journals"]["records"], "key")
    records, member_votes = [], {}
    for chamber, candidates in scope.items():
        for candidate in candidates:
            language, identity = candidate["language"], candidate["division"]
            (code,) = candidate["billCodes"]
            bill = bills[language, code.lower()]
            key = language, identity
            if chamber == "house":
                vote, join = house[key], house_matches[key]
                with gzip.GzipFile(fileobj=BytesIO(fetch(vote["url"]))) as stream:
                    body = stream.read(MAX_BYTES + 1)
                if not 0 < len(body) <= MAX_BYTES:
                    raise ValueError(f"Invalid House detail body length: {vote['url']}")
                number, roster = parse_roll(body, language, session, vote["url"], chamber)
                if str(number) != identity:
                    raise ValueError(f"House member positions belong to a different division: {key}")
                member_votes[key] = roster
                motion = house_text(body, vote, join, code)
                tallies = {name: vote["details"][name] for name in ("yeas", "nays", "paired")}
            else:
                join = senate_matches[key]
                motion = senate_motion(join, senate_journals[language, join["journalIssue"]], code)
                tallies = join["tallies"]
            if join["voteUrl"] != candidate["divisionUrl"]:
                raise ValueError(f"Procedural candidate points to a different vote: {key}")
            records.append({"chamber": chamber, "language": language, "division": identity,
                            "bill": bill["key"], "legisInfoId": bill["details"]["legisInfoId"], "billUrl": bill["url"],
                            "voteUrl": candidate["divisionUrl"], "journalUrl": join["journalUrl"],
                            "decisionDate": join["decisionDate"] if chamber == "house" else join["date"],
                            "tallies": tallies, "motion": motion})
    houses = [row for row in records if row["chamber"] == "house"]
    complete_amendment_links(houses)
    for chamber in scope:
        pairs = indexed([row for row in records if row["chamber"] == chamber], "division")
        for (_, number), english in ((key, row) for key, row in pairs.items() if key[0] == "en"):
            french = pairs["fr", number]
            fields = ("bill", "legisInfoId", "decisionDate", "tallies")
            if any(english[k] != french[k] for k in fields) or english["motion"]["kind"] != french["motion"]["kind"]:
                raise ValueError(f"Procedural relation differs between language editions: {chamber} {number}")
            if chamber == "house":
                if english["motion"].get("parentOrderDivision") != french["motion"].get("parentOrderDivision"):
                    raise ValueError(f"The procedural amendment links to different orders: {number}")
                reconcile(member_votes["en", number], member_votes["fr", number], english["tallies"], chamber, number)
    for row in houses:
        row["memberPositions"] = list(member_votes[row["language"], row["division"]].values())
    coverage = {"motionKindsPerLanguage": {lang: dict(Counter(row["motion"]["kind"] for row in records
                if row["language"] == lang)) for lang in LANGUAGES},
                "housePositionRowsByLanguage": {lang: sum(len(row["memberPositions"]) for row in houses if row["language"] == lang)
                                                for lang in LANGUAGES}}
    return {"session": session, "collection": COLLECTION, "sourceCompression": "gzip",
            "observedAt": datetime.now(timezone.utc).isoformat(), "inputSha256": hashes, "coverage": coverage, "records": records}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in INPUTS:
        parser.add_argument("--" + name.replace("_", "-"), type=Path, required=True)
    parser.add_argument("--captures", type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    packets, hashes = load_inputs(args)

    def rebuild(_, read):
        return collect(SESSION, read, packets=packets, hashes=hashes)

    if args.verify_archive:
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, rebuild, lambda _: MAX_BYTES + 64 * 1024)))
    else:
        if not args.captures:
            parser.error("--captures is required with --output")
        paths = {row["divisionUrl"]: args.captures / row["language"] / (row["division"] + ".html.gz")
                 for row in packets["decision_receipt"]["subjectMentionsWithoutStructuralBillLink"]["house"]}
        packet = archive_inventory(args.output, SESSION, rebuild, lambda url: paths[url].read_bytes())
        print(json.dumps(packet["coverage"]))


if __name__ == "__main__":
    main()
