#!/usr/bin/env python3
"""Derive tabling metadata from verified Journals inventories without fetching documents."""

import argparse
from collections import defaultdict
from datetime import date, datetime
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.parse import urldefrag, urlsplit

from lib.parliament_intake import save_atomic

LANGUAGES = ("en", "fr")
CHAMBERS = ("house", "senate")
SESSION = re.compile(r"([1-9][0-9]*)-([1-9][0-9]*)")
SITTING = re.compile(r"([1-9][0-9]*)([A-Z]?)")
HASH = re.compile(r"[0-9a-f]{64}")
MARKERS = {"en": r"Sessional paper no\.?", "fr": r"Document parlementaire n[oº°]\.?"}
HOUSE_HOSTS = {"www.ourcommons.ca", "www.noscommunes.ca"}
SENATE_HOSTS = {"sencanada.ca", "www.sencanada.ca"}
DOCUMENT_HOSTS = HOUSE_HOSTS | SENATE_HOSTS | {"parl.ca", "www.parl.ca", "www.canada.ca", "publications.gc.ca"}
HOUSE_PATHS = {"en": "house/sitting-{sitting}/journals", "fr": "chambre/seance-{sitting}/journaux"}
SENATE_INLINE = {"en": r"(?:was tabled|tabled the following)", "fr": r"(?:est déposé|a déposé sur le bureau ce qui suit)"}
SENATE_INLINE_TAIL = {"en": r"(?: and reads as follows)?:", "fr": r"(?: et se lit comme suit)?\s*:"}


def journals(path, chamber):
    data = path.read_bytes()
    manifest = json.loads(data)
    collection = f"{chamber}-journals"
    if manifest["collection"] != collection or not SESSION.fullmatch(manifest["session"]) or not manifest["records"]:
        raise ValueError(f"Invalid or empty {chamber} Journals inventory: {path}")
    observed = datetime.fromisoformat(manifest["observedAt"].replace("Z", "+00:00"))
    if observed.utcoffset() is None:
        raise ValueError(f"{chamber} Journals observation must include a timezone")
    digest = sha256(data).hexdigest()
    retained = path.parent / "sources" / "inventories" / collection / f"{digest}.json"
    if not retained.is_file() or retained.read_bytes() != data:
        raise ValueError(f"{chamber} Journals inventory differs from its retained receipt")
    source_ids = {}
    for source in manifest["sources"]:
        url, sha, size = source["url"], source["sha256"], source["bytes"]
        if not HASH.fullmatch(sha) or type(size) is not int or size <= 0:
            raise ValueError(f"Invalid archived source receipt in {chamber} Journals inventory")
        item = {"url": url, "sha256": sha, "bytes": size}
        if source_ids.setdefault(url, item) != item:
            raise ValueError(f"Conflicting archived source receipts for {url}")
    return manifest, source_ids, digest


def journal_url_matches(chamber, session, sitting, language, day, url):
    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.query or parsed.fragment:
        return False
    if chamber == "house":
        path = f"/DocumentViewer/{language}/{session}/" + HOUSE_PATHS[language].format(sitting=sitting)
        return parsed.netloc.lower() in HOUSE_HOSTS and parsed.path.casefold() == path.casefold()
    if not sitting.isdecimal():
        return False
    suffix = "e" if language == "en" else "f"
    path = f"/{language}/content/sen/chamber/{session.replace('-', '')}/journals/{int(sitting):03d}jr_{day}-{suffix}"
    return parsed.netloc.lower() in SENATE_HOSTS and parsed.path.casefold() == path.casefold()


def paper_patterns(chamber, session, language):
    parliament, term = session.split("-")
    if chamber == "house":
        paper = rf"[0-9]{{4}}-{parliament}{term}-[0-9]+[A-Z]?(?:-[0-9]+[A-Z]?)*"
    else:
        paper = rf"{term}/{parliament}-[0-9]+[A-Z]?"
    # A tabling citation is separated from the printed description by a dash.
    # A prior paper mentioned inside the description is not a tabling event.
    marker = rf"{MARKERS[language]}\s*(?P<paper>{paper})(?![\w/-])"
    patterns = [re.compile(rf"[—–]\s*{marker}(?=\s*[.,;)]|\s*$)", re.I)]
    if chamber == "senate":
        patterns.append(re.compile(
            rf"\b{SENATE_INLINE[language]}\s*\({marker}\)(?={SENATE_INLINE_TAIL[language]})", re.I,
        ))
    return patterns


def document_links(paper, links, journal_url):
    label_id = re.compile(r"(?<![\w/-])" + re.escape(paper) + r"(?![\w/-])", re.I)
    documents = {}
    for link in links:
        url = urlsplit(link["url"])
        if (label_id.search(link["label"]) and url.scheme == "https"
                and url.netloc.lower() in DOCUMENT_HOSTS and urldefrag(link["url"]).url != journal_url):
            documents[link["url"]] = {"url": link["url"], "label": link["label"]}
    return list(documents.values())


def observations_for(row, source, patterns):
    for passage in row["details"]["passages"]:
        text = passage["text"]
        for pattern in patterns:
            for match in pattern.finditer(text):
                paper = match["paper"].upper()
                citation = passage["url"]
                citation_base, anchor = urldefrag(citation)
                if citation_base != row["url"] or (anchor and not re.fullmatch(r"[A-Za-z0-9_.:-]+", anchor)):
                    yield paper, None
                    continue
                links = document_links(paper, passage["links"], row["url"])
                description = text[:match.start()].strip(" —–")
                yield paper, {
                    "journalUrl": citation, "citationScope": "passage" if anchor else "edition",
                    "journalSourceSha256": source["sha256"], "description": description,
                    "documentLinkStatus": "linked-in-journal" if links else "citation-only", "documentLinks": links,
                }


def discover_chamber(chamber, manifest, source_ids):
    session = manifest["session"]
    patterns = {language: paper_patterns(chamber, session, language) for language in LANGUAGES}
    seen = set()
    dates = defaultdict(set)
    observations = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))
    coverage = {
        "verifiedJournalEditions": dict.fromkeys(LANGUAGES, 0), "latestVerifiedJournalDate": dict.fromkeys(LANGUAGES),
        "journalGaps": [], "citationGaps": [],
    }
    for row in manifest["records"]:
        sitting, language, day = row["key"], row["language"], row["date"]
        identity = (sitting, language)
        if (not SITTING.fullmatch(sitting) or language not in LANGUAGES or identity in seen
                or date.fromisoformat(day).isoformat() != day):
            raise ValueError(f"Invalid or duplicate {chamber} Journal edition identity: {identity}")
        seen.add(identity)
        dates[sitting].add(day)
        status = row["details"]["status"]
        source = source_ids.get(row["url"])
        if (status != "published" or not source or not row["details"]["passages"]
                or not journal_url_matches(chamber, session, sitting, language, day, row["url"])):
            reason = "publisher-edition-unavailable" if status == "unavailable" else "unverified-journal-source"
            coverage["journalGaps"].append({"sitting": sitting, "date": day, "language": language, "reason": reason})
            continue
        coverage["verifiedJournalEditions"][language] += 1
        cutoff = coverage["latestVerifiedJournalDate"]
        cutoff[language] = max(cutoff[language] or day, day)
        for paper, observation in observations_for(row, source, patterns[language]):
            if observation is None:
                coverage["citationGaps"].append({"sitting": sitting, "date": day, "language": language, "paperNumber": paper})
                continue
            evidence = observations[paper][(sitting, day)][language]
            if observation not in evidence:
                evidence.append(observation)

    for sitting, days in dates.items():
        for language in LANGUAGES:
            if (sitting, language) not in seen:
                coverage["journalGaps"].append({"sitting": sitting, "date": min(days), "language": language,
                                                "reason": "missing-journal-edition"})
    coverage["journalDateMismatches"] = [
        {"sitting": sitting, "dates": sorted(days)} for sitting, days in dates.items() if len(days) > 1
    ]
    records = []
    paired = unpaired = 0
    for paper, by_sitting in sorted(observations.items()):
        entries = []
        for (sitting, day), editions in sorted(by_sitting.items(), key=lambda item: (item[0][1], item[0][0])):
            matching = set(editions) == set(LANGUAGES)
            paired += int(matching)
            unpaired += int(not matching)
            entries.append({"sitting": sitting, "date": day, "status": "bilingual" if matching else "edition-gap",
                            "editions": {language: editions.get(language, []) for language in LANGUAGES}})
        records.append({"key": f"{chamber}:{session}:{paper}", "chamber": chamber, "paperNumber": paper, "observations": entries})
    coverage.update({"papers": len(records), "bilingualObservations": paired, "unpairedObservations": unpaired})
    return records, coverage


def discover(house, senate, *, expected_session=None):
    inputs, coverage, records = {}, {}, []
    session = expected_session
    for chamber, path in zip(CHAMBERS, (house, senate), strict=True):
        manifest, sources, digest = journals(path, chamber)
        if session is None:
            session = manifest["session"]
        elif session != manifest["session"]:
            raise ValueError("House and Senate Journals must belong to the same expected session")
        inputs[chamber] = {"collection": manifest["collection"], "observedAt": manifest["observedAt"], "sha256": digest}
        selected, coverage[chamber] = discover_chamber(chamber, manifest, sources)
        records.extend(selected)
    return {"schemaVersion": 1, "collection": "sessional-papers", "session": session,
            "coverageKind": "journal-tabling-metadata", "inputs": inputs, "coverage": coverage, "records": records}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--house-journals", type=Path, required=True)
    parser.add_argument("--senate-journals", type=Path, required=True)
    parser.add_argument("--session", help="require this parliament-session in both Journals inventories")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        packet = discover(args.house_journals, args.senate_journals, expected_session=args.session)
        save_atomic(args.output, packet)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))
    print(f"Wrote {len(packet['records'])} sessional-paper metadata records for {packet['session']} to {args.output}")


if __name__ == "__main__":
    main()
