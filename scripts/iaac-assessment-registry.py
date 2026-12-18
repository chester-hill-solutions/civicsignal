#!/usr/bin/env python3
"""Archive a bounded English cohort from the Canadian Impact Assessment Registry."""

import argparse
from datetime import date, datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.parse import parse_qs, urljoin, urlsplit

from lib.html_tree import cls, tree
from lib.parliament_intake import archive_inventory


COLLECTION = "iaac-assessment-registry"
HOST = "iaac-aeic.gc.ca"
FRENCH_HOST = "aeic-iaac.gc.ca"
BASE = f"https://{HOST}/050/evaluations"
EN_INDEX = BASE + "/exploration?culture=en-CA"
FR_INDEX = f"https://{FRENCH_HOST}/050/evaluations/exploration?culture=fr-CA"
MAX_INDEX_BYTES = 2 * 1024**2
MAX_DETAIL_BYTES = 2 * 1024**2
MAX_RUN_BYTES = 20 * 1024**2
PAGE_SIZE = 50
DETAIL_LIMIT = 8
PROJECT_PATH = re.compile(r"^/050/evaluations/proj/(?P<id>[0-9]+)$")
DOCUMENT_PATH = re.compile(r"^/050/evaluations/document/(?P<id>[0-9]+)$")


def source_policy(url):
    parts = urlsplit(url)
    culture = parse_qs(parts.query).get("culture", [None])[0]
    if (parts.scheme == "https" and parts.netloc in {HOST, FRENCH_HOST}
            and parts.path == "/050/evaluations/exploration" and culture in {"en-CA", "fr-CA"}
            and parts.query == f"culture={culture}"):
        return MAX_INDEX_BYTES
    match = PROJECT_PATH.fullmatch(parts.path)
    if (parts.scheme == "https" and parts.netloc in {HOST, FRENCH_HOST} and match
            and culture in {"en-CA", "fr-CA"} and parts.query == f"culture={culture}"):
        return MAX_DETAIL_BYTES
    raise ValueError(f"Unrecognized IAAC registry source URL: {url}")


def make_fetcher(cookie_jar_path):
    # Curl updates this response-issued first-party language/session jar for this run only.
    cookie_jar_path = Path(cookie_jar_path)
    cookie_jar_path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    cookie_jar_path.touch(mode=0o600, exist_ok=True)
    os.chmod(cookie_jar_path, 0o600)

    def fetch(url):
        limit = source_policy(url)
        original_url = url
        original = urlsplit(url)
        culture = parse_qs(original.query).get("culture", [None])[0]
        for redirects in range(4):
            with tempfile.TemporaryDirectory(prefix="iaac-response-") as response_dir:
                body_path = Path(response_dir) / "response.bin"
                command = ["curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https",
                           "--connect-timeout", "8", "--max-time", "30", "--max-filesize", str(limit),
                           "--cookie", str(cookie_jar_path), "--cookie-jar", str(cookie_jar_path),
                           "--output", str(body_path), "--write-out",
                           "%{http_code}|%{content_type}|%{redirect_url}|%{size_download}", url]
                try:
                    response = subprocess.run(command, capture_output=True, timeout=35)
                except (OSError, subprocess.TimeoutExpired) as error:
                    raise OSError(f"Could not acquire IAAC source {original_url}: {error}") from error
                if response.returncode:
                    detail = response.stderr.decode("utf-8", errors="replace")[-1000:].strip()
                    raise OSError(f"Could not acquire IAAC source {original_url}: {detail or response.returncode}")
                fields = response.stdout.decode("utf-8", errors="replace").strip().split("|")
                if len(fields) != 4:
                    raise OSError(f"IAAC transport returned invalid status metadata for {original_url}")
                status, media, redirect_url, size_text = fields
                if status in {"301", "302", "303", "307", "308"}:
                    if redirects >= 3:
                        raise OSError(f"IAAC source exceeded three redirects: {original_url}")
                    try:
                        source_policy(redirect_url)
                    except ValueError as error:
                        raise OSError(f"IAAC source redirected outside its approved route: {original_url}") from error
                    target = urlsplit(redirect_url)
                    if (target.scheme != "https" or target.path != original.path
                            or parse_qs(target.query).get("culture", [None])[0] != culture):
                        raise OSError(f"IAAC source redirected to an unexpected host, path, or language: {original_url}")
                    url = redirect_url
                    continue
                if status != "200" or media.partition(";")[0].strip().lower() != "text/html" or redirect_url:
                    raise OSError(f"Unexpected IAAC HTTP status or media type for {original_url}: {status} {media}")
                try:
                    reported_size = int(size_text)
                    body = body_path.read_bytes()
                except (ValueError, OSError) as error:
                    raise OSError(f"Could not read bounded IAAC response for {original_url}") from error
                if not 0 < reported_size == len(body) <= limit:
                    raise ValueError(f"IAAC source is empty or exceeds its {limit}-byte bound: {original_url}")
                return body
        raise OSError(f"IAAC source exceeded redirect limit: {original.geturl()}")

    return fetch


def normalized(value):
    return " ".join((value or "").split())


def title_matches(index_title, detail_title):
    # Some index editions are legacy-encoded: non-ASCII characters arrive as literal '?'. Accept
    # an exact match, or the detail title rendered the same way (one '?' per character, never
    # dropping any). The French index carries real UTF-8 and must still match exactly.
    index, detail = normalized(index_title), normalized(detail_title)
    return index == detail or index == "".join("?" if ord(char) > 127 else char for char in detail)


def exact_page_url(value, kind):
    parts = urlsplit(value)
    pattern = PROJECT_PATH if kind == "project" else DOCUMENT_PATH
    if parts.scheme != "https" or parts.netloc != HOST or parts.query or parts.fragment or not pattern.fullmatch(parts.path):
        raise ValueError(f"Unrecognized IAAC {kind} link: {value}")
    return value


def index_entries(raw, language):
    if not 0 < len(raw) <= MAX_INDEX_BYTES:
        raise ValueError("IAAC English index is empty or oversized")
    root = tree(raw.decode("utf-8-sig"))
    html = root.find(lambda node: node.tag == "html")
    found_node = root.find(lambda node: node.attrs.get("id") == "projects-found")
    if not html or html.attrs.get("lang", "").split("-", 1)[0] != language or not found_node:
        raise ValueError(f"IAAC {language} index identity or result count is missing")
    try:
        total_results = int(found_node.text())
    except ValueError as error:
        raise ValueError("IAAC index result count is not numeric") from error
    label_names = ({"Assessment Type": "assessmentType", "Status": "status",
                    "Reference Number": "reference", "Last Modified": "modified"} if language == "en" else
                   {"Type d'évaluation": "assessmentType", "Statut": "status",
                    "Numéro de référence": "reference", "Dernière modification": "modified"})
    rows, ids = [], set()
    for article in root.findall(lambda node: node.tag == "article"):
        anchor = article.find(lambda node: node.tag == "a" and cls(node, "resultJobItem"))
        if not anchor:
            continue
        url = exact_page_url(anchor.attrs.get("href", ""), "project")
        reference = PROJECT_PATH.fullmatch(urlsplit(url).path)["id"]
        title_node = anchor.find(lambda node: node.tag == "span" and cls(node, "noctitle"))
        title = normalized(title_node.text() if title_node else "")
        labels = {}
        for item in anchor.findall(lambda node: node.tag == "li"):
            text = normalized(item.text())
            label, sep, value = text.partition(":")
            label = label.strip()
            if sep and label in label_names:
                labels[label_names[label]] = value.strip()
        if reference in ids or not title or labels.get("reference") != reference:
            raise ValueError(f"Duplicate or incomplete IAAC index project identity: {reference}")
        try:
            modified = date.fromisoformat(labels["modified"]).isoformat()
        except (KeyError, ValueError) as error:
            raise ValueError(f"IAAC project {reference} has no valid index modification date") from error
        if not labels.get("status") or not labels.get("assessmentType"):
            raise ValueError(f"IAAC project {reference} is missing index status or assessment type")
        ids.add(reference)
        description = anchor.find(lambda node: node.tag == "li" and cls(node, "business"))
        rows.append({"projectId": reference, "title": title, "projectUrl": url,
                     "assessmentType": labels["assessmentType"], "status": labels["status"],
                     "indexModifiedDate": modified,
                     "summary": normalized(description.text() if description else ""),
                     "sourceLanguage": language})
    if len(rows) != PAGE_SIZE or total_results < PAGE_SIZE:
        raise ValueError(f"Expected exactly {PAGE_SIZE} entries on IAAC index page 1; found {len(rows)}")
    return rows, total_results


def select_cohort(rows):
    # Deterministic scope: the eight newest index-modified dates from the first page,
    # with descending numeric reference as the explicit tie-break.
    return sorted(rows, key=lambda row: (-date.fromisoformat(row["indexModifiedDate"]).toordinal(),
                                         -int(row["projectId"])))[:DETAIL_LIMIT]


def detail_record(raw, entry, language, source_url):
    if not 0 < len(raw) <= MAX_DETAIL_BYTES:
        raise ValueError(f"IAAC detail page is empty or oversized: {entry['projectId']}")
    root = tree(raw.decode("utf-8-sig"))
    html = root.find(lambda node: node.tag == "html")
    if not html or html.attrs.get("lang", "").split("-", 1)[0] != language:
        raise ValueError(f"IAAC detail page is not {language}: {entry['projectId']}")
    metadata = {node.attrs.get("name"): node.attrs.get("content", "")
                for node in root.findall(lambda node: node.tag == "meta" and node.attrs.get("name"))}
    canonical = root.find(lambda node: node.tag == "link" and node.attrs.get("rel") == "canonical")
    page_url = f"{BASE}/proj/{entry['projectId']}"
    heading = root.find(lambda node: node.tag == "h1" and node.attrs.get("id") == "page-title-header-one")
    if (metadata.get("Project ID") != entry["projectId"]
            or not title_matches(entry["title"], metadata.get("Project Name"))
            or not canonical or canonical.attrs.get("href") != page_url
            or not title_matches(entry["title"], heading.text() if heading else "")):
        raise ValueError(f"IAAC detail page conflicts with index identity: {entry['projectId']}")
    if metadata.get("Modified Date"):
        date.fromisoformat(metadata["Modified Date"])
    if metadata.get("Assessment Start Date"):
        # Publisher value is deliberately preserved as text; validate its documented date/time form.
        date_formats = ("%Y-%m-%d %I:%M:%S %p", "%Y-%m-%d %H:%M:%S")
        if not any(_valid_date_format(metadata["Assessment Start Date"], fmt) for fmt in date_formats):
            raise ValueError(f"Invalid IAAC assessment start date: {entry['projectId']}")
    status = normalized(metadata.get("Status"))
    if not status or status != entry["status"]:
        raise ValueError(f"IAAC detail status conflicts with index for project {entry['projectId']}")
    latest = root.find(lambda node: node.attrs.get("id") == "latestUpdates")
    documents, participation, decisions, funding = [], [], [], []
    table = root.find(lambda node: node.tag == "table" and node.attrs.get("id") == "keyDocumentsTable")
    if table:
        for row in table.findall(lambda node: node.tag == "tr"):
            cells = [child for child in row.children if child.tag == "td"]
            if len(cells) < 4:
                continue
            anchor = cells[1].find(lambda node: node.tag == "a" and node.attrs.get("href"))
            if not anchor:
                continue
            target = exact_page_url(urljoin(page_url, anchor.attrs["href"]), "document")
            doc = {"documentNumber": normalized(cells[0].text()), "title": normalized(anchor.text()),
                   "publisherUrl": target, "fileLabel": normalized(cells[2].text()),
                   "publishedDate": normalized(cells[3].text())}
            documents.append(doc)
            title = doc["title"].casefold()
            if re.search(r"public comment|comment period|comments invited|participation|public hearing|"
                         r"commentaires?|p[eé]riode d['’]observation|p[eé]riode de r[eé]troaction du public|"
                         r"consultation publique|public.{0,45}(?:invit[eé]|commentaires?)", title):
                participation.append(doc)
            if re.search(r"decision|determination|d[eé]cision|d[eé]terminer", title):
                decisions.append(doc)
            if re.search(r"participant funding|funding program|financement des participants|programme de financement", title):
                funding.append(doc)
    funding_links = []
    for anchor in root.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
        text = normalized(anchor.text())
        if re.search(r"participant funding|funding program|financement des participants|programme de financement", text, re.I):
            funding_links.append({"title": text, "publisherUrl": urljoin(page_url, anchor.attrs["href"])})
    return {"projectId": entry["projectId"], "sourceLanguage": language,
            "sourceUrl": source_url, "projectUrl": page_url, "projectName": metadata["Project Name"],
            "assessmentType": metadata.get("Assessment Type"), "assessmentStartDate": metadata.get("Assessment Start Date"),
            "modifiedDate": metadata.get("Modified Date"), "status": status,
            "projectType": metadata.get("Project Type"), "latestUpdateText": normalized(latest.text() if latest else ""),
            "documents": documents, "participationReferences": participation,
            "decisionReferences": decisions, "participantFundingReferences": funding + funding_links,
            "evidence": {"status": "detail-verified", "detailSha256": sha256(raw).hexdigest(), "detailBytes": len(raw)}}


def _valid_date_format(value, fmt):
    try:
        datetime.strptime(value, fmt)
        return True
    except ValueError:
        return False


def collect(_unused, fetch):
    total_bytes = 0

    def bounded(url):
        nonlocal total_bytes
        limit = source_policy(url)
        body = fetch(url)
        if not 0 < len(body) <= limit:
            raise ValueError(f"IAAC source exceeds its byte bound: {url}")
        total_bytes += len(body)
        if total_bytes > MAX_RUN_BYTES:
            raise ValueError("IAAC assessment archive exceeded the run byte budget")
        return body

    en_index_raw, fr_index_raw = bounded(EN_INDEX), bounded(FR_INDEX)
    en_rows, en_total = index_entries(en_index_raw, "en")
    fr_rows, fr_total = index_entries(fr_index_raw, "fr")
    fr_by_id = {row["projectId"]: row for row in fr_rows}
    en_by_id = {row["projectId"]: row for row in en_rows}
    selected = select_cohort([row for row in en_rows if row["projectId"] in fr_by_id])
    if len(selected) != DETAIL_LIMIT:
        raise ValueError(f"Fewer than {DETAIL_LIMIT} recent IAAC projects are listed in both language editions")
    paired = []
    for entry in selected:
        en_source = f"{BASE}/proj/{entry['projectId']}?culture=en-CA"
        en_detail = detail_record(bounded(en_source), entry, "en", en_source)
        edition_data = {"en": en_detail}
        french_entry = fr_by_id.get(entry["projectId"])
        if french_entry:
            fr_source = f"https://{FRENCH_HOST}/050/evaluations/proj/{entry['projectId']}?culture=fr-CA"
            edition_data["fr"] = detail_record(bounded(fr_source), french_entry, "fr", fr_source)
        paired.append({"projectId": entry["projectId"], "indexEntries": {"en": entry, "fr": french_entry},
                       "editions": edition_data})
    gaps = []
    for record in paired:
        for language, detail in record["editions"].items():
            if not detail["participationReferences"]:
                gaps.append({"projectId": detail["projectId"], "language": language,
                             "evidenceType": "participation-window", "status": "not-listed-on-detail-page"})
            if not detail["decisionReferences"]:
                gaps.append({"projectId": detail["projectId"], "language": language,
                             "evidenceType": "published-decision", "status": "not-listed-on-detail-page"})
            if not detail["participantFundingReferences"]:
                gaps.append({"projectId": detail["projectId"], "language": language,
                             "evidenceType": "participant-funding", "status": "not-listed-on-detail-page"})
    en_ids, fr_ids = set(en_by_id), set(fr_by_id)
    alignment_gaps = [{"projectId": project_id, "language": "fr", "status": "not-on-french-index-page-1"}
                      for project_id in sorted(en_ids - fr_ids, key=int)]
    alignment_gaps.extend({"projectId": project_id, "language": "en", "status": "not-on-english-index-page-1"}
                          for project_id in sorted(fr_ids - en_ids, key=int))
    participation_count = sum(len(edition["participationReferences"])
                              for record in paired for edition in record["editions"].values())
    decision_count = sum(len(edition["decisionReferences"])
                         for record in paired for edition in record["editions"].values())
    funding_count = sum(len(edition["participantFundingReferences"])
                        for record in paired for edition in record["editions"].values())
    return {"schemaVersion": 1, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "coverage": {"complete": len(en_rows) == PAGE_SIZE and len(fr_rows) == PAGE_SIZE
                                         and len(paired) == DETAIL_LIMIT
                                         and all("fr" in row["editions"] for row in paired),
                         "declaredScope": "English and French IAAC exploration index page 1 (50 entries per edition), with paired detail verification of the 8 newest English index-modified projects present on both pages",
                         "sourceLanguages": ["en", "fr"], "indexPage": 1, "indexPageSize": PAGE_SIZE,
                         "languagePairingPolicy": "Keep language editions separate; pair by project ID when present in both index pages; do not substitute one language's field values for the other.",
                         "indexEntries": {"en": len(en_rows), "fr": len(fr_rows)},
                         "publisherTotalResults": {"en": en_total, "fr": fr_total},
                         "detailLimit": DETAIL_LIMIT, "detailPagesVerified": sum(len(row["editions"]) for row in paired),
                         "detailProjectsVerified": len(paired),
                         "selectedProjectIds": [row["projectId"] for row in selected],
                         "detailPagesVerifiedByLanguage": {language: sum(language in row["editions"] for row in paired)
                                                            for language in ("en", "fr")},
                         "indexIdsMatched": len(en_ids & fr_ids), "indexAlignmentGaps": alignment_gaps,
                         "participationReferences": participation_count,
                         "decisionReferences": decision_count,
                         "participantFundingReferences": funding_count,
                         "evidenceGaps": gaps, "pendingPublisherGaps": [],
                         "sourceBytes": total_bytes},
            "indexes": {"en": {"url": EN_INDEX, "sha256": sha256(en_index_raw).hexdigest(),
                                 "bytes": len(en_index_raw), "publisherTotalResults": en_total, "records": en_rows},
                        "fr": {"url": FR_INDEX, "sha256": sha256(fr_index_raw).hexdigest(),
                               "bytes": len(fr_index_raw), "publisherTotalResults": fr_total, "records": fr_rows}},
            "records": paired}


def verify_archive(output):
    raw = output.read_bytes()
    digest = sha256(raw).hexdigest()
    packet = json.loads(raw)
    root = output.parent / "sources"
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw:
        raise ValueError("IAAC manifest differs from its retained inventory")
    observed = datetime.fromisoformat(packet["observedAt"].replace("Z", "+00:00"))
    if observed.utcoffset() is None:
        raise ValueError("IAAC observedAt must include a timezone")
    receipts = {row["url"]: row for row in packet["sources"]}
    if len(receipts) != len(packet["sources"]):
        raise ValueError("Duplicate IAAC source URL")

    def replay(url):
        receipt = receipts.pop(url, None)
        limit = source_policy(url)
        if not receipt or not re.fullmatch(r"[a-f0-9]{64}", receipt["sha256"]):
            raise ValueError(f"Missing IAAC source receipt: {url}")
        key, size = receipt["sha256"], receipt["bytes"]
        path = root / "objects" / key[:2] / key
        if type(size) is not int or not 0 < size <= limit or path.stat().st_size != size:
            raise ValueError(f"Invalid retained IAAC source size: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != key:
            raise ValueError(f"Invalid retained IAAC source hash: {url}")
        return body

    expected = collect(None, replay)
    expected["observedAt"] = packet["observedAt"]
    if receipts or expected != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("IAAC manifest differs from replayed publisher evidence")
    return {"collection": COLLECTION, "manifestSha256": digest, "observedAt": packet["observedAt"],
            "coverage": packet["coverage"], "sourcesVerified": len(packet["sources"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    operation = parser.add_mutually_exclusive_group(required=True)
    operation.add_argument("--output", type=Path)
    operation.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    try:
        if args.verify_archive:
            print(json.dumps(verify_archive(args.verify_archive)))
        else:
            with tempfile.TemporaryDirectory(prefix="iaac-language-jar-") as session_dir:
                packet = archive_inventory(args.output, None, collect,
                                           make_fetcher(Path(session_dir) / "cookies.txt"))
            print(json.dumps(packet["coverage"], ensure_ascii=False))
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
