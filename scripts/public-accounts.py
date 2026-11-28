#!/usr/bin/env python3
"""Archive the Receiver General's current bilingual Public Accounts release."""

import argparse
from datetime import date, datetime, timezone
from functools import lru_cache
from hashlib import sha256
import json
from pathlib import Path
import re
import ssl
import subprocess
from tempfile import TemporaryDirectory
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory


COLLECTION = "public-accounts"
SCOPE = "latest-release-volumes-and-supplement-indexes-with-historical-catalogue"
CANADA = "https://www.canada.ca"
RECEIVER = "https://www.tpsgc-pwgsc.gc.ca"
DIRECTORY = "/recgen/cpc-pac/"
LANG = {"en": "eng", "fr": "fra"}
PORTALS = {"en": "/en/public-services-procurement/services/payments-accounting/public-accounts",
           "fr": "/fr/services-publics-approvisionnement/services/paiements-comptabilite/comptes-publics"}
TITLE = {"en": "Public Accounts of Canada", "fr": "Comptes publics du Canada"}
CATALOGUE_ID = "350b4f13-d84a-4e94-b221-1109dc00ab39"
CATALOGUE = f"https://open.canada.ca/data/api/action/package_show?id={CATALOGUE_ID}"
MAX_HTML_BYTES = 2 * 1024**2
MAX_SUPPLEMENT_BYTES = 16 * 1024**2
MAX_PDF_BYTES = 24 * 1024**2
MAX_MANIFEST_BYTES = 4 * 1024**2
VOLUME_LABEL = re.compile(r"Volume (I{1,3})\s*:\s*.+", re.I)
RECEIVER_HTML = re.compile(r"(?P<year>20\d{2})/(?:(?:vol[123]/)?intro|index|vol3/ds[1-9]\d?/index)-(?:eng|fra)\.html")
RECEIVER_PDF = re.compile(r"(?P<year>20\d{2})/pdf/(?P=year)-vol[123]-(?:eng|fra)\.pdf")
SUPPLEMENT_PATH = re.compile(r"20\d{2}/vol3/ds[1-9]\d?/index-(?:eng|fra)\.html")
TABLING = {
    "en": re.compile(r"were tabled in the House of Commons on (\w+) ([1-9]\d?), (\d{4})\.", re.I),
    "fr": re.compile(r"ont été déposés à la Chambre des communes le ([1-9]\d?)(?:er)? (\w+) (\d{4})\.", re.I),
}
FISCAL_YEAR = {
    "en": re.compile(r"fiscal year ended March 31, (20\d{2})\b", re.I),
    "fr": re.compile(r"exercice clos le 31 mars (20\d{2})\b", re.I),
}
MONTHS = {
    "en": "january february march april may june july august september october november december".split(),
    "fr": "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split(),
}


class SourceUnavailable(ValueError):
    """The public publisher did not return a usable original."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


@lru_cache(maxsize=1)
def receiver_tls_context():
    # The Receiver General sends only its leaf. Supply its documented issuer
    # while still requiring a chain to a trusted root and matching the hostname.
    context = ssl.create_default_context()
    context.load_verify_locations(cafile=Path(__file__).with_name("lib") / "entrust-ov-tls-issuing-rsa-ca-2.pem")
    context.verify_flags &= ~ssl.VERIFY_X509_PARTIAL_CHAIN
    return context


def landing_url(language, year=None):
    return f"{CANADA}{PORTALS[language]}{'/' + str(year) if year else ''}.html"


def receiver_url(year, relative):
    return f"{RECEIVER}{DIRECTORY}{year}/{relative}"


def source_type(url):
    if url == CATALOGUE:
        return "application/json", MAX_HTML_BYTES
    parts = urlsplit(url)
    if parts.scheme == "https" and not parts.query and not parts.fragment:
        if parts.netloc == "www.canada.ca" and any(re.fullmatch(re.escape(portal) + r"(?:/20\d{2})?\.html", parts.path)
                                                  for portal in PORTALS.values()):
            return "text/html", MAX_HTML_BYTES
        if parts.netloc == "www.tpsgc-pwgsc.gc.ca" and parts.path.startswith(DIRECTORY):
            remainder = parts.path.removeprefix(DIRECTORY)
            if RECEIVER_HTML.fullmatch(remainder):
                return "text/html", MAX_SUPPLEMENT_BYTES if SUPPLEMENT_PATH.fullmatch(remainder) else MAX_HTML_BYTES
            if RECEIVER_PDF.fullmatch(remainder):
                return "application/pdf", MAX_PDF_BYTES
    raise ValueError(f"Unexpected Public Accounts source URL: {url}")


def platform_curl(url, media, limit):
    # Retry with the platform's normal HTTPS client and trust store.
    with TemporaryDirectory(prefix="public-accounts-https-") as temp:
        target = Path(temp) / "original"
        try:
            result = subprocess.run(["curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https",
                                     "--connect-timeout", "10", "--max-time", "35", "--max-filesize", str(limit),
                                     "--header", f"Accept: {media}",
                                     "--output", str(target),
                                     "--write-out", "%{http_code} %{content_type}", url], capture_output=True, text=True, timeout=40)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise SourceUnavailable(f"Platform curl could not fetch {url}: {exc}") from exc
        status, _, content_type = result.stdout.strip().partition(" ")
        if re.fullmatch(r"[1-5]\d{2}", status) and status != "200":
            raise SourceUnavailable(f"Public Accounts publisher returned HTTP {status}: {url}")
        if result.returncode:
            detail = result.stderr.strip()[-500:] or f"exit code {result.returncode}"
            raise SourceUnavailable(f"Platform curl could not fetch {url}: {detail}")
        if (status != "200" or content_type.partition(";")[0].strip().lower() != media
                or not target.is_file() or not 0 < target.stat().st_size <= limit):
            raise SourceUnavailable(f"Public Accounts publisher did not return a bounded {media} document: {url}")
        return target.read_bytes()


def fetch(url):
    media, limit = source_type(url)
    request = Request(url, headers={"Accept": media})
    try:
        handler = HTTPSHandler(context=receiver_tls_context()) if url.startswith(RECEIVER + "/") else HTTPSHandler()
        with build_opener(NoRedirect(), handler).open(request, timeout=15) as response:
            body = response.read(limit + 1)
            if response.status != 200 or response.headers.get_content_type() != media or not 0 < len(body) <= limit:
                raise SourceUnavailable(f"Unexpected Public Accounts publisher HTTP {response.status} response: {url}")
    except HTTPError as exc:
        raise SourceUnavailable(f"Public Accounts publisher returned HTTP {exc.code}: {url}") from exc
    except (URLError, OSError) as exc:
        reason = getattr(exc, "reason", exc)
        detail = f"{type(reason).__name__}: {reason}"[-500:]
        if isinstance(reason, (TimeoutError, ConnectionResetError, ssl.SSLCertVerificationError)):
            try:
                return platform_curl(url, media, limit)
            except SourceUnavailable as retry_error:
                raise SourceUnavailable(f"{retry_error} (first request: {detail})") from retry_error
        raise SourceUnavailable(f"The Public Accounts publisher did not respond: {url}: {detail}") from exc
    return body


def content(body, language, *, year=None, header_only=False):
    if not body.rstrip().lower().endswith(b"</html>"):
        raise ValueError(f"Missing or incomplete official {language} Public Accounts content")
    # Supplementary tables can be several MiB. Their identifying heading is in the document opening.
    markup = body[:65536].decode("utf-8-sig", errors="ignore") if header_only else body.decode("utf-8-sig")
    parsed = tree(markup)
    html = parsed.find(lambda node: node.tag == "html")
    main = parsed.find(lambda node: node.tag == "main")
    headings = main.findall(lambda node: node.tag == "h1") if main else []
    if not html or html.attrs.get("lang", "").split("-", 1)[0] != language or len(headings) != 1:
        raise ValueError(f"Missing or incomplete official {language} Public Accounts content")
    if year is not None:
        title = html.find(lambda node: node.tag == "title")
        if title is None or f"{TITLE[language]} {year}".casefold() not in title.text().casefold():
            raise ValueError(f"The official {language} Public Accounts HTML has the wrong fiscal year")
    return main, headings[0].text()


def links(main, base):
    return [(urljoin(base, node.attrs["href"]), node.text()) for node in main.walk()
            if node.tag == "a" and node.attrs.get("href")]


def latest_release(body, language):
    main, title = content(body, language)
    if title != TITLE[language]:
        raise ValueError(f"Wrong Public Accounts discovery page in {language}")
    years = []
    for url, label in links(main, landing_url(language)):
        match = re.fullmatch(re.escape(CANADA + PORTALS[language]) + r"/(20\d{2})\.html", url)
        if match and label == f"{TITLE[language]} {match[1]}":
            years.append(int(match[1]))
    if not years:
        raise ValueError(f"Missing advertised Public Accounts release in {language}")
    year = max(years)
    ends = {match[1] for node in main.findall(lambda node: node.tag == "p")
            if (match := FISCAL_YEAR[language].search(node.text()))}
    if ends != {str(year)}:
        raise ValueError(f"Missing or inconsistent {language} Public Accounts fiscal-year end")
    return year, date(year, 3, 31).isoformat()


def release_index(body, year, language, url):
    main, title = content(body, language)
    if title != f"{TITLE[language]} {year}":
        raise ValueError(f"Public Accounts release year or identity differs: {url}")
    dates = set()
    for node in main.findall(lambda node: node.tag == "p"):
        if match := TABLING[language].search(node.text()):
            month, day, printed_year = match.groups() if language == "en" else (match[2], match[1], match[3])
            dates.add(date(int(printed_year), MONTHS[language].index(month.casefold()) + 1, int(day)).isoformat())
    if len(dates) != 1 or int(next(iter(dates))[:4]) < year:
        raise ValueError(f"The Public Accounts release lacks an unambiguous tabling date: {url}")

    base = re.escape(receiver_url(year, ""))
    code = LANG[language]
    volumes, supplements = {}, {}
    for target, label in links(main, url):
        volume = re.fullmatch(base + rf"vol([123])/intro-{code}\.html", target)
        supplement = re.fullmatch(base + rf"vol3/ds([1-9]\d?)/index-{code}\.html", target)
        if volume:
            number = int(volume[1])
            roman = VOLUME_LABEL.fullmatch(label)
            if not roman or len(roman[1]) != number or number in volumes:
                raise ValueError(f"Conflicting Public Accounts volume identity: {target}")
            volumes[number] = {"url": target, "title": label}
        if supplement:
            number = int(supplement[1])
            if not re.fullmatch(rf"Section\s+{number}\s*:\s*.+", label, re.I) or number in supplements:
                raise ValueError(f"Conflicting Public Accounts supplement identity: {target}")
            supplements[number] = {"url": target, "title": label}
    return {"tabledOn": next(iter(dates)), "volumes": volumes, "supplements": supplements}


def volume_index(body, year, volume, language, url):
    main, title = content(body, language, year=year)
    roman = VOLUME_LABEL.fullmatch(title)
    if not roman or len(roman[1]) != volume:
        raise ValueError(f"Public Accounts volume table of contents has the wrong identity: {url}")
    code = LANG[language]
    prefix = re.escape(receiver_url(year, f"vol{volume}/"))
    expected = receiver_url(year, f"pdf/{year}-vol{volume}-{code}.pdf")
    pdf_urls = set()
    sections = {}
    for target, label in links(main, url):
        if target.lower().endswith(".pdf") and VOLUME_LABEL.fullmatch(label):
            pdf_urls.add(target)
        if match := re.fullmatch(prefix + rf"([a-z0-9][a-z0-9-]*)/index-{code}\.html", target):
            if match[1] in sections or not label:
                raise ValueError(f"Duplicate Public Accounts volume section: {target}")
            sections[match[1]] = {"id": match[1], "url": target, "title": label}
    if not sections or (pdf_urls and pdf_urls != {expected}):
        raise ValueError(f"Invalid Public Accounts PDF or section references: {url}")
    return {"title": title, "pdfUrl": expected if pdf_urls else None, "sections": list(sections.values())}


def valid_pdf(body):
    trailer = re.search(rb"startxref\s+(\d{1,10})\s+%%EOF\s*$", body[-8192:])
    if not re.match(rb"%PDF-[12]\.\d\b", body) or trailer is None:
        return False
    offset = int(trailer[1])
    return 0 < offset < len(body) and bool(re.match(rb"(?:xref\s|\d+\s+\d+\s+obj\b)", body[offset:offset + 50]))


def historical_catalogue(body):
    packet = json.loads(body)
    catalogue = packet["result"]
    if (packet["success"] is not True or catalogue["id"] != CATALOGUE_ID
            or {lang: catalogue["title_translated"][lang].strip() for lang in LANG} != TITLE):
        raise ValueError("Wrong Open Government Public Accounts catalogue")
    years = {}
    archive = {}
    for row in catalogue["resources"]:
        titles = row["name_translated"]
        if len(row["language"]) != 1 or row["language"][0] not in LANG:
            raise ValueError("Invalid Public Accounts catalogue language")
        lang = row["language"][0]
        url = row["url"]
        parsed = urlsplit(url)
        if parsed.scheme != "https" or parsed.query or parsed.fragment:
            raise ValueError("Invalid Public Accounts catalogue link")
        heading = re.fullmatch(re.escape(TITLE[lang]) + r" (20\d{2})", titles[lang].strip())
        if not heading and parsed.netloc == "publications.gc.ca" and "1995" in titles[lang]:
            if lang in archive:
                raise ValueError("Repeated Public Accounts PDF archive pointer")
            archive[lang] = url
            continue
        if (heading is None or parsed.netloc not in ("www.canada.ca", "epe.lac-bac.gc.ca", "webarchiveweb.wayback.bac-lac.canada.ca")
                or f"/{heading[1]}" not in parsed.path):
            raise ValueError(f"Invalid Public Accounts historical release link: {url}")
        year = int(heading[1])
        entry = years.setdefault(year, {})
        if lang in entry:
            raise ValueError(f"Repeated Public Accounts historical release link: {url}")
        entry[lang] = url
    if not years:
        raise ValueError("The Open Government catalogue contains no Public Accounts releases")
    return [{"year": year, "editions": editions} for year, editions in sorted(years.items())], archive


def collect(_unused, fetch_source):
    transport_errors = {}

    def acquire(url):
        try:
            return fetch_source(url)
        except SourceUnavailable as error:
            if str(error):
                transport_errors[url] = str(error)[-1200:]
            raise

    advertised = {lang: latest_release(acquire(landing_url(lang)), lang) for lang in LANG}
    if advertised["en"] != advertised["fr"]:
        raise ValueError("The bilingual Public Accounts discovery pages advertise different years")
    year, fiscal_year_end = advertised["en"]
    indexes, gaps = {}, []
    for lang, code in LANG.items():
        release = landing_url(lang, year)
        index = receiver_url(year, f"index-{code}.html")
        official = release_index(acquire(release), year, lang, release)
        try:
            receiver = acquire(index)
        except SourceUnavailable:
            gaps.append({"language": lang, "reason": "receiver-index-unavailable", "url": index})
        else:
            if official != release_index(receiver, year, lang, index):
                raise ValueError(f"The Canada.ca and Receiver General {lang} releases disagree")
        indexes[lang] = official
    if indexes["en"]["tabledOn"] != indexes["fr"]["tabledOn"]:
        raise ValueError("The bilingual Public Accounts tabling dates disagree")

    coverage = {lang: {"volumesListed": len(index["volumes"]), "volumeHtmlArchived": 0, "volumePdfsArchived": 0,
                       "supplementIndexesListed": len(index["supplements"]), "supplementIndexesArchived": 0}
                for lang, index in indexes.items()}
    records = [{"volume": number, "id": f"{year}-vol{number}", "editions": {}} for number in (1, 2, 3)]
    supplements = {}
    for lang, index in indexes.items():
        for record in records:
            volume = record["volume"]
            row = index["volumes"].get(volume)
            if row is None:
                gaps.append({"language": lang, "volume": volume, "reason": "volume-not-listed"})
                continue
            url = row["url"]
            observed = record["editions"][lang] = {**row, "htmlArchived": False, "pdfArchived": False}
            try:
                original = acquire(url)
            except SourceUnavailable:
                gaps.append({"language": lang, "volume": volume, "reason": "volume-html-unavailable", "url": url})
                continue
            try:
                parsed = volume_index(original, year, volume, lang, url)
            except ValueError:
                gaps.append({"language": lang, "volume": volume, "reason": "volume-html-identity-invalid", "url": url})
                continue
            observed.update(parsed, htmlArchived=True)
            coverage[lang]["volumeHtmlArchived"] += 1
            pdf_url = parsed["pdfUrl"]
            reason = "volume-pdf-not-listed"
            if pdf_url:
                try:
                    pdf = acquire(pdf_url)
                except SourceUnavailable:
                    reason = "volume-pdf-unavailable"
                else:
                    if valid_pdf(pdf):
                        observed.update(pdfArchived=True, pdfBytes=len(pdf), pdfSha256=sha256(pdf).hexdigest())
                        coverage[lang]["volumePdfsArchived"] += 1
                        continue
                    reason = "volume-pdf-invalid"
            gaps.append({"language": lang, "volume": volume, "reason": reason, "url": pdf_url or url})

        for section, row in index["supplements"].items():
            edition = supplements.setdefault(section, {})[lang] = {**row, "archived": False}
            try:
                original = acquire(row["url"])
            except SourceUnavailable:
                reason = "supplement-unavailable"
            else:
                try:
                    _, heading = content(original, lang, year=year, header_only=True)
                    if not re.fullmatch(rf"Volume III,\s*Section {section}\s*:\s*.+", heading, re.I):
                        raise ValueError("Unexpected Public Accounts supplement heading")
                except ValueError:
                    reason = "supplement-identity-invalid"
                else:
                    edition["archived"] = True
                    coverage[lang]["supplementIndexesArchived"] += 1
                    continue
            gaps.append({"language": lang, "section": section, "reason": reason, "url": row["url"]})
    for section, editions in supplements.items():
        for lang in LANG.keys() - editions.keys():
            gaps.append({"language": lang, "section": section, "reason": "supplement-not-listed"})
    for record in records:
        editions = record["editions"]
        if all(editions.get(lang, {}).get("htmlArchived") for lang in LANG):
            section_ids = [{section["id"] for section in editions[lang]["sections"]} for lang in LANG]
            if section_ids[0] != section_ids[1]:
                gaps.append({"volume": record["volume"], "reason": "bilingual-volume-section-catalogues-disagree"})

    history, archive_urls = [], {}
    try:
        raw = acquire(CATALOGUE)
    except SourceUnavailable:
        gaps.append({"reason": "historical-catalogue-unavailable", "url": CATALOGUE})
    else:
        try:
            history, archive_urls = historical_catalogue(raw)
        except (KeyError, TypeError, ValueError):
            gaps.append({"reason": "historical-catalogue-invalid", "url": CATALOGUE})
        else:
            for edition in history:
                for lang in LANG.keys() - edition["editions"].keys():
                    gaps.append({"language": lang, "year": edition["year"], "reason": "historical-edition-not-listed"})

    return {"schemaVersion": 1, "collection": COLLECTION, "scope": SCOPE,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "release": {"year": year, "fiscalYearEnded": fiscal_year_end, "tabledOn": indexes["en"]["tabledOn"],
                        "urls": {lang: landing_url(lang, year) for lang in LANG}}, "records": records,
            "supplements": [{"volume": 3, "section": section, "editions": editions} for section, editions in sorted(supplements.items())],
            "history": history, "historicalArchiveUrls": archive_urls,
            "coverage": {**coverage, "historicalYearsListed": len(history), "gaps": gaps,
                         **({"transportErrors": transport_errors} if transport_errors else {})}}


def verify_archive(path):
    if not path.is_file() or path.is_symlink() or not 0 < path.stat().st_size <= MAX_MANIFEST_BYTES:
        raise ValueError("Invalid Public Accounts manifest")
    raw = path.read_bytes()
    packet = json.loads(raw)
    root = path.parent / "sources"
    inventory = root / "inventories" / COLLECTION / f"{sha256(raw).hexdigest()}.json"
    if inventory.read_bytes() != raw or datetime.fromisoformat(packet["observedAt"]).utcoffset() is None:
        raise ValueError("Public Accounts manifest differs from its archived publication")
    sources = {row["url"]: row for row in packet["sources"]}
    if len(sources) != len(packet["sources"]):
        raise ValueError("Duplicate Public Accounts archive source URL")
    transport_errors = packet["coverage"].get("transportErrors", {})

    def replay(url):
        _, limit = source_type(url)
        row = sources.pop(url, None)
        if row is None:
            raise SourceUnavailable(transport_errors.get(url, ""))
        digest, size = row["sha256"], row["bytes"]
        if not re.fullmatch(r"[a-f0-9]{64}", digest) or type(size) is not int or not 0 < size <= limit:
            raise ValueError(f"Invalid Public Accounts archive source reference: {url}")
        blob = root / "objects" / digest[:2] / digest
        if blob.is_symlink() or not blob.is_file() or blob.stat().st_size != size:
            raise ValueError(f"Missing or invalid Public Accounts archive source: {url}")
        body = blob.read_bytes()
        if sha256(body).hexdigest() != digest:
            raise ValueError(f"Public Accounts archived source hash differs: {url}")
        return body

    verified = collect(None, replay)
    verified["observedAt"] = packet["observedAt"]
    if sources or verified != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("Public Accounts manifest does not reproduce from archived originals")
    return packet


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--output", type=Path, help="Acquire the latest official bilingual Public Accounts release")
    modes.add_argument("--verify-archive", type=Path, help="Replay a local archive from the publisher originals")
    args = parser.parse_args()
    path = args.output or args.verify_archive
    try:
        packet = archive_inventory(path, None, collect, fetch) if args.output else verify_archive(path)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        parser.error(str(exc))
    print(json.dumps({"collection": COLLECTION, "scope": packet["scope"], "release": packet["release"],
                      "coverage": packet["coverage"], "manifestSha256": sha256(path.read_bytes()).hexdigest(),
                      "sources": len(packet["sources"])}, ensure_ascii=False))


if __name__ == "__main__":
    main()
