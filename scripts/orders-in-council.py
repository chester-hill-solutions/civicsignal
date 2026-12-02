#!/usr/bin/env python3
"""Archive the Privy Council Office's public Orders in Council for a bounded date window."""

import argparse
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from functools import partial
from hashlib import sha256
from http.client import IncompleteRead
from http.cookiejar import CookieJar
import json
from pathlib import Path
import re
import time
from urllib.error import HTTPError
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit
from urllib.request import HTTPCookieProcessor, HTTPRedirectHandler, Request, build_opener

from lib.html_tree import cls, tree
from lib.parliament_intake import archive_inventory

COLLECTION = "orders-in-council"
SITES = {"en": "https://orders-in-council.canada.ca", "fr": "https://decrets.canada.ca"}
SEARCH_LABELS = {"en": "Search / List", "fr": "Recherche / Liste"}
RESULTS_LABELS = {"en": "Results", "fr": "Résultats"}
EMPTY_MESSAGES = {"en": {"No rows returned."}, "fr": {"Auncu résulat trouvé.", "Aucun résultat trouvé."}}
TABLE_HEADERS = {
    "en": ("P.C. Number", "Date Made", "Chapter", "Chapter Year", "Bill", "Dept", "Act", "Subject", "Precis", "Registration"),
    "fr": ("Numéro C.P.", "Date de création", "Chapitre", "Année de chapitre", "Projet de loi", "Min.", "Loi", "Sujet", "Précis", "Enregistrement"),
}
ORDER_NUMBER = re.compile(r"[0-9]{4}-[0-9]{4}")
DIGEST = r"[0-9a-f]{64}"
DEFAULT_DAYS = 14
MAX_DAYS = 21
MAX_PAGES = 24
MAX_ROWS = 120
MAX_ATTACHMENTS = MAX_ROWS * 2
MAX_HTML_BYTES = 2 * 1024**2
MAX_ATTACHMENT_BYTES = 64 * 1024**2
MAX_RUNTIME = 220


def search_url(language):
    return f"{SITES[language]}/index.php?lang={language}"


def results_url(language, page=1):
    prefix = "" if page == 1 else f"pageNum={page}&"
    return f"{SITES[language]}/results.php?{prefix}lang={language}"


def search_fields(language, start, finish):
    return {
        "pcNumber": "", "fromDate": start, "toDate": finish, "keywords": "", "department": "", "act": "",
        "chapterNumber": "", "chapterYear": "", "billNumber": "", "foa": "na", "leaveBlank": "",
        "searchList": SEARCH_LABELS[language],
    }


def attachment_identity(url, language):
    parts = urlsplit(url)
    if (f"{parts.scheme}://{parts.netloc}" != SITES[language] or parts.path != "/attachment.php" or parts.fragment):
        raise ValueError("Order attachment is outside the official language-specific publisher route")
    params = parse_qsl(parts.query, keep_blank_values=True)
    values = dict(params)
    if (len(params) != 3 or values.keys() != {"attach", "lang", "pc-number"} or values["lang"] != language
            or not re.fullmatch(r"[1-9][0-9]*", values["attach"]) or not ORDER_NUMBER.fullmatch(values["pc-number"])):
        raise ValueError("Order attachment URL has an invalid publisher identity")
    return values["pc-number"], values["attach"]


class PublisherRedirect(HTTPRedirectHandler):
    def __init__(self, language):
        self.language = language

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if req.full_url == search_url(self.language) and req.get_method() == "POST" and newurl == results_url(self.language):
            return super().redirect_request(req, fp, code, msg, headers, newurl)
        return None


class AttachmentGap(ValueError):
    def __init__(self, reason, status=None):
        super().__init__(reason)
        self.reason, self.status = reason, status

    def evidence(self):
        return {"reason": self.reason, **({"httpStatus": self.status} if self.status is not None else {})}


def transport(start, finish):
    deadline = time.monotonic() + MAX_RUNTIME
    remaining = MAX_ATTACHMENT_BYTES
    openers = {language: build_opener(HTTPCookieProcessor(CookieJar()), PublisherRedirect(language)) for language in SITES}

    def fetch(url):
        nonlocal remaining
        language = next((name for name, origin in SITES.items() if url.startswith(origin + "/")), None)
        if not language:
            raise ValueError("Unknown Orders in Council publisher origin")
        attachment = urlsplit(url).path == "/attachment.php"
        if attachment:
            attachment_identity(url, language)
        cap = min(remaining, MAX_HTML_BYTES) if attachment else MAX_HTML_BYTES
        timeout = min(18, deadline - time.monotonic())
        if timeout <= 0 or cap <= 0:
            raise AttachmentGap("acquisition-budget")
        data = urlencode(search_fields(language, start, finish)).encode() if url == results_url(language) else None
        request = Request(search_url(language) if data is not None else url, data=data,
                          headers={"Accept": "text/html", "User-Agent": "CivicSignal Orders in Council intake/1.0"})
        try:
            with openers[language].open(request, timeout=timeout) as response:
                if response.status != 200 or response.geturl() != url or response.headers.get_content_type() != "text/html":
                    raise AttachmentGap("unexpected-response")
                body = response.read(cap + 1)
        except HTTPError as error:
            error.close()
            raise AttachmentGap("publisher-http", error.code) from error
        except (OSError, IncompleteRead) as error:
            raise AttachmentGap("transport-unavailable") from error
        if attachment:
            remaining -= len(body)
        if not 0 < len(body) <= cap:
            raise AttachmentGap("acquisition-budget" if attachment else "unexpected-response")
        return body

    return fetch


def document(body, language, expected_url):
    root = tree(body.decode("utf-8-sig"))
    html = root.find(lambda node: node.tag == "html")
    canonical = root.find(lambda node: node.tag == "link" and node.attrs.get("rel") == "canonical")
    main = root.find(lambda node: node.tag == "main" and node.attrs.get("id") == "wb-cont")
    if (not html or html.attrs.get("lang") != language or not canonical
            or canonical.attrs.get("href") != expected_url or not main):
        raise ValueError(f"Missing verified {language} Orders in Council page at {expected_url}")
    return root, main


def verify_search_index(body, language, start, finish):
    _, main = document(body, language, search_url(language))
    form = main.find(lambda node: node.tag == "form" and node.attrs.get("method") == "post")
    if not form:
        raise ValueError("Orders in Council publisher search form is unavailable")
    fields = {field.attrs.get("name") for field in form.findall(lambda node: node.tag == "input")}
    if not search_fields(language, start, finish).keys() <= fields:
        raise ValueError("Orders in Council search form fields changed")


def page_identity(href, language):
    parts = urlsplit(urljoin(SITES[language] + "/", href))
    params = parse_qsl(parts.query, keep_blank_values=True)
    query = dict(params)
    if (f"{parts.scheme}://{parts.netloc}" != SITES[language] or parts.path != "/results.php" or parts.fragment
            or len(params) != 2 or query.keys() != {"pageNum", "lang"} or query["lang"] != language
            or not re.fullmatch(r"[1-9][0-9]*", query["pageNum"])):
        raise ValueError("Invalid Orders in Council pagination target")
    return int(query["pageNum"])


def pagination(main, language, page):
    menus = main.findall(lambda node: node.tag == "ul" and cls(node, "pagination"))
    if not menus:
        if page != 1:
            raise ValueError("Orders in Council pagination is missing")
        return (1,), None
    expected = None
    next_pages = set()
    for menu in menus:
        links = menu.findall(lambda node: node.tag == "a" and node.attrs.get("href"))
        numbered, active = [], []
        for link in links:
            number = page_identity(link.attrs["href"], language)
            label = link.text()
            if label in ("Previous", "Précédent", "Next", "Suivant"):
                if number != page + (-1 if label in ("Previous", "Précédent") else 1):
                    raise ValueError("Orders in Council pagination control points to the wrong page")
                if label in ("Next", "Suivant"):
                    next_pages.add(number)
                continue
            numbered.append(number)
            if cls(link.parent, "active"):
                active.append(number)
        numbers = tuple(numbered)
        if (not numbers or len(numbers) > MAX_PAGES or numbers[0] < 1 or numbers[-1] > MAX_PAGES
                or numbers != tuple(range(numbers[0], numbers[0] + len(numbers)))
                or active != [page] or (expected is not None and expected != numbers)):
            raise ValueError("Orders in Council publisher pagination is inconsistent or exceeds its bounds")
        expected = numbers
    if len(next_pages) > 1:
        raise ValueError("Orders in Council pagination controls disagree about the next page")
    return expected, next(iter(next_pages), None)


def row_record(cells, language, page_url, start, finish):
    number, made, chapter, chapter_year, bill, department, act, subject, precis, registration = (cell.text() for cell in cells)
    if not ORDER_NUMBER.fullmatch(number) or date.fromisoformat(made).isoformat() != made or not start <= made <= finish:
        raise ValueError("Order result identity or date is outside its verified search scope")
    links = cells[0].findall(lambda node: node.tag == "a" and node.attrs.get("href"))
    item = {"dateMade": made, "department": department, "act": act, "subject": subject, "precis": precis,
            "chapter": chapter or None, "chapterYear": chapter_year or None, "billNumber": bill or None,
            "registration": registration, "resultsUrl": page_url, "attachment": {"status": "not-linked"}}
    if len(links) > 1:
        raise ValueError("An Order result has conflicting primary attachment links")
    if links:
        url = urljoin(page_url, links[0].attrs["href"])
        identity, attachment_id = attachment_identity(url, language)
        if identity != number or links[0].text() != number:
            raise ValueError("Order number differs from its publisher attachment link")
        item["attachment"] = {"url": url, "publisherAttachmentId": attachment_id}
    return number, item


def results(body, language, page, start, finish):
    page_url = results_url(language, page)
    _, main = document(body, language, page_url)
    heading = main.find(lambda node: node.tag == "h1")
    if not heading or heading.text() != RESULTS_LABELS[language]:
        raise ValueError("The Orders in Council publisher response is not a search result")
    table = main.find(lambda node: node.tag == "table" and node.attrs.get("id") == "results")
    if not table:
        empty = main.find(lambda node: node.tag == "p" and node.text() in EMPTY_MESSAGES[language])
        if (page == 1 and empty is not None and empty.parent.tag == "form"
                and urljoin(page_url, empty.parent.attrs.get("action", "")) == search_url(language)):
            return [], (1, None)
        raise ValueError("Missing official Orders in Council result table or explicit no-results message")
    rows = table.findall(lambda node: node.tag == "tr")
    if not rows or tuple(cell.text() for cell in rows[0].children if cell.tag == "th") != TABLE_HEADERS[language]:
        raise ValueError("Unexpected Orders in Council search-result columns")
    records = []
    for row in rows[1:]:
        cells = [cell for cell in row.children if cell.tag == "td"]
        if len(cells) != len(TABLE_HEADERS[language]):
            raise ValueError("Incomplete Orders in Council search-result row")
        records.append(row_record(cells, language, page_url, start, finish))
    if not records:
        raise ValueError("Orders in Council result table is empty without a publisher no-results message")
    return records, pagination(main, language, page)


def published_field(main, label):
    field = main.find(lambda node: node.tag == "strong" and node.text().rstrip(" :") == label)
    if field is None:
        return None
    segments = field.parent.segments
    value = segments[segments.index(field) + 1:][:1]
    return value[0].strip() if value and isinstance(value[0], str) else None


def verify_attachment(body, language, url, number, made):
    root, main = document(body, language, url)
    number_label = "PC Number" if language == "en" else "Numéro C.P."
    descriptor = root.find(lambda node: node.tag == "script" and node.attrs.get("type") == "application/ld+json")
    if not descriptor or published_field(main, number_label) != number or published_field(main, "Date") != made:
        raise ValueError("Orders in Council attachment page differs from its public result")
    identity = json.loads(descriptor.text())
    if (identity.get("@type") != "DigitalDocument" or identity.get("mainEntityOfPage") != url
            or not any(item.get("propertyID") == "PCNumber" and item.get("value") == number
                       for item in identity.get("identifier", []))):
        raise ValueError("Orders in Council attachment lacks its verified structured identity")
    separator = main.find(lambda node: node.tag == "hr")
    if separator is None:
        raise ValueError("Orders in Council attachment has no public document content")
    siblings = separator.parent.children
    body_nodes = siblings[siblings.index(separator) + 1:]
    if not any(node.tag not in ("script", "style") and node.text() for node in body_nodes):
        raise ValueError("Orders in Council attachment has no public document content")


def acquire_editions(language, get, start, finish):
    verify_search_index(get(search_url(language)), language, start, finish)
    rows = {}
    page = 1
    while page <= MAX_PAGES:
        entries, (page_numbers, next_page) = results(
            get(results_url(language, page)), language, page, start, finish
        )
        if not entries:
            break
        for key, entry in entries:
            if key in rows:
                raise ValueError("Orders in Council result was repeated across pages")
            rows[key] = entry
        if next_page is None and page + 1 not in page_numbers:
            break
        page = next_page if next_page is not None else page + 1
    else:
        raise ValueError("Orders in Council result count exceeds the configured page bound")
    if len(rows) > MAX_ROWS:
        raise ValueError("Orders in Council result count exceeds the configured bound")
    return rows, page


def attach(record, language, get, attempts):
    item = record["editions"][language]
    attachment = item["attachment"]
    if "url" not in attachment:
        return attempts
    try:
        if attempts >= MAX_ATTACHMENTS:
            raise AttachmentGap("acquisition-budget")
        attempts += 1
        body = get(attachment["url"])
    except AttachmentGap as gap:
        attachment.update(status="unavailable", **gap.evidence())
        return attempts
    try:
        verify_attachment(body, language, attachment["url"], record["key"], item["dateMade"])
    except (ValueError, TypeError, AttributeError) as error:
        attachment.update(status="identity-gap", reason=str(error)[:180])
        return attempts
    attachment.update(status="archived", sha256=sha256(body).hexdigest(), bytes=len(body))
    return attempts


def collect(_unused, get, *, start, finish):
    editions, pages = {}, {}
    for language in SITES:
        editions[language], pages[language] = acquire_editions(language, get, start, finish)
    records = []
    attempts = 0
    for key in sorted(set(editions["en"]) | set(editions["fr"]), reverse=True):
        localized = {language: items[key] for language, items in editions.items() if key in items}
        dates = {row["dateMade"] for row in localized.values()}
        status = "bilingual" if len(localized) == 2 and len(dates) == 1 else ("edition-gap" if len(localized) < 2 else "date-gap")
        record = {"key": key, "dateMade": next(iter(dates)) if len(dates) == 1 else None,
                  "status": status, "editions": localized}
        for language in localized:
            attempts = attach(record, language, get, attempts)
        records.append(record)
    counts = Counter(item["attachment"]["status"] for row in records for item in row["editions"].values())
    return {"schemaVersion": 1, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "dateScope": {"fromDate": start, "toDate": finish, "basis": "date-made"},
            "records": records,
            "coverage": {"records": len(records), "bilingualRecords": sum(row["status"] == "bilingual" for row in records),
                         "editionCounts": {language: len(rows) for language, rows in editions.items()}, "pages": pages,
                         "attachments": dict(sorted(counts.items())), "verifiedNoResults": not records}}


def parse_scope(first, last):
    start, finish = date.fromisoformat(first), date.fromisoformat(last)
    if not 0 <= (finish - start).days < MAX_DAYS or first != start.isoformat() or last != finish.isoformat():
        raise ValueError(f"Orders in Council date scope must be an ISO window of 1–{MAX_DAYS} days")
    return first, last


def verify_archive(output):
    encoded = output.read_bytes()
    packet = json.loads(encoded)
    base = output.parent / "sources"
    digest = sha256(encoded).hexdigest()
    if (base / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != encoded:
        raise ValueError("Orders in Council inventory differs from its retained manifest")
    if datetime.fromisoformat(packet["observedAt"].replace("Z", "+00:00")).utcoffset() is None:
        raise ValueError("Orders in Council observation must have a timezone")
    start, finish = parse_scope(packet["dateScope"]["fromDate"], packet["dateScope"]["toDate"])
    sources = {record["url"]: record for record in packet["sources"]}
    if len(sources) != len(packet["sources"]):
        raise ValueError("Duplicate Orders in Council archived source")
    gaps = {}
    for row in packet["records"]:
        for item in row["editions"].values():
            entry = item["attachment"]
            if entry["status"] == "unavailable":
                reason, code = entry["reason"], entry.get("httpStatus")
                if (reason not in {"publisher-http", "transport-unavailable", "unexpected-response", "acquisition-budget"}
                        or (reason == "publisher-http" and (type(code) is not int or not 300 <= code <= 599))
                        or (reason != "publisher-http" and code is not None) or entry["url"] in gaps):
                    raise ValueError("Invalid Orders in Council attachment-gap receipt")
                gaps[entry["url"]] = AttachmentGap(reason, code)

    def replay(url):
        source = sources.pop(url, None)
        if source is None and url in gaps:
            raise gaps[url]
        if (not source or not re.fullmatch(DIGEST, source["sha256"]) or type(source["bytes"]) is not int
                or not 0 < source["bytes"] <= MAX_HTML_BYTES):
            raise ValueError("Missing or invalid Orders in Council source receipt")
        digest = source["sha256"]
        original = base / "objects" / digest[:2] / digest
        if original.stat().st_size != source["bytes"]:
            raise ValueError("Orders in Council source original failed its byte count")
        body = original.read_bytes()
        if sha256(body).hexdigest() != digest:
            raise ValueError("Orders in Council source original failed its hash")
        return body

    replayed = collect(None, replay, start=start, finish=finish)
    replayed["observedAt"] = packet["observedAt"]
    if sources or replayed != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("Orders in Council manifest differs from the publisher source replay")
    return {"collection": COLLECTION, "manifestSha256": digest, "dateScope": packet["dateScope"],
            "observedAt": packet["observedAt"], "sources": len(packet["sources"]), **packet["coverage"]}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    operation = parser.add_mutually_exclusive_group(required=True)
    operation.add_argument("--output", type=Path, help="Acquire the bounded public search and its listed authority pages")
    operation.add_argument("--verify-archive", type=Path, help="Replay the retained official sources without networking")
    parser.add_argument("--as-of", type=date.fromisoformat, help="Inclusive date-made cutoff (defaults to the UTC date)")
    parser.add_argument("--days", type=int, help=f"Window length including the cutoff (defaults to {DEFAULT_DAYS})")
    args = parser.parse_args(argv)
    try:
        if args.verify_archive:
            if args.as_of or args.days is not None:
                parser.error("Archive verification uses the retained date scope")
            print(json.dumps(verify_archive(args.verify_archive)))
            return
        finish = args.as_of or datetime.now(timezone.utc).date()
        days = DEFAULT_DAYS if args.days is None else args.days
        if not 1 <= days <= MAX_DAYS:
            raise ValueError(f"Use a date window from 1 to {MAX_DAYS} days")
        start, finish = parse_scope((finish - timedelta(days=days - 1)).isoformat(), finish.isoformat())
        result = archive_inventory(args.output, None, partial(collect, start=start, finish=finish), transport(start, finish))
    except (AttributeError, KeyError, OSError, OverflowError, TypeError, ValueError) as error:
        parser.error(str(error))
    print(f"Wrote {len(result['records'])} public Orders in Council and {len(result['sources'])} source receipts to {args.output}")


if __name__ == "__main__":
    main()
