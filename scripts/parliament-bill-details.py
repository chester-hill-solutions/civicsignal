#!/usr/bin/env python3
"""Archive explicit LEGISinfo bills, versions and cited activity for a session."""

import argparse
from datetime import datetime, timezone
from functools import partial
import gzip
import io
import json
from pathlib import Path
import re
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import cls, tree
from lib.parliament_intake import archive_inventory, replay_inventory


ORIGIN = "https://www.parl.ca"
SESSION = "45-1"
LANGUAGES = {"en": ("bill", "bill", "www.ourcommons.ca", "report"),
             "fr": ("projet-de-loi", "projet-loi", "www.noscommunes.ca", "rapport")}
BILL = re.compile(r"[CS]-[1-9]\d*[A-Z]?")
SESSION_ID = re.compile(r"[1-9][0-9]*-[1-9][0-9]*")
MAX_METADATA_BYTES = 4 * 1024**2
MAX_VERSION_HTML_BYTES = 16 * 1024**2
MAX_BILLS = 8
STAGE_GROUPS = {"HouseBillStages": "house", "SenateBillStages": "senate", "RoyalAssent": "royal-assent"}
REPORT_AMENDMENT = {"en": r"\breport stage amendment\b", "fr": r"\bamendement à l['’]étape du rapport\b"}
NO_PUBLICATION = {"en": "The text of this bill is not available", "fr": "Le texte du projet de loi n'est pas disponible"}
NO_PUBLICATION_STATUS = "publisher-text-unavailable"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def detail_url(session, bill, language):
    return f"{ORIGIN}/legisinfo/{language}/{LANGUAGES[language][0]}/{session}/{bill.lower()}"


def viewer_identity(path):
    for language, (_, route, _, _) in LANGUAGES.items():
        match = re.fullmatch(rf"/documentviewer/{language}/([1-9][0-9]*-[1-9][0-9]*)/{route}/"
                             r"([cs]-[1-9][0-9]*[a-z]?)/[a-z][a-z0-9-]+", path, re.I)
        if match:
            return language, match[1], match[2].upper()
    return None


def version_url(url, session, bill, language):
    part = urlsplit(url)
    if (part.scheme != "https" or part.netloc != "www.parl.ca" or part.query or part.fragment
            or viewer_identity(part.path) != (language, session, bill)):
        raise ValueError(f"Invalid publisher bill version URL: {url}")
    # The bill detail and version tabs use different casing for the route.
    return ORIGIN + re.sub(r"^/documentviewer/", "/documentviewer/", part.path, flags=re.I)


def source_policy(url, session=SESSION):
    if not SESSION_ID.fullmatch(session):
        raise ValueError(f"Invalid parliamentary session: {session}")
    part = urlsplit(url)
    if part.scheme == "https" and part.netloc == "www.parl.ca" and not part.query and not part.fragment:
        viewer = viewer_identity(part.path)
        if viewer and viewer[1] == session:
            return ("text/html",), MAX_VERSION_HTML_BYTES
        for language, (route, _, _, _) in LANGUAGES.items():
            match = re.fullmatch(rf"/legisinfo/{language}/{route}/{session}/[cs]-[1-9][0-9]*[a-z]?(/json)?", part.path)
            if match:
                return (("application/json", "text/json") if match[1] else ("text/html",)), MAX_METADATA_BYTES
    raise ValueError(f"Invalid LEGISinfo acquisition URL: {url}")


def fetch_url(url, *, session=SESSION):
    media, limit = source_policy(url, session)
    req = Request(url, headers={"Accept": ", ".join(media), "User-Agent": "CivicSignal LEGISinfo bill detail intake/1.0"})
    with build_opener(NoRedirect()).open(req, timeout=30) as response:
        if response.status != 200 or response.headers.get_content_type() not in media:
            raise ValueError(f"Unexpected LEGISinfo response from {url}")
        data = response.read(limit + 1)
    if not 0 < len(data) <= limit:
        raise ValueError(f"Unbounded or empty LEGISinfo response from {url}")
    return data


def positive(value):
    if type(value) is not int or value < 1:
        raise ValueError(f"Invalid LEGISinfo numeric identifier: {value!r}")
    return value


def labels(row, field):
    return {language: row[field + language.title()] for language in LANGUAGES}


def stage_events(row, session):
    stages = row["BillStages"]
    if not isinstance(stages, dict):
        raise ValueError("Missing LEGISinfo stage export")
    parliament, sitting = map(int, session.split("-"))
    result = []
    for group, kind in STAGE_GROUPS.items():
        for stage in stages[group] or []:
            organization = stage["ChamberOrganizationId"]
            if type(organization) is int and organization == 0:
                # LEGISinfo renders placeholders for unreached chamber stages without an organization or session identity.
                if (kind == "royal-assent" or stage["State"] != 1 or stage.get("StateNameEn") != "Not reached"
                        or stage.get("StateNameFr") not in {"Non atteint", "Non atteinte"}
                        or (stage["ParliamentNumber"], stage["SessionNumber"]) != (0, 0)
                        or stage.get("StageEventCount") != 0 or any(stage.get(field) for field in (
                            "StateAsOfDate", "Committee", "SignificantEvents", "EndOfStageEvent", "LastStageEventStartDateTime",
                            "Sittings", "Decisions", "CommitteeMeetings", "Speeches", "ContainsReferralToCommitteeEvent",
                            "ContainsRecommittalOfBillEvent"))):
                    raise ValueError("A LEGISinfo stage has a missing chamber identity outside an unreached placeholder")
                organization = None
            elif (positive(organization) not in (1, 2) or (kind != "royal-assent" and organization != (1 if kind == "house" else 2))
                    or (stage["ParliamentNumber"], stage["SessionNumber"]) != (parliament, sitting)):
                raise ValueError("Unexpected session or chamber in LEGISinfo stage export")
            events = []
            for item in stage["SignificantEvents"] or []:
                published_time = item["EventDateTime"]
                datetime.fromisoformat(published_time)
                events.append({"eventTypeId": positive(item["EventTypeId"]), "dateTime": published_time,
                               "label": labels(item, "EventName"), "stageCompletion": item["IsCompletionOfBillStage"],
                               "defeated": item["IsDefeatedEvent"], "committeeReportId": item.get("CommitteeReportId"),
                               "committeeReportNumber": item.get("CommitteeReportNumber"),
                               "amendmentNoteId": item.get("AmendmentNoteId")})
            end = stage.get("EndOfStageEvent")
            result.append({"stageId": positive(stage["BillStageId"]), "group": kind, "chamberId": organization,
                           "label": labels(stage, "BillStageName"), "state": stage["State"], "stateAsOf": stage["StateAsOfDate"],
                           "committee": (stage["Committee"] or {}).get("CommitteeAcronym"), "events": events,
                           "endEvent": {"eventTypeId": positive(end["EventTypeId"]), "label": labels(end, "EventTypeName"),
                                        "start": end["EventStartDateTime"], "end": end["EventEndDateTime"]} if end else None})
    messages = [{"date": item["Date"], "label": labels(item, "EventName")}
                for item in stages["InterChamberMessages"] or []]
    return result, messages


def amendment_votes(row):
    matches = {}
    for vote in row["HouseVoteDetails"] or []:
        subjects = labels(vote, "DivisionSubject")
        explicitly_labelled = [bool(re.search(pattern, subjects[lang], re.I)) for lang, pattern in REPORT_AMENDMENT.items()]
        if not any(explicitly_labelled):
            continue
        if not all(explicitly_labelled):
            raise ValueError("Bilingual LEGISinfo report-stage amendment vote subjects disagree")
        number = positive(vote["DivisionNumber"])
        if number in matches:
            raise ValueError("Duplicate LEGISinfo report-stage amendment division")
        matches[number] = {"kind": "house-report-stage-amendment-vote", "divisionNumber": number,
                           "subject": subjects, "decision": labels(vote, "DecisionResultName"),
                           "dateTime": vote["DecisionDateTime"]}
    return matches


def parse_export(body, session, bill):
    rows = json.loads(body)
    if not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], dict):
        raise ValueError("Expected one LEGISinfo bill export record")
    row = rows[0]
    if row["NumberCode"] != bill or f"{row['ParliamentNumber']}-{row['SessionNumber']}" != session:
        raise ValueError("Unexpected bill or session in the LEGISinfo export")
    publications = {}
    if not isinstance(row["Publications"], list):
        raise ValueError("Missing LEGISinfo publications list")
    for item in row["Publications"]:
        number = positive(item["PublicationId"])
        if number in publications:
            raise ValueError("Duplicate LEGISinfo bill publication identifier")
        publications[number] = {"publicationId": number, "publicationTypeId": positive(item["PublicationTypeId"]),
                                "label": labels(item, "PublicationTypeName")}
    stages, messages = stage_events(row, session)
    return {"key": bill.lower(), "billNumber": bill, "legisInfoId": positive(row["Id"]), "title": labels(row, "LongTitle"),
            "status": labels(row, "StatusName"), "stages": stages, "interChamberMessages": messages}, publications, amendment_votes(row)


def html_tree(body, language):
    root = tree(body.decode("utf-8-sig"))
    html = root.find(lambda node: node.tag == "html")
    if not html or html.attrs.get("lang", "").split("-", 1)[0] != language:
        raise ValueError(f"Invalid {language} Parliament HTML response")
    return root


def current_version(root, source, session, bill, language):
    links = root.findall(lambda node: node.tag == "a" and cls(node, "publication") and node.attrs.get("href"))
    if len(links) != 1:
        raise ValueError("Expected one current text link on the LEGISinfo bill page")
    return version_url(urljoin(source, links[0].attrs["href"]), session, bill, language)


def viewer_document(body, source, session, bill, language):
    root = html_tree(body, language)
    meta = {row.attrs["name"].lower(): row.attrs.get("content", "")
            for row in root.findall(lambda row: row.tag == "meta" and row.attrs.get("name"))}
    if (f"{meta.get('parliament')}-{meta.get('session')}" != session or meta.get("language") != language
            or not re.match(rf"^{bill}\b", meta.get("documenttitle", ""), re.I)
            or not re.fullmatch(r"[1-9]\d*", meta.get("documentid", ""))):
        raise ValueError(f"The bill version viewer has conflicting publisher metadata: {source}")
    tabs = {}
    for link in root.findall(lambda row: row.tag == "a" and row.attrs.get("role") == "tab" and row.attrs.get("href")):
        url = version_url(urljoin(source, link.attrs["href"]), session, bill, language)
        if url in tabs or not link.text():
            raise ValueError("Duplicate or unlabelled bill version tab")
        tabs[url] = link.text()
    if source not in tabs:
        raise ValueError("The bill viewer does not list its own publisher version")
    return int(meta["documentid"]), tabs


def version_citations(root, detail, session, bill, language, publications, fetch):
    if not publications:
        heading = root.find(lambda node: node.tag == "h1")
        numbers = heading.findall(lambda node: cls(node, "bill-number")) if heading else []
        terms = heading.findall(lambda node: cls(node, "parl-session-number")) if heading else []
        session_numbers = [re.match(r"[0-9]+", node.text()) for node in terms]
        marker = root.findall(lambda node: cls(node, "no-publication"))
        if ([node.text() for node in numbers] != [bill] or not all(session_numbers)
                or "-".join(number[0] for number in session_numbers) != session
                or [node.text().replace("’", "'") for node in marker] != [NO_PUBLICATION[language]]
                or root.find(lambda node: node.tag == "a" and cls(node, "publication") and node.attrs.get("href"))):
            raise ValueError(f"The {language} bill page does not confirm the empty publisher publications list")
        return None, {}
    source = current_version(root, detail, session, bill, language)
    current, tabs = viewer_document(fetch(source), source, session, bill, language)
    if len(tabs) != len(publications):
        raise ValueError("The LEGISinfo export and viewer list different bill version counts")
    records = {}
    for url, label in tabs.items():
        number, listed = (current, tabs) if url == source else viewer_document(fetch(url), url, session, bill, language)
        if listed != tabs or number not in publications or number in records:
            raise ValueError("The LEGISinfo export and viewer show different publisher version identities")
        records[number] = {"url": url, "viewerLabel": label}
    return current, records


def evidence_links(root, detail, session, language, votes, reports):
    host, report_word = LANGUAGES[language][2:]
    parliament, sitting = session.split("-")
    report_pattern = rf"/documentviewer/{language}/{session}/([a-z0-9-]+)/{report_word}-([1-9]\d*)"
    vote_pattern = rf"/members/{language}/votes/{parliament}/{sitting}/([1-9]\d*)"
    found_votes, found_reports = {}, {}
    for node in root.findall(lambda item: item.tag == "a" and item.attrs.get("href")):
        url = urljoin(detail, node.attrs["href"])
        part = urlsplit(url)
        if part.scheme != "https" or part.netloc != host or part.query or part.fragment:
            continue
        report = re.fullmatch(report_pattern, part.path, re.I)
        vote = re.fullmatch(vote_pattern, part.path, re.I)
        if report and (identity := (report[1].upper(), int(report[2]))) in reports:
            found_reports[identity] = url
        if vote and cls(node, "vote-number") and (number := int(vote[1])) in votes:
            found_votes[number] = url
    if set(found_reports) != set(reports) or set(found_votes) != set(votes):
        raise ValueError(f"The {language} bill page omits a cited amendment report or vote link")
    return found_votes, found_reports


def collect_bill(session, bill, fetch):
    urls = {language: detail_url(session, bill, language) for language in LANGUAGES}
    exports = {language: parse_export(fetch(url + "/json"), session, bill) for language, url in urls.items()}
    if exports["en"] != exports["fr"]:
        raise ValueError(f"English and French LEGISinfo bill facts disagree for {bill}")
    row, publications, votes = exports["en"]
    reports = {}
    for stage in row["stages"]:
        for event in stage["events"]:
            if stage["group"] == "house" and event["committeeReportNumber"] and re.search(r"\bwith amendments\b", event["label"]["en"], re.I):
                identity = (stage["committee"], positive(event["committeeReportNumber"]))
                reports[identity] = {"kind": "house-committee-report-with-amendments", "committee": identity[0],
                                     "reportNumber": identity[1], "reportId": positive(event["committeeReportId"]),
                                     "stageId": stage["stageId"], "eventTypeId": event["eventTypeId"], "label": event["label"]}
    citations, evidence, current = {}, {}, {}
    for language, url in urls.items():
        html = html_tree(fetch(url), language)
        current[language], citations[language] = version_citations(html, url, session, bill, language, publications, fetch)
        evidence[language] = evidence_links(html, url, session, language, votes, reports)
    if current["en"] != current["fr"]:
        raise ValueError("English and French LEGISinfo detail pages link different current versions")
    stages, amendment_links = row["stages"], []
    for index, records in enumerate((votes, reports)):
        for key, record in records.items():
            amendment_links.append({**record, "urls": {language: evidence[language][index][key] for language in LANGUAGES}})
    return {**row, "htmlUrls": urls, "exportUrls": {language: url + "/json" for language, url in urls.items()},
            "currentPublicationId": current["en"],
            **({"publicationStatus": NO_PUBLICATION_STATUS} if not publications else {}),
            "publications": [{**publications[number], "editions": {lang: citations[lang][number] for lang in LANGUAGES}}
                             for number in publications], "amendmentEvidence": amendment_links,
            "stageEventCount": sum(len(stage["events"]) for stage in stages)}


def collect(session, fetch, *, bills):
    if not SESSION_ID.fullmatch(session) or not 0 < len(bills) <= MAX_BILLS or any(not BILL.fullmatch(bill) for bill in bills):
        raise ValueError("Provide a session and one to eight explicit House or Senate bill numbers")
    if len(set(bills)) != len(bills):
        raise ValueError("Duplicate LEGISinfo bill requested")
    return {"schemaVersion": 1, "session": session, "collection": "bill-details",
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "records": [collect_bill(session, bill, fetch) for bill in bills]}


def collect_compressed(session, read, *, bills):
    def unpack(url):
        bound = source_policy(url, session)[1]
        with gzip.GzipFile(fileobj=io.BytesIO(read(url))) as stream:
            body = stream.read(bound + 1)
        if not 0 < len(body) <= bound:
            raise ValueError(f"Invalid archived LEGISinfo detail response size: {url}")
        return body

    packet = collect(session, unpack, bills=bills)
    packet["sourceCompression"] = "gzip"
    return packet


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session", default=SESSION)
    parser.add_argument("--bill", action="append", type=str.upper)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--gzip-sources", action="store_true")
    args = parser.parse_args()
    try:
        if args.verify_archive:
            manifest = json.loads(args.verify_archive.read_bytes())
            session = manifest["session"]
            bills = [row["billNumber"] for row in manifest["records"]]
            compressed = manifest.get("sourceCompression") == "gzip"
            collector = collect_compressed if compressed else collect
            allowance = 64 * 1024 if compressed else 0
            replay = replay_inventory(args.verify_archive, "bill-details", lambda _, read: collector(session, read, bills=bills),
                                      lambda url: source_policy(url, session)[1] + allowance)
            print(json.dumps(replay))
            return
        if not args.bill:
            parser.error("--bill is required with --output")
        if args.gzip_sources:
            packet = archive_inventory(args.output, args.session, partial(collect_compressed, bills=args.bill),
                                       lambda url: gzip.compress(fetch_url(url, session=args.session), compresslevel=5, mtime=0))
        else:
            packet = archive_inventory(args.output, args.session, partial(collect, bills=args.bill),
                                       partial(fetch_url, session=args.session))
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))
    print(f"Wrote {len(packet['records'])} bilingual bill details to {args.output}")


if __name__ == "__main__":
    main()
