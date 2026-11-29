#!/usr/bin/env python3
"""Archive and replay a dated NRC Publications Archive metadata window."""

import argparse
from collections import Counter
from datetime import date, datetime, timezone
from functools import partial
import json
from pathlib import Path
import re
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree

from lib.parliament_intake import archive_inventory, replay_inventory


COLLECTION = "nrc-publication-metadata"
SERVICE = "https://oai-pmh.nrc-cnrc.gc.ca/ctrl"
NAMESPACES = {"o": "http://www.openarchives.org/OAI/2.0/",
              "dc": "http://purl.org/dc/elements/1.1/"}
MAX_PAGE_BYTES = 4 * 1024**2
MAX_PAGES = 100
UUID_PATTERN = r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"
RECORD_ID = re.compile(rf"oai:cisti-icist\.nrc-cnrc\.ca:cistinparc:({UUID_PATTERN}|[0-9]+)")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def request_xml(parameters, fetch):
    raw = fetch(f"{SERVICE}?{urlencode(parameters)}")
    if not 0 < len(raw) <= MAX_PAGE_BYTES or re.search(rb"<!\s*(?:DOCTYPE|ENTITY)\b", raw, re.I):
        raise ValueError("Unexpected NRC XML document size or declaration")
    envelope = ElementTree.fromstring(raw)
    request = envelope.find("o:request", NAMESPACES)
    if (envelope.tag != f"{{{NAMESPACES['o']}}}OAI-PMH" or request is None or request.text != SERVICE
            or request.attrib != parameters):
        raise ValueError("NRC response does not identify the exact harvest request")
    return envelope


def fetch_xml(url):
    request = Request(url, headers={"Accept": "application/xml,text/xml", "User-Agent": "CivicSignal NRC metadata intake/1.0"})
    with build_opener(NoRedirect()).open(request, timeout=30) as response:
        if response.status != 200 or response.headers.get_content_type() not in {"text/xml", "application/xml"}:
            raise ValueError("Unexpected NRC harvest media or response status")
        return response.read(MAX_PAGE_BYTES + 1)


def publisher_citations(identifiers, publisher_id):
    paths = {"/eng/view/object/": "en", "/fra/voir/objet/": "fr"}
    legacy = publisher_id.isdigit()
    if legacy and not any(value.casefold() == f"nparc number:{publisher_id}" for value in identifiers):
        return {}
    result = {}
    object_ids = set()
    for identifier in identifiers:
        url = urlsplit(identifier)
        if url.scheme != "https" or url.netloc != "nrc-publications.canada.ca" or url.path not in paths or url.fragment:
            continue
        query = parse_qs(url.query)
        values = query.get("id", [])
        if set(query) != {"id"} or len(values) != 1 or not re.fullmatch(UUID_PATTERN, values[0]):
            continue
        if legacy or values[0] == publisher_id:
            result[paths[url.path]] = identifier
            object_ids.add(values[0])
    if len(object_ids) > 1:
        raise ValueError(f"NRC citation interfaces disagree on object identity: {publisher_id}")
    return result


def read_record(element, first, last):
    header = element.find("o:header", NAMESPACES)
    if header is None:
        raise ValueError("NRC record has no OAI header")
    identifier = header.findtext("o:identifier", "", NAMESPACES)
    match = RECORD_ID.fullmatch(identifier)
    datestamp = header.findtext("o:datestamp", "", NAMESPACES)
    if not match or not datestamp.endswith("Z") or not first <= datetime.fromisoformat(datestamp).date() <= last:
        raise ValueError("NRC record identity or datestamp is outside the pinned harvest")
    record = {"id": identifier, "publisherId": match[1], "metadataDatestamp": datestamp}
    if header.get("status") == "deleted":
        return {**record, "deleted": True}
    fields = {name: [node.text.strip() for node in element.findall(f"o:metadata/*/dc:{name}", NAMESPACES)
                     if node.text and node.text.strip()]
              for name in ("title", "identifier", "language", "date", "type", "relation")}
    if not fields["title"]:
        raise ValueError(f"NRC record has no published title: {identifier}")
    return {**record, "deleted": False, "titles": fields["title"], "languages": sorted(set(fields["language"])),
            "publicationDates": fields["date"], "types": fields["type"], "relations": fields["relation"],
            "identifiers": fields["identifier"], "citationUrls": publisher_citations(fields["identifier"], match[1])}


def collect(_unused, fetch, *, first, last):
    identify = request_xml({"verb": "Identify"}, fetch).find("o:Identify", NAMESPACES)
    if identify is None or identify.findtext("o:baseURL", "", NAMESPACES) != SERVICE:
        raise ValueError("Missing NRC repository identity")
    deletion_policy = identify.findtext("o:deletedRecord", "", NAMESPACES)
    if deletion_policy not in {"no", "persistent", "transient"}:
        raise ValueError("Unrecognized NRC withdrawal policy")
    params = {"verb": "ListRecords", "metadataPrefix": "oai_dc", "set": "nparc",
              "from": first.isoformat(), "until": last.isoformat()}
    records = {}
    tokens = set()
    declared_count = None
    pages = []
    for _ in range(MAX_PAGES):
        envelope = request_xml(params, fetch)
        error = envelope.find("o:error", NAMESPACES)
        if error is not None:
            if not pages and error.get("code") == "noRecordsMatch":
                break
            raise ValueError(f"NRC harvest refused the page: {error.get('code')}")
        listing = envelope.find("o:ListRecords", NAMESPACES)
        if listing is None:
            raise ValueError("Missing NRC record listing")
        rows = listing.findall("o:record", NAMESPACES)
        token = listing.find("o:resumptionToken", NAMESPACES)
        if token is not None:
            total = int(token.attrib["completeListSize"])
            if int(token.attrib["cursor"]) != len(records) or (declared_count is not None and total != declared_count):
                raise ValueError("NRC pagination cursor or reported count changed")
            declared_count = total
        pages.append(len(rows))
        for element in rows:
            record = read_record(element, first, last)
            if record["id"] in records:
                raise ValueError(f"NRC returned a duplicate publication identity: {record['id']}")
            records[record["id"]] = record
        if token is None or not token.text:
            break
        if not rows or token.text in tokens or len(token.text) > 2048:
            raise ValueError("NRC returned an empty, repeated or oversized continuation")
        tokens.add(token.text)
        params = {"verb": "ListRecords", "resumptionToken": token.text}
    else:
        raise ValueError("NRC harvest exceeded the maximum page count")
    if declared_count is not None and declared_count != len(records):
        raise ValueError(f"NRC reported {declared_count} records and returned {len(records)}")
    ordered = [records[key] for key in sorted(records)]
    languages = Counter(code for row in ordered if not row["deleted"] for code in row["languages"] or ["unspecified"])
    citations = Counter(code for row in ordered for code in row.get("citationUrls", {}))
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "window": {"from": first.isoformat(), "until": last.isoformat()},
            "repository": {"baseUrl": SERVICE, "deletedRecord": deletion_policy,
                           "earliestDatestamp": identify.findtext("o:earliestDatestamp", "", NAMESPACES)},
            "coverage": {"complete": True, "reportedRecords": declared_count, "archivedRecords": len(ordered),
                         "pageSizes": pages, "publicationLanguages": dict(sorted(languages.items())),
                         "citationInterfaces": dict(sorted(citations.items())),
                         "deletionMarkers": sum(row["deleted"] for row in ordered)}, "records": ordered}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--from-day", type=date.fromisoformat)
    parser.add_argument("--through-day", type=date.fromisoformat)
    args = parser.parse_args()
    try:
        first, last = args.from_day, args.through_day
        if args.verify_archive:
            window = json.loads(args.verify_archive.read_bytes())["window"]
            first, last = date.fromisoformat(window["from"]), date.fromisoformat(window["until"])
            if (args.from_day and args.from_day != first) or (args.through_day and args.through_day != last):
                parser.error("Requested dates differ from the archived window")
        if not first or not last or not 0 <= (last - first).days < 35:
            parser.error("Choose an inclusive, dated harvest window of 1 to 35 days")
        collector = partial(collect, first=first, last=last)
        if args.verify_archive:
            result = replay_inventory(args.verify_archive, COLLECTION, collector, lambda _: MAX_PAGE_BYTES)
        else:
            packet = archive_inventory(args.output, None, collector, fetch_xml, retain_complete=True)
            result = {"window": packet["window"], "coverage": packet["coverage"]}
        print(json.dumps(result))
    except (OSError, ValueError, KeyError, ElementTree.ParseError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
