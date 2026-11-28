#!/usr/bin/env python3
"""Verify and archive the current bilingual Justice Laws public statutes tables."""

import argparse
from datetime import date, datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
from string import ascii_uppercase
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urljoin
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import cls, tree
from lib.parliament_intake import archive_inventory


COLLECTION = "justice-public-statutes-table"
SCOPE = "current-published-bilingual-table-editions"
ORIGIN = "https://laws-lois.justice.gc.ca"
DIRECTORIES = {"en": "/eng/TablePublicStatutes/", "fr": "/fra/TableauLoisPublic/"}
INDEXES = {lang: ORIGIN + folder + "index.html" for lang, folder in DIRECTORIES.items()}
TABLES = {lang: ORIGIN + folder + "TOPS.html" for lang, folder in DIRECTORIES.items()}
PDFS = {"en": ORIGIN + "/PDF/tops/eng/TOPS.pdf", "fr": ORIGIN + "/PDF/tops/fra/TOPS.pdf"}
TITLES = {"en": "Table of Public Statutes and Responsible Ministers",
          "fr": "Tableau des lois d'intérêt public et des ministres responsables"}
REVISION = {
    "en": re.compile(r"Updated to include chapter (\d+) of the Statutes of (\d{4}) and Vol\. (\d+), No\. (\d+) of the Canada Gazette, Part II"),
    "fr": re.compile(r"Mis à jour pour inclure le chapitre (\d+) des lois de (\d{4}) et le Vol\. (\d+), n[º°o] (\d+) de la Gazette du Canada, Partie II"),
}
MAX_INDEX_BYTES = 1024**2
MAX_TABLE_BYTES = 12 * 1024**2
MAX_PDF_BYTES = 8 * 1024**2
MAX_MANIFEST_BYTES = 6 * 1024**2
MAX_ENTRIES = 10_000


class SourceUnavailable(ValueError):
    """The public publisher did not return a usable file."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def source_type(url):
    if url in INDEXES.values():
        return "text/html", MAX_INDEX_BYTES
    if url in TABLES.values():
        return "text/html", MAX_TABLE_BYTES
    if url in PDFS.values():
        return "application/pdf", MAX_PDF_BYTES
    raise ValueError(f"Unexpected Justice Laws public statutes source: {url}")


def fetch(url):
    media, limit = source_type(url)
    try:
        with build_opener(NoRedirect()).open(Request(url, headers={"Accept": media}), timeout=35) as response:
            data = response.read(limit + 1)
            if response.status != 200 or response.headers.get_content_type() != media or not 0 < len(data) <= limit:
                raise SourceUnavailable(f"Justice Laws did not return a complete bounded {media} original: {url}")
    except HTTPError as exc:
        raise SourceUnavailable(f"Justice Laws returned HTTP {exc.code}: {url}") from exc
    except (OSError, URLError) as exc:
        raise SourceUnavailable(f"Justice Laws source failed: {url}: {exc}") from exc
    return data


def document(body, url, language):
    _, limit = source_type(url)
    if not 0 < len(body) <= limit or not body.rstrip().lower().endswith(b"</html>"):
        raise ValueError(f"Incomplete or oversized Justice Laws HTML: {url}")
    root = tree(body.decode("utf-8-sig"))
    html = root.find(lambda n: n.tag == "html")
    main = root.find(lambda n: n.tag == "main")
    heading = main.find(lambda n: n.tag == "h1" and n.attrs.get("id") == "wb-cont") if main else None
    if (not html or html.attrs.get("lang", "").split("-", 1)[0] != language or not heading
            or heading.text().replace("’", "'") != TITLES[language]):
        raise ValueError(f"Wrong title or language for Justice Laws public statutes table: {url}")
    revision = {match.groups() for node in main.findall(lambda n: n.tag == "p")
                if (match := REVISION[language].search(node.text()))}
    dates = [node.text().lstrip("\ufeff") for node in main.findall(lambda n: n.attrs.get("property") == "dateModified")]
    if len(revision) != 1 or len(dates) != 1 or not re.fullmatch(r"20\d{2}-\d{2}-\d{2}", dates[0]):
        raise ValueError(f"Missing or ambiguous Justice Laws table revision or modified date: {url}")
    chapter, statute_year, volume, issue = map(int, next(iter(revision)))
    if not all((chapter, statute_year, volume, issue)):
        raise ValueError(f"Invalid Justice Laws table revision: {url}")
    return main, {"statuteYear": statute_year, "statuteChapter": chapter, "gazettePartTwoVolume": volume,
                  "gazettePartTwoIssue": issue}, date.fromisoformat(dates[0]).isoformat()


def document_links(main, base):
    return [urljoin(base, node.attrs["href"]) for node in main.walk()
            if node.tag == "a" and node.attrs.get("href")]


def letter_catalogue(main, language, base):
    nav = main.find(lambda n: n.attrs.get("id") == "alphaList")
    anchors = nav.findall(lambda n: n.tag == "a") if nav else []
    if [anchor.text() for anchor in anchors] != list(ascii_uppercase):
        raise ValueError(f"Incomplete alphabet in Justice Laws public statutes: {base}")
    active = {}
    for anchor in anchors:
        letter = anchor.text()
        link = anchor.attrs.get("href", "")
        if link == "#" and cls(anchor, "disabled"):
            continue
        expected = ORIGIN + DIRECTORIES[language] + f"{letter}.html"
        if urljoin(base, link) != expected or cls(anchor, "disabled"):
            raise ValueError(f"Unrecognized Justice Laws alphabetical source for {letter}: {base}")
        active[letter] = expected
    if not active:
        raise ValueError(f"No active letters in Justice Laws public statutes: {base}")
    return active


def entries(main, url, language, active):
    regions = main.findall(lambda n: n.tag == "div" and cls(n, "tops"))
    if len(regions) != len(active):
        raise ValueError(f"The complete Justice Laws table is missing alphabetical regions: {url}")
    records, anchors = [], set()
    for region in regions:
        if not region.children or any(node.tag != "section" for node in region.children):
            raise ValueError(f"Invalid Justice Laws alphabetical region: {url}")
        for section in region.children:
            titles = [node for node in section.children if node.tag == "h2" and cls(node, "Heading3")]
            chapter_labels = [node.text() for node in section.children if cls(node, "topsChapNum")]
            translations = [node.text() for node in section.children if cls(node, "ActTranslation")]
            if len(titles) != 1 or len(chapter_labels) > 1:
                raise ValueError(f"Invalid Justice Laws entry layout: {url}")
            title = titles[0]
            anchor = title.attrs.get("id")
            if not anchor or anchor in anchors or not title.text():
                raise ValueError(f"Missing or repeated Justice Laws entry anchor: {url}")
            anchors.add(anchor)
            records.append({"id": f"{language}:{anchor}", "language": language, "sourceAnchor": anchor,
                            "title": title.text(), "citationUrl": f"{url}#{quote(anchor, safe='')}",
                            "chapterLabel": chapter_labels[0] if chapter_labels else None,
                            "publisherOtherLanguageTitles": translations,
                            "responsibleMinisterText": [node.text() for node in section.children if cls(node, "Minister") and node.text()]})
    if not 0 < len(records) <= MAX_ENTRIES:
        raise ValueError(f"Missing or oversized Justice Laws public statutes table: {url}")
    return records


def valid_pdf(body):
    trailer = re.search(rb"startxref\s+(\d{1,10})\s+%%EOF\s*$", body[-8192:])
    if not re.match(rb"%PDF-[12]\.\d\b", body) or trailer is None:
        return False
    offset = int(trailer[1])
    return 0 < offset < len(body) and bool(re.match(rb"(?:xref\s|\d+\s+\d+\s+obj\b)", body[offset:offset + 50]))


def collect(_scope, acquire):
    editions, coverage, records, gaps = {}, {}, [], []
    for language, index_url in INDEXES.items():
        html_url, pdf_url = TABLES[language], PDFS[language]
        index, revision, index_modified = document(acquire(index_url), index_url, language)
        index_links = document_links(index, index_url)
        active = letter_catalogue(index, language, index_url)
        if index_links.count(html_url) != 1 or index_links.count(pdf_url) != 1:
            raise ValueError(f"Justice Laws index does not identify both full-table formats: {index_url}")
        full, full_revision, html_modified = document(acquire(html_url), html_url, language)
        if (full_revision != revision or letter_catalogue(full, language, html_url) != active
                or document_links(full, html_url).count(pdf_url) != 1):
            raise ValueError(f"Justice Laws index and complete table disagree: {html_url}")
        language_records = entries(full, html_url, language, active)
        edition = {"indexUrl": index_url, "htmlUrl": html_url, "pdfUrl": pdf_url,
                   "indexModifiedOn": index_modified, "htmlModifiedOn": html_modified,
                   "revision": revision, "letterUrls": active, "pdfArchived": False}
        try:
            pdf = acquire(pdf_url)
        except SourceUnavailable:
            gaps.append({"language": language, "reason": "pdf-unavailable", "url": pdf_url})
        else:
            if valid_pdf(pdf):
                edition.update(pdfArchived=True, pdfBytes=len(pdf), pdfSha256=sha256(pdf).hexdigest())
            else:
                gaps.append({"language": language, "reason": "pdf-invalid", "url": pdf_url})
        editions[language] = edition
        coverage[language] = {"htmlArchived": True, "pdfArchived": edition["pdfArchived"],
                              "populatedLetters": len(active), "publisherEntries": len(language_records),
                              "entriesWithMinisterText": sum(bool(row["responsibleMinisterText"]) for row in language_records)}
        records.extend(language_records)
    aligned = editions["en"]["revision"] == editions["fr"]["revision"]
    if not aligned:
        gaps.append({"reason": "bilingual-revision-disagrees"})
    return {"schemaVersion": 1, "collection": COLLECTION, "scope": SCOPE,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"), "editions": editions,
            "records": records, "coverage": {**coverage, "bilingualRevisionAligned": aligned, "gaps": gaps}}


def verify_archive(path):
    if not path.is_file() or path.is_symlink() or not 0 < path.stat().st_size <= MAX_MANIFEST_BYTES:
        raise ValueError("Invalid Justice Laws public statutes manifest")
    data = path.read_bytes()
    packet = json.loads(data)
    root = path.parent / "sources"
    inventory = root / "inventories" / COLLECTION / f"{sha256(data).hexdigest()}.json"
    if inventory.read_bytes() != data or datetime.fromisoformat(packet["observedAt"]).utcoffset() is None:
        raise ValueError("Justice Laws table manifest differs from its archived publication")
    sources = {row["url"]: row for row in packet["sources"]}
    if len(sources) != len(packet["sources"]):
        raise ValueError("Duplicate Justice Laws table archive source URL")

    def replay(url):
        _, limit = source_type(url)
        row = sources.pop(url, None)
        if row is None:
            raise SourceUnavailable(f"No Justice Laws source response was archived: {url}")
        digest, count = row["sha256"], row["bytes"]
        if not re.fullmatch(r"[a-f0-9]{64}", digest) or type(count) is not int or not 0 < count <= limit:
            raise ValueError(f"Invalid Justice Laws table archive reference: {url}")
        blob = root / "objects" / digest[:2] / digest
        if blob.is_symlink() or not blob.is_file() or blob.stat().st_size != count:
            raise ValueError(f"Missing or invalid Justice Laws table archive source: {url}")
        original = blob.read_bytes()
        if sha256(original).hexdigest() != digest:
            raise ValueError(f"Justice Laws table archived source hash differs: {url}")
        return original

    verified = collect(None, replay)
    verified["observedAt"] = packet["observedAt"]
    if sources or verified != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("Justice Laws table manifest does not reproduce from the publisher originals")
    return packet


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--output", type=Path, help="Acquire the current official bilingual tables")
    modes.add_argument("--verify-archive", type=Path, help="Replay a local archive from the publisher originals")
    args = parser.parse_args()
    path = args.output or args.verify_archive
    try:
        result = archive_inventory(path, None, collect, fetch) if args.output else verify_archive(path)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        parser.error(str(exc))
    dates = {language: {key: edition[key] for key in ("indexModifiedOn", "htmlModifiedOn", "revision")}
             for language, edition in result["editions"].items()}
    print(json.dumps({"collection": COLLECTION, "scope": SCOPE, "revisions": dates, "coverage": result["coverage"],
                      "manifestSha256": sha256(path.read_bytes()).hexdigest(), "sources": len(result["sources"])}, ensure_ascii=False))


if __name__ == "__main__":
    main()
