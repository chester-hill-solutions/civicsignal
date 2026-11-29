#!/usr/bin/env python3
"""Trace selected House and Senate tablings to official document bodies."""

import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import subprocess
from urllib.parse import urljoin

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "sessional-paper-originals"
ROOT = Path(__file__).resolve().parent
HOUSE_JOURNALS = runpy.run_path(str(ROOT / "parliament-house-journals.py"))
SENATE_JOURNALS = runpy.run_path(str(ROOT / "parliament-senate-journals.py"))
PAPERS = runpy.run_path(str(ROOT / "parliament-sessional-papers.py"))
LANGUAGES = ("en", "fr")
SESSION = "45-1"
HOUSE_HOSTS = {"en": "https://www.ourcommons.ca", "fr": "https://www.noscommunes.ca"}
SITTINGS = {"170": "2026-11-23", "171": "2026-11-24", "172": "2026-11-25"}
HOUSE_REPORTS = {
    "8510-451-211": ("170", "SECU", "8", "14359324", "14312469",
                    {"en": "Navigating Border Challenges", "fr": "Naviguer les défis frontaliers"}),
    "8510-451-212": ("170", "SECU", "9", "14359325", "14339114",
                    {"en": "Canada’s Operational Capability", "fr": "La gestion du renvoi"}),
    "8510-451-213": ("170", "HESA", "8", "14359334", "14319649",
                    {"en": "A Better Match", "fr": "Pour une meilleure harmonisation"}),
    "8510-451-214": ("170", "FOPO", "8", "14359568", "14346105",
                    {"en": "Toward the Opening of New Softshell Clam Fishing Sites",
                     "fr": "Vers l'ouverture de nouveaux sites"}),
    "8510-451-215": ("171", "ETHI", "7", "14364376", "14335403",
                    {"en": "Challenges Posed by Artificial Intelligence", "fr": "Défis que posent l'intelligence artificielle"}),
    "8510-451-216": ("171", "FEWO", "7", "14364377", "14352934",
                    {"en": "Breaking the Silence", "fr": "Rompre le silence"}),
    "8510-451-217": ("171", "LANG", "7", "14364396", "14361011",
                    {"en": "Recommendations of the House of Commons Standing Committee",
                     "fr": "Propositions du Comité permanent des langues officielles"}),
    "8510-451-218": ("172", "INDU", "9", "14370300", "14366601",
                    {"en": "Artificial Intelligence: Harnessing", "fr": "L’intelligence artificielle : saisir"}),
    "8510-451-219": ("172", "CC39", "1", "14370317", None,
                    {"en": "Bill C-39", "fr": "projet de loi C-39"}),
}
SENATE = {lang: f"https://sencanada.ca/{lang}/content/sen/chamber/451/journals/102jr_2026-11-17-{suffix}"
          for lang, suffix in (("en", "e"), ("fr", "f"))}
HISTORICAL = {lang: f"https://sencanada.ca/{lang}/content/sen/chamber/391/journals/042jr_2006-10-30-{suffix}"
              for lang, suffix in (("en", "e"), ("fr", "f"))}
BUDGET = {lang: "https://budget.canada.ca/2026/home-accueil-" + lang + ".html" for lang in LANGUAGES}
BUDGET_REPORT = {"en": "https://budget.canada.ca/2026/report-rapport/pdf/budget-2026.pdf",
                 "fr": "https://budget.canada.ca/2026/report-rapport/pdf/budget-de-2026.pdf"}
ESTIMATES = {
    "en": "https://www.canada.ca/en/treasury-board-secretariat/services/planned-government-spending/supplementary-estimates/supplementary-estimates-b-2026-27.html",
    "fr": "https://www.canada.ca/fr/secretariat-conseil-tresor/services/depenses-prevues/budgets-supplementaires/budget-supplementaire-depenses-b-2026-2027.html",
}
ACCOUNTS = "https://www.tpsgc-pwgsc.gc.ca/recgen/cpc-pac/2026/"
ACCOUNTS_LANG = {"en": "eng", "fr": "fra"}
FISCAL_TITLES = {"en": ("Masters of our destiny", "Supplementary Estimates (B), 2026-27", "Public Accounts of Canada"),
                 "fr": ("Maîtres chez nous", "Budget supplémentaire des dépenses (B)", "Comptes publics du Canada")}


def house_journal(lang, sitting):
    return HOUSE_HOSTS["en"] + HOUSE_JOURNALS["JOURNAL_PATHS"][lang].format(session=SESSION, sitting=sitting)


def house_viewer(lang, committee, ordinal):
    component = "report" if lang == "en" else "rapport"
    return f"{HOUSE_HOSTS[lang]}/documentviewer/{lang}/{SESSION}/{committee}/{component}-{ordinal}"


def house_pdf(lang, committee, ordinal, original_id):
    suffix = "e" if lang == "en" else "f"
    if committee in {"FOPO", "ETHI"}:
        stem = f"451_{committee}_Rpt{ordinal}"
        return f"{HOUSE_HOSTS[lang]}/content/Committee/451/{committee}/Reports/RP{original_id}/{stem}_PDF/{stem}-{suffix}.pdf"
    stem = f"{committee.lower()}rp{int(ordinal):02d}"
    return f"{HOUSE_HOSTS[lang]}/Content/Committee/451/{committee}/Reports/RP{original_id}/{stem}/{stem}-{suffix}.pdf"


def source_bounds():
    sources = {url: 5_000_000 for group in (SENATE, HISTORICAL, BUDGET, ESTIMATES) for url in group.values()}
    sources.update({url: 18_000_000 for url in BUDGET_REPORT.values()})
    for lang in LANGUAGES:
        sources.update({house_journal(lang, sitting): 5_000_000 for sitting in SITTINGS})
        language = ACCOUNTS_LANG[lang]
        sources[ACCOUNTS + f"index-{language}.html"] = 1_000_000
        for ordinal in range(1, 4):
            sources[ACCOUNTS + f"vol{ordinal}/intro-{language}.html"] = 1_000_000
            sources[ACCOUNTS + f"pdf/2026-vol{ordinal}-{language}.pdf"] = 18_000_000
        for _, committee, ordinal, _, original_id, _ in HOUSE_REPORTS.values():
            sources[house_viewer(lang, committee, ordinal)] = 1_000_000
            if original_id is not None:
                sources[house_pdf(lang, committee, ordinal, original_id)] = 18_000_000
    return sources


BOUNDS = source_bounds()


def byte_limit(url):
    if url not in BOUNDS:
        raise ValueError(f"Unexpected sessional paper source: {url}")
    return BOUNDS[url]


def fetch(url):
    limit = byte_limit(url)
    result = subprocess.run(["curl", "--silent", "--show-error", "--proto", "=https", "--max-time", "40",
                             "--max-filesize", str(limit), "--user-agent", UA, "--write-out", "\n%{http_code}", url],
                            capture_output=True, timeout=45)
    body, _, status = result.stdout.rpartition(b"\n")
    if result.returncode or status != b"200" or not 0 < len(body) <= limit:
        raise ValueError(f"Incomplete sessional paper response: {url}, curl {result.returncode}, HTTP {status!r}")
    return body


def normalized(text):
    return " ".join(text.casefold().replace("’", "'").split())


def html_source(raw, url, lang):
    doc = tree(raw.decode("utf-8-sig"))
    identity = doc.find(lambda node: node.tag == "html")
    if identity is None or identity.attrs.get("lang", "").lower().split("-")[0] != lang:
        raise ValueError(f"Sessional paper source language differs: {url}")
    return doc


def link_urls(page, base):
    return {urljoin(base, node.attrs["href"]) for node in page.findall(lambda n: n.tag == "a" and n.attrs.get("href"))}


def pdf_cover(get, url, phrase):
    raw = get(url)
    if not raw.startswith(b"%PDF-") or not raw.rstrip().endswith(b"%%EOF"):
        raise ValueError(f"Publisher did not supply a complete PDF: {url}")
    output = subprocess.run(["pdftotext", "-f", "1", "-l", "1", "-enc", "UTF-8", "-", "-"],
                            input=raw, capture_output=True, check=True, timeout=30)
    cover = normalized(output.stdout.decode("utf-8"))
    if normalized(phrase) not in cover:
        raise ValueError(f"Publisher PDF cover does not agree with the tabling evidence: {url}")
    return cover


def observations(chamber, lang, raw, journal):
    matches = PAPERS["observations_for"](journal, {"sha256": sha256(raw).hexdigest()},
                                         PAPERS["paper_patterns"](chamber, SESSION, lang))
    found = [(number, row) for number, row in matches if row is not None]
    if not found:
        raise ValueError(f"Missing tabling citations: {journal['url']}")
    return found


def house_papers(get, lang):
    journals = {}
    for sitting, date in SITTINGS.items():
        url = house_journal(lang, sitting)
        raw = get(url)
        parsed = HOUSE_JOURNALS["parse_journal"](raw, lang, sitting, SESSION, date)
        journals[sitting] = observations("house", lang, raw, {"url": url, "details": parsed})
    reports = {}
    other = "fr" if lang == "en" else "en"
    for number, (sitting, committee, ordinal, web_id, original_id, titles) in HOUSE_REPORTS.items():
        viewer = house_viewer(lang, committee, ordinal)
        web_resource = f"{HOUSE_HOSTS['en']}/webresource/{lang}/document/{web_id}"
        rows = [row for identity, row in journals[sitting] if identity == number]
        if (len(rows) != 1 or normalized(titles[lang]) not in normalized(rows[0]["description"])
                or web_resource not in {link["url"] for link in rows[0]["documentLinks"]}):
            raise ValueError(f"House committee report does not have the expected official tabling: {lang}, {number}")
        page = html_source(get(viewer), viewer, lang)
        heading = page.find(lambda n: n.tag == "title")
        destinations = link_urls(page, viewer)
        if (heading is None or f"{ordinal} - {committee} ({SESSION})" not in heading.text()
                or house_viewer(other, committee, ordinal) not in destinations):
            raise ValueError(f"House committee report viewer does not establish its official language editions: {viewer}")
        proof = {"tabledOn": SITTINGS[sitting], "tabledCitation": rows[0], "journalLink": web_resource, "viewer": viewer}
        if original_id is None:
            opening = "that bill c-39" if lang == "en" else "que le projet de loi c-39"
            clauses = page.findall(lambda n: n.tag == "p" and normalized(n.text()).startswith(opening))
            if not clauses:
                raise ValueError(f"Legislative committee report lacks its amendment paragraphs: {viewer}")
            proof.update({"originalHtml": viewer, "amendmentParagraphs": len(clauses)})
        else:
            original = house_pdf(lang, committee, ordinal, original_id)
            if original not in destinations:
                raise ValueError(f"House committee report viewer does not establish its original PDF: {viewer}")
            pdf_cover(get, original, titles[lang])
            proof.update({"originalPdf": original, "publisherReportDocumentId": original_id})
        reports[number] = proof
    recovered = [{"paperNumber": number, **row} for number, row in journals["172"]]
    return {"committeeReports": reports, "recovered172": recovered}


def financial_papers(get, lang):
    url = SENATE[lang]
    raw = get(url)
    journal = SENATE_JOURNALS["parse_issue"](raw, {"language": lang, "key": "102", "date": "2026-11-17", "url": url})
    tablings = {}
    for number, row in observations("senate", lang, raw, journal):
        if number in {"1/45-1661", "1/45-1662", "1/45-1663"}:
            if number in tablings:
                raise ValueError(f"Duplicate Senate financial document tabling: {lang}, {number}")
            tablings[number] = row
    titles = FISCAL_TITLES[lang]
    for number, title in zip(("1/45-1661", "1/45-1662", "1/45-1663"), titles, strict=True):
        if number not in tablings or normalized(title) not in normalized(tablings[number]["description"]):
            raise ValueError(f"Senate Journal does not contain the expected financial paper citation: {lang}, {number}")
    budget = html_source(get(BUDGET[lang]), BUDGET[lang], lang)
    original = BUDGET_REPORT[lang]
    if original not in link_urls(budget, BUDGET[lang]):
        raise ValueError(f"Budget website does not provide its published full PDF: {lang}")
    if "budget 2026" not in pdf_cover(get, original, titles[0]):
        raise ValueError(f"Budget PDF does not identify the 2026 edition: {lang}")
    estimates = html_source(get(ESTIMATES[lang]), ESTIMATES[lang], lang)
    heading = estimates.find(lambda n: n.tag == "h1")
    if heading is None or normalized(titles[1]) not in normalized(heading.text()) or "2026" not in heading.text():
        raise ValueError(f"Treasury Board estimates edition differs: {lang}")
    suffix = ACCOUNTS_LANG[lang]
    index = ACCOUNTS + f"index-{suffix}.html"
    accounts = html_source(get(index), index, lang)
    heading = accounts.find(lambda n: n.tag == "h1")
    if heading is None or normalized(titles[2] + " 2026") not in normalized(heading.text()):
        raise ValueError(f"Receiver General accounts edition differs: {lang}")
    volumes = []
    for ordinal, roman in enumerate(("I", "II", "III"), 1):
        volume_url = ACCOUNTS + f"vol{ordinal}/intro-{suffix}.html"
        if volume_url not in link_urls(accounts, index):
            raise ValueError(f"Missing official Public Accounts volume: {volume_url}")
        page = html_source(get(volume_url), volume_url, lang)
        title = page.find(lambda n: n.tag == "h1")
        if title is None or not re.match(rf"Volume {roman}\b", title.text()):
            raise ValueError(f"Public Accounts volume identity differs: {volume_url}")
        volume_pdf = ACCOUNTS + f"pdf/2026-vol{ordinal}-{suffix}.pdf"
        if volume_pdf not in link_urls(page, volume_url):
            raise ValueError(f"Public Accounts volume is missing its original PDF link: {volume_url}")
        cover = pdf_cover(get, volume_pdf, f"{titles[2]} Volume {roman}")
        if ordinal != 1 and "2026" not in cover:
            raise ValueError(f"Public Accounts PDF does not identify the 2026 edition: {volume_pdf}")
        volumes.append({"url": volume_url, "title": title.text(), "originalPdf": volume_pdf})
    return {
        "1/45-1661": {"tabledCitation": tablings["1/45-1661"], "publisherIndex": BUDGET[lang], "fullBudgetPdf": original},
        "1/45-1662": {"tabledCitation": tablings["1/45-1662"], "publishedEstimatesHtml": ESTIMATES[lang]},
        "1/45-1663": {"tabledCitation": tablings["1/45-1663"], "publisherIndex": index, "officialVolumes": volumes},
    }


def withdrawal(get, lang):
    url = HISTORICAL[lang]
    page = html_source(get(url), url, lang)
    title = page.find(lambda n: n.tag == "title")
    date_label = "October 30, 2006" if lang == "en" else "30 octobre 2006"
    phrases = ("sixth report", "internal economy, budgets and administration", "report withdrawn") if lang == "en" else (
        "sixième rapport", "régie interne", "rapport retiré")
    opening = "ordered," if lang == "en" else "ordonné"
    passages = [node.text() for node in page.findall(lambda n: n.tag == "p")
                if normalized(node.text()).startswith(opening)
                and all(phrase in normalized(node.text()) for phrase in phrases)]
    if title is None or date_label not in title.text() or len(passages) != 1:
        raise ValueError(f"Historical Journal lacks the expected withdrawal order: {lang}")
    return {"journal": url, "orderedOn": "2006-10-30", "session": "39-1", "kind": "report-withdrawal-order",
            "sessionalPaperNumber": None, "orderText": passages[0]}


def collect(_scope, get):
    languages = {lang: {"house": house_papers(get, lang), "senateFinancialPapers": financial_papers(get, lang),
                        "historicalWithdrawal": withdrawal(get, lang)} for lang in LANGUAGES}
    new = {lang: {item["paperNumber"] for item in edition["house"]["recovered172"]} for lang, edition in languages.items()}
    if new["en"] != new["fr"]:
        raise ValueError("House Journal 172 tabling identities differ in the publisher language editions")
    en, fr = (languages[lang]["house"]["committeeReports"]["8510-451-219"]["amendmentParagraphs"] for lang in LANGUAGES)
    if en != fr:
        raise ValueError("Bill C-39 committee report amendment paragraph counts differ by language")
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "session": SESSION, "languages": languages,
            "coverage": {"complete": True, "scope": "House Journal 172 recovery and selected House and Senate paper originals",
                         "houseCommitteePaperPairs": len(HOUSE_REPORTS), "senateFiscalPaperPairs": 3,
                         "recoveredHouseJournal172PaperPairs": len(new["en"]), "historicalWithdrawalOrderPairs": 1}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    if args.output:
        result = archive_inventory(args.output, None, collect, fetch, retain_complete=True)
    else:
        result = replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
