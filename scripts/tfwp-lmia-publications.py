#!/usr/bin/env python3
"""Archive the bilingual official quarterly LMIA employer workbooks and their catalogues."""

import argparse
from collections import Counter
from datetime import datetime, timezone
from functools import partial
import json
from pathlib import Path
import re
from unicodedata import normalize
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from lib.committee_submissions import read_xlsx_rows
from lib.parliament_intake import archive_inventory, replay_inventory


COLLECTION = "tfwp-lmia-publications"
PORTAL = "https://open.canada.ca"
PACKAGES = {"positive": "90fed587-1364-4f33-a9ee-208181dc0b97",
            "negative": "f82f66f2-a22b-4511-bccf-e1d74db39ae5"}
CATALOGUES = {kind: f"{PORTAL}/data/api/3/action/package_show?id={identity}"
              for kind, identity in PACKAGES.items()}
PERIOD = re.compile(r"(?P<year>20[0-9]{2})(?P<quarters>(?:Q[1-4]){0,4})(?=[-\s])", re.I)
LANGUAGES = ("en", "fr")
MONTHS = {
    "en": (("january", "march"), ("april", "june"), ("july", "september"), ("october", "december")),
    "fr": (("janvier", "mars"), ("avril", "juin"), ("juillet", "septembre"), ("octobre", "decembre")),
}
LIMIT = 16_000_000


def source_limit(url):
    if url in CATALOGUES.values():
        return 2_000_000
    parsed = urlsplit(url)
    if parsed.scheme == "https" and parsed.netloc == "open.canada.ca" and not parsed.query and not parsed.fragment:
        if any(re.fullmatch(rf"/data/dataset/{identity}/resource/[0-9a-f-]{{36}}/download/[^/]+[.]xlsx",
                            parsed.path, re.I) for identity in PACKAGES.values()):
            return LIMIT
    raise ValueError(f"Unexpected LMIA source URL: {url}")


def fetch(url):
    limit = source_limit(url)
    request = Request(url, headers={"User-Agent": "CivicSignal public publications intake/1.0"})
    with urlopen(request, timeout=35) as response:
        final = urlsplit(response.geturl())
        source_path = urlsplit(url).path.partition("/resource/")[2]
        approved_blob = (bool(source_path) and final.scheme == "https" and final.netloc == "opencanada.blob.core.windows.net"
                         and final.path == "/opengovprod/resources/" + source_path.replace("/download/", "/", 1))
        if response.status != 200 or (response.geturl() != url and not approved_blob):
            raise ValueError(f"Unexpected LMIA source response: {url}")
        body = response.read(limit + 1)
    if not 0 < len(body) <= limit:
        raise ValueError(f"Empty or oversized LMIA source: {url}")
    return body


def catalogue(body, kind, quarter):
    document = json.loads(body)
    package = document["result"]
    if (document.get("success") is not True or package["id"] != PACKAGES[kind]
            or package["organization"]["name"] != "esdc-edsc"):
        raise ValueError(f"Unexpected {kind} LMIA catalogue")
    counts = Counter()
    selected = {}
    seen = set()
    for resource in package["resources"]:
        identity = resource["id"]
        if identity in seen:
            raise ValueError("Repeated government catalogue resource ID")
        seen.add(identity)
        window = PERIOD.match(resource["name"].strip())
        candidate = window.group().upper() if window else None
        languages = resource["language"]
        for language in languages:
            counts[(language, resource["format"])] += 1
        if candidate != quarter:
            continue
        if resource["format"] != "XLSX" or len(languages) != 1 or languages[0] not in LANGUAGES:
            raise ValueError(f"Unrecognized {kind} {quarter} workbook language or format")
        language = languages[0]
        path = urlsplit(resource["url"]).path
        if (language in selected or not path.startswith(f"/data/dataset/{package['id']}/resource/{identity}/download/")
                or source_limit(resource["url"]) != LIMIT):
            raise ValueError(f"Invalid or repeated {kind} {quarter} workbook resource")
        selected[language] = {"resourceId": identity, "url": resource["url"], "publisherTitle": resource["name"],
                              "publishedAt": resource.get("date_published"), "modifiedAt": resource.get("last_modified")}
    if set(selected) != set(LANGUAGES):
        raise ValueError(f"{kind} LMIA catalogue lacks both {quarter} workbooks")
    return {"packageId": package["id"], "metadataModified": package["metadata_modified"],
            "resourcesByLanguageAndFormat": [{"language": lang, "format": fmt, "count": count}
                                             for (lang, fmt), count in sorted(counts.items())]}, selected


def worksheet(body, kind, language, quarter):
    rows = read_xlsx_rows(body)
    sheet, top, title = next(rows, (None, None, []))
    header_sheet, header_row, columns = next(rows, (None, None, []))
    expected_columns = (("Province/Territory", "Program Stream", "Employer", "Address", "Occupation")
                        if language == "en" else ("Province/Territoire", "Volet du programme", "Employeur", "Adresse", "Profession"))
    if (top != "1" or header_sheet != sheet or header_row != "2" or len(title) != 1
            or tuple(text for _, text in columns[:5]) != expected_columns or len(columns) != 8):
        raise ValueError(f"LMIA workbook title or registered fields differ: {kind}/{language}")
    title_text = title[0][1]
    months = MONTHS[language][int(quarter[-1]) - 1]
    folded_title = normalize("NFKD", title_text.casefold()).encode("ascii", "ignore").decode("ascii")
    if not all(part in folded_title for part in (*months, quarter[:4], kind)):
        raise ValueError(f"The LMIA workbook title does not identify {quarter}: {kind}/{language}")
    count = assessments = positions = 0
    notes = 0
    note_heading_row = None
    note_heading = "notes" if language == "en" else "remarques"
    for page, number, cells in rows:
        values = {ref.removesuffix(number): value for ref, value in cells}
        if page != sheet:
            raise ValueError(f"Unexpected LMIA worksheet: {page}")
        if set(values) == {"A"} and values["A"].rstrip(": ").casefold() == note_heading and note_heading_row is None:
            note_heading_row = number
        elif note_heading_row is not None:
            if set(values) != {"A"} or not values["A"].startswith(f"{notes + 1}. "):
                raise ValueError(f"Unrecognized LMIA notes row at {page}:{number}")
            notes += 1
        elif not values.get("C") or not all(values.get(field, "").isdecimal() for field in ("G", "H")):
            raise ValueError(f"Unrecognized LMIA row at {page}:{number}")
        else:
            count += 1
            assessments += int(values["G"])
            positions += int(values["H"])
    if not count or not notes:
        raise ValueError("The LMIA workbook lacks employer rows or publisher notes")
    return {"worksheet": sheet, "title": title_text, "headers": [text for _, text in columns],
            "employerRows": count, "assessments": assessments, "positions": positions,
            "publisherNotesStartRow": int(note_heading_row), "publisherNotes": notes}


def collect(_session, acquire, *, quarter):
    catalogues = {}
    records = []
    for kind, url in CATALOGUES.items():
        catalogues[kind], editions = catalogue(acquire(url), kind, quarter)
        for language in LANGUAGES:
            record = editions[language]
            records.append({"result": kind, "language": language, **record,
                            **worksheet(acquire(record["url"]), kind, language, quarter)})
    return {"schemaVersion": 1, "collection": COLLECTION, "quarter": quarter,
            "observedAt": datetime.now(timezone.utc).isoformat(), "catalogues": catalogues,
            "coverage": {"complete": True, "workbooks": len(records)}, "records": records}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    operation = parser.add_mutually_exclusive_group(required=True)
    operation.add_argument("--output", type=Path)
    operation.add_argument("--verify-archive", type=Path)
    parser.add_argument("--quarter", help="Publisher reporting period as YYYYQ1, YYYYQ2, YYYYQ3 or YYYYQ4")
    args = parser.parse_args()
    try:
        quarter = args.quarter if args.output else json.loads(args.verify_archive.read_bytes())["quarter"]
        if not quarter or not re.fullmatch(r"20[0-9]{2}Q[1-4]", quarter):
            parser.error("A valid reporting quarter is required")
        if args.verify_archive and args.quarter is not None:
            parser.error("Archive replay uses the reporting quarter in the manifest")
        reconstruct = partial(collect, quarter=quarter)
        if args.output:
            result = archive_inventory(args.output, None, reconstruct, fetch)
            print(json.dumps({"quarter": quarter, "records": result["records"]}, ensure_ascii=False))
        else:
            print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, reconstruct, source_limit)))
    except (KeyError, OSError, TypeError, ValueError) as error:
        parser.exit(1, f"LMIA publication failed: {error}\n")


if __name__ == "__main__":
    main()
