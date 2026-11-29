#!/usr/bin/env python3
"""Archive the portal and issuer briefing packages for ESDC and CRA."""

import argparse
from collections import Counter
from datetime import datetime, timezone
import gzip
from hashlib import sha256
from importlib import import_module
import io
import json
from pathlib import Path
import re
import subprocess
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urldefrag, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.committee_files import official
from lib.html_tree import tree
from lib.parliament_intake import archive_inventory, replay_inventory

disclosures = import_module("federal-disclosures")
publisher = import_module("departmental-report-editions")
COLLECTION = "federal-briefing-packages"
ISSUERS = ("esdc-edsc", "cra-arc")
INDEXES = {
    "esdc-edsc": {
        "en": "https://www.canada.ca/en/employment-social-development/corporate/reports/committe-binders.html",
        "fr": "https://www.canada.ca/fr/emploi-developpement-social/ministere/rapports/comite-plenier.html",
    },
    "cra-arc": {
        "en": "https://www.canada.ca/en/revenue-agency/corporate/about-canada-revenue-agency-cra/transparency-proactive-disclosure-canada-revenue-agency/disclosure-briefing-binders-parliamentary-appearances.html",
        "fr": "https://www.canada.ca/fr/agence-revenu/organisation/a-propos-agence-revenu-canada-arc/transparence-divulgation-proactive-a-agence-revenu-canada/divulgation-cahiers-information-pour-comparutions-parlementaires.html",
    },
}
CRA_APPEARANCE_INDEX_RECOVERY = {
    INDEXES["cra-arc"]["fr"].removesuffix(".html") + "/comite-permanent-finances-2023-05-11.html":
    INDEXES["cra-arc"]["en"].removesuffix(".html") + "/standing-committee-public-accounts-2023-05-11.html",
}
MAX_BYTES = 12 * 1024**2
STORAGE_LIMIT = 85 * 1024**2
REDACTION = re.compile(r"\[\s*(?:redacted|withheld|caviard[ée]e?|expurg[ée]e?)\s*\]", re.I)
NOT_PUBLISHED = re.compile(r"page not found|access denied|request rejected|page introuvable|accès refusé", re.I)
PORTAL_DOWNLOAD = re.compile(r"/data/dataset/([0-9a-f-]{36})/resource/([0-9a-f-]{36})/download/[^/#?]+")


def allowed(url):
    parsed = urlsplit(url)
    return (official(url) or (parsed.scheme == "https" and parsed.netloc == "opencanada.blob.core.windows.net")) and parsed.port in (None, 443)


class PublisherRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not allowed(newurl):
            raise OSError("Redirect outside the official publisher hosts")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def compressed_fetch(url):
    if not allowed(url):
        raise ValueError(f"Unexpected briefing resource origin: {url}")
    if urlsplit(url).hostname == "www.canada.ca":
        try:
            body, _, _, _ = publisher.fetch_page(url, MAX_BYTES)
        except publisher.FetchError as error:
            raise OSError(str(error)) from error
        return gzip.compress(body, mtime=0)
    request = Request(url, headers={"User-Agent": "CivicSignal public catalogue intake"})
    try:
        with build_opener(PublisherRedirect()).open(request, timeout=15) as response:
            body = response.read(MAX_BYTES + 1)
            status = response.status
    except HTTPError as error:
        with error:
            raise OSError(f"HTTP {error.code}") from error
    except URLError as error:
        raise OSError(f"Publisher transport failure: {error.reason}") from error
    if status != 200:
        raise OSError(f"HTTP {status}")
    if not body or len(body) > MAX_BYTES:
        raise OSError("Empty or oversized publisher response")
    return gzip.compress(body, mtime=0)


def unpack(data):
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as stream:
        body = stream.read(MAX_BYTES + 1)
    if not 0 < len(body) <= MAX_BYTES:
        raise ValueError("Invalid archived briefing source length")
    return body


def html_document(body):
    document = tree(body.decode("utf-8-sig"))
    html = document.find(lambda node: node.tag == "html")
    main = document.find(lambda node: node.tag == "main")
    h1 = main.find(lambda node: node.tag == "h1") if main else None
    if not html or not main or not h1 or NOT_PUBLISHED.search(h1.text()):
        raise ValueError("Missing official HTML publication heading")
    language = html.attrs.get("lang", "").casefold().split("-", 1)[0]
    return document, main, h1.text(), language


def catalogue(root, package_ids=()):
    source_path = root / "receipt.json"
    raw = source_path.read_bytes()
    original = json.loads(raw)
    entries = []
    counts = {}
    for collection in disclosures.COLLECTIONS:
        if collection == "aia":
            continue
        published = original["collections"][collection]
        pages = iter(published["pages"])
        records = []

        def replay(_, url):
            ref = next(pages, None)
            if ref is None or ref["url"] != url or not re.fullmatch(r"[0-9a-f]{64}", ref["sha256"]):
                raise ValueError("Disclosure catalogue page order or digest differs")
            archive = root / "objects" / (ref["sha256"] + ".json.gz")
            data = unpack(archive.read_bytes())
            if sha256(data).hexdigest() != ref["sha256"]:
                raise ValueError("Disclosure catalogue page checksum differs")
            page = json.loads(data)
            if page.get("success") is not True or len(page["result"]["results"]) != ref["records"]:
                raise ValueError("Disclosure catalogue page identity differs")
            records.extend(page["result"]["results"])
            return page["result"], ref["sha256"]

        rows, observed_pages = disclosures.collect(root, collection, replay)
        if len(rows) != published["records"] or observed_pages != published["pages"] or next(pages, None) is not None:
            raise ValueError("Disclosure catalogue totals differ from the pinned receipt")
        counts[collection] = {"records": len(rows), "sourcePages": len(observed_pages),
                              "resourceDeclarations": sum(len(row.get("resources", [])) for row in records)}
        for row in records:
            if row["id"] in package_ids or (not package_ids and row["organization"]["name"] in ISSUERS):
                entries.append({"id": row["id"], "issuer": row["organization"]["name"], "collection": collection,
                                "titles": row["title_translated"], "datePublished": row.get("date_published"),
                                "resources": [{"id": ref["id"], "url": ref["url"], "languages": ref.get("language") or [],
                                               "format": ref.get("format")} for ref in row.get("resources", [])]})
    metadata = {"receiptSha256": sha256(raw).hexdigest(), "observedAt": original["observedAt"], "collections": counts}
    if package_ids:
        if {entry["id"] for entry in entries} != set(package_ids):
            raise ValueError("Requested briefing package is absent from the pinned catalogue")
        metadata["selectedPackageIds"] = sorted(package_ids)
    return metadata, entries


def issuer_entries(body, index_url, language):
    _, main, title, lang = html_document(body)
    if lang != language:
        raise ValueError(f"Issuer binder index language differs: {index_url}")
    prefix = index_url.removesuffix(".html") + "/"
    result = {}
    for link in main.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
        target, _ = urldefrag(urljoin(index_url, link.attrs["href"]))
        if target.startswith(prefix) and target.endswith(".html") and link.text():
            result[target] = link.text()
    if not result:
        raise ValueError(f"No appearance links in issuer binder index: {index_url}")
    return {"citationUrl": index_url, "title": title, "links": result}


def published_body(raw, url):
    if raw.startswith(b"%PDF-"):
        info = subprocess.run(["pdfinfo", "-"], input=raw, capture_output=True, timeout=30)
        pages = re.search(rb"(?m)^Pages:\s*(\d+)", info.stdout)
        if info.returncode != 0 or not raw.rstrip().endswith(b"%%EOF") or not pages or int(pages[1]) < 1:
            raise ValueError("Could not verify the PDF structure")
        return {"format": "PDF", "pages": int(pages[1])}
    document, main, title, language = html_document(raw)
    content = main.text()
    if len(content.split()) < 30 or language not in ("en", "fr"):
        raise ValueError("The HTML response lacks a localized publication body")
    alternate = "fr" if language == "en" else "en"
    links = {urldefrag(urljoin(url, node.attrs["href"]))[0] for node in document.findall(
        lambda node: node.tag in ("a", "link") and node.attrs.get("hreflang", "").casefold().split("-", 1)[0] == alternate
        and node.attrs.get("href"))}
    paired = sorted(link for link in links if allowed(link))
    annexes = sorted({urldefrag(urljoin(url, node.attrs["href"]))[0] for node in main.findall(
        lambda node: node.tag == "a" and node.attrs.get("href", "").startswith("/content/dam/"))})
    return {"format": "HTML", "title": title, "language": language, "languageAlternates": paired,
            "explicitRedactionMarkers": len(REDACTION.findall(content)), "linkedAttachments": annexes}


def resolution(url, language, index):
    if not url:
        return None
    base, _ = urldefrag(url)
    if allowed(base):
        return base
    parsed = urlsplit(base)
    if parsed.hostname == "canada-preview.adobecqms.net":
        public = "https://www.canada.ca" + parsed.path
        if public in index.get(language, {}):
            return public
    return None


def portal_download_url(value, package_id, resource_id):
    match = PORTAL_DOWNLOAD.fullmatch(value)
    if match and match.groups() == (package_id, resource_id):
        return "https://open.canada.ca" + quote(value, safe="/%")
    return value


def collect(_scope, acquire, *, portal, version=2):
    pinned, entries = portal
    retained, indexed = {}, {}
    transport = {}
    consumed = 0

    def read(url):
        nonlocal consumed
        if url not in retained:
            data = acquire(url)
            consumed += len(data)
            if consumed > STORAGE_LIMIT:
                raise ValueError("Briefing originals exceeded the scoped archive budget")
            retained[url] = unpack(data)
        return retained[url]

    if not pinned.get("selectedPackageIds"):
        for issuer, indexes in INDEXES.items():
            indexed[issuer] = {lang: issuer_entries(read(url), url, lang) for lang, url in indexes.items()}

    outcomes = {}
    def inspect(url):
        if url not in outcomes:
            try:
                raw = read(url)
            except OSError as error:
                transport[url] = str(error)
                outcomes[url] = {"status": "publisher-access-failure", "reason": str(error)}
            else:
                try:
                    outcomes[url] = {"status": "verified", "bodySha256": sha256(raw).hexdigest(),
                                     "bytes": len(raw), **published_body(raw, url)}
                except (ValueError, UnicodeError) as error:
                    outcomes[url] = {"status": "rejected-publication-body", "reason": str(error)}
        return outcomes[url]

    def alternate(url, language):
        source = inspect(url)
        links = source.get("languageAlternates", [])
        if len(links) == 1:
            target, = links
            verified = inspect(target)
            if (verified["status"] == "verified" and verified.get("language") == language
                    and url in verified.get("languageAlternates", [])):
                return target
        return None

    declared, portal_packages = set(), []
    for entry in entries:
        issuer = entry["issuer"]
        candidates = {lang: item["links"] for lang, item in indexed.get(issuer, {}).items()}
        resources = []
        for ref in entry["resources"]:
            lang = ref["languages"][0] if len(ref["languages"]) == 1 else None
            locator = portal_download_url(ref["url"], entry["id"], ref["id"])
            parsed = urlsplit(locator)
            if version >= 2 and parsed.scheme == "http" and parsed.netloc == "www.canada.ca":
                locator = parsed._replace(scheme="https").geturl()
            target = resolution(locator, lang, candidates)
            if target is None:
                resources.append({**ref, "status": "no-verified-official-route"})
                continue
            declared.add(target)
            proof = inspect(target)
            published_target = target
            if version >= 2 and lang and proof.get("language") and proof["language"] != lang:
                if recovered := alternate(target, lang):
                    target = recovered
                    declared.add(target)
                    proof = inspect(target)
            status = proof["status"]
            if status == "verified" and (proof["format"] != ref["format"] or
                    (proof["format"] == "HTML" and proof["language"] not in ref["languages"])):
                status = "published-format-or-language-differs"
            resources.append({**ref, "citationUrl": target, "status": status,
                              **({"pairedOriginalCitation": published_target} if target != published_target else {})})
        portal_packages.append({**entry, "resources": resources})

    listing = []
    for issuer, editions in indexed.items():
        for lang, edition in editions.items():
            for url, title in edition["links"].items():
                proof = inspect(url)
                target = url
                if version >= 2 and proof.get("reason") == "HTTP 404" and url in CRA_APPEARANCE_INDEX_RECOVERY:
                    target = alternate(CRA_APPEARANCE_INDEX_RECOVERY[url], lang) or url
                    proof = inspect(target)
                status = proof["status"]
                if status == "verified" and (proof["format"] != "HTML" or proof["language"] != lang):
                    status = "published-format-or-language-differs"
                listing.append({"issuer": issuer, "language": lang, "title": title, "citationUrl": target,
                                "issuerIndex": edition["citationUrl"], "portalResourceMatch": target in declared, "status": status,
                                **({"publishedIndexUrl": url} if target != url else {})})
    portal_counts = Counter(ref["status"] for record in portal_packages for ref in record["resources"])
    issuer_counts = Counter(item["status"] for item in listing)
    return {"schemaVersion": version, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "portalCatalogue": pinned, "portalPackages": portal_packages, "issuerListings": listing, "outcomes": outcomes,
            "transportFailures": transport, "coverage": {"complete": set(portal_counts) == {"verified"} and set(issuer_counts) <= {"verified"},
              "portalPackages": len(portal_packages), "portalResources": dict(portal_counts), "issuerListings": dict(issuer_counts),
              "verifiedUniqueResourceBodies": sum(value["status"] == "verified" for value in outcomes.values())}}


def publish(output, portal, fetch=compressed_fetch):
    def preserve(scope, acquire):
        candidate = collect(scope, acquire, portal=portal)
        if output.is_file():
            previous = json.loads(output.read_bytes())
            if previous.get("collection") != COLLECTION:
                raise ValueError("The archive pointer belongs to another collection")
            for url, proof in previous["outcomes"].items():
                if proof["status"] == "verified" and candidate["outcomes"].get(url, {}).get("status") != "verified":
                    raise ValueError(f"Briefing refresh lost a previously verified resource: {url}")
        return candidate

    return archive_inventory(output, None, preserve, fetch, retain_complete=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--disclosure-root", required=True, type=Path)
    parser.add_argument("--package", action="append", default=[], help="Select an exact package ID from the portal archive")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args()
    portal = catalogue(args.disclosure_root, args.package)
    if args.output:
        packet = publish(args.output, portal)
        print(json.dumps(packet["coverage"]))
    else:
        manifest = json.loads(args.verify_archive.read_bytes())

        def reconstruct(_, archived):
            def read(url):
                if url in manifest["transportFailures"]:
                    raise OSError(manifest["transportFailures"][url])
                return archived(url)
            if manifest["schemaVersion"] not in (1, 2):
                raise ValueError("Unsupported briefing archive version")
            return collect(None, read, portal=portal, version=manifest["schemaVersion"])

        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, reconstruct, lambda _: MAX_BYTES + 64 * 1024)))


if __name__ == "__main__":
    main()
