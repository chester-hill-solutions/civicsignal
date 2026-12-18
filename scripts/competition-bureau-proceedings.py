#!/usr/bin/env python3
"""Archive bilingual Competition Bureau consultations and the public merger-review table."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import unicodedata
from urllib.parse import urljoin, urlsplit

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory

COLLECTION = "competition-bureau-proceedings"
CONSULTATIONS = {
    "en": "https://competition-bureau.canada.ca/en/how-we-foster-competition/consultations/open-and-closed-consultations",
    "fr": "https://bureau-concurrence.canada.ca/fr/comment-nous-favorisons-concurrence/consultations/consultations-ouvertes-fermees",
}
MERGER_REVIEWS = {
    "en": "https://competition-bureau.canada.ca/en/mergers-and-acquisitions/report-concluded-merger-reviews",
    "fr": "https://bureau-concurrence.canada.ca/fr/fusions-acquisitions/rapport-examens-fusions-termines",
}
CONSULT_HOSTS = {"competition-bureau.canada.ca", "bureau-concurrence.canada.ca"}
CONSULTATION_SECTIONS = {
    "en": {"open": "Open consultations", "closed": "Closed consultations"},
    "fr": {"open": "Consultations ouvertes", "closed": "Consultations terminées"},
}
OPEN_EMPTY_STATEMENTS = (
    "There are no open consultations at this time.",
    "Il n'y a pas de consultations ouvertes présentement.",
)
MAX_CONSULTATION_INDEX = 384 * 1024
MAX_MERGER_INDEX = 512 * 1024
MAX_CONSULTATIONS = 80
MAX_MERGER_ROWS = 1500
MAX_LINKS_PER_CONSULTATION = 40
MONTHS = {
    "january": 1, "janvier": 1, "february": 2, "février": 2, "march": 3, "mars": 3,
    "april": 4, "avril": 4, "may": 5, "mai": 5, "june": 6, "juin": 6,
    "july": 7, "juillet": 7, "august": 8, "août": 8, "september": 9, "septembre": 9,
    "october": 10, "octobre": 10, "november": 11, "novembre": 11, "december": 12, "décembre": 12,
}
DATE_PART = r"(?:[A-Za-zÀ-ÿ]+\s+\d{1,2},?\s+\d{4}|\d{1,2}\s*(?:er|e)?\s*[A-Za-zÀ-ÿ]+\s+\d{4})"
CONSULT_DATE = re.compile(
    rf"(Date opened|Closing date|Date closed|Date d'ouverture|Date de fermeture)\s*:\s*(?:Le\s+)?({DATE_PART})", re.I
)
LAST_UPDATE = re.compile(r"LAST UPDATE:\s*([^*\r\n]+)", re.I)
ISO_DATE = re.compile(r"^20\d{2}-\d{2}-\d{2}$")


def norm(value):
    return " ".join((value or "").replace("\xa0", " ").split())


def iso_date(value):
    value = norm(value)
    match = re.fullmatch(r"([A-Za-zÀ-ÿ]+)\s+(\d{1,2}),?\s+(20\d{2})", value, re.I)
    if match:
        month_text, day, year = match.groups()
    else:
        match = re.fullmatch(r"(\d{1,2})\s*(?:er|e)?\s*([A-Za-zÀ-ÿ]+)\s+(20\d{2})", value, re.I)
        if not match:
            return None
        day, month_text, year = match.groups()
    month = MONTHS.get(month_text.casefold())
    if not month:
        return None
    return f"{year}-{month:02d}-{int(day):02d}"


def policy(url):
    if url in CONSULTATIONS.values():
        return "text/html", MAX_CONSULTATION_INDEX
    if url in MERGER_REVIEWS.values():
        return "text/html", MAX_MERGER_INDEX
    raise ValueError(f"Unexpected Competition Bureau source URL: {url}")


def fetch(url):
    media, limit = policy(url)
    try:
        response = subprocess.run([
            "curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https",
            "--connect-timeout", "5", "--max-time", "22", "--max-filesize", str(limit),
            "--fail", "--write-out", "%{stderr}\\n%{http_code} %{content_type}", url,
        ], capture_output=True, timeout=25)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise OSError(f"Could not acquire official Competition Bureau source anonymously: {url}: {error}") from error
    details = response.stderr.decode("utf-8", "replace").strip().splitlines()
    status, _, actual = (details[-1] if details else "").partition(" ")
    if (response.returncode or status != "200"
            or actual.partition(";")[0].strip().lower() not in {media, "application/xhtml+xml"}
            or not 0 < len(response.stdout) <= limit):
        raise OSError(f"Competition Bureau source unavailable or invalid: {url} (HTTP {status or 'no response'})")
    return response.stdout


def expected_canonical(root, url):
    links = root.findall(lambda node: node.tag == "link" and "canonical" in node.attrs.get("rel", "").split())
    if len(links) != 1 or links[0].attrs.get("href") != url:
        raise ValueError(f"Competition Bureau canonical URL does not match configured source: {url}")


def link_kind(label):
    value = norm(label).casefold()
    if any(term in value for term in ("written responses", "written submissions", "what we heard", "final version", "final guidelines",
                                     "réponses écrites", "soumissions écrites", "ce que nous avons entendu", "version finale")):
        return "outcome"
    if any(term in value for term in ("draft", "proposed", "discussion paper", "ébauche", "proposé", "proposée", "projet")):
        return "draft"
    if any(term in value for term in ("feedback form", "submit", "share your views", "participate", "public consultation",
                                     "comment form", "formulaire", "communiquez votre point de vue", "consultation publique")):
        return "participation"
    return "related-material"


def consultation_index(raw, language, url):
    if not 0 < len(raw) <= MAX_CONSULTATION_INDEX:
        raise ValueError(f"Empty or oversized {language} Competition Bureau consultation index")
    root = tree(raw.decode("utf-8-sig", "replace"))
    expected_canonical(root, url)
    heading = root.find(lambda node: node.tag == "h1" and node.attrs.get("id") == "wb-cont")
    if not heading:
        raise ValueError(f"Missing {language} Competition Bureau consultation heading")
    area = root.find(lambda node: node.tag in ("section", "div") and node.attrs.get("id") == "details-elements")
    if not area:
        raise ValueError(f"Missing {language} consultation details container")
    nodes = list(root.walk())
    positions = {id(node): index for index, node in enumerate(nodes)}
    labels = CONSULTATION_SECTIONS[language]
    section_headings = {}
    for name in ("open", "closed"):
        matches = [node for node in nodes if node.tag == "h2" and norm(node.text()).casefold() == labels[name].casefold()]
        if len(matches) != 1:
            raise ValueError(f"{language} consultation page has no single {labels[name]!r} heading")
        section_headings[name] = matches[0]
    open_at = positions[id(section_headings["open"])]
    closed_at = positions[id(section_headings["closed"])]
    if not open_at < closed_at < positions[id(area)]:
        raise ValueError(f"{language} consultation page does not place {labels['closed']!r} before #details-elements")
    open_details = [node for node in nodes[open_at + 1:closed_at] if node.tag == "details"]
    closed_details = area.findall(lambda node: node.tag == "details")
    if not closed_details or len(open_details) + len(closed_details) > MAX_CONSULTATIONS:
        raise ValueError(f"{language} consultation list is empty or exceeds its configured bound")
    details = [(detail, "open-consultations") for detail in open_details] + [
        (detail, "closed-consultations") for detail in closed_details]
    consultations = []
    for ordinal, (detail, status_section) in enumerate(details, 1):
        summary = detail.find(lambda node: node.tag == "summary")
        if not summary:
            raise ValueError("Competition Bureau consultation entry is missing its summary")
        summary_text = norm(summary.text())
        dates = []
        for label, raw_date in CONSULT_DATE.findall(detail.text()):
            normalized = iso_date(raw_date)
            label_key = label.casefold()
            kind = "opened" if "opened" in label_key or "ouverture" in label_key else "closed"
            dates.append({"fieldAsPublished": label, "valueAsPublished": raw_date, "date": normalized,
                          "dateParseStatus": "parsed" if normalized else "unparsed-publisher-value", "dateKind": kind})
        # Remove explicit date fragments from the summary while preserving the publisher's localized title.
        title = norm(CONSULT_DATE.sub(" ", summary_text))
        title = re.sub(r"\b(?:Further reading|Lectures complémentaires)\b.*$", "", title, flags=re.I).strip()
        title = re.sub(r"\s+", " ", title)
        links = []
        for anchor in detail.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
            target = urlsplit(urljoin(url, anchor.attrs["href"]))
            if target.scheme != "https" or not target.hostname or target.username or target.password:
                continue
            label = norm(anchor.text())
            links.append({"titleAsPublished": label, "url": target.geturl(), "linkKind": link_kind(label)})
        if len(links) > MAX_LINKS_PER_CONSULTATION:
            raise ValueError("Competition Bureau consultation has more linked materials than the configured bound")
        if not title:
            raise ValueError("Competition Bureau consultation has no title")
        opening = next((date["date"] for date in dates if date["dateKind"] == "opened"), None)
        closing = next((date["date"] for date in dates if date["dateKind"] == "closed"), None)
        if all(item["date"] for item in dates if item["dateKind"] in ("opened", "closed")) and (opening or closing):
            consultation_key = (opening or "unknown-open") + "|" + (closing or "unknown-close")
            consultation_id = "consultation-" + sha256(consultation_key.encode()).hexdigest()[:20]
        else:
            # Avoid cross-language pairing when the publisher date fields cannot define a stable shared key.
            consultation_id = "consultation-" + sha256(f"{language}|{ordinal}|{title}".encode()).hexdigest()[:20]
        consultations.append({"recordId": consultation_id, "sourceOrdinal": ordinal, "titleAsPublished": title,
                              "statusSection": status_section, "datesAsPublished": dates,
                              "participationAndReadingLinks": links})
    ids = [item["recordId"] for item in consultations]
    if len(ids) != len(set(ids)):
        raise ValueError(f"{language} consultation index contains duplicate publisher date pairs; refusing an ambiguous bilingual join")
    message = next((norm(node.text()) for node in nodes[open_at + 1:closed_at]
                    if node.tag in ("p", "li") and norm(node.text()) in OPEN_EMPTY_STATEMENTS), None)
    if not open_details and not message:
        raise ValueError(f"{language} consultation page no longer reports an empty open-consultation section; extend parser before marking coverage complete")
    return {"title": norm(heading.text()), "consultationCount": len(consultations),
            "openConsultationStatementAsPublished": message}, consultations


def normalized_parties(value):
    text = unicodedata.normalize("NFKD", norm(value).casefold()).encode("ascii", "ignore").decode("ascii")
    text = re.sub(r"\bet\b", "and", text)
    return re.sub(r"\s+", " ", text).strip()


def merger_index(raw, language, url):
    if not 0 < len(raw) <= MAX_MERGER_INDEX:
        raise ValueError(f"Empty or oversized {language} Competition Bureau merger review table")
    root = tree(raw.decode("utf-8-sig", "replace"))
    expected_canonical(root, url)
    title_node = root.find(lambda node: node.tag == "title")
    expected_title = "Report of merger reviews" if language == "en" else "Rapport sur les examens des fusions"
    if not title_node or norm(title_node.text()) != expected_title:
        raise ValueError(f"Unexpected {language} merger review report title")
    tables = root.findall(lambda node: node.tag == "table")
    table = next((item for item in tables if item.find(lambda node: node.tag == "caption" and "merger" in node.text().casefold())
                  or item.find(lambda node: node.tag == "caption" and "fusion" in node.text().casefold())), None)
    if not table:
        raise ValueError(f"Missing {language} public merger review table")
    header_rows = table.findall(lambda node: node.tag == "tr")
    header = [norm(cell.text()) for cell in header_rows[0].children if cell.tag == "th"] if header_rows else []
    expected_headers = (["Parties to the Transaction", "Opened Date", "Concluded Date"] if language == "en"
                        else ["Parties à la transaction", "Date de début", "Date de conclusion"])
    if header[:3] != expected_headers:
        raise ValueError(f"Unexpected {language} merger review table headers")
    records = []
    rows = table.findall(lambda node: node.tag == "tr")
    for row in rows[1:]:
        cells = [norm(cell.text()) for cell in row.children if cell.tag == "td"]
        if not cells or len(cells) == 1:
            continue
        if len(cells) not in (5, 6):
            raise ValueError(f"Unexpected number of fields in a {language} merger review row")
        parties, opened, concluded, industry, outcome = cells[:5]
        if not parties or not ISO_DATE.fullmatch(opened) or not industry or not outcome:
            raise ValueError(f"Incomplete {language} merger review row")
        concluded_date = concluded if ISO_DATE.fullmatch(concluded) else None
        records.append({"publisherRowIdAsPublished": row.attrs.get("id"),
                        "partiesAsPublished": parties, "openedDateAsPublished": opened,
                        "concludedDateAsPublished": concluded, "concludedDate": concluded_date,
                        "industryCodeAsPublished": industry, "industryClassificationAsPublished": header[3] if len(header) > 3 else None,
                        "outcomeAsPublished": outcome,
                        "unlabeledTrailingValuesAsPublished": cells[5:]})
    if not records or len(records) > MAX_MERGER_ROWS:
        raise ValueError(f"{language} merger review table is empty or exceeds its configured row bound")
    update = LAST_UPDATE.search(raw.decode("utf-8-sig", "replace"))
    archive_links = []
    for anchor in root.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
        label = norm(anchor.text()).casefold()
        if "archived" not in label and "archivé" not in label:
            continue
        target = urlsplit(urljoin(url, anchor.attrs["href"]))
        if target.scheme == "https" and target.hostname in CONSULT_HOSTS and not target.username and not target.password:
            archive_links.append({"titleAsPublished": norm(anchor.text()), "url": target.geturl()})
    return {"title": expected_title, "headersAsPublished": header,
            "reportUpdateAsPublished": norm(update.group(1)) if update else None,
            "historicalArchiveLinks": archive_links, "tableRows": len(records)}, records


def merger_signature(record):
    return (record["openedDateAsPublished"], record["industryCodeAsPublished"], normalized_parties(record["partiesAsPublished"]))


def merge_merger_rows(en_rows, fr_rows):
    used_en, used_fr, merged = set(), set(), []

    def add(en, fr, method, key_material):
        publisher_ids = {row.get("publisherRowIdAsPublished") for row in (en, fr) if row and row.get("publisherRowIdAsPublished")}
        record_id = ("merger-review-publisher-" + next(iter(publisher_ids)) if len(publisher_ids) == 1
                     else "merger-review-" + sha256(key_material.encode()).hexdigest()[:20])
        editions = {}
        if en is not None:
            editions["en"] = en
        if fr is not None:
            editions["fr"] = fr
        merged.append({"recordId": record_id, "pairingMethod": method, "editions": editions})
        if en is not None:
            used_en.add(id(en))
        if fr is not None:
            used_fr.add(id(fr))

    en_ids = {row["publisherRowIdAsPublished"]: row for row in en_rows if row.get("publisherRowIdAsPublished")}
    fr_ids = {row["publisherRowIdAsPublished"]: row for row in fr_rows if row.get("publisherRowIdAsPublished")}
    if len(en_ids) != sum(bool(row.get("publisherRowIdAsPublished")) for row in en_rows) or len(fr_ids) != sum(bool(row.get("publisherRowIdAsPublished")) for row in fr_rows):
        raise ValueError("Duplicate publisher row identifiers in a merger review table")
    for row_id in set(en_ids) & set(fr_ids):
        add(en_ids[row_id], fr_ids[row_id], "same publisher row id", "publisher-row|" + row_id)

    en_left = [row for row in en_rows if id(row) not in used_en]
    fr_left = [row for row in fr_rows if id(row) not in used_fr]
    en_by_signature = {merger_signature(row): row for row in en_left}
    fr_by_signature = {merger_signature(row): row for row in fr_left}
    if len(en_by_signature) != len(en_left) or len(fr_by_signature) != len(fr_left):
        raise ValueError("Duplicate same-language merger signatures prevent a safe bilingual join")

    for signature, en in en_by_signature.items():
        fr = fr_by_signature.get(signature)
        if fr is not None:
            add(en, fr, "same opened date, industry code, and normalized publisher transaction name", "|".join(signature))

    def pair_unique_bucket(field):
        en_left = [row for row in en_rows if id(row) not in used_en]
        fr_left = [row for row in fr_rows if id(row) not in used_fr]
        en_buckets, fr_buckets = {}, {}
        for row in en_left:
            value = row.get(field)
            if value:
                en_buckets.setdefault((value, row["industryCodeAsPublished"]), []).append(row)
        for row in fr_left:
            value = row.get(field)
            if value:
                fr_buckets.setdefault((value, row["industryCodeAsPublished"]), []).append(row)
        for key in set(en_buckets) & set(fr_buckets):
            if len(en_buckets[key]) == len(fr_buckets[key]) == 1:
                en, fr = en_buckets[key][0], fr_buckets[key][0]
                material = "unique-" + field + "-industry|" + key[0] + "|" + key[1]
                add(en, fr, "unique matching publisher date and industry bucket", material)

    pair_unique_bucket("openedDateAsPublished")

    # If an opened date differs by language, use a unique exact transaction/outcome tuple only.
    en_left = [row for row in en_rows if id(row) not in used_en]
    fr_left = [row for row in fr_rows if id(row) not in used_fr]
    en_fallback, fr_fallback = {}, {}
    for row in en_left:
        key = (row.get("concludedDate"), row["industryCodeAsPublished"], normalized_parties(row["partiesAsPublished"]))
        if key[0]:
            en_fallback.setdefault(key, []).append(row)
    for row in fr_left:
        key = (row.get("concludedDate"), row["industryCodeAsPublished"], normalized_parties(row["partiesAsPublished"]))
        if key[0]:
            fr_fallback.setdefault(key, []).append(row)
    for key in set(en_fallback) & set(fr_fallback):
        if len(en_fallback[key]) == len(fr_fallback[key]) == 1:
            en, fr = en_fallback[key][0], fr_fallback[key][0]
            add(en, fr, "unique matching publisher conclusion date, industry, and transaction name",
                "unique-concluded-transaction|" + "|".join(key))

    for lang, rows, used in (("en", en_rows, used_en), ("fr", fr_rows, used_fr)):
        for row in rows:
            if id(row) in used:
                continue
            signature = merger_signature(row)
            add(row if lang == "en" else None, row if lang == "fr" else None,
                "single-language publisher row; no unambiguous bilingual counterpart", lang + "|" + "|".join(signature))
    if len({row["recordId"] for row in merged}) != len(merged):
        raise ValueError("Derived merger record IDs collided")
    return sorted(merged, key=lambda row: row["recordId"])


def merge_consultation_rows(en_rows, fr_rows):
    en_by_id = {row["recordId"]: row for row in en_rows}
    fr_by_id = {row["recordId"]: row for row in fr_rows}
    if len(en_by_id) != len(en_rows) or len(fr_by_id) != len(fr_rows):
        raise ValueError("Duplicate consultation identity in a publisher language index")
    used_en, used_fr, merged = set(), set(), []

    def add(en, fr, method, record_id=None):
        if record_id is None:
            record_id = en["recordId"] if en else fr["recordId"]
        editions = {}
        if en is not None:
            editions["en"] = {key: value for key, value in en.items() if key not in ("recordId", "sourceOrdinal")}
            used_en.add(id(en))
        if fr is not None:
            editions["fr"] = {key: value for key, value in fr.items() if key not in ("recordId", "sourceOrdinal")}
            used_fr.add(id(fr))
        merged.append({"recordId": record_id, "pairingMethod": method, "editions": editions})

    for record_id in set(en_by_id) & set(fr_by_id):
        add(en_by_id[record_id], fr_by_id[record_id], "same explicitly published opening and closing date pair")

    # If one edition publishes a malformed or differing date, use a single unique matching closing date.
    # This pairing is surfaced in the record so consumers can distinguish it from exact date-pair matches.
    en_left = [row for row in en_rows if id(row) not in used_en]
    fr_left = [row for row in fr_rows if id(row) not in used_fr]
    for date_kind in ("closed", "opened"):
        en_buckets, fr_buckets = {}, {}
        for row in en_left:
            dates = [item["date"] for item in row["datesAsPublished"] if item["dateKind"] == date_kind and item["date"]]
            for date in set(dates):
                en_buckets.setdefault(date, []).append(row)
        for row in fr_left:
            dates = [item["date"] for item in row["datesAsPublished"] if item["dateKind"] == date_kind and item["date"]]
            for date in set(dates):
                fr_buckets.setdefault(date, []).append(row)
        for date in set(en_buckets) & set(fr_buckets):
            if len(en_buckets[date]) != 1 or len(fr_buckets[date]) != 1:
                continue
            en, fr = en_buckets[date][0], fr_buckets[date][0]
            en_open = next((x["valueAsPublished"] for x in en["datesAsPublished"] if x["dateKind"] == "opened"), "")
            fr_open = next((x["valueAsPublished"] for x in fr["datesAsPublished"] if x["dateKind"] == "opened"), "")
            material = f"unique-{date_kind}-date|{date}|{en_open}|{fr_open}"
            record_id = "consultation-" + sha256(material.encode()).hexdigest()[:20]
            add(en, fr, f"unique matching publisher {date_kind} date", record_id)
        en_left = [row for row in en_rows if id(row) not in used_en]
        fr_left = [row for row in fr_rows if id(row) not in used_fr]

    for row in en_rows:
        if id(row) not in used_en:
            add(row, None, "single-language row; no unambiguous counterpart in the other index")
    for row in fr_rows:
        if id(row) not in used_fr:
            add(None, row, "single-language row; no unambiguous counterpart in the other index")
    if len({row["recordId"] for row in merged}) != len(merged):
        raise ValueError("Consultation record IDs collided during bilingual merge")
    return sorted(merged, key=lambda row: row["recordId"])


def collect(_session, acquire):
    consultation_meta, consults = {}, {}
    for language, url in CONSULTATIONS.items():
        raw = acquire(url)
        metadata, rows = consultation_index(raw, language, url)
        consultation_meta[language] = {"url": url, "sourceSha256": sha256(raw).hexdigest(), "sourceBytes": len(raw), **metadata}
        consults[language] = rows
    consultation_records = merge_consultation_rows(consults["en"], consults["fr"])
    merger_meta, merger_editions = {}, {}
    for language, url in MERGER_REVIEWS.items():
        raw = acquire(url)
        metadata, rows = merger_index(raw, language, url)
        merger_meta[language] = {"url": url, "sourceSha256": sha256(raw).hexdigest(), "sourceBytes": len(raw), **metadata}
        merger_editions[language] = rows
    merger_records = merge_merger_rows(merger_editions["en"], merger_editions["fr"])
    paired_consults = sum(set(value["editions"]) == {"en", "fr"} for value in consultation_records)
    coverage = {"consultationsByLanguage": {language: len(rows) for language, rows in consults.items()},
                "bilingualConsultationRecords": paired_consults,
                "unpairedConsultationRecords": len(consultation_records) - paired_consults,
                "mergerRowsByLanguage": {language: len(rows) for language, rows in merger_editions.items()},
                "bilingualMergerRecords": sum(set(row["editions"]) == {"en", "fr"} for row in merger_records),
                "unpairedMergerRows": sum(len(row["editions"]) == 1 for row in merger_records),
                "complete": True}
    return {"schemaVersion": 1, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "consultationIndexes": consultation_meta, "mergerReviewIndexes": merger_meta,
            "scope": {"languages": ["en", "fr"], "consultationBoundPerLanguage": MAX_CONSULTATIONS,
                      "mergerRowBoundPerLanguage": MAX_MERGER_ROWS,
                      "consultations": "all closed-consultation details and every displayed related, draft, outcome, and participation link from each configured index",
                      "mergerReviews": "the full current Bureau table of commenced and concluded reviews; current publisher report is weekly despite legacy monthly dataset naming",
                      "olderMergerReviews": "the separate pre-April-2023 archive is linked from the report index but is not acquired in this slice",
                      "mergerLinkage": "prefer matching published row fields; ambiguous unmatched editions remain separate",
                      "linkedConsultationArtifacts": "links are captured as metadata, source documents are not separately acquired",
                      "completeAppliesTo": "the four configured public HTML index snapshots and their bounded row/link extraction"},
            "coverage": coverage,
            "records": [{"recordType": "consultation", **record} for record in consultation_records]
                       + [{"recordType": "merger-review", **record} for record in merger_records]}


def verify_archive(output):
    raw = output.read_bytes()
    packet = json.loads(raw)
    root = output.parent / "sources"
    digest = sha256(raw).hexdigest()
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw:
        raise ValueError("Competition Bureau manifest differs from archived inventory")
    receipts = {row["url"]: row for row in packet["sources"]}
    if len(receipts) != len(packet["sources"]):
        raise ValueError("Duplicate Competition Bureau source receipt")

    def replay(url):
        _, limit = policy(url)
        receipt = receipts.pop(url, None)
        if receipt is None:
            raise ValueError(f"Missing Competition Bureau source receipt: {url}")
        key, size = receipt["sha256"], receipt["bytes"]
        path = root / "objects" / key[:2] / key
        if (not re.fullmatch(r"[a-f0-9]{64}", key) or type(size) is not int or not 0 < size <= limit
                or path.is_symlink() or not path.is_file() or path.stat().st_size != size):
            raise ValueError(f"Invalid archived Competition Bureau source: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != key:
            raise ValueError(f"Competition Bureau source hash mismatch: {url}")
        return body

    expected = collect(None, replay)
    expected["observedAt"] = packet["observedAt"]
    if receipts or expected != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("Competition Bureau manifest differs from original-byte parser replay")
    return {"collection": COLLECTION, "manifestSha256": digest, "coverage": packet["coverage"],
            "sourcesVerified": len(packet["sources"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--output", type=Path)
    group.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        result = verify_archive(args.verify_archive) if args.verify_archive else archive_inventory(args.output, None, collect, fetch)
        print(json.dumps(result if args.verify_archive else result["coverage"]))
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
