#!/usr/bin/env python3
"""Archive the Procurement Ombud's annual, complaint, practice, and follow-up reports."""

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urldefrag, urljoin

from lib.html_tree import tree
from lib.http_retry import retry_http
from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "procurement-ombud-reports"
ORIGIN = "https://opo-boa.gc.ca"
LANG = {"en": "eng", "fr": "fra"}
INDEXES = {family: {lang: f"{ORIGIN}/{slug}-{code}.html" for lang, code in LANG.items()}
           for family, slug in (("annual", "repann-annrep"), ("practice-review", "edpa-pprr"),
                                ("complaint-review", "sommaireenq-investsum"),
                                ("follow-up", "rapprogress-progressrep"))}
FRENCH_LANGUAGE_EXCEPTION = ORIGIN + "/praapp-prorev/2020-2021/follow-up-report-2021-fra.html"
FRENCH_LANGUAGE_EXCEPTION_TITLE = (
    "Rapport de suivi concernant l’examen des pratiques d’approvisionnement relatif aux "
    "contrats non concurrentiels conclus avec l’organisme UNIS de 2020-2021"
)
SOURCE_ROUTE = re.compile(re.escape(ORIGIN) + r"/(?:documents/)?(?:rapports-reports|praapp-prorev)/[\w/-]+\.(?:html|pdf)")
ROOT_ANNUAL_PDF = re.compile(re.escape(ORIGIN) + r"/documents/20\d{2}-20\d{2}-ar-ra-(?:eng|fra)\.pdf")
FISCAL = re.compile(r"/(20\d{2})-(20\d{2})/")
HEALTH_FOLLOW_UP = "/praapp-prorev/2026/suivi-followup-sc-hc"
HEALTH_REVIEW = "/praapp-prorev/2023/epa-ppr-06-2023"
ENVIRONMENT_REVIEW = "/praapp-prorev/2020/epaeccc-ppreccc"


def byte_limit(url):
    if (url not in {v for group in INDEXES.values() for v in group.values()}
            and not SOURCE_ROUTE.fullmatch(url) and not ROOT_ANNUAL_PDF.fullmatch(url)):
        raise ValueError(f"Unexpected Procurement Ombud source: {url}")
    return 25_000_000 if url.endswith(".pdf") else 3_000_000


def fetch(url):
    limit = byte_limit(url)
    return retry_http(url, lambda: fetch_once(url, limit), retryable=(TimeoutError, ConnectionError))


def fetch_once(url, limit):
    # The publisher's leaf is issued by Entrust's OV intermediate, which the
    # container trust store may not carry. Supply it without disabling checks.
    result = subprocess.run(["curl", "--silent", "--show-error", "--fail", "--proto", "=https",
                             "--cacert", str(Path(__file__).with_name("lib") / "entrust-ov-tls-issuing-rsa-ca-2.pem"),
                             "--max-time", "45", "--max-filesize", str(limit), "--write-out", "\n%{response_code}", url],
                            capture_output=True, timeout=50)
    if result.returncode:
        detail = result.stderr.decode("utf-8", errors="replace").strip()
        if result.returncode == 28:
            raise TimeoutError(detail or "curl timed out")
        if result.returncode in (7, 35, 56):
            raise ConnectionError(detail or f"curl exited {result.returncode}")
        raise subprocess.CalledProcessError(result.returncode, result.args, result.stdout, result.stderr)
    body, _, status = result.stdout.rpartition(b"\n")
    if status != b"200" or not 0 < len(body) <= limit:
        raise ValueError(f"Invalid Procurement Ombud response: {url}")
    return body


def document(body, lang, url):
    page = tree(body.decode("utf-8-sig"))
    html = page.find(lambda n: n.tag == "html")
    main = page.find(lambda n: n.tag == "main") or page.find(lambda n: n.attrs.get("role") == "main")
    heading = main.find(lambda n: n.tag == "h1") if main else None
    if html is None or heading is None:
        raise ValueError(f"Procurement Ombud page has no recognised title: {url}")
    declared = html.attrs.get("lang")
    if declared != lang and not (url == FRENCH_LANGUAGE_EXCEPTION and lang == "fr" and declared == "en"
                                  and heading.text() == FRENCH_LANGUAGE_EXCEPTION_TITLE):
        raise ValueError(f"Procurement Ombud page language disagrees: {url}")
    return main, heading.text(), declared


def listed_path(url, lang):
    suffix = f"-{LANG[lang]}.html"
    if not SOURCE_ROUTE.fullmatch(url) or not url.endswith(suffix):
        return None
    return url.removeprefix(ORIGIN).removesuffix(suffix)


def index(body, family, lang, url):
    main, _, _ = document(body, lang, url)
    refs = {}
    prefix = "/rapports-reports/" if family == "annual" else "/praapp-prorev/"
    for link in main.findall(lambda n: n.tag == "a" and n.attrs.get("href")):
        target = urljoin(url, link.attrs["href"])
        if not target.startswith(ORIGIN + prefix):
            continue
        key = listed_path(target, lang)
        if key is not None and family == "annual":
            fiscal = FISCAL.search(target)
            key = f"{fiscal[1]}-{fiscal[2]}" if fiscal else None
        if key is None or key in refs or not link.text():
            raise ValueError(f"Invalid or duplicate Procurement Ombud index URL: {target}")
        refs[key] = {"url": target, "indexLabel": link.text()}
    if not refs:
        raise ValueError(f"Empty Procurement Ombud index: {url}")
    return refs


def report_links(main, url):
    return {urldefrag(urljoin(url, a.attrs["href"]))[0] for a in main.findall(
        lambda node: node.tag == "a" and node.attrs.get("href"))}


def annual_pdf_url(links, lang, fiscal):
    sources = [url for url in links if f"/{fiscal}/" in url and SOURCE_ROUTE.fullmatch(url)
               and url.endswith(f"-{LANG[lang]}.pdf")]
    alternate = f"{ORIGIN}/documents/{fiscal}-ar-ra-{LANG[lang]}.pdf"
    if alternate in links:
        sources.append(alternate)
    if len(sources) != 1:
        raise ValueError(f"Expected one linked {lang} annual report PDF for {fiscal}, got {sources}")
    return sources[0]


def pdf_metadata(body, fiscal, url):
    if not body.startswith(b"%PDF-") or b"%%EOF" not in body[-1024:]:
        raise ValueError(f"The linked annual report is not a complete PDF: {url}")
    result = subprocess.run(["pdftotext", "-f", "1", "-l", "3", "-layout", "-", "-"], input=body,
                            capture_output=True, check=True, timeout=40)
    text = result.stdout.decode("utf-8")
    years = fiscal.split("-")
    return {"url": url, "coverContainsFiscalPeriod": all(year in text for year in years)}


def annual_edition(main, title, edition, lang, get):
    url = edition["url"]
    match = FISCAL.search(url)
    if not match or int(match[2]) != int(match[1]) + 1:
        raise ValueError(f"Invalid annual report fiscal period: {url}")
    period = f"{match[1]}-{match[2]}"
    if match[1] not in title or match[2] not in title:
        raise ValueError(f"Annual report title disagrees with fiscal period: {url}")
    pdf_url = annual_pdf_url(report_links(main, url), lang, period)
    date_labels = [p.text() for p in main.findall(lambda n: n.tag == "p")
                   if p.text().startswith(("Tabled in Parliament", "Published online", "Déposé au Parlement", "Publié en ligne"))]
    return {"fiscalPeriod": period, "pdf": pdf_metadata(get(pdf_url), period, pdf_url), "printedPublicationDates": date_labels}


def report_references(main, key, url, originals):
    uris = report_links(main, url)
    ids = {key for key, e in originals.items() if e["url"] in uris}
    result = {}
    if key == HEALTH_FOLLOW_UP:
        health = originals[HEALTH_REVIEW]
        title = health["indexLabel"].casefold().replace("’", "'")
        if title not in main.text().casefold().replace("’", "'"):
            raise ValueError(f"The Health Canada follow-up no longer corroborates the review title: {url}")
        result["practiceReviewConfirmedByTitle"] = {"id": HEALTH_REVIEW, "url": health["url"],
                                                     "publisherTitle": health["indexLabel"]}
        if ENVIRONMENT_REVIEW in ids:
            # Preserve the publisher's bad hyperlink without assigning it as the subject of this follow-up.
            ids.remove(ENVIRONMENT_REVIEW)
            result["conflictingPublishedPracticeReviewUrl"] = originals[ENVIRONMENT_REVIEW]["url"]
    result["linkedPracticeReviewIds"] = sorted(ids)
    return result


def collect(_scope, get):
    catalogues = {family: {lang: index(get(url), family, lang, url) for lang, url in pages.items()}
                  for family, pages in INDEXES.items()}
    publications = []
    for family, editions in catalogues.items():
        if editions["en"].keys() != editions["fr"].keys():
            raise ValueError(f"English and French Procurement Ombud indexes differ: {family}")
        for key in sorted(editions["en"]):
            pairs = {}
            for lang in LANG:
                reference = editions[lang][key]
                url = reference["url"]
                main, title, declared = document(get(url), lang, url)
                if len(main.text()) < 180:
                    raise ValueError(f"Procurement Ombud report body is incomplete: {url}")
                entry = {**reference, "title": title, "publishedHtmlLanguage": declared}
                if family == "annual":
                    entry.update(annual_edition(main, title, entry, lang, get))
                if family == "follow-up":
                    entry.update(report_references(main, key, url, catalogues["practice-review"][lang]))
                pairs[lang] = entry
            publications.append({"id": key, "kind": family, "editions": pairs})
    numbers = Counter(pub["kind"] for pub in publications)
    annual_periods = sorted(pub["editions"]["en"]["fiscalPeriod"] for pub in publications if pub["kind"] == "annual")
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "publications": publications,
            "coverage": {"complete": True, "scope": "Procurement Ombud annual, complaint, practice and follow-up report originals from both indexes",
                         "publicationsPerLanguage": dict(numbers), "annualPdfPerLanguage": numbers["annual"],
                         "annualPeriods": annual_periods,
                         "followUpsWithExplicitLinkedReview": {lang: sum(bool(pub["editions"][lang].get("linkedPracticeReviewIds"))
                                                                           for pub in publications) for lang in LANG},
                         "followUpsWithConfirmedReviewReference": {lang: sum(bool(pub["editions"][lang].get("linkedPracticeReviewIds")
                                                                                 or pub["editions"][lang].get("practiceReviewConfirmedByTitle"))
                                                                              for pub in publications) for lang in LANG},
                         "publisherLanguageTagDisagreements": sum(
                             pub["editions"][lang]["publishedHtmlLanguage"] != lang for pub in publications for lang in LANG)}}


def load_in_parallel(urls):
    with ThreadPoolExecutor(4) as pool:
        return dict(zip(urls, pool.map(fetch, urls), strict=True))


def acquire(output):
    initial = [url for pages in INDEXES.values() for url in pages.values()]
    bodies = load_in_parallel(initial)
    reports = {e["url"]: (family, lang) for family, pages in INDEXES.items() for lang, url in pages.items()
               for e in index(bodies[url], family, lang, url).values()}
    bodies.update(load_in_parallel(sorted(reports)))
    pdfs = set()
    for url, (family, lang) in reports.items():
        if family == "annual":
            main, _, _ = document(bodies[url], lang, url)
            fiscal = FISCAL.search(url)
            if fiscal is None:
                raise ValueError(f"Missing fiscal period in annual report URL: {url}")
            pdfs.add(annual_pdf_url(report_links(main, url), lang, f"{fiscal[1]}-{fiscal[2]}"))
    bodies.update(load_in_parallel(sorted(pdfs)))
    return archive_inventory(output, None, collect, bodies.__getitem__, retain_complete=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    if args.output:
        print(json.dumps(acquire(args.output)["coverage"], ensure_ascii=False))
    else:
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit), ensure_ascii=False))


if __name__ == "__main__":
    main()
