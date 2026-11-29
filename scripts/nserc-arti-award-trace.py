#!/usr/bin/env python3
"""Verify the published Budget 2023 to NSERC 2024 ARTI aggregate award trace.

The budget proposal, later competition total, and individual award records are
separate evidence stages. Similar titles, dates, and amounts never join award
recipients; the announcement's own explicit attribution is the relationship.
"""
import argparse
import csv
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import re
from urllib.request import Request, urlopen

from lib.html_tree import tree
from lib.parliament_intake import atomic_write, save_atomic


SOURCES = {
    "budget-en": "https://www.budget.canada.ca/2023/report-rapport/chap3-en.html",
    "budget-fr": "https://www.budget.canada.ca/2023/report-rapport/chap3-fr.html",
    "announcement-en": "https://nserc-crsng.canada.ca/en/news/74-awards-canadian-colleges-address-local-applied-research-and-innovation-challenges",
    "announcement-fr": "https://nserc-crsng.canada.ca/fr/nouvelles/octroi-de-74-subventions-visant-permettre-des-colleges-canadiens-de-sattaquer-des-defis",
    "awards-index-en": "https://nserc-crsng.canada.ca/en/awards-database",
    "arti-2023-results-1": "https://nserc-crsng.canada.ca/en/awards-database?competition_year_from=2023&competition_year_to=2023&program_2%5BCARTI%20%5D=CARTI%20&op=Search",
    "arti-2023-results-2": "https://nserc-crsng.canada.ca/en/awards-database?competition_year_from=2023&competition_year_to=2023&program_2%5BCARTI%20%5D=CARTI%20&op=Search&page=2",
    "arti-2023-results-3": "https://nserc-crsng.canada.ca/en/awards-database?competition_year_from=2023&competition_year_to=2023&program_2%5BCARTI%20%5D=CARTI%20&op=Search&page=3",
    "arti-2023-csv-en": "https://nserc-crsng.canada.ca/en/awards-database/csv?competition_year_from=2023&competition_year_to=2023&program_2%5BCARTI%20%5D=CARTI%20",
    "arti-2023-csv-fr": "https://nserc-crsng.canada.ca/fr/base-donnees-subventions-bourses/csv?competition_year_from=2023&competition_year_to=2023&program_2%5BCARTI%20%5D=CARTI%20",
    "arti-2024-results-1": "https://nserc-crsng.canada.ca/en/awards-database?competition_year_from=2024&competition_year_to=2024&program_2%5BCARTI%20%5D=CARTI%20&op=Search",
}
FRENCH_ANNOUNCEMENT = SOURCES["announcement-fr"]
ENGLISH_ANNOUNCEMENT = SOURCES["announcement-en"]
RECIPIENTS_LEGACY_URL = "http://www.nserc-crsng.gc.ca/NSERC-CRSNG/FundingDecisions-DecisionsFinancement/arti-oria/index_eng.asp"
MAX_BYTES = {name: (2 * 1024 * 1024 if name.startswith("budget-") else
                   512 * 1024 if name.startswith("announcement-") else
                   1024 * 1024 if name == "awards-index-en" else 128 * 1024 if "results-" in name else
                   2 * 1024 * 1024) for name in SOURCES}
COLLECTION = "nserc-arti-award-trace"


def canonical(raw):
    root = tree(raw.decode("utf-8-sig"))
    links = root.findall(lambda n: n.tag == "link" and n.attrs.get("rel") == "canonical")
    return root, [n.attrs.get("href") for n in links]


def budget_evidence(raw, language):
    url = SOURCES[f"budget-{language}"]
    root, canonicals = canonical(raw)
    if canonicals and canonicals != [url]:
        raise ValueError(f"Budget {language} source has an unexpected canonical URL")
    html = root.find(lambda n: n.tag == "html")
    if not html or html.attrs.get("lang", "").split("-", 1)[0] != language:
        raise ValueError(f"Budget {language} source has an unexpected document language")
    main = root.find(lambda n: n.tag == "main") or root
    text = " ".join(main.text().split())
    if language == "en":
        expected = ("Budget 2023 proposes to provide $108.6 million over three years, starting in 2023-24, "
                    "to expand the College and Community Innovation Program, administered by the Natural Sciences "
                    "and Engineering Research Council.")
    else:
        expected = ("le budget de 2023 propose l'octroi de 108,6 millions de dollars sur trois ans, "
                    "à compter de 2023-2024, pour élargir le Programme d'innovation dans les collèges et la "
                    "communauté, administré par le Conseil de recherches en sciences naturelles et en génie du Canada")
    normalized = " ".join(text.casefold().replace("\u00a0", " ").split())
    if " ".join(expected.casefold().replace("\u00a0", " ").split()) not in normalized:
        raise ValueError(f"Budget {language} page no longer contains the expected CCI proposal and administrator wording")
    return {"status": "observed", "kind": "budget-proposal", "language": language,
            "url": url, "amount": 108_600_000, "currency": "CAD", "periodYears": 3,
            "startingFiscalYear": "2023-24", "program": "College and Community Innovation Program",
            "administeringBody": ("Natural Sciences and Engineering Research Council of Canada" if language == "en"
                                  else "Conseil de recherches en sciences naturelles et en génie du Canada"),
            "modality": "proposed", "sourceSha256": sha256(raw).hexdigest(), "sourceBytes": len(raw)}


def announcement_evidence(raw):
    url = SOURCES["announcement-en"]
    root, canonicals = canonical(raw)
    if canonicals != [url]:
        raise ValueError("NSERC announcement has an unexpected canonical URL")
    issued = root.findall(lambda n: n.tag == "meta" and n.attrs.get("name") == "dcterms.issued")
    modified = root.findall(lambda n: n.tag == "meta" and n.attrs.get("name") == "dcterms.modified")
    alternates = root.findall(lambda n: n.tag == "link" and n.attrs.get("rel") == "alternate"
                              and n.attrs.get("hreflang") == "fr")
    text = " ".join(root.text().split())
    if ([n.attrs.get("content") for n in issued] != ["2024-06-14"]
            or [n.attrs.get("content") for n in modified] != ["2025-09-08"]
            or [n.attrs.get("href") for n in alternates] != [FRENCH_ANNOUNCEMENT]):
        raise ValueError("NSERC announcement date metadata or French alternate changed")
    required = ("Natural Sciences and Engineering Research Council of Canada in collaboration with the "
                "Social Sciences and Humanities Research Council and the Canadian Institutes of Health Research",
                "$9.4 million for 54 Applied Research Tools and Instruments grants",
                "As announced in the 2023 federal budget", "$108.6 million over three years",
                "A portion of this investment was allocated to the ARTI awards announced today")
    if any(part.casefold() not in text.casefold() for part in required):
        raise ValueError("NSERC announcement no longer states the ARTI aggregate or explicit Budget relationship")
    list_links = root.findall(lambda n: n.tag in {"a", "gcds-link"} and n.attrs.get("href"))
    legacy = [n.attrs["href"] for n in list_links
              if n.text().strip().casefold() == "list of applied research tools and instruments funding decisions"]
    budget_links = [n.attrs["href"] for n in list_links
                    if "budget.canada.ca/2023/report-rapport/chap3-en.html#a17" in n.attrs["href"]]
    if len(legacy) != 1 or legacy[0] != RECIPIENTS_LEGACY_URL or len(budget_links) != 1:
        raise ValueError("NSERC announcement is missing its expected decisions-list or Budget cross-link")
    return {"status": "observed", "kind": "competition-aggregate-awards", "url": url,
            "issued": "2024-06-14", "modified": "2025-09-08", "language": "en",
            "program": "College and Community Innovation Program",
            "competition": "Applied Research Tools and Instruments grants",
            "awardCount": 54, "amount": 9_400_000, "currency": "CAD",
            "administeringBody": "Natural Sciences and Engineering Research Council of Canada",
            "collaboratingAgencies": ["Social Sciences and Humanities Research Council",
                                      "Canadian Institutes of Health Research"],
            "explicitBudgetLink": {"url": budget_links[0], "relationship": "a portion of the Budget 2023 CCI investment was allocated to these ARTI awards"},
            "publishedRecipientListLink": legacy[0],
            "sourceSha256": sha256(raw).hexdigest(), "sourceBytes": len(raw)}


def announcement_french_evidence(raw):
    root, canonicals = canonical(raw)
    if canonicals != [FRENCH_ANNOUNCEMENT]:
        raise ValueError("French NSERC announcement has an unexpected canonical URL")
    issued = root.findall(lambda n: n.tag == "meta" and n.attrs.get("name") == "dcterms.issued")
    alternates = root.findall(lambda n: n.tag == "link" and n.attrs.get("rel") == "alternate"
                              and n.attrs.get("hreflang") == "en")
    text = " ".join(root.text().replace("\u00a0", " ").split())
    required = ("Conseil de recherches en sciences naturelles et en génie du Canada (CRSNG) en collaboration avec le Conseil de recherches en sciences humaines (CRSH) et les Instituts de recherche en santé du Canada (IRSC)",
                "9,4 millions de dollars seront versés dans le cadre de 54 subventions d’OIRA",
                "Comme le gouvernement l’avait annoncé dans le budget fédéral de 2023",
                "108,6 millions de dollars sur trois ans", "Une partie de cet investissement a été affectée aux subventions d’OIRA")
    if ([n.attrs.get("content") for n in issued] != ["2024-06-14"]
            or [n.attrs.get("href") for n in alternates] != [ENGLISH_ANNOUNCEMENT]
            or any(part.casefold() not in text.casefold() for part in required)):
        raise ValueError("French NSERC announcement no longer confirms the dates, aggregate, agencies or explicit Budget relationship")
    list_links = root.findall(lambda n: n.tag in {"a", "gcds-link"} and n.attrs.get("href")
                              and "Liste des titulaires d’une subvention d’outils et d’instruments de recherche appliquée" in n.text())
    budget_links = root.findall(lambda n: n.tag in {"a", "gcds-link"} and n.attrs.get("href")
                                and "budget.canada.ca/2023/report-rapport/chap3-fr.html#a17" in n.attrs["href"])
    if len(list_links) != 1 or len(budget_links) != 1:
        raise ValueError("French NSERC announcement is missing its decisions-list or Budget cross-link")
    return {"status": "observed", "kind": "competition-aggregate-awards", "url": FRENCH_ANNOUNCEMENT,
            "issued": "2024-06-14", "language": "fr", "competition": "Subventions d’outils et d’instruments de recherche appliquée (OIRA)",
            "awardCount": 54, "amount": 9_400_000, "currency": "CAD",
            "administeringBody": "Conseil de recherches en sciences naturelles et en génie du Canada",
            "collaboratingAgencies": ["Conseil de recherches en sciences humaines", "Instituts de recherche en santé du Canada"],
            "explicitBudgetLink": {"url": budget_links[0].attrs["href"], "relationship": "une partie de l’investissement du Budget 2023 a été affectée aux subventions OIRA"},
            "publishedRecipientListLink": list_links[0].attrs["href"],
            "sourceSha256": sha256(raw).hexdigest(), "sourceBytes": len(raw)}


def awards_index_evidence(raw):
    url = SOURCES["awards-index-en"]
    root, canonicals = canonical(raw)
    if canonicals != [url]:
        raise ValueError("NSERC awards index has an unexpected canonical URL")
    forms = root.findall(lambda n: n.tag == "form" and n.attrs.get("action") == "/en/awards-database")
    arti = root.findall(lambda n: n.tag == "input" and n.attrs.get("name") == "program_2[CARTI ]"
                        and n.attrs.get("value") == "CARTI ")
    if len(forms) != 1 or len(arti) != 1:
        raise ValueError("Current NSERC awards database index does not expose its expected ARTI program filter")
    return {"status": "observed", "kind": "award-database-route", "url": url,
            "formMethod": "GET", "programFilter": "CARTI ", "searchesApplicationIdTitleAndSummary": True,
            "sourceSha256": sha256(raw).hexdigest(), "sourceBytes": len(raw)}


def award_page_evidence(raw, source_name, year, expected_count):
    root, _ = canonical(raw)
    table = root.find(lambda n: n.tag == "table" and n.attrs.get("data-drupal-selector") == "edit-results")
    if not table:
        raise ValueError(f"NSERC {year} ARTI database result page has no results table")
    captions = table.findall(lambda n: n.tag == "caption")
    match = re.fullmatch(r"Search results: Showing (\d+) to (\d+) of (\d+) awards",
                         captions[0].text().strip() if len(captions) == 1 else "")
    if not match or int(match[3]) != expected_count:
        raise ValueError(f"NSERC {year} ARTI result count differs from expected filtered search")
    rows, total = [], int(match[3])
    for row in table.findall(lambda n: n.tag == "tr"):
        cells = [cell for cell in row.children if cell.tag == "td"]
        if not cells:
            continue
        if len(cells) != 5:
            raise ValueError("NSERC ARTI award row has an unexpected number of published columns")
        links = cells[1].findall(lambda n: n.tag == "a" and n.attrs.get("href"))
        record_id = re.fullmatch(r"/en/awards-database/([0-9]+)", links[0].attrs["href"]) if len(links) == 1 else None
        amount_text = cells[2].text().strip().replace(",", "")
        amount_match = re.search(r"(?:CA\$|\$)([0-9]+(?:\.[0-9]{1,2})?)", amount_text)
        fiscal_match = re.fullmatch(r"(20[0-9]{2})-(20[0-9]{2})", cells[3].text().strip())
        fiscal_valid = (fiscal_match and int(fiscal_match[2]) == int(fiscal_match[1]) + 1
                        and year <= int(fiscal_match[1]) <= year + 2)
        if (not record_id or not amount_match or not fiscal_valid
                or cells[4].text().strip() != "Applied Research Tools and Instruments Grants"):
            raise ValueError("NSERC result row lacks an exact ID, amount, fiscal year or ARTI program label")
        rows.append({"id": record_id.group(1), "url": "https://nserc-crsng.canada.ca" + links[0].attrs["href"],
                     "name": cells[0].text().strip(), "title": links[0].text().strip(),
                     "amount": str(Decimal(amount_match.group(1))), "fiscalYear": cells[3].text().strip(),
                     "program": cells[4].text().strip(), "source": source_name})
    if not rows or int(match[2]) - int(match[1]) + 1 != len(rows):
        raise ValueError("NSERC ARTI search result page range does not match its published rows")
    return {"records": rows, "totalCount": total,
            "sourceSha256": sha256(raw).hexdigest(), "sourceBytes": len(raw)}


def csv_award_evidence(raw, language):
    try:
        rows = list(csv.DictReader(StringIO(raw.decode("utf-8-sig")), strict=True))
    except (UnicodeDecodeError, csv.Error) as error:
        raise ValueError(f"Invalid NSERC {language} ARTI result CSV: {error}") from error
    headers = ("Name", "Project title", "Amount ($)", "Fiscal year", "Program") if language == "en" else (
        "Nom", "Project title", "Amount ($)", "Exercice financier", "Programme")
    if not rows or tuple(rows[0].keys()) != headers:
        raise ValueError(f"NSERC {language} ARTI CSV has an unexpected published header")
    total = Decimal("0")
    for row in rows:
        program = row["Program"] if language == "en" else row["Programme"]
        try:
            amount = Decimal(row["Amount ($)"])
        except (InvalidOperation, KeyError) as error:
            raise ValueError(f"Invalid NSERC {language} award amount in CSV") from error
        normalized_program = program.casefold().replace("’", "'")
        if (amount <= 0 or row["Fiscal year" if language == "en" else "Exercice financier"] != "2023-2024"
                or "applied research tools and instruments" not in normalized_program
                and "outils et d'instruments" not in normalized_program):
            raise ValueError(f"NSERC {language} CSV contains a record outside the 2023 ARTI query")
        total += amount
    return {"status": "observed", "kind": "competition-search-csv", "language": language,
            "url": SOURCES[f"arti-2023-csv-{language}"], "recordCount": len(rows),
            "amountTotal": str(total), "currency": "CAD", "fiscalYear": "2023-2024",
            "sourceSha256": sha256(raw).hexdigest(), "sourceBytes": len(raw)}


def derive(raws):
    budget_en = budget_evidence(raws["budget-en"], "en")
    budget_fr = budget_evidence(raws["budget-fr"], "fr")
    awards = announcement_evidence(raws["announcement-en"])
    awards_fr = announcement_french_evidence(raws["announcement-fr"])
    database = awards_index_evidence(raws["awards-index-en"])
    recipient_pages = [award_page_evidence(raws[f"arti-2023-results-{page}"], f"arti-2023-results-{page}", 2023, 54)
                       for page in (1, 2, 3)]
    recipient_rows = [row for page in recipient_pages for row in page["records"]]
    recipient_csv_en = csv_award_evidence(raws["arti-2023-csv-en"], "en")
    recipient_csv_fr = csv_award_evidence(raws["arti-2023-csv-fr"], "fr")
    comparison_2024 = award_page_evidence(raws["arti-2024-results-1"], "arti-2024-results-1", 2024, 31)
    if len(recipient_rows) != 54 or len({row["id"] for row in recipient_rows}) != 54:
        raise ValueError("The 2023 ARTI result pages do not expose 54 unique public award IDs")
    record_total = sum((Decimal(row["amount"]) for row in recipient_rows), Decimal("0"))
    if (recipient_csv_en["recordCount"] != 54 or recipient_csv_fr["recordCount"] != 54
            or recipient_csv_en["amountTotal"] != recipient_csv_fr["amountTotal"]
            or Decimal(recipient_csv_en["amountTotal"]) != record_total):
        raise ValueError("NSERC 2023 ARTI result IDs do not reconcile to both publisher CSV totals")
    csv_raw_en = list(csv.DictReader(StringIO(raws["arti-2023-csv-en"].decode("utf-8-sig")), strict=True))
    page_tuples = sorted((row["name"], " ".join(row["title"].split()), Decimal(row["amount"])) for row in recipient_rows)
    csv_tuples = sorted((row["Name"], " ".join(row["Project title"].split()), Decimal(row["Amount ($)"])) for row in csv_raw_en)
    if page_tuples != csv_tuples:
        raise ValueError("NSERC 2023 public award IDs do not match the rows in the official result CSV")
    rounded_reported = Decimal("9400000")
    if not (rounded_reported - Decimal("50000") <= record_total < rounded_reported + Decimal("50000")):
        raise ValueError("NSERC 2023 award records do not reconcile to the announcement's rounded $9.4 million")
    trace = {"budgetProposal": {"status": "observed", "kind": "proposed-investment",
                                           "program": "College and Community Innovation Program",
                                           "versions": {"en": budget_en, "fr": budget_fr}},
                      "competitionAwards": awards,
                      "competitionAwardsFrench": awards_fr,
                      "relationship": {"status": "explicit", "kind": "publisher-attributed-budget-to-awards",
                                       "sourceUrl": awards["url"], "budgetUrl": awards["explicitBudgetLink"]["url"],
                                       "statement": awards["explicitBudgetLink"]["relationship"]},
                      "individualRecipients": {"status": "qualified", "quality": "reconciled-by-program-count-and-rounded-total",
                                               "kind": "individual-public-awards",
                                               "reason": "NSERC's current database returns 54 unique ID-linked awards for competition year 2023; those records reconcile field-for-field to the official English CSV, the bilingual CSV totals, and the rounded amount in the June 2024 announcement. The link from these current rows to that announcement is inferred from the publisher's program, count, and rounded total because the announcement's legacy list target is unavailable.",
                                               "publishedListUrl": awards["publishedRecipientListLink"],
                                               "currentDatabase": database,
                                               "competitionYearQuery": "2023",
                                               "fiscalYear": "2023-2024",
                                               "records": recipient_rows,
                                               "recordCount": len(recipient_rows),
                                               "recordAmountTotal": str(record_total),
                                               "csvEnglish": recipient_csv_en, "csvFrench": recipient_csv_fr,
                                               "exactRecordIdsAndCsvRowsReconcile": True,
                                               "year2024Comparison": {"competitionYear": 2024,
                                                                      "resultCount": comparison_2024["totalCount"],
                                                                      "sourceSha256": comparison_2024["sourceSha256"]},
                                               "yearInterpretation": "The announcement was issued in calendar year 2024; the matching awards database records are competition year 2023 and fiscal year 2023-2024. The separately scoped 2024 competition query has 31 awards.",
                                               "linkToAnnouncement": "inferred-by-matching-program-count-and-rounded-total",
                                               "requiredEvidence": None}}
    return {"schemaVersion": 1, "collection": COLLECTION, "trace": trace,
            "coverage": {"budgetVersionsObserved": 2, "competitionAnnouncementsObserved": 2,
                         "explicitBudgetToCompetitionLink": True, "currentAwardsDatabaseIndexVerified": True,
                         "recipientAwardCount": 54, "recipientAmountTotal": str(record_total),
                         "individualRecipientRecords": "qualified-54-public-ids; competition-year-2023"},
            "records": [{"id": "budget-2023-cci", "kind": "budget-proposal", "evidence": trace["budgetProposal"]},
                        {"id": "arti-2024-aggregate", "kind": "competition-aggregate-awards",
                         "english": awards, "french": awards_fr},
                        {"id": "nserc-awards-database", "kind": "database-index", "evidence": database},
                        *[{"id": f"nserc-award:{row['id']}", "kind": "individual-award-record", **row}
                          for row in recipient_rows]],
            "observedAt": None}


def fetch(url, limit):
    request = Request(url, headers={"User-Agent": "CivicSignal source verifier/1.0", "Accept": "text/html"})
    with urlopen(request, timeout=30) as response:
        csv_source = "/csv?" in url
        media_type = response.headers.get_content_type()
        allowed_media = {"text/plain", "text/csv", "application/csv"} if csv_source else {"text/html"}
        if response.status != 200 or response.geturl() != url or media_type not in allowed_media:
            raise OSError(f"Unexpected publisher response for {url}: HTTP {response.status}, {response.headers.get_content_type()}")
        raw = response.read(limit + 1)
    if not raw or len(raw) > limit:
        raise OSError(f"Empty or over-limit publisher response for {url}")
    return raw


def archive(output, raws):
    output = Path(output)
    sources_root = output.parent / "sources"
    source_rows = []
    for name, url in SOURCES.items():
        raw = raws[name]
        digest = sha256(raw).hexdigest()
        object_path = sources_root / "objects" / digest[:2] / digest
        if not object_path.exists() or sha256(object_path.read_bytes()).hexdigest() != digest:
            atomic_write(object_path, raw)
        source_rows.append({"name": name, "url": url, "sha256": digest, "bytes": len(raw),
                            "object": str(object_path.relative_to(output.parent))})
    packet = derive(raws)
    packet["observedAt"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    packet["sources"] = source_rows
    packet["trace"]["observedAt"] = packet["observedAt"]
    save_atomic(output, packet)
    snapshot = sources_root / "inventories" / COLLECTION / (sha256(output.read_bytes()).hexdigest() + ".json")
    atomic_write(snapshot, output.read_bytes())
    return packet


def verify_archive(path):
    path = Path(path)
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 128 * 1024:
        raise ValueError("Invalid NSERC ARTI trace manifest")
    raw_manifest = path.read_bytes()
    packet = json.loads(raw_manifest)
    observed_at = packet.get("observedAt")
    try:
        timestamp = datetime.fromisoformat(observed_at.replace("Z", "+00:00"))
    except (AttributeError, ValueError) as error:
        raise ValueError("NSERC ARTI observation timestamp is invalid") from error
    if timestamp.utcoffset() is None:
        raise ValueError("NSERC ARTI observation timestamp must include a timezone")
    sources_root = path.parent / "sources"
    snapshot = sources_root / "inventories" / COLLECTION / (sha256(raw_manifest).hexdigest() + ".json")
    if not snapshot.is_file() or snapshot.read_bytes() != raw_manifest:
        raise ValueError("NSERC ARTI trace differs from its retained archive inventory")
    rows = packet.get("sources")
    if not isinstance(rows, list) or len(rows) != len(SOURCES) or {r.get("name") for r in rows} != set(SOURCES):
        raise ValueError("NSERC ARTI trace has an incomplete source inventory")
    raws = {}
    for row in rows:
        name = row["name"]
        digest, count = row.get("sha256"), row.get("bytes")
        if (row.get("url") != SOURCES[name] or not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest)
                or type(count) is not int or count <= 0 or count > MAX_BYTES[name]):
            raise ValueError(f"Invalid archived NSERC ARTI source receipt: {name}")
        expected_object = f"sources/objects/{digest[:2]}/{digest}"
        if row.get("object") != expected_object:
            raise ValueError(f"Unexpected canonical NSERC ARTI object path: {name}")
        obj = path.parent / expected_object
        if obj.is_symlink() or not obj.is_file() or obj.stat().st_size != count:
            raise ValueError(f"Missing or invalid archived NSERC ARTI source: {name}")
        body = obj.read_bytes()
        if sha256(body).hexdigest() != digest:
            raise ValueError(f"Archived NSERC ARTI source checksum differs: {name}")
        raws[name] = body
    rebuilt = derive(raws)
    if not observed_at or packet != {**rebuilt, "observedAt": observed_at, "trace": {**rebuilt["trace"], "observedAt": observed_at}, "sources": rows}:
        raise ValueError("NSERC ARTI trace does not reproduce from its archived publisher originals")
    return {"collection": COLLECTION, "manifestSha256": sha256(raw_manifest).hexdigest(),
            "observedAt": observed_at, "coverage": packet["coverage"],
            "records": len(packet["records"]), "sources": len(packet["sources"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--output", type=Path, help="Acquire publisher pages and write a checksum-verifiable archive")
    modes.add_argument("--verify-archive", type=Path, help="Replay a retained trace archive without network access")
    args = parser.parse_args()
    try:
        if args.output:
            raws = {name: fetch(url, MAX_BYTES[name]) for name, url in SOURCES.items()}
            packet = archive(args.output, raws)
            result = {"collection": COLLECTION, "manifestSha256": sha256(args.output.read_bytes()).hexdigest(),
                      "observedAt": packet["observedAt"], "coverage": packet["coverage"],
                      "records": len(packet["records"]), "sources": len(packet["sources"])}
        else:
            result = verify_archive(args.verify_archive)
        print(json.dumps(result, ensure_ascii=False))
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
