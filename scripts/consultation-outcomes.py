#!/usr/bin/env python3
"""Archive explicit, publisher-listed consultation outcome reports.

This is a narrow replayable intake. It never discovers report links: the only
eligible URL is an edition's explicit reportUrl.url in a pinned catalogue.
"""

from __future__ import annotations

import argparse
import datetime as dt
import gzip
import hashlib
from html.parser import HTMLParser
import importlib.util
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile
import zlib
from urllib.error import HTTPError, URLError
from urllib.parse import urldefrag, urlsplit
from urllib.request import Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
CATALOGUE = ROOT / "data/corpus/consultations/catalogue.sqlite"
STORE = ROOT / "data/corpus/consultations/outcome-index.sqlite"
OBJECTS = ROOT / "data/corpus/consultations/outcome-objects"
MAX_BODY = 12 * 1024 * 1024
MAX_ARCHIVE_BYTES = 48 * 1024 * 1024

_spec = importlib.util.spec_from_file_location("consultation_notices", ROOT / "scripts/consultation-notices.py")
_notices = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_notices)

REPORT_HEADINGS = {
    "en": re.compile(r"(?:^|[:—–|]\s*)what we heard\b"),
    "fr": re.compile(r"(?:^|[:—–|]\s*)(?:rapport(?: sur)?\s+)?(?:«\s*)?ce que nous avons entendu\b"),
}
PARTICIPATION_APPENDIX = {
    "en": "appendix: participating organizations",
    "fr": "annexe: organisations participantes",
}


def utc_now() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


class Headings(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.active = 0
        self.current: list[str] = []
        self.headings: list[str] = []
        self.document_language: str | None = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "html":
            self.document_language = attrs.get("lang")
        if tag in ("h1", "title"):
            self.active += 1
            self.current = []

    def handle_data(self, data):
        if self.active:
            self.current.append(data)

    def handle_endtag(self, tag):
        if self.active and (tag in ("h1", "title")):
            value = " ".join(" ".join(self.current).split()).casefold().rstrip(" .:")
            if value:
                self.headings.append(value)
            self.active = max(0, self.active - 1)


class PublishedEvidence(HTMLParser):
    """Extract only sectioned text that can be cited back to the report."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.capture: tuple[str, dict[str, str], list[str]] | None = None
        self.fragment: str | None = None
        self.section_heading = ""
        self.heading = ""
        self.items: list[dict] = []
        self.counts: dict[tuple[str, str, str], int] = {}

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if self.capture is None and tag in ("h2", "h3", "p", "li"):
            self.capture = (tag, attrs, [])

    def handle_data(self, data):
        if self.capture is not None:
            self.capture[2].append(data)

    def handle_endtag(self, tag):
        if self.capture is None or self.capture[0] != tag:
            return
        captured_tag, attrs, pieces = self.capture
        self.capture = None
        text = " ".join(" ".join(pieces).split())
        if not text:
            return
        if captured_tag == "h2":
            self.fragment = attrs.get("id")
            self.section_heading = text
            self.heading = text
            return
        if captured_tag == "h3":
            self.heading = text
            return
        if self.fragment not in ("toc-2", "toc-3", "toc-4", "toc-5"):
            return
        key = (self.fragment or "", self.heading, captured_tag)
        ordinal = self.counts.get(key, 0) + 1
        self.counts[key] = ordinal
        self.items.append({"fragment": self.fragment, "sourceHeading": self.heading,
                           "sectionHeading": self.section_heading,
                           "selection": f"{'paragraph' if captured_tag == 'p' else 'list item'} {ordinal}", "text": text,
                           "element": captured_tag})


def published_evidence(body: bytes, language: str, citation_url: str) -> dict | None:
    parser = PublishedEvidence()
    parser.feed(body.decode("utf-8", errors="replace"))
    parser.close()
    items = parser.items

    def cited(item: dict) -> dict:
        return {"language": language, "sourceHeading": item["sourceHeading"],
                "selection": item["selection"], "text": item["text"],
                "citation": citation_url + "#" + item["fragment"]}

    organizations = [item for item in items if item["fragment"] == "toc-5" and item["element"] == "li"
                     and item["sectionHeading"].casefold().replace(" :", ":") == PARTICIPATION_APPENDIX[language]]
    if not organizations:
        return None
    overview = [item for item in items if item["fragment"] == "toc-2" and
                ((item["element"] == "p" and
                  (item["text"].startswith("A total of ") or item["text"].startswith("Au total, ") or
                   item["text"].startswith("Of the ") or item["text"].startswith("Parmi les "))) or
                 item["element"] == "li")]
    use = [item for item in items if
           (item["fragment"] == "toc-2" and item["sourceHeading"].casefold() in ("next steps", "prochaines étapes")) or
           (item["fragment"] == "toc-4" and item["element"] == "p" and
            item["selection"] in ("paragraph 1", "paragraph 2")) or
           (item["fragment"] == "toc-3" and item["element"] == "p" and
            (item["text"].startswith("These non-legislative issues") or item["text"].startswith("Puisque ces questions")))]
    return {
        "participatingOrganizations": {
            "names": [item["text"] for item in organizations],
            "sourceHeading": organizations[0]["sectionHeading"],
            "selection": f"list items 1-{len(organizations)}",
            "language": language,
            "citation": citation_url + "#toc-5",
        },
        "publishedInputEvidence": [cited(item) for item in overview],
        "publishedUseEvidence": [cited(item) for item in use],
        # The report points readers to a general portal; it does not identify
        # a scoped record for an individual submission.
        "publishedSubmissionReference": None,
    }


def archived_body(row: dict, objects: Path, root: Path) -> bytes:
    if not verified_original(row, objects, root):
        raise ValueError("archived outcome original failed verification")
    with gzip.open(root / row["object_path"], "rb") as stream:
        return stream.read(MAX_BODY + 1)


def validate_report(body: bytes, media_type: str, language: str) -> None:
    if not body.strip():
        raise ValueError("publisher returned an empty outcome report")
    lowered = body.lower()
    if b"<noscript" in lowered and b"we need to verify that you're not a robot" in lowered:
        raise ValueError("publisher returned a browser verification page")
    if media_type not in ("text/html", "application/xhtml+xml"):
        raise ValueError("unsupported outcome report media type: " + media_type)
    parser = Headings()
    parser.feed(body.decode("utf-8", errors="replace"))
    parser.close()
    lang = (parser.document_language or "").casefold()
    if not (lang == language or lang.startswith(language + "-")):
        raise ValueError("outcome report HTML language does not match catalogue edition")
    if not any(REPORT_HEADINGS[language].search(heading) for heading in parser.headings):
        raise ValueError("explicit report URL lacks the publisher's What We Heard report title for this language")


def fetch(url: str) -> tuple[bytes, str, str, int]:
    request = Request(url, headers={"User-Agent": _notices.USER_AGENT, "Accept": "text/html,application/xhtml+xml"})
    with build_opener(_notices.SafeRedirect()).open(request, timeout=35) as response:
        final_url = response.geturl()
        if not _notices.notice_official(final_url):
            raise ValueError("final URL is outside the recognized official-host set")
        media = response.headers.get_content_type().lower()
        body = response.read(MAX_BODY + 1)
        if len(body) > MAX_BODY:
            raise ValueError(f"response exceeds {MAX_BODY} byte per-report limit")
        if response.status != 200:
            raise HTTPError(final_url, response.status, "publisher did not return a complete report", response.headers, None)
        return body, media, final_url, response.status


def db_open(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=30)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("""CREATE TABLE IF NOT EXISTS outcomes(
      catalogue_revision TEXT NOT NULL, catalogue_observed_at TEXT NOT NULL,
      consultation_id TEXT NOT NULL, language TEXT NOT NULL, status TEXT NOT NULL,
      published_url TEXT, source_url TEXT, final_url TEXT, checked_at TEXT NOT NULL,
      http_status INTEGER, media_type TEXT, body_sha256 TEXT, body_bytes INTEGER,
      object_path TEXT, detail TEXT,
      PRIMARY KEY(catalogue_revision, catalogue_observed_at, consultation_id, language))""")
    return db


def archive_body(body: bytes, objects: Path, root: Path) -> tuple[str, str]:
    digest = hashlib.sha256(body).hexdigest()
    path = objects / digest[:2] / (digest + ".html.gz")
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        try:
            with gzip.open(path, "rb") as stream:
                if stream.read(MAX_BODY + 1) == body:
                    return digest, str(path.relative_to(root))
        except (OSError, EOFError, zlib.error):
            # A damaged object is replaced only after a newly fetched body
            # has passed publisher identity and language validation.
            pass
    fd, temporary = tempfile.mkstemp(prefix=".outcome-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as raw:
            with gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as compressed:
                compressed.write(body)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    return digest, str(path.relative_to(root))


def verified_original(row: dict, objects: Path, root: Path) -> bool:
    digest = row.get("body_sha256")
    if not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest):
        return False
    expected = objects / digest[:2] / (digest + ".html.gz")
    if row.get("object_path") != str(expected.relative_to(root)):
        return False
    try:
        with gzip.open(expected, "rb") as stream:
            body = stream.read(MAX_BODY + 1)
        validate_report(body, row["media_type"], row["language"])
        return len(body) == row["body_bytes"] and hashlib.sha256(body).hexdigest() == digest
    except (OSError, EOFError, ValueError):
        return False


def report_url(edition: dict) -> tuple[str, str | None, str | None]:
    report = edition.get("reportUrl")
    if report is None:
        return "missing-report-url", None, None
    url = report.get("url")
    if report.get("kind") != "official" or not url:
        return "unrecognized-report-link", url, "reportUrl is not an explicit resolved official URL"
    parsed = urlsplit(url)
    if parsed.scheme != "https" or not _notices.notice_official(url):
        return "unrecognized-host", url, "report URL is outside the recognized official HTTPS host set"
    return "pending", url, None


def refresh(catalogue: Path = CATALOGUE, store: Path = STORE, objects: Path = OBJECTS,
            fetcher=fetch, total_budget: int = MAX_ARCHIVE_BYTES, archive_root: Path | None = None,
            observed_at: str | None = None, consultation_ids: set[str] | None = None,
            max_requests: int = 20) -> dict:
    if total_budget <= 0 or max_requests <= 0:
        raise ValueError("byte and request budgets must be positive")
    root = archive_root or (store.parent.parent.parent.parent if store.parent.name == "consultations" else ROOT)
    source = sqlite3.connect(catalogue.resolve().as_uri() + "?mode=ro", uri=True)
    source.row_factory = sqlite3.Row
    target = db_open(store)
    count: dict[str, int] = {}
    bytes_archived = 0
    try:
        if observed_at:
            cat = source.execute("SELECT observed_at,revision FROM consultations_catalogues WHERE source='canada' AND observed_at=?", (observed_at,)).fetchone()
        else:
            cat = source.execute("SELECT observed_at,revision FROM consultations_catalogues WHERE source='canada' ORDER BY observed_at DESC LIMIT 1").fetchone()
        if not cat:
            raise RuntimeError("consultation catalogue has no Canada observation")
        records = source.execute("""SELECT id,facts_json FROM consultations_records WHERE removed_at IS NULL
            AND observed_at=? AND state_at_observation='closed' ORDER BY id""", (cat["observed_at"],)).fetchall()
        if consultation_ids:
            found = {row["id"] for row in records}
            missing = consultation_ids - found
            if missing:
                raise ValueError("selected IDs are not current closed consultations: " + ", ".join(sorted(missing)))
            records = [row for row in records if row["id"] in consultation_ids]
        target.execute("BEGIN IMMEDIATE")
        revision, observed = cat["revision"], cat["observed_at"]
        requests = 0
        availability_flags = {}
        for record in records:
            facts = json.loads(record["facts_json"])
            availability_flags[record["id"]] = facts.get("reportAvailableOnline")
            for language in ("en", "fr"):
                edition = facts["editions"][language]
                status, url, detail = report_url(edition)
                published = (edition.get("reportUrl") or {}).get("published")
                previous = target.execute("SELECT * FROM outcomes WHERE catalogue_revision=? AND catalogue_observed_at=? AND consultation_id=? AND language=?",
                                          (revision, observed, record["id"], language)).fetchone()
                if (status == "pending" and previous and previous["status"] == "verified" and previous["source_url"] == url
                        and previous["published_url"] == published and verified_original(dict(previous), objects, root)):
                    count["verified-reused"] = count.get("verified-reused", 0) + 1
                    continue
                values = {"catalogue_revision": revision, "catalogue_observed_at": observed,
                          "consultation_id": record["id"], "language": language, "status": status,
                          "published_url": published, "source_url": url, "final_url": None,
                          "checked_at": utc_now(), "http_status": None, "media_type": None,
                          "body_sha256": None, "body_bytes": None, "object_path": None, "detail": detail}
                if status == "pending":
                    if requests >= max_requests:
                        values.update(status="request-budget", detail=f"outcome request limit of {max_requests} reached")
                    elif bytes_archived >= total_budget:
                        values.update(status="archive-budget", detail="outcome archive byte budget reached")
                    else:
                        try:
                            requests += 1
                            body, media, final, http_status = fetcher(url)
                            validate_report(body, media, language)
                            if bytes_archived + len(body) > total_budget:
                                values.update(status="archive-budget", detail="response exceeds outcome archive byte budget")
                            else:
                                digest, path = archive_body(body, objects, root)
                                values.update(status="verified", final_url=final, http_status=http_status,
                                              media_type=media, body_sha256=digest, body_bytes=len(body), object_path=path)
                                bytes_archived += len(body)
                        except HTTPError as error:
                            values.update(status="http-error", http_status=error.code, detail=str(error)[:1000])
                        except (URLError, TimeoutError, OSError, ValueError) as error:
                            values.update(status="fetch-error", detail=str(error)[:1000])
                target.execute("""INSERT OR REPLACE INTO outcomes(
                  catalogue_revision,catalogue_observed_at,consultation_id,language,status,published_url,source_url,
                  final_url,checked_at,http_status,media_type,body_sha256,body_bytes,object_path,detail)
                  VALUES(:catalogue_revision,:catalogue_observed_at,:consultation_id,:language,:status,:published_url,
                  :source_url,:final_url,:checked_at,:http_status,:media_type,:body_sha256,:body_bytes,:object_path,:detail)""", values)
                count[values["status"]] = count.get(values["status"], 0) + 1
        target.commit()
        query = "SELECT * FROM outcomes WHERE catalogue_revision=? AND catalogue_observed_at=?"
        params: tuple = (revision, observed)
        if consultation_ids:
            placeholders = ",".join("?" for _ in consultation_ids)
            query += f" AND consultation_id IN ({placeholders})"
            params += tuple(sorted(consultation_ids))
        rows = [dict(row) for row in target.execute(query + " ORDER BY consultation_id,language", params)]
        invalid = [row["consultation_id"] + "/" + row["language"] for row in rows
                   if row["status"] == "verified" and not verified_original(row, objects, root)]
        if invalid:
            raise ValueError("archived outcome originals failed verification: " + ", ".join(invalid))
        consultation_evidence = []
        if consultation_ids:
            for consultation_id in sorted(consultation_ids):
                editions = []
                for row in rows:
                    if row["consultation_id"] != consultation_id or row["status"] not in ("verified", "verified-reused"):
                        continue
                    citation_url = urldefrag(row["final_url"] or row["source_url"]).url
                    evidence = published_evidence(archived_body(row, objects, root), row["language"], citation_url)
                    if evidence is not None:
                        editions.append(evidence)
                consultation_evidence.append({"consultationId": consultation_id, "editions": editions})
        gaps = [{"consultationId": row["consultation_id"], "language": row["language"],
                 "sourceUrl": row["source_url"], "status": row["status"], "detail": row["detail"]}
                for row in rows if row["status"] not in ("verified", "verified-reused")]
        acquisition_errors = {"unrecognized-report-link", "unrecognized-host", "fetch-error", "http-error",
                              "archive-budget", "request-budget"}
        return {"catalogueRevision": revision, "catalogueObservedAt": observed,
                "scope": "selected-closed-consultations" if consultation_ids else "closed-published-reports",
                "selectedConsultationIds": sorted(consultation_ids) if consultation_ids else None,
                "editions": len(rows), "counts": count, "rawBytesArchived": bytes_archived,
                "requests": requests,
                "acquisitionCoverage": "degraded" if any(gap["status"] in acquisition_errors for gap in gaps) else "complete",
                "gapStatus": "reported", "reportAvailability": {
                    "editionEntriesWithExplicitUrl": sum(bool(row["source_url"]) for row in rows),
                    "editionEntriesMissingUrl": sum(row["status"] == "missing-report-url" for row in rows),
                    "consultationsPublisherFlagTrue": sum(flag is True for flag in availability_flags.values()),
                    "consultationsPublisherFlagFalse": sum(flag is False for flag in availability_flags.values()),
                    "consultationsPublisherFlagUnknown": sum(flag is None for flag in availability_flags.values())},
                "verifiedOriginals": sum(row["status"] == "verified" for row in rows), "gaps": gaps,
                "consultationEvidence": consultation_evidence if consultation_ids else None}
    finally:
        source.close()
        target.close()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--catalogue", type=Path, default=CATALOGUE)
    parser.add_argument("--store", type=Path, default=STORE)
    parser.add_argument("--objects", type=Path, default=OBJECTS)
    parser.add_argument("--archive-root", type=Path, help="root for stable relative object paths (for example the restored archive workspace)")
    parser.add_argument("--observed-at", help="pin to one catalogue observation timestamp")
    parser.add_argument("--consultation-id", action="append", dest="consultation_ids",
                        help="limit to a closed catalogue record; repeat to select multiple IDs")
    parser.add_argument("--max-requests", type=int, default=20, help="bound publisher requests in this replayable run")
    parser.add_argument("--max-bytes", type=int, default=MAX_ARCHIVE_BYTES)
    args = parser.parse_args()
    print(json.dumps(refresh(args.catalogue, args.store, args.objects, total_budget=args.max_bytes,
                             archive_root=args.archive_root, observed_at=args.observed_at,
                             consultation_ids=set(args.consultation_ids or []), max_requests=args.max_requests),
                     ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
