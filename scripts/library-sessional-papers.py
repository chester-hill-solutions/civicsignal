#!/usr/bin/env python3
"""Resolve the IRCC sessional-paper series through the Library of Parliament."""

import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import subprocess
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_archive import DELIVERY, DISCOVERY
from lib.wq_catalog import UA

COLLECTION = "library-sessional-papers"
LANGUAGES = ("en", "fr")
SESSION = "45-1"
HOUSE = "https://www.ourcommons.ca"
SENATE = "https://sencanada.ca"
CATALOGUE_IDS = {"en": "99685337802616", "fr": "99685337602616"}
SERIES = "8560-451-1411"
REPORTS = {
    SERIES + "-01": ("123", "2026-05-27", "May 27, 2026", "mai 2026"),
    SERIES + "-02": ("140", "2026-09-21", "August 28, 2026", "28 août 2026"),
    SERIES + "-03": ("145", "2026-10-05", "September 28th, 2026", "28 septembre 2026"),
    SERIES + "-04": ("172", "2026-11-25", "February 25, 2027", "25 février 2027"),
}
SENATE_TABLINGS = {"1/45-1092": ("76", "2026-05-28"), "1/45-1272": ("87", "2026-09-28"),
                   "1/45-1303": ("90", "2026-10-06"), "1/45-1685": ("107", "2026-11-26")}
ROOT = Path(__file__).resolve().parent
HOUSE_PARSER = runpy.run_path(str(ROOT / "parliament-house-journals.py"))
SENATE_PARSER = runpy.run_path(str(ROOT / "parliament-senate-journals.py"))
PAPERS = runpy.run_path(str(ROOT / "parliament-sessional-papers.py"))


def catalogue_url(lang):
    return DISCOVERY + "/primaws/rest/pub/pnxs?" + urlencode({
        "vid": "01CALP_INST:01CALP", "inst": "01CALP_INST", "scope": "SESSIONPAP", "tab": "SESSIONAL",
        "q": f"any,exact,{SERIES}-04", "lang": lang, "offset": 0, "limit": 25,
    })


def house_url(lang, sitting):
    return HOUSE + HOUSE_PARSER["JOURNAL_PATHS"][lang].format(session=SESSION, sitting=sitting)


def senate_url(lang, issue, date):
    suffix = "e" if lang == "en" else "f"
    return f"{SENATE}/{lang}/content/sen/chamber/451/journals/{int(issue):03d}jr_{date}-{suffix}"


def source_urls():
    urls = {catalogue_url(lang) for lang in LANGUAGES}
    for lang in LANGUAGES:
        urls.add(f"{DELIVERY}/{CATALOGUE_IDS[lang]}.json")
        urls.update(house_url(lang, sitting) for sitting, _date, _english, _french in REPORTS.values())
        urls.update(senate_url(lang, issue, date) for issue, date in SENATE_TABLINGS.values())
    return urls


KNOWN_URLS = source_urls()


def byte_limit(url):
    if url in KNOWN_URLS or re.fullmatch(re.escape(DELIVERY) + r"/[0-9]+/[0-9]+", url):
        return 5_000_000
    raise ValueError(f"Unregistered sessional-paper source {url}")


def allowed_delivery(url):
    target = urlsplit(url)
    manifest = re.fullmatch(r"/view/delivery/01CALP_INST/[0-9]+\.json", target.path)
    blob = re.fullmatch(r"/01CALP_INST/storage/alma/(?:[0-9A-F]{2}/){16}8560-451-1411-0[1-4]-b\.pdf", target.path)
    return target.scheme == "https" and (
        (target.netloc == "na01.alma.exlibrisgroup.com" and manifest)
        or (target.netloc == "na-st01.ext.exlibrisgroup.com" and blob)
    )


def fetch_library(url, limit):
    delivery = url.startswith(DELIVERY + "/")
    redirects = ["--location", "--max-redirs", "4"] if delivery else []
    request = subprocess.run(
        ["curl", "--silent", "--show-error", "--max-time", "45", "--max-filesize", str(limit),
         "--proto", "=https", "--proto-redir", "=https", *redirects, "--write-out", "\n%{http_code} %{url_effective}",
         url], capture_output=True, timeout=50,
    )
    body, separator, summary = request.stdout.rpartition(b"\n")
    status, _, destination = summary.decode(errors="replace").partition(" ")
    if request.returncode or not separator or status != "200":
        raise ValueError(f"Library source failed with HTTP {status} for {url}")
    if delivery and not allowed_delivery(destination):
        raise ValueError(f"Unexpected Library delivery destination for {url}")
    return body


def public_manifest(raw):
    document = json.loads(raw)
    fields = ("pid", "label", "fileSize", "format", "accessRightsOk", "deniedMessage")
    return json.dumps({
        "mms_id": document["mms_id"], "id": document["id"], "label": document["label"],
        "files": [{key: item.get(key) for key in fields} for item in document["files"]],
    }, ensure_ascii=False).encode()


def fetch(url, bundle):
    limit = byte_limit(url)
    if bundle:
        raw = (bundle / sha256(url.encode()).hexdigest()).read_bytes()
    elif url.startswith((DISCOVERY + "/", DELIVERY + "/")):
        raw = fetch_library(url, limit)
    else:
        request = Request(url, headers={"User-Agent": UA, "Accept-Encoding": "identity"})
        with urlopen(request, timeout=60) as response:
            raw = response.read(limit + 1)
            length = response.headers.get("Content-Length")
            if response.status != 200 or (length and int(length) != len(raw)):
                raise ValueError(f"Incomplete source response from {url}")
    if not 0 < len(raw) <= limit:
        raise ValueError(f"Incomplete source response from {url}")
    return public_manifest(raw) if url.startswith(DELIVERY + "/") and url.endswith(".json") else raw


def tabling(chamber, lang, number, url, raw, journal):
    source = {"sha256": sha256(raw).hexdigest()}
    pattern = PAPERS["paper_patterns"](chamber, SESSION, lang)
    rows = [row for identity, row in PAPERS["observations_for"](journal, source, pattern)
            if identity == number and row is not None]
    if len(rows) != 1 or "87.3031" not in rows[0]["description"]:
        raise ValueError(f"Missing or ambiguous IRCC tabling {number} in {url}")
    return rows[0]


def tablings(get, lang):
    house, senate = {}, {}
    for number, (sitting, date, _english, _french) in REPORTS.items():
        url = house_url(lang, sitting)
        raw = get(url)
        details = HOUSE_PARSER["parse_journal"](raw, lang, sitting, SESSION, date)
        house[number] = {"sitting": sitting, "date": date, **tabling(
            "house", lang, number, url, raw, {"url": url, "details": details})}
    for number, (issue, date) in SENATE_TABLINGS.items():
        url = senate_url(lang, issue, date)
        raw = get(url)
        journal = SENATE_PARSER["parse_issue"](raw, {"language": lang, "key": issue, "date": date, "url": url})
        senate[number] = {"sitting": issue, "date": date, **tabling("senate", lang, number, url, raw, journal)}
    return house, senate


def library_files(get, lang):
    search = json.loads(get(catalogue_url(lang)))
    if search["info"]["total"] != len(search["docs"]):
        raise ValueError("Incomplete catalogue result")
    mms = CATALOGUE_IDS[lang]
    matches = [doc["pnx"]["display"] for doc in search["docs"] if doc["pnx"]["display"].get("mms") == [mms]]
    if len(matches) != 1 or matches[0].get("language") != ["eng;fre"] or matches[0].get("type") != ["SESSPAP"]:
        raise ValueError(f"Missing matching bilingual Library of Parliament record for {lang}")
    title, = matches[0]["title"]
    document_url = f"{DELIVERY}/{mms}.json"
    manifest = json.loads(get(document_url))
    representation = manifest["id"]
    if manifest["mms_id"] != mms or manifest["label"] != title or not representation.isdecimal():
        raise ValueError(f"Unexpected Library of Parliament representation for {lang}")
    files = {}
    for item in manifest["files"]:
        paper = item["label"]
        if (paper not in REPORTS or paper in files or item["format"] != "application/pdf" or not item["pid"].isdecimal()
                or item["accessRightsOk"] is not True or item["deniedMessage"]):
            raise ValueError(f"Invalid or unavailable Library of Parliament file {paper}")
        url = f"{DELIVERY}/{representation}/{item['pid']}"
        body = get(url)
        if len(body) != int(item["fileSize"]) or not body.startswith(b"%PDF-") or not body.rstrip().endswith(b"%%EOF"):
            raise ValueError(f"Incomplete or invalid Library of Parliament PDF for {paper}")
        files[paper] = {"fileId": item["pid"], "url": url, "sha256": sha256(body).hexdigest(), "bytes": len(body)}
        if lang == "en":
            text = subprocess.run(["pdftotext", "-enc", "UTF-8", "-", "-"], input=body,
                                  capture_output=True, check=True, timeout=30).stdout.decode()
            compact = " ".join(text.casefold().split())
            _sitting, _date, english, french = REPORTS[paper]
            french_title = ("rapport au parlement", "rapport à l’intention du parlement")
            if (not any(title in compact for title in french_title)
                    or not all(marker.casefold() in compact for marker in
                               ("Report to Parliament", "87.3031", english, french))):
                raise ValueError(f"PDF dates or language sections differ from paper {paper}")
            files[paper]["pages"] = text.count("\f")
    if files.keys() != REPORTS.keys():
        raise ValueError("The Library of Parliament representation omits a known sessional paper")
    return {"recordId": mms, "title": title, "catalogueUrl": catalogue_url(lang),
            "manifestUrl": document_url, "representationId": representation, "files": files}


def collect(_scope, get):
    journals = {lang: tablings(get, lang) for lang in LANGUAGES}
    library = {lang: library_files(get, lang) for lang in LANGUAGES}
    papers = {}
    for key in REPORTS:
        en, fr = (library[lang]["files"][key] for lang in LANGUAGES)
        if en["sha256"] != fr["sha256"]:
            raise ValueError(f"Catalogue editions point to different bilingual PDFs for {key}")
        papers[key] = {"houseTablings": {lang: journals[lang][0][key] for lang in LANGUAGES},
                       "originalByCatalogueLanguage": {"en": en, "fr": fr}, "documentLanguages": list(LANGUAGES)}
    return {"collection": COLLECTION, "schemaVersion": 1, "observedAt": datetime.now(timezone.utc).isoformat(),
            "session": SESSION, "series": SERIES, "papers": papers,
            "libraryRecords": {lang: {k: v for k, v in row.items() if k != "files"} for lang, row in library.items()},
            "relatedSenateTablings": {lang: journals[lang][1] for lang in LANGUAGES},
            "coverage": {"complete": True, "scope": "Four identified 45-1 IRCC House sessional papers and related Senate citations",
                         "publicOriginals": len(papers), "originalsByDocumentLanguage": dict.fromkeys(LANGUAGES, len(papers)),
                         "houseTablingsByLanguage": dict.fromkeys(LANGUAGES, len(papers)),
                         "senateTablingsByLanguage": dict.fromkeys(LANGUAGES, len(SENATE_TABLINGS)),
                         "senateOriginalIdentityVerified": False}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--output", type=Path)
    modes.add_argument("--verify-archive", type=Path)
    parser.add_argument("--source-bundle", type=Path)
    args = parser.parse_args()
    if args.verify_archive and args.source_bundle:
        parser.error("--source-bundle requires --output")
    if args.verify_archive:
        result = replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit)
    else:
        result = archive_inventory(args.output, SESSION, collect, lambda url: fetch(url, args.source_bundle),
                                   retain_complete=True)["coverage"]
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
