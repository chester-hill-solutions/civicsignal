#!/usr/bin/env python3
"""Archive the SSHRC Connection Grants recipient editions listed in both languages."""

import argparse
from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal
import json
from pathlib import Path
import re
from urllib.error import HTTPError
from urllib.parse import urldefrag, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "sshrc-connection-awards"
HOST = "sshrc-crsh.canada.ca"
ROOT = f"https://{HOST}"
INDEXES = {
    "en": ROOT + "/en/competition-results/award-recipients.aspx",
    "fr": ROOT + "/fr/resultats-concours/titulaires-subvention-ou-bourse.aspx",
}
PREFIXES = ("/en/competition-results/award-recipients", "/fr/resultats-concours/",
            "/results-resultats/recipients-recipiendaires/")
INDEX_LABELS = {
    "en": re.compile(r"Connection Grants\s*:\s*(.+?) Competition"),
    "fr": re.compile(r"Subventions Connexion\s*[-:–—]\s*Concours (?:de |d['’])(.+)"),
}
MONTHS = dict(zip(("february", "février", "may", "mai", "august", "août", "november", "novembre"),
                  ("02", "02", "05", "05", "08", "08", "11", "11"), strict=True))
FIELDS = {
    "Applicant": "applicant", "Candidat": "applicant", "Candidate": "applicant", "Candidature": "applicant",
    "Candidatureure": "applicant", "Title": "title", "Titre": "title", "Years": "duration", "Durée": "duration",
    "Années": "duration", "Years/Années": "duration", "Funding": "funding", "Financement": "funding", "Montant": "funding",
    "Applicant Org. Contact": "contact", "Applicant organization contact": "contact",
    "Applicant Organization Contact": "contact", "Contact - Org. candidat": "contact",
    "Contact - Org. candidature": "contact", "Candidature Org. Contact": "contact",
    "Personne-ressource - Organisme candidat": "contact", "Organisme candidat – Personne-ressource": "contact",
}
MAX_BYTES = 2 * 1024 * 1024
FRENCH_2017 = ROOT + "/results-resultats/recipients-recipiendaires/2017/connection-connexion-fra.aspx"
BROKEN_FRENCH_AUGUST = ROOT + "/fr/resultats-concours" + urlsplit(FRENCH_2017).path


def valid_source(url):
    parts = urlsplit(url)
    return (parts.scheme == "https" and parts.netloc == HOST and not parts.query and not parts.fragment
            and parts.path.startswith(PREFIXES) and parts.path.endswith(".aspx"))


def fetch(url):
    if not valid_source(url):
        raise ValueError("Unregistered SSHRC award result URL")

    class Redirects(HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            if not valid_source(newurl) and not (url == BROKEN_FRENCH_AUGUST and newurl == ROOT + "/error.aspx?status=404"):
                raise ValueError("SSHRC award result redirected outside the publisher's award pages")
            return super().redirect_request(req, fp, code, msg, headers, newurl)

    request = Request(url, headers={"User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
    try:
        with build_opener(Redirects()).open(request, timeout=30) as response:
            body = response.read(MAX_BYTES + 1)
            if response.status != 200 or not 0 < len(body) <= MAX_BYTES:
                raise ValueError(f"Invalid SSHRC award result response: {url}")
            return body
    except HTTPError as exc:
        if exc.code == 404 and url == BROKEN_FRENCH_AUGUST:
            with exc:
                body = exc.read(MAX_BYTES + 1)
                if 0 < len(body) <= MAX_BYTES:
                    return body
        raise ValueError(f"SSHRC award result returned HTTP {exc.code}: {url}") from None


def competition_key(value):
    if month := re.fullmatch(r"([a-zéû]+) (\d{4})", value.casefold()):
        if month[1] in MONTHS:
            return f"{month[2]}-{MONTHS[month[1]]}"
    if annual := re.fullmatch(r"(\d{4})\s*[-–]\s*(\d{2}|\d{4})", value):
        expected_end = int(annual[1]) + 1
        if int(annual[2]) == expected_end % (100 if len(annual[2]) == 2 else 10000):
            return f"{annual[1]}-{expected_end}"
    raise ValueError(f"Unrecognized SSHRC competition period: {value}")


def page(body):
    root = tree(body.decode("utf-8-sig"))
    html = root.find(lambda node: node.tag == "html")
    main = root.find(lambda node: node.tag == "main")
    if html is None or main is None:
        raise ValueError("SSHRC archive is missing its document or main region")
    return html.attrs.get("lang"), main


def edition_links(body, language):
    page_language, main = page(body)
    if page_language != language:
        raise ValueError(f"Unexpected SSHRC {language} index language")
    links = {}
    for link in main.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
        label = link.text()
        if result := INDEX_LABELS[language].fullmatch(label):
            key = competition_key(result[1])
            url = urljoin(INDEXES[language], link.attrs["href"])
            if key in links or not valid_source(urldefrag(url).url):
                raise ValueError(f"Invalid or duplicate SSHRC index entry: {language}/{key}")
            links[key] = {"label": label, "listedUrl": url}
    if not links:
        raise ValueError(f"SSHRC index has no regular Connection Grants results: {language}")
    return links


def amount_cad(value):
    if value is None:
        return None
    if en := re.fullmatch(r"\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?)", value):
        return format(Decimal(en[1].replace(",", "")), ".2f")
    if fr := re.fullmatch(r"((?:\d{1,3}(?: \d{3})+|\d+)(?:,\d{2})?)\s*\$", value):
        return format(Decimal(fr[1].replace(" ", "").replace(",", ".")), ".2f")
    if grouped := re.fullmatch(r"(\d{1,3}(?:,\d{3})+)(?:,(\d{2}))?\s*\$", value):
        return format(Decimal(f"{grouped[1].replace(',', '')}.{grouped[2] or '00'}"), ".2f")
    return None


def definition_records(table):
    for row_number, row in enumerate(table.findall(lambda node: node.tag == "tr"), 1):
        if row.find(lambda node: node.tag == "th") is not None and row.find(lambda node: node.tag == "dl") is None:
            continue
        definitions = row.findall(lambda node: node.tag == "dl")
        if len(definitions) != 1:
            raise ValueError("Unexpected SSHRC award definition row")
        fields = {}
        children = [child for child in definitions[0].children if child.tag != "strong" or child.text()]
        for term, description in zip(children[::2], children[1::2], strict=True):
            if term.tag != "dt" or description.tag != "dd":
                raise ValueError("Unexpected SSHRC award definition")
            if field := FIELDS.get(term.text()):
                fields.setdefault(field, []).append(description.text())
        yield row_number, fields


def table_fields(node):
    cells = [child for child in node.children if child.tag in {"th", "td"}]
    terms = []
    for position, cell in enumerate(cells):
        label = cell.text()
        field, inline = FIELDS.get(label), None
        if position and cell.tag != "th" and field != "funding":
            continue
        if field is None and cell.tag == "th":
            prefix, _, value = label.partition(" ")
            if prefix in ("Title", "Titre", "Funding", "Financement", "Montant"):
                field, inline = FIELDS[prefix], value
        if field is not None:
            terms.append((position, field, inline))
    end_positions = [position for position, _, _ in terms[1:]] + [len(cells)]
    for (position, field, inline), end in zip(terms, end_positions):
        values = ([inline] if inline else []) + [cell.text() for cell in cells[position + 1:end] if cell.text()]
        yield field, values


def table_records(table):
    fields = {}
    start = None
    for row, node in enumerate(table.findall(lambda child: child.tag == "tr"), 1):
        for field, values in table_fields(node):
            if field in ("applicant", "contact") and ("funding" in fields or "title" in fields):
                yield start, fields
                fields, start = {}, None
            if start is None:
                start = row
            fields.setdefault(field, []).extend(values)
    if fields:
        yield start, fields


def award_rows(main, fragment):
    current_heading = None
    for node in main.walk():
        if node.tag == "h2":
            current_heading = node.attrs.get("id")
        if node.tag == "table" and (not fragment or current_heading == fragment):
            yield node


def results(main, language, key, url, fragment):
    output = []
    for table_number, table in enumerate(award_rows(main, fragment), 1):
        rows = definition_records(table) if table.find(lambda node: node.tag == "dl") else table_records(table)
        for row_number, fields in rows:
            raw_amount = " ".join(fields.get("funding", [])) or None
            missing = [name for name in ("title", "funding") if not any(fields.get(name, []))]
            if not any(fields.get("applicant", []) + fields.get("contact", [])):
                missing.append("applicant-or-organization-contact")
            output.append({
                "id": f"{key}/{language}/{table_number}/{row_number}", "language": language, "competition": key,
                "publisherAwardId": None, "applicantFields": fields.get("applicant", []),
                "applicantOrganizationContactFields": fields.get("contact", []),
                "title": " ".join(fields.get("title", [])) or None, "duration": " ".join(fields.get("duration", [])) or None,
                "publishedFunding": raw_amount, "amountCad": amount_cad(raw_amount), "missingFields": missing,
                "sourceUrl": url, "sourceLocation": {"competitionFragment": fragment or None,
                                                         "tableInCompetition": table_number, "row": row_number},
            })
    if not output or len({row["id"] for row in output}) != len(output):
        raise ValueError(f"Missing SSHRC awards or duplicate source coordinates in {language}/{key}")
    return output


def receipt_language_control(records):
    counts = Counter()
    for record in records:
        names = record["applicantFields"] or record["applicantOrganizationContactFields"]
        if names and record["amountCad"] is not None:
            applicant = re.split(r"[,;]", names[0], maxsplit=1)[0].strip().casefold()
            counts[(applicant, record["amountCad"])] += 1
    return counts


def collect(_scope, acquire):
    indexes = {lang: edition_links(acquire(url), lang) for lang, url in INDEXES.items()}
    editions, records, pages = {}, [], {}
    for language, links in indexes.items():
        for key, link in sorted(links.items()):
            url, fragment = urldefrag(link["listedUrl"])
            fragment = fragment.lstrip("#")
            if url not in pages:
                pages[url] = page(acquire(url))
            page_language, main = pages[url]
            recovery = None
            if url == BROKEN_FRENCH_AUGUST and main.find(lambda node: node.tag == "h1" and "Page not found" in node.text()):
                recovery = "publisher-index-link-returned-not-found-page"
                url = FRENCH_2017
                if url not in pages:
                    pages[url] = page(acquire(url))
                page_language, main = pages[url]
            if page_language != language:
                raise ValueError(f"Unexpected SSHRC {language} edition language: {url}")
            citation = f"{url}#{fragment}" if fragment else url
            awards = results(main, language, key, citation, fragment)
            records.extend(awards)
            editions.setdefault(key, {})[language] = {
                **link, "sourceUrl": citation, "recovery": recovery, "rows": len(awards),
                "missingCoreFields": sum(bool(row["missingFields"]) for row in awards),
                "unparsedAmountRows": sum(row["amountCad"] is None for row in awards),
                "sourceLanguage": page_language,
            }

    by_edition = {}
    for record in records:
        by_edition.setdefault((record["competition"], record["language"]), []).append(record)
    for key, languages in editions.items():
        if set(languages) == set(INDEXES):
            en = receipt_language_control(by_edition[key, "en"])
            fr = receipt_language_control(by_edition[key, "fr"])
            languages["equalUniqueApplicantAndAmountCandidates"] = sum(en[k] == fr[k] == 1 for k in en.keys() & fr.keys())
    return {
        "schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
        "coverage": {"complete": True, "scope": "regular Connection Grants editions linked in the publisher indexes",
                     "editionsByLanguage": {lang: len(links) for lang, links in indexes.items()},
                     "recipientRowsByLanguage": dict(Counter(row["language"] for row in records))},
        "indexUrls": INDEXES, "competitionDateBasis": "application deadline as stated by the indexes",
        "editions": editions, "records": records,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    if args.verify_archive:
        result = replay_inventory(args.verify_archive, COLLECTION, collect, lambda _: MAX_BYTES)
    else:
        def collect_without_regression(scope, acquire):
            candidate = collect(scope, acquire)
            if args.output.is_file():
                previous = json.loads(args.output.read_bytes())["editions"]
                for key, languages in previous.items():
                    previous_languages = set(languages) & set(INDEXES)
                    if not previous_languages <= set(candidate["editions"].get(key, {})):
                        raise ValueError(f"SSHRC catalogue lost a previously verified competition edition: {key}")
            return candidate

        packet = archive_inventory(args.output, None, collect_without_regression, fetch)
        result = {"collection": COLLECTION, "coverage": packet["coverage"], "sourcesArchived": len(packet["sources"])}
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
