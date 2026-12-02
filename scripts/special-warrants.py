#!/usr/bin/env python3
"""Reconcile the 2025–26 special warrants and their statutory references."""

import argparse
from datetime import datetime, timezone
from importlib import import_module
import json
from pathlib import Path
import re
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.http_retry import retry_http

COLLECTION = "special-warrants"
LANGUAGES = {"en": "eng", "fr": "fra"}
MAX_BYTES = 2 * 1024**2
STATEMENTS = {
    "en": "https://www.canada.ca/en/treasury-board-secretariat/services/planned-government-spending/"
          "governor-general-special-warrants/statement-governor-general-special-warrants-2025-26.html",
    "fr": "https://www.canada.ca/fr/secretariat-conseil-tresor/services/depenses-prevues/mandats-speciaux-"
          "gouverneur-general/rapport-mandats-speciaux-gouverneur-general-2025-2026.html",
}
ACT = {
    "en": "https://laws-lois.justice.gc.ca/eng/AnnualStatutes/2025_3/FullText.html",
    "fr": "https://laws-lois.justice.gc.ca/fra/LoisAnnuelles/2025_3/TexteComplet.html",
}
WARRANTS = (
    ("2025-0462", "47207", 15, "2025-04-12", "2025-04-01", "2025-04-01", "2025-05-15",
     {"en": "effective April 1, 2025", "fr": "à compter du 1er avril 2025"}),
    ("2025-0467", "47218", 22, "2025-05-31", "2025-05-02", "2025-05-16", "2025-06-29",
     {"en": "effective May 16, 2025", "fr": "à compter du 16 mai 2025"}),
)
ORDER_NAME_VARIANTS = {
    "The Jacques-Cartier and Champlain Bridges Inc.": "The Jacques Cartier and Champlain Bridges Incorporated",
    "Les Ponts Jacques-Cartier et Champlain Inc.": "Les Ponts Jacques Cartier et Champlain Incorporée",
}
HISTORICAL_CATALOGUES = {
    "en": "https://www.publications.gc.ca/site/eng/9.506397/publication.html?wbdisable=false",
    "fr": "https://publications.gc.ca/site/fra/395839/publication.html",
}
HISTORICAL_REPORTS = {
    "2000-01": {"en": "BT31-8-2001E.pdf", "fr": "BT31-8-2001F.pdf"},
    "2005-06,2006-07": {"en": "BT31-8-2007E.pdf", "fr": "BT31-8-2007F.pdf"},
    "2011-12": {"en": "BT31-8-2011-eng.pdf", "fr": "BT31-8-2011-fra.pdf"},
}
HISTORICAL_2011 = (
    ("2011-546", 17, "2011-04-23", "2011-04-01", "2011-04-01", "2011-05-15",
     {"en": ("effective April 1, 2011", "May 15, 2011"), "fr": ("à compter du 1er avril 2011", "15 mai 2011")}),
    ("2011-557", 22, "2011-05-28", "2011-05-06", "2011-05-16", "2011-06-29",
     {"en": ("effective May 16, 2011", "June 29, 2011"), "fr": ("à compter du 16 mai 2011", "29 juin 2011")}),
)
HISTORICAL_ACT = "https://gazette.gc.ca/rp-pr/p3/2011/g3-03402.pdf"
HISTORICAL_REPORT_FILE = re.compile(r"BT31-8-\d{4}(?:[EF]|-(?:eng|fra))\.pdf", re.I)
EARLIER_PDF_WARRANTS = (
    ("2000-1785", "2000-01", "2000-12-23", 134, 52, 3774, 4),
    ("2001-46", "2000-01", "2001-01-27", 135, 4, 208, 4),
    ("2001-127", "2000-01", "2001-02-10", 135, 6, 314, 4),
    ("2005-2337", "2005-06", "2006-01-21", 140, 3, 128, 4),
    ("2006-4", "2005-06", "2006-02-18", 140, 7, 314, 4),
    ("2006-106", "2005-06", "2006-03-18", 140, 11, 554, 4),
    ("2006-185", "2006-07", "2006-04-08", 140, 14, 712, 8),
)


def order_url(attachment):
    return f"https://orders-in-council.canada.ca/attachment.php?attach={attachment}&lang=en"


def gazette_url(date, language):
    return f"https://gazette.gc.ca/rp-pr/p1/{date[:4]}/{date}/html/gh-rg-{LANGUAGES[language]}.html"


def byte_limit(url):
    registered = {*STATEMENTS.values(), *ACT.values()}
    for _, attachment, _, published, *_ in WARRANTS:
        registered.add(order_url(attachment))
        registered.update(gazette_url(published, language) for language in LANGUAGES)
    if url not in registered:
        raise ValueError(f"Unregistered special warrant source: {url}")
    return MAX_BYTES


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch_bounded(url, maximum):
    request = Request(url, headers={"User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
    with build_opener(NoRedirect()).open(request, timeout=30) as response:
        body = response.read(maximum + 1)
    if not 0 < len(body) <= maximum:
        raise ValueError(f"Incomplete or oversized special warrant source: {url}")
    return body


def fetch(url):
    return retry_http(url, lambda: fetch_bounded(url, byte_limit(url)))


def content(body):
    # Gazette's French navigation contains legacy bytes. Its document body is UTF-8.
    main = re.search(rb"<main\b.*?</main>", body, re.I | re.S)
    if not main:
        raise ValueError("Special warrant source has no main document")
    return tree(main[0].decode("utf-8"))


def rows(table):
    if table is None:
        raise ValueError("Special warrant document has no published schedule")
    for row in table.findall(lambda node: node.tag == "tr"):
        yield [cell.text() for cell in row.children if cell.tag in ("td", "th")]


def amount(value):
    if not re.fullmatch(r"(?:0|[1-9][0-9]{0,2}(?:(?:,[0-9]{3})+|(?: [0-9]{3})+)?)", value):
        raise ValueError(f"Invalid published dollar amount: {value!r}")
    return int(value.replace(",", "").replace(" ", ""))


def schedule(table):
    departments, total = {}, None
    for row in rows(table):
        if len(row) < 4 or not row[0] or not row[1][0:1].isdigit():
            continue
        name, *values = row[:4]
        budgetary, nonbudgetary, combined = map(amount, values)
        if budgetary + nonbudgetary != combined:
            raise ValueError(f"Special warrant row does not sum for {name}")
        if name in ("Total", "Grand Total"):
            if total is not None:
                raise ValueError("Duplicate special warrant total")
            total = (budgetary, nonbudgetary, combined)
        else:
            if name in departments:
                raise ValueError(f"Duplicate special warrant row: {name}")
            departments[name] = (budgetary, nonbudgetary, combined)
    if not departments or total != tuple(map(sum, zip(*departments.values()))):
        raise ValueError("Special warrant department schedule does not reconcile to its stated totals")
    return departments, total


def gazette_schedule(body, identity, issue, effective_text):
    document = content(body)
    headline = document.find(lambda node: node.tag == "h1")
    order_number = f"2025-{int(identity.split('-')[1])}"
    notice = document.find(lambda node: node.tag == "p" and order_number in node.text())
    if (not headline or not re.search(rf"\b159\b.*\b{issue}\b", headline.text()) or not notice
            or effective_text not in notice.text()):
        raise ValueError(f"Unexpected Gazette issue for {identity}")
    return schedule(document.find(lambda node: node.tag == "table"))


def statement_totals(body, language):
    statement = content(body)
    title = statement.find(lambda node: node.tag == "h1")
    published_title = {"en": "special warrants", "fr": "mandats spéciaux"}
    if not title or published_title[language] not in title.text().casefold():
        raise ValueError(f"Unexpected Treasury Board statement in {language}")
    first_table = statement.find(lambda node: node.tag == "table")
    summary = next((row for row in rows(first_table) if row and row[0] == "Total"), None)
    if summary is None:
        raise ValueError(f"Treasury Board statement lacks special warrant totals in {language}")
    return list(map(amount, summary[1:]))


def collect_original(_scope, acquire):
    """Replay the original six-source archive and its warrant identities."""
    summaries = {lang: statement_totals(acquire(url), lang) for lang, url in STATEMENTS.items()}
    records = []
    for order, _, issue, published, issued, effective, through, dates in WARRANTS:
        notices, totals = {}, []
        for language in LANGUAGES:
            url = gazette_url(published, language)
            departments, total = gazette_schedule(acquire(url), order, issue, dates[language])
            notices[language] = {"url": url + "#he1", "scheduleRows": len(departments)}
            totals.append(total)
        if totals[0] != totals[1]:
            raise ValueError(f"Special warrant bilingual totals differ for {order}")
        budgetary, nonbudgetary, total = totals[0]
        records.append({"id": f"pc:2025-{int(order.split('-')[1])}", "dateIssued": issued,
                        "effectiveFrom": effective, "authorityTo": through, "gazettePublishedOn": published,
                        "gazetteVolume": 159, "gazetteIssue": issue, "currency": "CAD", "budgetary": budgetary,
                        "nonBudgetary": nonbudgetary, "authorityAmount": total, "notices": notices,
                        "statementSources": STATEMENTS})
    warrants = [record["authorityAmount"] for record in records]
    overall = sum(warrants)
    if any(values != [*warrants, overall] for values in summaries.values()):
        raise ValueError("Treasury Board statement totals disagree with the Gazette notices")
    return {"schemaVersion": 1, "collection": COLLECTION, "fiscalYear": "2025-26",
            "observedAt": datetime.now(timezone.utc).isoformat(), "records": records,
            "coverage": {"complete": True, "warrants": len(records), "languages": list(LANGUAGES), "authorityAmount": overall}}


def collect(_scope, acquire):
    records = []
    for identity, attachment, issue, published, made, effective, through, effective_text in WARRANTS:
        order = order_url(attachment)
        order_document = content(acquire(order))
        orders = order_document.findall(lambda node: node.tag == "table")
        order_text = order_document.text()
        if len(orders) != 2 or identity not in order_text or made not in order_text:
            raise ValueError(f"Unexpected Privy Council record {identity}")
        editions, totals = {}, []
        for language, order_table in zip(LANGUAGES, orders):
            gazette = gazette_url(published, language)
            departments, total = gazette_schedule(acquire(gazette), identity, issue, effective_text[language])
            order_departments, order_total = schedule(order_table)
            aliases = {name: ORDER_NAME_VARIANTS.get(name, name.replace("'", "’")) for name in order_departments}
            normalized = {aliases[name]: amounts for name, amounts in order_departments.items()}
            if len(normalized) != len(order_departments) or departments != normalized or total != order_total:
                raise ValueError(f"Gazette and Privy Council schedules differ for {identity}/{language}")
            editions[language] = {"citationUrl": gazette + "#he1",
                                  "departmentRows": {name: list(amounts) for name, amounts in departments.items()},
                                  "orderDepartmentAliases": {name: label for name, label in aliases.items() if name != label}}
            totals.append(total)
        if totals[0] != totals[1]:
            raise ValueError(f"Special warrant bilingual totals differ for {identity}")
        records.append({"id": f"pc:2025-{int(identity.split('-')[1])}", "orderNumber": identity,
                        "orderCitationUrl": order, "orderMadeAt": made, "gazettePublishedAt": published,
                        "effectiveFrom": effective, "requirementsThrough": through, "amountsCad": list(totals[0]),
                        "editions": editions})
    overall = sum(record["amountsCad"][2] for record in records)
    for language in LANGUAGES:
        summary = statement_totals(acquire(STATEMENTS[language]), language)
        if summary != [*(record["amountsCad"][2] for record in records), overall]:
            raise ValueError(f"Treasury Board statement totals disagree in {language}")
        act = content(acquire(ACT[language]))
        section = act.find(lambda node: node.tag == "p" and all(
            record["id"].removeprefix("pc:") in node.text() for record in records))
        if section is None or "144228741594" not in re.sub(r"[, ]", "", section.text()):
            raise ValueError(f"Appropriation Act section 2(a) lacks the explicit warrant references in {language}")
    return {
        "collection": COLLECTION, "schemaVersion": 2, "observedAt": datetime.now(timezone.utc).isoformat(),
        "fiscalYear": "2025-26", "amountColumns": ["budgetary", "nonBudgetary", "total"], "records": records,
        "statementCitationUrls": STATEMENTS,
        "appropriationAct": {"id": "SC-2025-c3", "section": "2(a)", "citationUrls": ACT,
                             "excludesWarrants": [record["id"] for record in records]},
        "coverage": {"complete": True, "warrantCount": len(records), "combinedAuthorizationCad": overall,
                     "departmentRows": {lang: [len(item["editions"][lang]["departmentRows"]) for item in records]
                                        for lang in LANGUAGES}},
    }


def earlier_gazette_pdf(date, volume, issue):
    return f"https://gazette.gc.ca/rp-pr/p1/{date[:4]}/{date}/pdf/g1-{volume}{issue:02d}.pdf"


def historical_byte_limit(url):
    if any(url == earlier_gazette_pdf(date, volume, issue) for _, _, date, volume, issue, _, _ in EARLIER_PDF_WARRANTS):
        return MAX_BYTES
    if url == HISTORICAL_ACT:
        return 8 * 1024**2
    if url in HISTORICAL_CATALOGUES.values() or any(
        url == gazette_url(published, language)
        for _, _, published, *_ in HISTORICAL_2011 for language in LANGUAGES
    ):
        return MAX_BYTES
    parsed = urlsplit(url)
    if (parsed.scheme == "https" and parsed.netloc == "publications.gc.ca" and not parsed.query and not parsed.fragment
            and parsed.path.startswith("/collections/")
            and any(parsed.path.rsplit("/", 1)[1] in editions.values() for editions in HISTORICAL_REPORTS.values())):
        return MAX_BYTES
    raise ValueError(f"Unregistered historical warrant source: {url}")


def report_links(body, language, source):
    root = tree(body.decode("utf-8"))
    title = root.find(lambda node: node.tag == "h1" and f"BT31-8{language[0].upper()}-PDF" in node.text())
    links = {}
    for anchor in root.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
        url = urljoin(source, anchor.attrs["href"])
        name = urlsplit(url).path.rsplit("/", 1)[-1]
        if HISTORICAL_REPORT_FILE.fullmatch(name):
            historical_byte_limit(url)
            if name in links and links[name] != url:
                raise ValueError(f"Conflicting historical warrant report URL: {name}")
            links[name] = url
    if not title or links.keys() != {editions[language] for editions in HISTORICAL_REPORTS.values()}:
        raise ValueError(f"Historical warrant catalogue links differ: {source}")
    return links


def historical_notice(body, identity, issue, markers):
    root = content(body)
    publication = root.find(lambda node: node.tag == "p" and re.match(rf"^Vol\. 145,[^—]*\b{issue}\b", node.text()))
    notice = root.find(lambda node: node.tag == "p" and identity in node.text() and markers[0] in node.text())
    heading = root.find(lambda node: node.tag in ("p", "h3") and markers[1].casefold() in node.text().casefold()
                        and ("SPECIAL WARRANT" in node.text() or "MANDAT SPÉCIAL" in node.text()))
    if not publication or not notice or not heading:
        raise ValueError(f"Could not verify the historical Gazette warrant header: {identity}")
    table = root.find(lambda node: node.tag == "table")
    departments, published_total = [], None
    for row in rows(table):
        if len(row) not in (4, 5) or not row[-3][:1].isdigit():
            continue
        name = row[-4]
        fixed = tuple(map(amount, row[-3:]))
        if not name or fixed[0] + fixed[1] != fixed[2]:
            raise ValueError(f"Invalid historical warrant schedule row: {identity}")
        if name.casefold() in ("grand total", "total général"):
            if published_total is not None:
                raise ValueError(f"Duplicate historical warrant grand total: {identity}")
            published_total = fixed
        elif name.casefold() != "total":
            departments.append({"organization": name, "amountsCad": list(fixed)})
    totals = tuple(map(sum, zip(*(row["amountsCad"] for row in departments))))
    if not departments or totals != published_total or str(totals[2]) not in re.sub(r"[, ]", "", notice.text()):
        raise ValueError(f"Historical warrant schedule differs from its authorization: {identity}")
    return departments, list(totals)


def earlier_authorizations(acquire, pdf_text):
    records = []
    for order, fiscal, published, volume, issue, printed_page, page in EARLIER_PDF_WARRANTS:
        url = earlier_gazette_pdf(published, volume, issue)
        source = pdf_text(acquire(url), page, page)
        if (not re.search(rf"(?m)^\s*{printed_page}\s+Canada Gazette Part I\b|^Gazette du Canada Partie I\s+{printed_page}\b", source)
                or not re.search(r"(?m)^SPECIAL WARRANT\s+MANDAT SPÉCIAL\s*$", source)):
            raise ValueError(f"Historical Gazette PDF warrant page differs: {url}#{page}")
        text = " ".join(source.split())
        en = re.search(rf"P\.C\. {order}\b.{{0,450}}?\$\s*([\d,]+)", text)
        fr = re.search(rf"C\.P\. {order}\b.{{0,450}}?(\d{{1,3}}(?: \d{{3}})+) \$", text)
        if not en or not fr or amount(en[1]) != amount(fr[1]):
            raise ValueError(f"Historical Gazette PDF does not verify the same amount in both languages: {order}")
        records.append({"id": f"pc:{order}", "fiscalYear": fiscal, "amountCad": amount(en[1]), "gazettePublishedAt": published,
                        "citationUrl": f"{url}#page={page}", "gazettePrintedPage": printed_page, "pdfPage": page})
    return records


def collect_historical(_scope, acquire, *, include_earlier=False):
    pdf_text = import_module("federal-appropriation-acts").print_pdf
    sources = {lang: report_links(acquire(url), lang, url) for lang, url in HISTORICAL_CATALOGUES.items()}
    records = []
    for identity, issue, published, made, effective, through, markers in HISTORICAL_2011:
        editions, amounts = {}, []
        for language in LANGUAGES:
            url = gazette_url(published, language)
            departments, total = historical_notice(acquire(url), identity, issue, markers[language])
            editions[language] = {"citationUrl": url, "departmentRows": departments}
            amounts.append(total)
        if amounts[0] != amounts[1] or [row["amountsCad"] for row in editions["en"]["departmentRows"]] != [
            row["amountsCad"] for row in editions["fr"]["departmentRows"]
        ]:
            raise ValueError(f"Historical warrant schedule differs by language: {identity}")
        records.append({"id": f"pc:{identity}", "orderMadeAt": made, "gazettePublishedAt": published, "gazetteIssue": issue,
                        "effectiveFrom": effective, "requirementsThrough": through, "amountsCad": amounts[0], "editions": editions})
    totals = [r["amountsCad"][2] for r in records]
    earlier = earlier_authorizations(acquire, pdf_text) if include_earlier else []
    reports = []
    for key, names in HISTORICAL_REPORTS.items():
        fiscal_years = key.split(",")
        end_years = [int(fiscal[:4]) + 1 for fiscal in fiscal_years]
        editions = {}
        for language, name in names.items():
            url = sources[language][name]
            pages = pdf_text(acquire(url)).split("\f")
            cover = " ".join(pages[0].split()).casefold()
            heading = "governor general special warrants" if language == "en" else "mandats spéciaux du gouverneur général"
            closing = "march 31, " if language == "en" else "31 mars "
            if heading not in cover or not all(f"{closing}{year}" in cover for year in end_years):
                raise ValueError(f"Historical warrant report cover differs: {url}")
            edition = {"citationUrl": url, "catalogueUrl": HISTORICAL_CATALOGUES[language], "coverPdfPage": 1}
            if key == "2011-12":
                formatted = " ".join(format(value, ",d") for value in [*totals, sum(totals)])
                if language == "fr":
                    formatted = formatted.replace(",", " ")
                matched = [index for index, page in enumerate(pages, 1) if formatted in " ".join(page.split())]
                if len(matched) != 1:
                    raise ValueError(f"Historical report totals differ from the 2011 Gazette warrants: {url}")
                edition["totalsPdfPage"] = matched[0]
            elif earlier:
                matched = {}
                for record in earlier:
                    if record["fiscalYear"] not in fiscal_years:
                        continue
                    printed = format(record["amountCad"], ",d")
                    if language == "fr":
                        printed = printed.replace(",", " ")
                    candidates = [index for index, page in enumerate(pages, 1) if printed in " ".join(page.split())]
                    if not candidates:
                        raise ValueError(f"Historical report omits the Gazette authorization for {record['id']}: {url}")
                    matched[record["id"]] = candidates
                edition["authorizationPdfPages"] = matched
            editions[language] = edition
        reports.append({"fiscalYears": fiscal_years, "editions": editions})
    act_page = pdf_text(acquire(HISTORICAL_ACT), 86, 86)
    sections = re.findall(r"^2\.1\s+(.*?)^3\.\s", act_page, re.M | re.S)
    if (len(sections) != len(LANGUAGES) or "Appropriation Act No. 1, 2011–12" not in act_page
            or any(str(sum(totals)) not in re.sub(r"[,\s]", "", section)
                   or any(record["id"].removeprefix("pc:") not in section for record in records) for section in sections)):
        raise ValueError("Historical appropriation Act does not confirm both Gazette warrants in section 2.1")
    return {"collection": COLLECTION, "schemaVersion": 4 if include_earlier else 3, "observedAt": datetime.now(timezone.utc).isoformat(),
            "historicalReports": reports, "records": records, "amountColumns": ["budgetary", "nonBudgetary", "total"],
            **({"earlierGazetteAuthorizations": earlier} if include_earlier else {}),
            "appropriationAct": {"id": "SC-2011-c18", "section": "2.1", "citationUrl": HISTORICAL_ACT + "#page=86",
                                 "confirmedWarrants": [record["id"] for record in records], "confirmedAmountCad": sum(totals)},
            "coverage": {"complete": True, "publisherCatalogueReportPairs": len(reports),
                         "fiscalYearsWithReports": [fiscal for report in reports for fiscal in report["fiscalYears"]],
                         "warrantsReconciled": len(records), "reconciledFiscalYear": "2011-12",
                         **({"earlierBilingualGazetteAuthorizations": len(earlier)} if include_earlier else {}),
                         "combined2011AuthorizationCad": sum(totals),
                         "departmentRows": {lang: [len(item["editions"][lang]["departmentRows"]) for item in records]
                                            for lang in LANGUAGES}}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--historical", action="store_true", help="Archive the historical publication series and 2011–12 warrant evidence")
    args = parser.parse_args()
    if args.output:
        if args.historical:
            packet = archive_inventory(args.output, None, lambda scope, read: collect_historical(scope, read, include_earlier=True),
                                       lambda url: fetch_bounded(url, historical_byte_limit(url)))
        else:
            packet = archive_inventory(args.output, None, collect, fetch)
        print(json.dumps({"collection": COLLECTION, "coverage": packet["coverage"]}))
    else:
        version = json.loads(args.verify_archive.read_bytes())["schemaVersion"]
        verifier = {1: collect_original, 2: collect, 3: collect_historical,
                    4: lambda scope, read: collect_historical(scope, read, include_earlier=True)}.get(version)
        if verifier is None:
            raise ValueError(f"Unsupported special warrant archive version: {version}")
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, verifier,
                                          historical_byte_limit if version >= 3 else byte_limit)))


if __name__ == "__main__":
    main()
