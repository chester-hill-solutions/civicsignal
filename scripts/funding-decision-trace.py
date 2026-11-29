#!/usr/bin/env python3
"""Replay one funding-program record against retained grant-awards metadata offline.

The operator deliberately does not join program titles, award titles, or amounts.
It only reports an award-stage link when both records carry the same explicit,
whitelisted program identifier.
"""
import argparse
import csv
import gzip
import hashlib
import json
from pathlib import Path
import re
import sqlite3
from urllib.parse import urlsplit

from lib.html_tree import tree


IDENTIFIER_FIELDS = ("program_id", "program_identifier", "program_code", "program_number",
                     "funding_program_id", "grant_program_id")
GRANT_SERIES = "grant-awards"
CCI_RESULTS_URL = "https://nserc-crsng.canada.ca/en/book/export/html/2127"
CCI_RESULTS_SHA256 = "1d14a67d13cf9a18f45e98dafc2bcde6fa8d165eb5ecb23565d7cd6dfccae8ab"
CCI_RESULTS_MAX_BYTES = 512 * 1024
ARD_ID = "nserc-applied-research-and-development-grants"
ARD_URL = "https://nserc-crsng.canada.ca/en/funding-opportunity/applied-research-and-development-grants"
PUBLISHER_NAMES = {
    "nserc": ("natural sciences and engineering research council", "conseil de recherches en sciences naturelles"),
    "esdc": ("employment and social development canada", "emploi et développement social canada"),
}
FUNDING_HOSTS = {"nserc": {"nserc-crsng.canada.ca"}, "esdc": {"canada.ca", "www.canada.ca"}}


def read_funding_record(path, record_id, language):
    packet = json.loads(Path(path).read_text(encoding="utf-8"))
    if packet.get("source") not in {"nserc", "esdc"}:
        raise ValueError("Funding inventory source must be nserc or esdc")
    matches = [row for row in packet.get("records", [])
               if row.get("id") == record_id and row.get("language") == language]
    if len(matches) != 1:
        raise ValueError(f"Expected exactly one funding record with id {record_id!r}; found {len(matches)}")
    return packet, matches[0]


def grant_publication(root):
    db_path = Path(root) / "publications.sqlite"
    with sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True) as db:
        row = db.execute("SELECT observed_at, catalogue_date, resources FROM publications "
                          "WHERE series=? ORDER BY observed_at DESC LIMIT 1", (GRANT_SERIES,)).fetchone()
    if not row:
        return None
    resources = json.loads(row[2])
    if not resources:
        raise ValueError("Latest grant-awards publication has no resources")
    resource = next((r for r in resources if r.get("format", "").upper() == "CSV"
                     and not r.get("url", "").endswith("-nil.csv")), None)
    if not resource:
        raise ValueError("Latest grant-awards publication has no non-nil CSV resource")
    checksum, expected_bytes = resource.get("sha256"), resource.get("bytes")
    if not isinstance(checksum, str) or not re.fullmatch(r"[a-f0-9]{64}", checksum):
        raise ValueError("Grant-awards publication has an invalid source digest")
    if type(expected_bytes) is not int or expected_bytes <= 0:
        raise ValueError("Grant-awards publication has an invalid source size")
    object_path = Path(root) / "objects" / (checksum + ".csv.gz")
    digest = hashlib.sha256()
    byte_count = 0
    with gzip.open(object_path, "rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
            byte_count += len(block)
            if byte_count > expected_bytes:
                raise ValueError("Archived grant-awards CSV exceeds its published byte count")
    if digest.hexdigest() != checksum or byte_count != expected_bytes:
        raise ValueError("Archived grant-awards CSV fails its published byte count or SHA-256 receipt")
    with gzip.open(object_path, "rt", encoding="utf-8-sig", newline="") as stream:
        fields = next(csv.reader(stream, strict=True), [])
    if not fields or len(fields) != len(set(fields)):
        raise ValueError("Archived grant-awards CSV has missing or duplicate headers")
    return {"observedAt": row[0], "catalogueDate": row[1], "resource": resource,
            "fields": fields, "object": str(object_path)}


def shared_program_identifier(program, award, award_fields, source="nserc"):
    """Return a publisher-scoped explicit identifier link; reject titles and amounts."""
    common_fields = [name for name in IDENTIFIER_FIELDS
                     if name in program and name in award and name in award_fields
                     and isinstance(program[name], str) and isinstance(award[name], str)
                     and program[name].strip() and program[name].strip() == award[name].strip()
                     and _scoped_to_publisher(program[name], program.get("url", ""), source)]
    return common_fields[0] if common_fields else None


def _scoped_to_publisher(identifier, source_url, source):
    parsed_identifier, parsed_source = urlsplit(identifier), urlsplit(source_url)
    publisher = parsed_source.hostname or ""
    identifier_host = parsed_identifier.hostname or ""
    return (publisher in FUNDING_HOSTS[source] and parsed_identifier.scheme == parsed_source.scheme == "https"
            and parsed_identifier.path not in ("", "/")
            and identifier_host == publisher
            and parsed_identifier.port in (None, 443) and parsed_source.port in (None, 443)
            and not parsed_identifier.username and not parsed_identifier.password
            and not parsed_source.username and not parsed_source.password
            and not parsed_identifier.query and not parsed_identifier.fragment)


def matching_awards(program, archive, source):
    fields = archive["fields"]
    possible_fields = [name for name in IDENTIFIER_FIELDS if name in program and name in fields
                       and isinstance(program[name], str)
                       and _scoped_to_publisher(program[name], program.get("url", ""), source)]
    if not possible_fields:
        return {"linkField": None, "linkFields": [], "matchCount": 0, "records": []}
    publisher_markers = PUBLISHER_NAMES[source]
    sample, count, used_fields = [], 0, []
    with gzip.open(archive["object"], "rt", encoding="utf-8-sig", newline="") as stream:
        for ordinal, row in enumerate(csv.DictReader(stream, strict=True), start=1):
            publisher_text = (row.get("owner_org_title") or "").casefold()
            if not any(marker in publisher_text for marker in publisher_markers):
                continue
            link_field = shared_program_identifier(program, row, fields, source)
            if not link_field:
                continue
            count += 1
            if link_field not in used_fields:
                used_fields.append(link_field)
            if len(sample) < 10:
                sample.append({"row": ordinal, "linkField": link_field, "identifier": program[link_field],
                               "ref_number": row.get("ref_number"), "agreement_number": row.get("agreement_number"),
                               "agreement_title_en": row.get("agreement_title_en"),
                               "agreement_value": row.get("agreement_value"),
                               "agreement_start_date": row.get("agreement_start_date"),
                               "agreement_end_date": row.get("agreement_end_date"),
                               "owner_org_title": row.get("owner_org_title")})
    return {"linkField": used_fields[0] if len(used_fields) == 1 else None,
            "linkFields": used_fields, "matchCount": count, "records": sample}


def cci_historical_results(program, report_path):
    """Extract the CCI results row that explicitly reports ARD grant spending."""
    if report_path is None:
        return None
    sections = program.get("sections", [])
    if (program.get("id") != ARD_ID or program.get("url") != ARD_URL
            or not any("college and community innovation" in row.get("text", "").casefold()
                       for row in sections)):
        return None
    with Path(report_path).open("rb") as source:
        raw = source.read(CCI_RESULTS_MAX_BYTES + 1)
    checksum = hashlib.sha256(raw).hexdigest()
    if len(raw) > CCI_RESULTS_MAX_BYTES or checksum != CCI_RESULTS_SHA256:
        raise ValueError("NSERC historical results differ from the pinned publisher original")
    document = tree(raw.decode("utf-8-sig"))
    heading = document.find(lambda node: node.tag == "gcds-heading"
                            and node.attrs.get("tag") == "h2"
                            and node.text() == "College and Community Innovation Program (voted)")
    if not heading or not heading.parent:
        raise ValueError("Pinned NSERC results report is missing the CCI programme heading")
    siblings = heading.parent.children
    index = siblings.index(heading)
    if index + 1 >= len(siblings) or siblings[index + 1].tag != "table":
        raise ValueError("Pinned NSERC results report has no table after the CCI heading")
    table = siblings[index + 1]
    rows = [row for row in table.findall(lambda node: node.tag == "tr")
            if any(cell.tag == "th" and cell.text() == "Results achieved" for cell in row.children)]
    if len(rows) != 1:
        raise ValueError("Pinned NSERC CCI table has no unique Results achieved row")
    text = rows[0].text()
    normalized = " ".join(text.split())
    if ("In 2020-21" not in normalized
            or "invested $24.1M in Applied Research and Development Grants" not in normalized):
        raise ValueError("Pinned NSERC CCI Results achieved row no longer states the ARD amount")
    return {"status": "observed", "kind": "historical-program-results",
            "programFamily": "College and Community Innovation (CCI) Program",
            "fiscalYear": "2020-21", "reportedInvestment": "$24.1M",
            "reportedFor": "Applied Research and Development Grants",
            "url": CCI_RESULTS_URL, "sourceSha256": checksum, "sourceBytes": len(raw)}


def replay(funding_path, record_id, grants_root, language="en", cci_report=None):
    inventory, program = read_funding_record(funding_path, record_id, language)
    archive = grant_publication(grants_root)
    historical = cci_historical_results(program, cci_report)
    if archive is None:
        award_stage = {"name": "grant-award", "status": "missing",
                       "reason": "No retained grant-awards publication is available."}
    else:
        matches = matching_awards(program, archive, inventory["source"])
        award_stage = {"name": "grant-award", "status": "linked" if matches["matchCount"] else "missing",
                       "reason": ("Matched exact publisher-scoped program identifier and grant publisher organization."
                                  if matches["matchCount"] else
                                  "The retained program record and grant-awards CSV expose no shared publisher-scoped "
                                  "program identifier. Program names, award descriptions and amounts are not join keys."),
                       "publication": {"series": GRANT_SERIES, "observedAt": archive["observedAt"],
                                       "catalogueDate": archive["catalogueDate"],
                                       "resourceId": archive["resource"].get("id"),
                                       "url": archive["resource"].get("url"),
                                       "sha256": archive["resource"].get("sha256"),
                                       "rows": archive["resource"].get("rows")},
                       "requiredFields": [field for field in ("ref_number", "prog_name_en", "agreement_value")
                                         if field in archive["fields"]],
                       "programIdentifierFieldsPresent": [field for field in IDENTIFIER_FIELDS
                                                           if field in program and field in archive["fields"]],
                       "matchCount": matches["matchCount"], "matches": matches["records"],
                       "linkField": matches["linkField"], "linkFields": matches["linkFields"]}
    return {"traceVersion": 1,
            "programTerms": {"status": "observed", "source": inventory["source"],
                             "observedAt": inventory["observedAt"], "record": program},
            "historicalProgramResults": historical,
            "grantAward": award_stage,
            "linkPolicy": {"method": "exact shared official program identifier",
                           "identifierFields": list(IDENTIFIER_FIELDS),
                           "rejectedJoinKeys": ["title", "program name", "award title", "amount"]}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--funding-inventory", type=Path, required=True)
    parser.add_argument("--record-id", required=True)
    parser.add_argument("--language", choices=("en", "fr"), default="en")
    parser.add_argument("--grant-root", type=Path, default=Path("data/corpus/federal-bulk"))
    parser.add_argument("--cci-results-report", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(replay(args.funding_inventory, args.record_id, args.grant_root, args.language,
                                args.cci_results_report), ensure_ascii=False))
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error, gzip.BadGzipFile, csv.Error) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
