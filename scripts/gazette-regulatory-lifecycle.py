#!/usr/bin/env python3
"""Reconcile a bilingual Gazette Part II issue with its explicitly cited Part I proposals."""

import argparse
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urldefrag, urljoin
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.http_retry import retry_http
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "gazette-regulatory-lifecycle"
STATUTORY_COLLECTION = "gazette-statutory-instruments"
ORIGIN = "https://gazette.gc.ca"
CODES = {"en": "eng", "fr": "fra"}
PREFIX = {"en": "SOR", "fr": "DORS"}
STATUTORY_PREFIX = {"en": "SI", "fr": "TR"}
MONTHS = {
    "en": "January February March April May June July August September October November December".split(),
    "fr": "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split(),
}
MAX_BYTES = 2 * 1024**2
MAX_REGULATION_BYTES = 8 * 1024**2
MAX_PDF_BYTES = 24 * 1024**2
ISSUE_ROUTE = r"/rp-pr/p([12])/([0-9]{4})/([0-9]{4}-[0-9]{2}-[0-9]{2})/html/"
ANNUAL = re.compile(re.escape(ORIGIN) + r"/rp-pr/p2/([0-9]{4})/index-(eng|fra)\.html")
ARTICLE = re.compile(re.escape(ORIGIN) + ISSUE_ROUTE + r"(sor-dors[1-9][0-9]*|reg[1-9][0-9]*|index)-(eng|fra)\.html")
NAMED_ERRATUM = re.compile(re.escape(ORIGIN) + ISSUE_ROUTE + r"(erratum(?:-errata)?)-(eng|fra)\.html")
EXTRA_REGULATION = re.compile(re.escape(ORIGIN) +
    r"/rp-pr/p2/([0-9]{4})/([0-9]{4}-[0-9]{2}-[0-9]{2})-x([1-9][0-9]*)/html/sor-dors([1-9][0-9]*)-(eng|fra)\.html")
REGULAR_PDF = re.compile(re.escape(ORIGIN) + r"/rp-pr/p2/(20\d{2})/(20\d{2}-\d{2}-\d{2})/pdf/g2-\d{5}\.pdf")
SUPPLEMENT_PDF = re.compile(re.escape(ORIGIN) + r"/rp-pr/p2/(20\d{2})/(20\d{2}-\d{2}-\d{2})/pdf/g2-(\d{3})(\d{2})sup\.pdf")
STATUTORY_ARTICLE = re.compile(re.escape(ORIGIN) +
    r"/rp-pr/p2/([0-9]{4})/([0-9]{4}-[0-9]{2}-[0-9]{2})(?:-x([1-9][0-9]*))?/html/si-tr([1-9][0-9]*)-(eng|fra)\.html")
EXTRA_ISSUE_PDF = re.compile(re.escape(ORIGIN) +
    r"/rp-pr/p2/([0-9]{4})/([0-9]{4}-[0-9]{2}-[0-9]{2})-x([1-9][0-9]*)/pdf/g2-\d{3}x\3\.pdf")
SECTIONS = {"en": ("regulatory impact analysis statement", "coming into force", "consultation", "implementation"),
            "fr": ("résumé de l'étude d'impact de la réglementation", "entrée en vigueur", "consultation", "mise en œuvre")}
# Each reviewed date is accepted only when the recorded Part II date evidence still
# matches and both official Part I indexes and articles identify the proposal.
PART_ONE_DATE_RECONCILIATIONS = {
    "SOR/2026-62": ("2023-06-24", ("2023-07-24",), ("2023-07-24",), "cited-date-differs-from-official-issue"),
    "SOR/2026-74": ("2025-08-09", ("2025-08-08", "2025-08-09"), ("2025-08-08", "2025-08-09"),
                    "competing-dates-in-final-text"),
    "SOR/2026-112": ("2022-11-26", ("2022-11-16",), ("2022-11-16",), "cited-date-differs-from-official-issue"),
    "SOR/2026-175": ("2026-03-07", ("2026-04-06",), ("2026-04-06",), "consultation-range-publication-date"),
    "SOR/2026-200": ("2025-09-27", (), ("2025-09-27",), "one-language-explicit-part-one-reference"),
}


def issue_url(part, day, lang):
    return f"{ORIGIN}/rp-pr/p{part}/{day[:4]}/{day}/html/index-{CODES[lang]}.html"


def byte_limit(url):
    if ANNUAL.fullmatch(url):
        return MAX_BYTES
    named_erratum = NAMED_ERRATUM.fullmatch(url)
    if (named_erratum and named_erratum[1] == "2" and named_erratum[3][:4] == named_erratum[2]
            and date.fromisoformat(named_erratum[3]).isoformat() == named_erratum[3]):
        return MAX_BYTES
    article = ARTICLE.fullmatch(url)
    if article:
        part, year, day, token, _ = article.groups()
        token_prefix = "reg" if part == "1" else "sor-dors"
        if (day[:4] == year and date.fromisoformat(day).isoformat() == day
                and (token == "index" or token.startswith(token_prefix))):
            return MAX_REGULATION_BYTES if token.startswith("sor-dors") else MAX_BYTES
    statutory = STATUTORY_ARTICLE.fullmatch(url)
    if statutory and statutory[2][:4] == statutory[1] and date.fromisoformat(statutory[2]).isoformat() == statutory[2]:
        return MAX_BYTES
    extra_regulation = EXTRA_REGULATION.fullmatch(url)
    if (extra_regulation and extra_regulation[2][:4] == extra_regulation[1]
            and date.fromisoformat(extra_regulation[2]).isoformat() == extra_regulation[2]):
        return MAX_REGULATION_BYTES
    pdf = REGULAR_PDF.fullmatch(url) or SUPPLEMENT_PDF.fullmatch(url)
    if pdf and pdf[2][:4] == pdf[1] and date.fromisoformat(pdf[2]).isoformat() == pdf[2]:
        return MAX_PDF_BYTES
    raise ValueError(f"Unregistered Gazette lifecycle URL: {url}")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _fetch_once(url, limit, media_type):
    request = Request(url, headers={"Accept": media_type, "User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
    try:
        response = build_opener(NoRedirect()).open(request, timeout=25)
    except HTTPError as error:
        # The publisher also serves the same bilingual error page with HTTP 200.
        # Retain it only for explicit Part I references, where it is gap evidence.
        if error.code != 404 or not url.startswith(f"{ORIGIN}/rp-pr/p1/"):
            raise ValueError(f"Gazette lifecycle source returned HTTP {error.code}: {url}") from error
        with error:
            body = error.read(limit + 1)
        if 0 < len(body) <= limit and missing_proposal(body):
            return body
        raise ValueError(f"Gazette lifecycle source returned an unexpected HTTP 404: {url}")
    with response:
        body = response.read(limit + 1)
        if response.status != 200 or response.headers.get_content_type() != media_type or not 0 < len(body) <= limit:
            raise ValueError(f"Invalid Gazette lifecycle source response: {url}")
    return body


def fetch(url):
    """Fetch one allow-listed URL, retrying transport failures with the URL in the error."""
    limit = byte_limit(url)
    media_type = "application/pdf" if REGULAR_PDF.fullmatch(url) or SUPPLEMENT_PDF.fullmatch(url) else "text/html"
    return retry_http(url, lambda: _fetch_once(url, limit, media_type))


def normalize(text):
    return text.casefold().replace("’", "'").replace("–", "-").replace("‑", "-")


def local_date(text, lang):
    months = "|".join(MONTHS[lang])
    if lang == "en":
        match = re.search(rf"\b(?P<month>{months}) (?P<day>[0-9]{{1,2}}), (?P<year>[0-9]{{4}})\b", text, re.I)
    else:
        match = re.search(rf"\b(?P<day>[0-9]{{1,2}})(?:er)? (?P<month>{months}) (?P<year>[0-9]{{4}})\b", text, re.I)
    if match:
        month = [item.casefold() for item in MONTHS[lang]].index(match["month"].casefold()) + 1
        return date(int(match["year"]), month, int(match["day"])).isoformat()
    return None


def document(body, url, lang):
    # Some historical French pages retain legacy byte sequences in their navigation.
    main = re.search(rb"<main\b.*?</main>", body, re.I | re.S)
    language = re.search(rb"<html\b[^>]*\blang=['\"]([a-z]{2})(?:-[a-z]+)?['\"]", body, re.I)
    if not main or not language or language[1].decode("ascii").lower() != lang:
        raise ValueError(f"Missing expected {lang} Gazette document: {url}")
    root = tree(main[0].decode("utf-8"))
    heading = root.find(lambda node: node.tag == "h1")
    if not heading or not heading.text():
        raise ValueError(f"Missing Gazette article title: {url}")
    return root, heading


def registration_ids(registration, year, day, prefix):
    if registration.casefold().startswith(("n/a", "s.o.", "s/o")):
        return set()
    ids = set()
    registration_year = None
    for piece in re.split(r"\s*(?:,|\band\b|\bet\b)\s*", registration):
        match = re.fullmatch(rf"(?:{prefix}/([0-9]{{4}})-)?([1-9][0-9]*)(?: (?:to|à) ([1-9][0-9]*))?", piece, re.I)
        if not match:
            raise ValueError(f"Unrecognized Gazette {prefix} range on {day}: {registration}")
        registration_year = match[1] or registration_year
        first, last = int(match[2]), int(match[3] or match[2])
        if not registration_year or int(registration_year) > int(year) or not 0 <= last - first < 250:
            raise ValueError(f"Invalid Gazette {prefix} range on {day}: {registration}")
        ids.update((registration_year, number) for number in range(first, last + 1))
    return ids


def regular_issue_row(body, year, day, lang):
    url = f"{ORIGIN}/rp-pr/p2/{year}/index-{CODES[lang]}.html"
    main, _ = document(body, url, lang)
    href = issue_url(2, day, lang)
    regular = "regular edition" if lang == "en" else "édition régulière"
    matches = []
    for hit in main.findall(lambda node: node.tag == "td" and node.attrs.get("data-order") == day):
        cells = [item for item in hit.parent.children if item.tag == "td"]
        if len(cells) == 6 and cells[1].text().casefold() == regular and cells[4].find(
                lambda item: item.tag == "a" and urljoin(url, item.attrs.get("href", "")) == href):
            matches.append(cells)
    if len(matches) != 1:
        raise ValueError(f"No official bilingual regular issue route for {day}")
    return matches[0]


def index_expected_ids(body, year, day, lang):
    row = regular_issue_row(body, year, day, lang)
    return registration_ids(row[2].text(), year, day, PREFIX[lang])


def issue_pdf_inventory(body, day, volume, issue, *, prefixes=PREFIX):
    if not body.startswith(b"%PDF-"):
        raise ValueError("Gazette issue bytes do not contain a PDF")
    extract = subprocess.run(["pdftotext", "-raw", "-", "-"], input=body, capture_output=True, timeout=90)
    if extract.returncode:
        raise ValueError(f"Could not extract Gazette issue PDF for {day}")
    text = extract.stdout.decode("utf-8").replace("\ufeff", " ")
    cover = " ".join(text.split("\f", 1)[0].split())
    cover_labels = {"en": r"OTTAWA, (?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),",
                    "fr": r"OTTAWA, LE (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)"}
    if (not re.search(rf"\bVol\. {volume}, No\. {issue}\b", cover)
            or any(not (stamp := re.search(label, cover, re.I)) or local_date(cover[stamp.end():], lang) != day
                   for lang, label in cover_labels.items())):
        raise ValueError(f"Gazette issue PDF cover disagrees with the edition on {day}")
    start = re.search(r"^TABLE OF CONTENTS[ \t]+SOR:", text, re.M)
    if not start:
        raise ValueError(f"Gazette issue PDF has no numbered table of contents on {day}")
    indexes = {}
    for lang, prefix in prefixes.items():
        rows = {}
        errata = {(marker[1], int(marker[2])) for marker in re.finditer(
            rf"^Erratum\s+{prefix}/(\d{{4}})-([1-9]\d*)\b", text, re.M)}
        for row in re.finditer(rf"^{prefix}/(\d{{4}})-([1-9]\d*)[ \t]+\d\d/\d\d/\d\d[ \t]+[1-9]\d*(?:[ \t]+([en])\b)?",
                               text[start.start():], re.M):
            key = (row[1], int(row[2]))
            if key in rows:
                raise ValueError(f"Gazette issue PDF repeats a {lang} regulation identity on {day}: {key}")
            rows[key] = "erratum" if row[3] == "e" or key in errata else "registration"
        indexes[lang] = rows
    if (prefixes == PREFIX and not indexes["en"]) or indexes["en"] != indexes["fr"]:
        raise ValueError(f"Gazette issue PDF bilingual inventories disagree on {day}")
    return indexes["en"]


def official_special_editions(body, day, language, kind):
    year = day[:4]
    base = f"{ORIGIN}/rp-pr/p2/{year}/index-{CODES[language]}.html"
    root, _ = document(body, base, language)
    label = {"supplement": {"en": "supplement", "fr": "supplément"},
             "extra": {"en": "extra", "fr": "édition spéciale"}}[kind][language]
    result = {}
    for cell in root.findall(lambda node: node.tag == "td" and node.attrs.get("data-order") == day):
        cells = [item for item in cell.parent.children if item.tag == "td"]
        if len(cells) != 6 or cells[1].text().casefold() != label:
            continue
        expected = registration_ids(cells[2].text(), year, day, PREFIX[language])
        for link in cells[4].findall(lambda node: node.tag == "a" and node.attrs.get("href")):
            url = urljoin(base, link.attrs["href"])
            number = None
            if kind == "supplement":
                match = ARTICLE.fullmatch(url)
                if match and (match[1], match[3], match[5]) == ("2", day, CODES[language]) and match[4].startswith("sor-dors"):
                    number = int(match[4].removeprefix("sor-dors"))
            else:
                match = EXTRA_REGULATION.fullmatch(url)
                if match and (match[1], match[2], match[5]) == (year, day, CODES[language]):
                    number = int(match[4])
            for key in expected:
                if key[1] == number:
                    if key in result:
                        raise ValueError(f"Repeated Gazette {kind} identity on {day}: {key}")
                    result[key] = url
    return result


def pdf_reconciliation(annual_bodies, collected, official, day, volume, issue, read):
    year = day[:4]
    url = f"{ORIGIN}/rp-pr/p2/{year}/{day}/pdf/g2-{int(volume)}{int(issue):02d}.pdf"
    for lang, body in annual_bodies.items():
        cells = regular_issue_row(body, year, day, lang)
        index = f"{ORIGIN}/rp-pr/p2/{year}/index-{CODES[lang]}.html"
        if not cells[5].find(lambda node: node.tag == "a" and urljoin(index, node.attrs.get("href", "")) == url):
            raise ValueError(f"Missing {lang} PDF citation for the regular Gazette issue on {day}")
    pdf = issue_pdf_inventory(read(url), day, volume, issue)
    finals = {key for key, role in pdf.items() if role == "registration"}
    if any(not finals <= articles.keys() for articles in collected.values()):
        raise ValueError(f"Part II issue HTML is missing a PDF-verified registration on {day}")
    # An official supplement can appear in the regular issue's HTML index.
    # Keep the supplement under its separate source identity.
    for lang, articles in collected.items():
        extras = set(articles) - finals
        if extras:
            supplement = official_special_editions(annual_bodies[lang], day, lang, "supplement")
            if any(articles[key][1] != supplement.get(key) for key in extras):
                raise ValueError(f"Part II issue HTML has an unexplained registration on {day}")
    def serial(values):
        return [f"SOR/{year}-{number}" for year, number in sorted(values)]
    proof = {
        "pdfUrl": url,
        "printedRegistrations": serial(finals),
        "printedErrata": serial(key for key, role in pdf.items() if role == "erratum"),
        "annualIndexRegistrations": {lang: serial(ids) for lang, ids in official.items()},
        "issueIndexSupplements": {lang: serial(articles.keys() - finals) for lang, articles in collected.items()},
    }
    return finals, proof


def indexed_articles(body, day, lang):
    base = issue_url(2, day, lang)
    root, heading = document(body, base, lang)
    pattern = (r"Canada Gazette, Part II, Volume (\d+), Number (\d+)\s*:\s*Index" if lang == "en"
               else r"La Gazette du Canada, Partie II, volume (\d+), numéro (\d+)\s*:\s*Index")
    identity = re.fullmatch(pattern, heading.text(), re.I)
    if not identity:
        raise ValueError(f"Unrecognized Part II issue heading: {base}")
    indexed = {}
    corrections = {}
    for link in root.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
        linked = urljoin(base, link.attrs["href"])
        match = ARTICLE.fullmatch(linked)
        if not match or match[1] != "2" or match[3] != day or not match[4].startswith("sor-dors"):
            continue
        number = int(match[4].removeprefix("sor-dors"))
        item = link.parent
        registration = re.search(rf"\b{PREFIX[lang]}/([0-9]{{4}})-{number}\b", item.text())
        if not registration:
            raise ValueError(f"Part II index entry lacks a unique official identity: {linked}")
        identity_key = (registration[1], number)
        if re.search(r"\berratum\s*$", item.text(), re.I):
            if identity_key in corrections or match[5] != CODES[lang]:
                raise ValueError(f"Part II erratum lacks a unique language and registration: {linked}")
            corrections[identity_key] = linked
            continue
        if identity_key in indexed:
            raise ValueError(f"Part II index repeats a new registration: {linked}")
        # The June 3 English issue points all seven SOR references at French HTML.
        # The alternate route is accepted only after checking the article metadata.
        candidate = linked.removesuffix(f"-{match[5]}.html") + f"-{CODES[lang]}.html"
        indexed[identity_key] = (linked, candidate)
    return identity.groups(), indexed, corrections


def section_paragraphs(heading):
    if heading is None:
        return []
    siblings = heading.parent.children
    result = []
    for sibling in siblings[siblings.index(heading) + 1:]:
        if sibling.tag in ("h1", "h2", "h3", "h4", "h5", "h6") and sibling.tag <= heading.tag:
            break
        result.extend(node.text() for node in sibling.findall(lambda item: item.tag == "p") if node.text())
    return result


def proposal_references(paragraphs, lang, *, version=2):
    if lang == "en":
        relation = r"(?:\bpre-?published\b|\bthe proposed (?:amendments?|regulations?) (?:was|were) published\b).*\bpart i\b"
        negative = r"\b(?:not|never)\s+(?:been\s+)?pre-?published\b"
        extra_relation = (r"\bproposed (?:amendments?|regulations?)\b.{0,170}"
                          r"\b(?:was|were) published\b.{0,65}\bpart i\b")
    else:
        relation = r"(?:publication préalable|publi[ée]s? (?:au préalable|pour la première fois)).*\bpartie i\b"
        negative = r"\b(?:pas|jamais)\b.*\b(?:publication préalable|publi[ée]s?)\b"
        extra_relation = (r"(?:\bprojet de règlements?\b.{0,170}\ba été publié\b|"
                          r"\bmodifications? proposées?\b.{0,60}\b(?:a|ont) été publié(?:e|es|s)?\b)"
                          r".{0,60}\bpartie i\b")
    if version >= 2:
        relation = f"(?:{relation})|(?:{extra_relation})"
    dates = {}
    for paragraph in paragraphs:
        for sentence in re.split(r"(?<=[.!?])\s+(?=[A-ZÀ-Ö])", paragraph):
            text = normalize(sentence)
            if re.search(relation, text) and not re.search(negative, text) and (day := local_date(sentence, lang)):
                dates.setdefault(day, sentence)
    return dates


def article(body, url, day, lang, registration_year, number, *, version=2):
    root, heading = document(body, url, lang)
    registration = f"{PREFIX[lang]}/{registration_year}-{number}"
    title = heading.text()
    title_match = re.fullmatch(rf"(.+?)\s*:\s*({re.escape(registration)})", title)
    if not title_match and version >= 4:
        other = PREFIX["fr" if lang == "en" else "en"]
        title_match = re.fullmatch(rf"(.+?)\s*:\s*({other}/{registration_year}-{number})", title)
    issue_metadata = re.search(rb'<meta\b[^>]*\bname="dcterms\.issued"[^>]*\bcontent="([0-9-]+)"', body, re.I)
    if not issue_metadata:
        issue_metadata = re.search(rb'<meta\b[^>]*\bcontent="([0-9-]+)"[^>]*\bname="dcterms\.issued"', body, re.I)
    if not title_match:
        raise ValueError(f"Part II article disagrees with its issue or registration: {url}")
    paragraphs = [node.text() for node in root.findall(lambda item: item.tag == "p")]
    label = "Registration" if lang == "en" else "Enregistrement"
    prefix = re.compile(rf"^{label}\s*{re.escape(registration)}\s+")
    header = next((item for at, item in enumerate(paragraphs[:6]) if prefix.match(item) or (
        at > 0 and item.startswith(registration + " ") and (paragraphs[at - 1] == label or (
            version >= 4 and "Gazette" in paragraphs[at - 1] and paragraphs[at - 1].endswith(" " + label))))), "")
    registered = local_date(header, lang)
    if not registered or registered > day or registered[:4] != registration_year:
        raise ValueError(f"Missing or invalid Part II registration date: {url}")
    headings = root.findall(lambda item: re.fullmatch(r"h[2-6]", item.tag) is not None)
    impact, commence, consult, implementation = SECTIONS[lang]
    impact_heading = next((item for item in headings if normalize(item.text()) == impact), None)
    commencement_heading = next((item for item in headings if normalize(item.text()) == commence), None)
    instruments = paragraphs[paragraphs.index(header) + 1:paragraphs.index(header) + 6]
    authority = next((item for item in instruments if item.isupper()), None)
    orders = next((value for item in instruments if (value := re.match(r"(?:P\.C\.|C\.P\.) ([0-9]{4}-[0-9]+)\b", item))), None)
    clauses = section_paragraphs(commencement_heading)
    result = {"citationUrl": url, "title": title_match[1], "registrationNumber": registration,
              "registeredAt": registered, "authorityHeading": authority, "orderInCouncil": orders[1] if orders else None,
              "impactAnalysisHeading": impact_heading.text() if impact_heading else None,
              "consultationHeadings": [item.text() for item in headings if normalize(item.text()).startswith(consult)],
              "implementationHeadings": [item.text() for item in headings if normalize(item.text()).startswith(implementation)],
              "commencementClauses": clauses,
              "prepublicationReferences": proposal_references(paragraphs, lang, version=version),
              "exemptionDiscussed": any("exemption from prepublication" in normalize(item.text()) or
                                        "exemption de publication préalable" in normalize(item.text()) for item in headings)}
    reported_date = issue_metadata[1].decode("ascii") if issue_metadata else None
    if reported_date != day:
        result["articleIssueDateDiscrepancy"] = {"indexedIssueDate": day, "articleMetadataDate": reported_date}
    if title_match[2] != registration:
        result["articleHeadingRegistrationDiscrepancy"] = {"printedHeading": title_match[2], "registrationBlock": registration}
    return result


def title_identity(value):
    value = re.sub(r"\s*\((?:New commenting feature|Nouvelle fonction pour la soumission de commentaires)\)$", "", value, flags=re.I)
    return normalize(value.strip(" .:"))


def missing_proposal(body):
    return (b"we couldn't find this web page" in body.lower()
            or b"nous ne pouvons trouver cette page web (erreur 404)" in body.lower())


def correction(body, url, day, lang, identity, *, identity_verified=False, statutory=False):
    root, heading = document(body, url, lang)
    registration_year, number = identity
    prefix = STATUTORY_PREFIX if statutory else PREFIX
    registration = f"{prefix[lang]}/{registration_year}-{number}"
    marker = re.compile(rf"\bErratum\s*{re.escape(registration)}\b", re.I)
    title = heading.text()
    notices = [node.text() for node in root.findall(lambda node: node.tag in ("p", "h2", "h3"))]
    verified_marker = any(marker.search(text) for text in notices) or any(
        left.casefold() == "erratum" and right.startswith(registration + " ") for left, right in zip(notices, notices[1:]))
    if (not title.endswith(registration) and not identity_verified) or not verified_marker:
        raise ValueError(f"Part II erratum title does not verify its registration: {url}")
    reference = root.find(lambda node: node.tag == "p" and (
        "published in the Canada Gazette" in node.text() or "publié dans la Partie II" in node.text()))
    original_date = local_date(reference.text(), lang) if reference else None
    references = []
    if reference:
        references = [urljoin(url, node.attrs["href"]) for node in reference.findall(
            lambda node: node.tag == "a" and "href" in node.attrs)]
    result = {"id": f"{prefix['en']}/{registration_year}-{number}", "event": "erratum", "language": lang,
              "publishedAt": day, "title": title, "citationUrl": url,
              "citedOriginalIssueDate": original_date, "citedOriginalPublications": references}
    if not title.endswith(registration):
        result["verifiedPrintedErratumRegistration"] = registration
    if statutory:
        dates = {}
        for node in root.findall(lambda item: item.tag == "p"):
            text = node.text()
            if registration not in text:
                continue
            if re.search(r"^(?:Under Registration, delete:|Sous Enregistrement, retrancher\s*:)", text):
                dates["supersededRegisteredAt"] = local_date(text, lang)
            if re.search(r"^(?:Replace by:|Remplacer par\s*:)", text):
                dates["correctedRegisteredAt"] = local_date(text, lang)
        if len(dates) == 2 and all(dates.values()):
            result["registrationDateCorrection"] = dates
    return result


def named_errata(day, read):
    indexed = {}
    for language in CODES:
        source = issue_url(2, day, language)
        root, _ = document(read(source), source, language)
        for link in root.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
            target = urljoin(source, link.attrs["href"])
            if (match := NAMED_ERRATUM.fullmatch(target)) and (match[1], match[3]) == ("2", day):
                indexed.setdefault(match[4], set()).add(language)
    events, availability = [], []
    for name, languages in sorted(indexed.items()):
        group, french_only = {}, None
        for language, prefix in PREFIX.items():
            url = issue_url(2, day, language).replace("/index-", f"/{name}-")
            body = read(url)
            root, heading = document(body, url, language)
            labels = [node.text() for node in root.findall(lambda node: node.tag in ("p", "h2", "h3"))]
            identity = {match.groups() for label in labels if (match := re.match(
                rf"^Erratum\s*{prefix}/(\d{{4}})-([1-9][0-9]*)\b", label, re.I))}
            if len(identity) == 1:
                year, number = identity.pop()
                group[language] = correction(body, url, day, language, (year, int(number)), identity_verified=True)
            elif language == "en" and "Note: This erratum is published in French only." in labels:
                french_only = (url, heading.text())
            else:
                raise ValueError(f"Named Gazette erratum lacks a printed identity or language disposition: {url}")
        if french_only:
            id_ = group.get("fr", {}).get("id")
            url, title = french_only
            if id_ is None or not title.startswith(id_ + ":"):
                raise ValueError(f"French-only Gazette erratum does not match its English notice: {url}")
            availability.append({"id": id_, "language": "en", "issueDate": day, "citationUrl": url,
                                 "status": "publisher-declared-french-only", "indexedLanguages": sorted(languages)})
        elif len({event["id"] for event in group.values()}) != 1:
            raise ValueError(f"Named Gazette erratum editions disagree on {day}: {name}")
        events.extend(group.values())
    return events, availability


def indexed_proposals(body, day, lang):
    base = issue_url(1, day, lang)
    root, heading = document(body, base, lang)
    part = "Part I" if lang == "en" else "Partie I"
    first = root.find(lambda node: node.tag == "p")
    if part not in heading.text() or not heading.text().endswith("Index") or not first or local_date(first.text(), lang) != day:
        raise ValueError(f"Part I index disagrees with the proposal date: {base}")
    candidates = []
    for link in root.findall(lambda item: item.tag == "a" and item.attrs.get("href")):
        target = urljoin(base, link.attrs["href"])
        match = ARTICLE.fullmatch(target)
        if match and (match[1], match[3], match[5]) == ("1", day, CODES[lang]) and match[4].startswith("reg"):
            candidates.append((target, link.text()))
    return candidates


def proposal_candidates(body, day, lang, title):
    return sorted({url for url, label in indexed_proposals(body, day, lang) if title_identity(label) == title_identity(title)})


def proposal(body, url, lang, final_title):
    _, heading = document(body, url, lang)
    title = heading.text()
    issue_prefix = (r"Canada Gazette, Part I, Volume [0-9]+, Number [0-9]+\s*:\s*" if lang == "en"
                    else r"La Gazette du Canada, Partie I, volume [0-9]+, numéro [0-9]+\s*:\s*")
    title = re.sub(r"^" + issue_prefix, "", title, count=1, flags=re.I)
    if title_identity(title) != title_identity(final_title):
        raise ValueError(f"Part I article title differs from the cited final regulation: {url}")
    return {"citationUrl": url, "title": title}


def linked_prepublication_proposals(body, url, lang):
    root, _ = document(body, url, lang)
    links = set()
    for paragraph in root.findall(lambda node: node.tag == "p"):
        if not proposal_references([paragraph.text()], lang):
            continue
        candidates = set()
        for link in paragraph.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
            target, _ = urldefrag(urljoin(url, link.attrs["href"]))
            match = ARTICLE.fullmatch(target)
            if match and match[1] == "1" and match[4].startswith("reg") and match[5] == CODES[lang]:
                candidates.add((match[3], match[4]))
        if len(candidates) == 1:
            links.update(candidates)
    return links


def reconcile_proposals(cited, editions, read):
    direct = set.intersection(*(linked_prepublication_proposals(read(edition["citationUrl"]), edition["citationUrl"], lang)
                                for lang, edition in editions.items()))
    registered = editions["en"]["registeredAt"]
    dates = {day for day in set.union(*cited.values()) | {day for day, _ in direct} if day < registered}
    paired = []
    gaps = []
    for day in sorted(dates):
        candidates = {}
        for lang, final in editions.items():
            index_url = issue_url(1, day, lang)
            body = read(index_url)
            if missing_proposal(body):
                gaps.append({"language": lang, "citationUrl": index_url, "reason": "publisher index unavailable"})
                continue
            final_title = title_identity(final["title"])
            selected = {}
            for url, title in indexed_proposals(body, day, lang):
                token = ARTICLE.fullmatch(url)[4]
                if title_identity(title) == final_title or (day, token) in direct:
                    selected.setdefault(token, set()).add((url, title_identity(title)))
            candidates[lang] = {token: labels.pop() for token, labels in selected.items() if len(labels) == 1}
        if len(candidates) != len(CODES):
            continue
        for token in sorted(candidates["en"].keys() & candidates["fr"].keys()):
            result = {}
            for lang, entries in candidates.items():
                url, title = entries[token]
                result[lang] = proposal(read(url), url, lang, title)
            basis = "both-final-editions-cite-proposal-article" if (day, token) in direct else "cited-date-with-paired-proposal-titles"
            paired.append((result, {"basis": basis, "issueDate": day,
                                    "indexUrls": {lang: issue_url(1, day, lang) for lang in CODES}}))
    if len(paired) == 1:
        result, relationship = paired[0]
        return result, relationship, gaps
    return {}, None, gaps


def special_edition_reference(body, url, day, lang, identity, annual_body, read):
    root, _ = document(body, url, lang)
    labels = ({"supplement": r"^\(Published as a Supplement", "extra": r"^\(Published as an Extra"} if lang == "en" else
              {"supplement": r"^\(Publié en Supplément", "extra": r"^\(Publiée? en édition spéciale"})
    paragraphs = root.findall(lambda node: node.tag == "p")
    statements = [(kind, node) for node in paragraphs for kind, label in labels.items()
                  if re.match(label, node.text(), re.I)]
    if len(statements) > 1:
        raise ValueError(f"Part II article cites multiple prior special editions: {url}")
    if not statements:
        return None
    kind, statement = statements[0]
    earlier = local_date(statement.text(), lang)
    links = [urljoin(url, node.attrs["href"]) for node in statement.findall(
        lambda item: item.tag == "a" and item.attrs.get("href"))]
    original = official_special_editions(annual_body, earlier, lang, kind).get(identity) if earlier and earlier < day else None
    alternate = original.rsplit("-", 1)[0] + f"-{CODES['fr' if lang == 'en' else 'en']}.html" if original else None
    if original is None or len(links) != 1 or links[0] not in (original, alternate):
        raise ValueError(f"Part II reference lacks a verified {kind} citation: {url}")
    source = read(original)
    edition = article(source, original, earlier, lang, *identity, version=4)
    original_root, _ = document(source, original, lang)
    opening = [node.text() for node in original_root.findall(lambda node: node.tag == "p")[:5]]
    expected = ({"en": r"^SUPPLEMENT$", "fr": r"^SUPPLÉMENT$"} if kind == "supplement" else
                {"en": r"\bExtra Number [1-9]", "fr": r"\bédition spéciale numéro [1-9]"})
    if not any(re.search(expected[lang], text, re.I) for text in opening):
        raise ValueError(f"Part II original does not identify itself as {kind}: {original}")
    reference = {"citationUrl": url, "issueDate": day, "statement": statement.text()}
    if links[0] != original:
        reference["indexedOriginalUrl"] = links[0]
    return earlier, kind, edition, reference


def supplement_listing(annual, day, language, identity):
    year = day[:4]
    base = f"{ORIGIN}/rp-pr/p2/{year}/index-{CODES[language]}.html"
    main, _ = document(annual, base, language)
    label = "supplement" if language == "en" else "supplément"
    listings = []
    for cell in main.findall(lambda node: node.tag == "td" and node.attrs.get("data-order") == day):
        cells = [item for item in cell.parent.children if item.tag == "td"]
        if len(cells) != 6 or cells[1].text().casefold() != label:
            continue
        if identity not in registration_ids(cells[2].text(), year, day, PREFIX[language]):
            continue
        for link in cells[5].findall(lambda node: node.tag == "a" and node.attrs.get("href")):
            url = urljoin(base, link.attrs["href"])
            path = SUPPLEMENT_PDF.fullmatch(url)
            text = re.search(rf"\bvolume\s+(\d+),\s*{label}\s+([1-9]\d*)\b", link.text(), re.I)
            if path and path[1] == year and path[2] == day and text and text[1] == path[3]:
                listings.append({"volume": int(path[3]), "parentIssueNumber": int(path[4]),
                                 "supplementNumber": int(text[2]), "pdfUrl": url})
    if len(listings) != 1:
        raise ValueError(f"Expected one official {language} Gazette supplement PDF on {day}")
    return listings[0]


def verify_supplement_pdf(body, day, listing, identity):
    if not body.startswith(b"%PDF-") or not body.rstrip().endswith(b"%%EOF"):
        raise ValueError(f"Incomplete Gazette supplement PDF on {day}")
    extract = subprocess.run(["pdftotext", "-layout", "-", "-"], input=body, capture_output=True, timeout=90)
    if extract.returncode:
        raise ValueError(f"Could not extract Gazette supplement PDF on {day}")
    text = extract.stdout.decode("utf-8").replace("\ufeff", " ")
    cover = " ".join(text.split("\f", 1)[0].split())
    volume, parent = listing["volume"], listing["parentIssueNumber"]
    en = re.search(r"\bOTTAWA,\s+(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),", cover, re.I)
    fr = re.search(r"\bOTTAWA,\s+LE\s+(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)", cover, re.I)
    if (not re.search(rf"\bSUPPLEMENT Vol\. {volume}, No\. {parent}\b", cover, re.I)
            or not re.search(rf"\bSUPPLÉMENT Vol\. {volume}, no\s*{parent}\b", cover, re.I)
            or "Part II" not in cover or "Partie II" not in cover
            or not en or local_date(cover[en.end():fr.start() if fr else None], "en") != day
            or not fr or local_date(cover[fr.end():], "fr") != day):
        raise ValueError(f"Gazette supplement PDF masthead disagrees with the listings on {day}")
    registration = re.escape(f"{identity[0]}-{identity[1]}")
    if not re.search(rf"^[ \t]*Registration[ \t]+Enregistrement[ \t]*\r?\n[ \t]*SOR/{registration}\b[^\r\n]*DORS/{registration}\b", text, re.M):
        raise ValueError(f"Gazette supplement PDF does not print the bilingual registration on {day}")


def supplement_proof(annual_bodies, day, identity, read):
    english, french = (supplement_listing(annual_bodies[lang], day, lang, identity) for lang in CODES)
    if english != french:
        raise ValueError(f"Bilingual Gazette supplement inventories disagree on {day}")
    verify_supplement_pdf(read(english["pdfUrl"]), day, english, identity)
    return english


def collect(day, acquire, *, version=4):
    year = day[:4]
    official, collected, issue_numbers = {}, {}, {}
    corrections = {}
    annual_bodies = {}
    known_payloads = {}

    def read(url):
        if url not in known_payloads:
            known_payloads[url] = acquire(url)
        return known_payloads[url]

    for lang, code in CODES.items():
        annual = f"{ORIGIN}/rp-pr/p2/{year}/index-{code}.html"
        annual_bodies[lang] = read(annual)
        official[lang] = index_expected_ids(annual_bodies[lang], year, day, lang)
        base = issue_url(2, day, lang)
        issue_numbers[lang], collected[lang], corrections[lang] = indexed_articles(read(base), day, lang)
        if version < 4 and official[lang] != set(collected[lang]):
            raise ValueError(f"Part II {lang} article IDs disagree with the official catalogue on {day}")
    if issue_numbers["en"] != issue_numbers["fr"]:
        raise ValueError(f"Bilingual Part II official inventories disagree on {day}")
    volume, issue = map(int, issue_numbers["en"])
    registrations = official["en"]
    reconciliation = None
    if any(official[lang] != collected[lang].keys() or official[lang] != registrations for lang in CODES):
        if version < 4:
            raise ValueError(f"Bilingual Part II official inventories disagree on {day}")
        registrations, reconciliation = pdf_reconciliation(
            annual_bodies, collected, official, day, volume, issue, read)
    records = []
    for registration_year, number in sorted(registrations):
        registration = f"SOR/{registration_year}-{number}"
        editions, special_editions = {}, {}
        for lang in CODES:
            linked, url = collected[lang][registration_year, number]
            body = read(url)
            editions[lang] = article(body, url, day, lang, registration_year, number, version=version)
            editions[lang]["indexedArticleUrl"] = linked
            if version >= 4 and re.search(rb"suppl|extra|dition sp", body, re.I):
                if special := special_edition_reference(body, url, day, lang, (registration_year, number), annual_bodies[lang], read):
                    earlier, kind, original, reference = special
                    if (editions[lang]["registeredAt"] != original["registeredAt"]
                            or normalize(editions[lang]["title"]) != normalize(original["title"])):
                        raise ValueError(f"Part II {kind} reference disagrees with its original: {url}")
                    special_editions[lang] = (earlier, kind, reference)
                    editions[lang] = {**original, "indexedArticleUrl": linked}
        published_day = day
        if special_editions:
            if set(special_editions) != set(CODES) or special_editions["en"][:2] != special_editions["fr"][:2]:
                raise ValueError(f"Bilingual Part II special-edition references disagree for {registration}")
            published_day = special_editions["en"][0]
        if editions["en"]["registeredAt"] != editions["fr"]["registeredAt"]:
            raise ValueError(f"Part II bilingual registration dates disagree for {number}")
        cited = {lang: set(edition["prepublicationReferences"]) for lang, edition in editions.items()}
        status = "no-supported-prepublication-reference"
        prior = {}
        proposal_gaps = []
        proposal_day = None
        resolution = None
        if cited["en"] or cited["fr"]:
            status = "unresolved-part-one-reference"
        elif all(edition["exemptionDiscussed"] for edition in editions.values()):
            status = "exemption-discussed"
        if cited["en"] == cited["fr"] and len(cited["en"]) == 1:
            proposal_day = next(iter(cited["en"]))
        if version >= 3 and registration in PART_ONE_DATE_RECONCILIATIONS:
            actual_day, expected_en, expected_fr, basis = PART_ONE_DATE_RECONCILIATIONS[registration]
            if cited == {"en": set(expected_en), "fr": set(expected_fr)}:
                proposal_day = actual_day
                resolution = {"basis": basis, "issueDate": actual_day,
                              "indexUrls": {lang: issue_url(1, actual_day, lang) for lang in CODES}}
        if proposal_day and proposal_day < editions["en"]["registeredAt"]:
            for lang, edition in editions.items():
                base = issue_url(1, proposal_day, lang)
                body = read(base)
                if missing_proposal(body):
                    proposal_gaps.append({"language": lang, "citationUrl": base, "reason": "publisher index unavailable"})
                    continue
                candidates = proposal_candidates(body, proposal_day, lang, edition["title"])
                if len(candidates) == 1:
                    target = candidates[0]
                    prior[lang] = proposal(read(target), target, lang, edition["title"])
            if len(prior) == len(CODES):
                tokens = {ARTICLE.fullmatch(edition["citationUrl"])[4] for edition in prior.values()}
                if len(tokens) == 1:
                    status = "verified-bilingual-proposal"
        if version >= 5 and status == "unresolved-part-one-reference":
            matched, relationship, additional_gaps = reconcile_proposals(cited, editions, read)
            for gap in additional_gaps:
                if gap not in proposal_gaps:
                    proposal_gaps.append(gap)
            if relationship:
                prior = matched
                resolution = relationship
                status = "verified-bilingual-proposal"
        record = {"id": registration, "publishedAt": published_day, "editions": editions,
                  "proposalStatus": status, "proposalEditions": prior}
        if special_editions:
            record["publicationKind"] = special_editions["en"][1]
            record["regularIssueReferences"] = {lang: ref for lang, (_, _, ref) in special_editions.items()}
            if version >= 6 and record["publicationKind"] == "supplement":
                record["supplement"] = supplement_proof(annual_bodies, published_day, (registration_year, number), read)
        if resolution and status == "verified-bilingual-proposal":
            record["proposalResolution"] = resolution
        if proposal_gaps:
            record["proposalGaps"] = proposal_gaps
        records.append(record)
    counts = {lang: {"officialFinals": len(registrations), "archivedFinals": len(records),
                     "impactStatements": sum(bool(item["editions"][lang]["impactAnalysisHeading"]) for item in records),
                     "commencementClauses": sum(bool(item["editions"][lang]["commencementClauses"]) for item in records),
                     "verifiedProposals": sum(item["proposalStatus"] == "verified-bilingual-proposal" for item in records)}
              for lang in CODES}
    result = {"collection": COLLECTION, "schemaVersion": version, "observedAt": datetime.now(timezone.utc).isoformat(),
              "issueDate": day, "volume": volume, "issueNumber": issue, "records": records,
              "coverage": {"complete": True, "scope": "Part II SOR entries in the declared regular issue", "byLanguage": counts}}
    if reconciliation:
        result["annualIndexReconciliation"] = reconciliation
    events = []
    printed_errata = {}
    if reconciliation:
        for citation in reconciliation["printedErrata"]:
            registered, number = citation.removeprefix("SOR/").split("-")
            printed_errata.setdefault(int(number), []).append((registered, int(number)))
    for lang, editions in corrections.items():
        for identity, url in sorted(editions.items()):
            matches = printed_errata.get(identity[1], [])
            if len(matches) == 1:
                identity = matches[0]
            events.append(correction(read(url), url, day, lang, identity, identity_verified=identity in matches))
    if version >= 4:
        named, availability = named_errata(day, read)
        events.extend(named)
        if availability:
            result["correctionAvailability"] = availability
    if len({(event["id"], event["language"]) for event in events}) != len(events):
        raise ValueError(f"Gazette issue contains duplicate correction identities on {day}")
    if events:
        result["corrections"] = events
    return result


def replay_issue(manifest):
    receipt = json.loads(manifest.read_bytes())
    day, version = receipt["issueDate"], receipt["schemaVersion"]
    if version not in (1, 2, 3, 4, 5, 6):
        raise ValueError("Unknown Gazette lifecycle parser version")
    return replay_inventory(manifest, COLLECTION, lambda _, acquire: collect(day, acquire, version=version), byte_limit)


def archive_issue(output, issue_day, fetch_source, *, version):
    def preserve(scope, acquire):
        candidate = collect(scope, acquire, version=version)
        if output.is_file():
            previous = json.loads(output.read_bytes())
            if previous.get("collection") != COLLECTION or previous.get("issueDate") != issue_day:
                raise ValueError("The archive pointer belongs to a different Gazette issue")
            verified = {record["id"] for record in candidate["records"] if record["proposalStatus"] == "verified-bilingual-proposal"}
            for record in previous["records"]:
                if record["proposalStatus"] == "verified-bilingual-proposal" and record["id"] not in verified:
                    raise ValueError(f"Gazette refresh lost a previously verified proposal: {record['id']}")
        return candidate

    return archive_inventory(output, issue_day, preserve, fetch_source)


def replay_regular_year(root, catalogue_issue):
    replay_issue(catalogue_issue)
    anchor = json.loads(catalogue_issue.read_bytes())
    year = anchor["issueDate"][:4]
    annual_editions = {}
    for lang, code in CODES.items():
        url = f"{ORIGIN}/rp-pr/p2/{year}/index-{code}.html"
        source, = (ref for ref in anchor["sources"] if ref["url"] == url)
        checksum = source["sha256"]
        data = (catalogue_issue.parent / "sources/objects" / checksum[:2] / checksum).read_bytes()
        document_body, _ = document(data, url, lang)
        label = "regular edition" if lang == "en" else "édition régulière"
        days = [node.attrs["data-order"] for node in document_body.findall(lambda node: node.tag == "td"
                and re.fullmatch(rf"{year}-\d{{2}}-\d{{2}}", node.attrs.get("data-order", ""))
                and len(node.parent.children) >= 2 and node.parent.children[1].text().casefold() == label)]
        if not days or len(set(days)) != len(days):
            raise ValueError(f"Missing or repeated Gazette regular issue dates in {lang}")
        annual_editions[lang] = {day: index_expected_ids(data, year, day, lang) for day in days}
    if annual_editions["en"].keys() != annual_editions["fr"].keys():
        raise ValueError("Pinned bilingual Gazette calendar disagrees")
    issues = []
    observed = set()
    for day in sorted(annual_editions["en"]):
        manifest = root / day / "latest.json"
        proof = replay_issue(manifest)
        packet = json.loads(manifest.read_bytes())
        records = packet["records"]
        annual_ids = {lang: {f"SOR/{registered}-{number}" for registered, number in annual_editions[lang][day]}
                      for lang in CODES}
        expected = annual_ids["en"]
        if reconciliation := packet.get("annualIndexReconciliation"):
            if any(set(reconciliation["annualIndexRegistrations"][lang]) != ids for lang, ids in annual_ids.items()):
                raise ValueError(f"Gazette PDF proof refers to a different annual inventory on {day}")
            expected = set(reconciliation["printedRegistrations"])
        elif annual_ids["en"] != annual_ids["fr"]:
            raise ValueError(f"Pinned bilingual Gazette registration inventory disagrees on {day}")
        published = {row["id"] for row in records}
        if published != expected or len(published) != len(records) or observed.intersection(published):
            raise ValueError(f"Gazette registration identities disagree with the pinned annual inventory on {day}")
        observed.update(published)
        issues.append({"day": day, **proof})
    return {"year": year, "regularIssuesVerified": len(issues), "distinctRegistrations": len(observed),
            "firstIssue": issues[0]["day"], "lastIssue": issues[-1]["day"], "issues": issues}


def statutory_catalogue(body, year, language):
    url = f"{ORIGIN}/rp-pr/p2/{year}/index-{CODES[language]}.html"
    root, _ = document(body, url, language)
    regular, extra, supplement = (("regular edition", "extra", "supplement") if language == "en" else
                                  ("édition régulière", "édition spéciale", "supplément"))
    result = {}
    for date_cell in root.findall(lambda node: node.tag == "td" and re.fullmatch(
            rf"{year}-\d{{2}}-\d{{2}}", node.attrs.get("data-order", ""))):
        day = date_cell.attrs["data-order"]
        cells = [node for node in date_cell.parent.children if node.tag == "td"]
        if len(cells) != 6:
            raise ValueError(f"Ambiguous statutory instrument catalogue row on {day}")
        kind = cells[1].text().casefold()
        stated = cells[3].text()
        prefix = STATUTORY_PREFIX[language]
        ids = None if stated == f"{prefix}/{year}-" else registration_ids(stated, year, day, prefix)
        sources = [urljoin(url, node.attrs["href"]) for node in cells[4].findall(
            lambda node: node.tag == "a" and node.attrs.get("href"))]
        pdfs = [urljoin(url, node.attrs["href"]) for node in cells[5].findall(
            lambda node: node.tag == "a" and node.attrs.get("href"))]
        if kind == supplement and ids == set():
            continue
        if kind == regular and sources == [issue_url(2, day, language)]:
            key = (day, 0)
            edition = ("regular", sources[0], ids, stated, pdfs)
        elif kind == extra and ids is not None:
            articles = [(match, target) for target in sources if (match := STATUTORY_ARTICLE.fullmatch(target))]
            extra_numbers = {int(match[3]) for match, _ in articles
                             if (match[1], match[2], match[5]) == (year, day, CODES[language]) and match[3]}
            for pdf in pdfs:
                if (match := EXTRA_ISSUE_PDF.fullmatch(pdf)) and (match[1], match[2]) == (year, day):
                    extra_numbers.add(int(match[3]))
            if len(extra_numbers) != 1:
                raise ValueError(f"Missing statutory instrument extra identity on {day}")
            number = extra_numbers.pop()
            targets = {identity: target for match, target in articles
                       if (match[1], match[2], match[3], match[5]) == (year, day, str(number), CODES[language])
                       for identity in ids if identity[1] == int(match[4])}
            if targets.keys() != ids or len(articles) != len(ids):
                raise ValueError(f"Statutory instrument extra does not list its declared originals on {day}")
            key = (day, number)
            edition = ("extra", targets, ids, stated, pdfs)
        else:
            raise ValueError(f"Unrecognized statutory instrument edition on {day}")
        if key in result:
            raise ValueError(f"Duplicate statutory instrument edition on {day}")
        result[key] = edition
    if not result:
        raise ValueError("Empty statutory instrument issue inventory")
    return result


def statutory_issue(body, url, day, language):
    root, heading = document(body, url, language)
    if not heading.text().endswith(": Index"):
        raise ValueError(f"Unrecognized statutory instrument issue index: {url}")
    prefix = STATUTORY_PREFIX[language]
    found, corrections = {}, {}
    for link in root.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
        target = urljoin(url, link.attrs["href"])
        article = STATUTORY_ARTICLE.fullmatch(target)
        if not article or article[2] != day or article[3]:
            continue
        text = link.parent.text()
        identities = set(re.findall(rf"\b{prefix}/([0-9]{{4}})-([1-9][0-9]*)\b", text))
        if len(identities) > 1:
            identities = {key for key in identities if key[1] == article[4]}
        if len(identities) != 1:
            raise ValueError(f"Statutory instrument link lacks a printed identity: {target}")
        year, number = identities.pop()
        key = (year, int(number))
        candidate = url.removesuffix(f"index-{CODES[language]}.html") + f"si-tr{number}-{CODES[language]}.html"
        marker = rf"\b{prefix}/{year}-{number}\b\s+(?:\d\d/\d\d/\d\d\s+)?erratum\b"
        table = corrections if re.search(marker, text, re.I) else found
        links, _ = table.get(key, ((), candidate))
        table[key] = (tuple(dict.fromkeys((*links, target))), candidate)
    return found, corrections


def statutory_article(body, url, day, language, identity):
    root, heading = document(body, url, language)
    reference = f"{STATUTORY_PREFIX[language]}/{identity[0]}-{identity[1]}"
    paragraphs = [node.text() for node in root.findall(lambda node: node.tag == "p")]
    registration = re.compile(rf"^(?:(?:Registration|Enregistrement)\s*)?{re.escape(reference)}\b\s+")
    header = next((text for text in paragraphs[:7] if registration.match(text.replace("—", "-").replace("–", "-"))), None)
    registered = local_date(header, language) if header else None
    if not registered or registered[:4] != identity[0] or registered > day:
        raise ValueError(f"Missing or invalid statutory instrument registration: {url}")
    cited_extra = next((local_date(text, language) for text in paragraphs
        if re.search(r"^(?:\(Published as an Extra|\(Publiée? en édition spéciale)\b", text, re.I)), None)
    issue_date = re.search(rb'<meta\b[^>]*\bname="dcterms\.issued"[^>]*\bcontent="([0-9-]+)"', body, re.I)
    result = {"language": language, "citationUrl": url, "title": heading.text(),
              "printedRegistration": reference, "registeredAt": registered,
              "articleMetadataDate": issue_date[1].decode("ascii") if issue_date else None,
              "republicationOfExtra": cited_extra}
    if not registration.match(header):
        result["registrationBlockDiscrepancy"] = header
    return result


def collect_statutory(year, acquire):
    catalogues = {lang: statutory_catalogue(acquire(f"{ORIGIN}/rp-pr/p2/{year}/index-{code}.html"), year, lang)
                  for lang, code in CODES.items()}
    if catalogues["en"].keys() != catalogues["fr"].keys():
        raise ValueError("Bilingual statutory instrument annual calendars disagree")
    records, pending_registration_corrections = {}, {}
    issues, amendments = [], []
    for edition_key, (kind, _, expected, _, _) in sorted(catalogues["en"].items()):
        day, _ = edition_key
        editions = {}
        proof = None
        for language, catalogue in catalogues.items():
            edition_kind, source, _, _, _ = catalogue[edition_key]
            if edition_kind != kind:
                raise ValueError(f"Bilingual statutory instrument issue kind disagrees on {day}")
            if kind == "regular":
                editions[language], corrections = statutory_issue(acquire(source), source, day, language)
                amendments.extend(correction(acquire(url), url, day, language, identity, statutory=True)
                                  for identity, (_, url) in sorted(corrections.items()))
            else:
                editions[language] = {identity: ((url,), url) for identity, url in source.items()}
        if expected is None or any(editions[lang].keys() != catalogue[edition_key][2]
                                   for lang, catalogue in catalogues.items()):
            en_pdf, fr_pdf = (cat[edition_key][4] for cat in catalogues.values())
            if kind != "regular" or len(en_pdf) != 1 or en_pdf != fr_pdf:
                raise ValueError(f"Bilingual statutory instrument annual inventories disagree without a shared PDF on {day}")
            pdf_url = en_pdf[0]
            if not REGULAR_PDF.fullmatch(pdf_url):
                raise ValueError(f"Unexpected Gazette issue PDF for {day}")
            volume, issue = map(int, re.search(r"g2-(\d{3})(\d{2})\.pdf$", pdf_url).groups())
            printed = issue_pdf_inventory(acquire(pdf_url), day, volume, issue, prefixes=STATUTORY_PREFIX)
            expected = {identity for identity, role in printed.items() if role == "registration"}
            proof = {"pdfUrl": pdf_url, "annualIndexCells": {lang: cat[edition_key][3] for lang, cat in catalogues.items()},
                     "printedRegistrations": [f"SI/{registered}-{number}" for registered, number in sorted(expected)]}
        for language in CODES:
            if editions[language].keys() != expected:
                raise ValueError(f"Statutory instrument issue disagrees with the official {language} catalogue on {day}")
        issue_row = {"issueDate": day, "issueKind": kind, "publishedInstrumentsPerLanguage": len(expected)}
        if proof:
            issue_row["annualIndexReconciliation"] = proof
        issues.append(issue_row)
        for identity in sorted(expected):
            source = {}
            for lang, urls in editions.items():
                linked, url = urls[identity]
                source[lang] = statutory_article(acquire(url), url, day, lang, identity)
                if linked != (url,):
                    source[lang]["indexedArticleUrls"] = list(linked)
            english, french = source["en"], source["fr"]
            if english["registeredAt"] != french["registeredAt"] or english["republicationOfExtra"] != french["republicationOfExtra"]:
                raise ValueError(f"Statutory instrument bilingual identity disagrees on {day}: {identity}")
            key = f"SI/{identity[0]}-{identity[1]}"
            publication = {"issueDate": day, "issueKind": kind, "editions": source}
            if key in records:
                earlier = records[key]["publications"][0]
                if earlier["issueKind"] != "extra" or english["republicationOfExtra"] != earlier["issueDate"]:
                    raise ValueError(f"Unexplained duplicate statutory instrument: {key}")
                if english["registeredAt"] != records[key]["registeredAt"]:
                    dates = {"supersededRegisteredAt": records[key]["registeredAt"],
                             "correctedRegisteredAt": english["registeredAt"]}
                    if key in pending_registration_corrections and pending_registration_corrections[key] != dates:
                        raise ValueError(f"Inconsistent statutory instrument registration-date changes: {key}")
                    pending_registration_corrections[key] = dates
                records[key]["publications"].append(publication)
            else:
                records[key] = {"id": key, "registeredAt": english["registeredAt"], "publications": [publication]}
    for key, dates in pending_registration_corrections.items():
        supporting_errata = {row["language"]: row["citationUrl"] for row in amendments
                              if row["id"] == key and row.get("registrationDateCorrection") == dates}
        if set(supporting_errata) != set(CODES):
            raise ValueError(f"Statutory instrument registration dates lack a bilingual erratum: {key}")
        records[key]["registeredAtAsCorrected"] = dates["correctedRegisteredAt"]
        records[key]["registrationDateCorrectionCitations"] = supporting_errata
    result = {"collection": STATUTORY_COLLECTION, "schemaVersion": 1, "year": year,
              "observedAt": datetime.now(timezone.utc).isoformat(), "records": list(records.values()), "issues": issues,
              "coverage": {"complete": True, "regularIssues": sum(row["issueKind"] == "regular" for row in issues),
                           "extraIssues": sum(row["issueKind"] == "extra" for row in issues), "distinctInstruments": len(records),
                           "publicationsPerLanguage": sum(len(row["publications"]) for row in records.values())}}
    if amendments:
        result["corrections"] = amendments
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    mode.add_argument("--verify-year", type=Path, help="Reconcile all regular issues against a pinned annual inventory")
    parser.add_argument("--issue", type=date.fromisoformat)
    parser.add_argument("--statutory-year", help="Archive a published Part II statutory instrument year")
    parser.add_argument("--catalogue-issue", type=Path, help="Dated verified manifest carrying both annual catalogues")
    parser.add_argument("--reconcile-proposals", action="store_true", help="Check one-sided citations and paired final-text proposal links")
    parser.add_argument("--verify-supplement-pdf", action="store_true", help="Archive and verify a referenced supplement's official bilingual PDF")
    args = parser.parse_args()
    selections = (args.issue is not None) + (args.statutory_year is not None)
    if selections != int(args.output is not None):
        parser.error("Supply either --issue or --statutory-year with --output")
    if (args.verify_year is not None) != (args.catalogue_issue is not None):
        parser.error("Supply --catalogue-issue with --verify-year")
    if args.reconcile_proposals and args.issue is None:
        parser.error("--reconcile-proposals requires --issue")
    if args.verify_supplement_pdf and args.issue is None:
        parser.error("--verify-supplement-pdf requires --issue")
    if args.statutory_year:
        if not re.fullmatch(r"20\d{2}", args.statutory_year):
            parser.error("--statutory-year requires a four-digit year in the 2000s")
        result = archive_inventory(args.output, args.statutory_year, collect_statutory, fetch)
        print(json.dumps(result["coverage"]))
    elif args.output:
        version = 6 if args.verify_supplement_pdf else 5 if args.reconcile_proposals else 4
        result = archive_issue(args.output, args.issue.isoformat(), fetch, version=version)
        print(json.dumps(result["coverage"]))
    elif args.verify_archive:
        packet = json.loads(args.verify_archive.read_bytes())
        result = (replay_inventory(args.verify_archive, STATUTORY_COLLECTION,
                                 lambda _, read: collect_statutory(packet["year"], read), byte_limit)
                  if packet["collection"] == STATUTORY_COLLECTION else replay_issue(args.verify_archive))
        print(json.dumps(result))
    else:
        result = replay_regular_year(args.verify_year, args.catalogue_issue)
        print(json.dumps(result))


if __name__ == "__main__":
    main()
