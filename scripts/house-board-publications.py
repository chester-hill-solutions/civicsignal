#!/usr/bin/env python3
"""Archive both official Board of Internal Economy indexes and published policy PDFs."""

import argparse
from collections import Counter
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re
import socket
import subprocess
import urllib.error
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import cls, tree
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.wq_catalog import UA

COLLECTION = "house-board-publications"
HOSTS = {"en": "https://www.ourcommons.ca", "fr": "https://www.noscommunes.ca"}
INDEX = {"en": HOSTS["en"] + "/boie/en/meetings", "fr": HOSTS["fr"] + "/boie/fr/reunions"}
POLICY = {"en": HOSTS["en"] + "/boie/en/by-laws-and-policies",
          "fr": HOSTS["fr"] + "/boie/fr/reglements-et-politiques"}
MONTHS = {"en": "january february march april may june july august september october november december".split(),
          "fr": "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split()}
KINDS = {"agenda": "agenda", "ordre-du-jour": "agenda", "transcript": "transcript", "transcription": "transcript",
         "minutes": "minutes", "proces-verbal": "minutes"}
POLICY_NAMES = {
    "/content/mas/mas": "allowancesManual",
    "/content/boie/pdf/policy_preventing_harassment": "harassmentPreventionPolicy",
    "/content/boie/pdf/2023-2024-harassmentpreventionreport": "harassmentPreventionAnnualReport2023-24",
    "/content/boie/pdf/legalfeespolicy": "legalFeesPolicy",
}
BYLAW_IDS = {"10000", "20000", "30000", "40000"}
MEETING_DOCUMENT = re.compile(
    r"/DocumentViewer/(?:en|fr)/\d+/(?:boie|bri)/(?:meeting|reunion)-\d+/"
    r"(?:agenda|ordre-du-jour|transcript|transcription|minutes|proces-verbal)", re.I,
)


class ExactURL(HTTPRedirectHandler):
    def redirect_request(self, *_args):
        return None


def policy_identity(url, lang):
    address = urlsplit(url)
    path = address.path.lower()
    suffix = "-" + lang[0] + ".pdf"
    if (f"{address.scheme}://{address.netloc}" != HOSTS[lang] or address.query or address.fragment
            or not path.endswith(suffix)):
        return None
    return POLICY_NAMES.get(path.removesuffix(suffix))


def byte_limit(url):
    if url in {*INDEX.values(), *POLICY.values()}:
        return 1_500_000
    if any(policy_identity(url, lang) is not None for lang in HOSTS):
        return 20_000_000
    address = urlsplit(url)
    if (f"{address.scheme}://{address.netloc}" in HOSTS.values() and not address.query and not address.fragment
            and MEETING_DOCUMENT.fullmatch(address.path)):
        return 12_000_000
    raise ValueError(f"Unexpected Board of Internal Economy source: {url}")


def fetch(url):
    limit = byte_limit(url)
    opener = build_opener(ExactURL())
    request = Request(url, headers={"User-Agent": UA})
    transient_errors = (TimeoutError, socket.timeout, ConnectionResetError, ConnectionAbortedError)
    for attempt in range(2):
        try:
            with opener.open(request, timeout=45) as response:
                raw = response.read(limit + 1)
                size = response.headers.get("Content-Length")
                if response.status != 200 or not 0 < len(raw) <= limit or (size and int(size) != len(raw)):
                    raise ValueError(f"Invalid or incomplete Board source: {url}")
            return raw
        except transient_errors:
            if attempt:
                raise
        except urllib.error.URLError as error:
            if isinstance(error, urllib.error.HTTPError) or not isinstance(error.reason, transient_errors) or attempt:
                raise


def printed_date(text, lang):
    named = "|".join(MONTHS[lang])
    match = (re.search(rf"({named}) (\d{{1,2}}), (20\d{{2}})", text.casefold()) if lang == "en"
             else re.search(rf"(\d{{1,2}})(?:er)? ({named}) (20\d{{2}})", text.casefold()))
    if not match:
        raise ValueError(f"Board meeting date is absent: {text}")
    mo, day = match.groups()[:2] if lang == "en" else (match[2], match[1])
    return date(int(match[3]), MONTHS[lang].index(mo) + 1, int(day)).isoformat()


def read_index(raw, lang):
    page = tree(raw.decode("utf-8-sig"))
    root = page.find(lambda node: node.attrs.get("id") == "meeting-by-parliament")
    if root is None:
        raise ValueError(f"Board publication index has no Parliament sections: {lang}")
    rows = {}
    for panel in root.findall(lambda node: re.fullmatch(r"meeting-parl\d+", node.attrs.get("id", ""))):
        parliament = panel.attrs["id"].removeprefix("meeting-parl")
        for node in panel.findall(lambda n: cls(n, "accordion-meeting-details")):
            ident = node.parent.attrs.get("id")
            title = node.parent.parent.children[0].text()
            if not ident or not ident.isdigit() or ident in rows:
                raise ValueError(f"Invalid or repeated Board meeting ID: {lang}, {ident}")
            meeting = re.search(r"(?:Meeting|Réunion) (\d+)", title)
            links = {}
            for a in node.findall(lambda n: n.tag == "a" and n.attrs.get("href")):
                url = urljoin(HOSTS[lang], a.attrs["href"])
                address = urlsplit(url)
                tail = address.path.rsplit("/", 1)[-1]
                if (address.netloc in {"www.ourcommons.ca", "www.noscommunes.ca"}
                        and address.path.lower().startswith("/documentviewer/") and tail in KINDS):
                    key = KINDS[tail]
                    if key in links:
                        raise ValueError(f"Board meeting has a repeated publication link: {lang}, {ident}")
                    links[key] = url
                if address.netloc == "parlvu.parl.gc.ca":
                    links["parlVu"] = url
            rows[ident] = {"parliament": parliament, "meetingNumber": int(meeting[1]) if meeting else None,
                           "date": printed_date(title, lang), "printedHeading": title, "listedEditions": links}
    if not rows:
        raise ValueError(f"Board meeting index is empty: {lang}")
    return rows


def document_pages(raw, url):
    if not raw.startswith(b"%PDF-") or not raw.rstrip().endswith(b"%%EOF"):
        raise ValueError(f"Board policy URL does not contain a PDF: {url}")
    result = subprocess.run(["pdfinfo", "-"], input=raw, capture_output=True, timeout=25, check=True)
    pages = re.search(rb"^Pages:\s+([1-9][0-9]*)\s*$", result.stdout, re.M)
    if pages is None:
        raise ValueError(f"Board policy PDF has no verified page count: {url}")
    return int(pages[1])


def read_policies(get, lang):
    raw = get(POLICY[lang])
    page = tree(raw.decode("utf-8-sig"))
    main = page.find(lambda node: node.tag == "main")
    if main is None or not main.find(lambda node: node.attrs.get("id") == "bylaws"):
        raise ValueError(f"Board policy index lacks its by-law section: {lang}")
    bylaw = {}
    files = {}
    for a in main.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
        url = urljoin(HOSTS[lang], a.attrs["href"])
        address = urlsplit(url)
        tail = address.path.rsplit("/", 1)[-1]
        if (address.netloc in {"www.ourcommons.ca", "www.noscommunes.ca"} and "/documentviewer/" in address.path.lower()
                and tail in BYLAW_IDS):
            bylaw[tail] = {"title": a.text(), "url": url}
        key = policy_identity(url, lang)
        if key and key not in files:
            files[key] = {"title": a.text(), "url": url, "pages": document_pages(get(url), url)}
    if bylaw.keys() != BYLAW_IDS or files.keys() != set(POLICY_NAMES.values()):
        raise ValueError(f"Board policy index is incomplete: {lang}")
    return {"byLawLinks": bylaw, "policyPdfs": files}


def read_meeting_originals(get, selected, meetings):
    available = {}
    for ident, pair in meetings.items():
        for lang, meeting in pair.items():
            for role, url in meeting["listedEditions"].items():
                if role != "parlVu":
                    available[url] = (ident, lang, role, meeting)
    if not set(selected) <= available.keys():
        raise ValueError("Selected Board originals are absent from the checked meeting indexes")
    originals = {}
    for url in sorted(set(selected)):
        ident, lang, role, meeting = available[url]
        page = tree(get(url).decode("utf-8-sig"))
        title = page.find(lambda node: node.tag == "title")
        if title is None or not re.search(
            rf"\({meeting['parliament']}\)\s*-\s*(?:No\.|Nº|N°|N[oO])\s*{meeting['meetingNumber']}\b",
            title.text(), re.I,
        ):
            raise ValueError(f"Board original does not identify the checked meeting: {url}")
        originals[url] = {"meetingId": ident, "language": lang, "kind": role, "title": title.text()}
    return originals


def collect(selected, get):
    editions = {lang: read_index(get(url), lang) for lang, url in INDEX.items()}
    en, fr = editions["en"], editions["fr"]
    if en.keys() != fr.keys():
        raise ValueError("English and French Board indexes disagree on meeting identities")
    meetings = {}
    link_differences = []
    for key, a in en.items():
        b = fr[key]
        if any(a[field] != b[field] for field in ("parliament", "meetingNumber", "date")):
            raise ValueError(f"English and French Board meeting identities or dates disagree: {key}")
        if a["listedEditions"].keys() != b["listedEditions"].keys():
            link_differences.append(key)
        meetings[key] = {"en": a, "fr": b}
    policies = {lang: read_policies(get, lang) for lang in INDEX}
    originals = read_meeting_originals(get, selected, meetings)
    counts = Counter(a["parliament"] for a in en.values())
    links = {lang: dict(Counter(kind for a in rows.values() for kind in a["listedEditions"] if kind != "parlVu"))
             for lang, rows in editions.items()}
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "publisherIndexes": INDEX, "policyIndexes": POLICY, "meetings": meetings, "policies": policies,
            "linkCoverageDifferences": link_differences, "verifiedMeetingOriginals": originals,
            "coverage": {"complete": True, "scope": "Board meeting indexes and linked policy PDFs",
                         "indexedMeetingsPerLanguage": len(meetings), "meetingCountsByParliament": dict(sorted(counts.items())),
                         "indexedMeetingDocumentLinksByLanguage": links, "policyPdfsPerLanguage": len(POLICY_NAMES),
                         "meetingOriginalsByLanguage": {lang: sum(o["language"] == lang for o in originals.values()) for lang in INDEX},
                         "latestIndexedMeetingDate": max(a["date"] for a in en.values())}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--meeting-original", action="append", default=[])
    args = parser.parse_args()
    if args.output:
        def refresh(_scope, get):
            previous = json.loads(args.output.read_bytes()).get("verifiedMeetingOriginals", {}) if args.output.is_file() else {}
            return collect({*previous, *args.meeting_original}, get)
        result = archive_inventory(args.output, None, refresh, fetch, retain_complete=True)
        print(json.dumps(result["coverage"], ensure_ascii=False))
    else:
        if args.meeting_original:
            parser.error("Replay uses the meeting-original selection in the archive")
        selected = json.loads(args.verify_archive.read_bytes())["verifiedMeetingOriginals"].keys()
        result = replay_inventory(args.verify_archive, COLLECTION, lambda _, get: collect(selected, get), byte_limit)
        print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
