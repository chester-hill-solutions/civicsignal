#!/usr/bin/env python3
"""Archive Health Canada's bilingual Recalls and Safety Alerts exports."""

import argparse
from datetime import date, datetime, timezone
from hashlib import sha256
import http.client
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.parliament_intake import archive_inventory, replay_inventory

COLLECTION = "health-canada-recalls"
DATASET = "d38de914-c94c-429b-8ab1-8776c31643e3"
CATALOGUE = f"https://open.canada.ca/data/api/3/action/package_show?id={DATASET}"
PUBLISHER = "recalls-rappels.canada.ca"
ROOT = f"https://{PUBLISHER}/sites/default/files/opendata-donneesouvertes"
EXPORTS = {
    "en": ("6e698ee1-7d0c-44b7-a581-126e18625ae3", f"{ROOT}/HCRSAMOpenData.json"),
    "fr": ("5ec9d824-1278-4fd6-b58f-69bb58ab6272", f"{ROOT}/SCRSAMDonneesOuvertes.json"),
}
HEADINGS = {
    "en": ("Title", "Category", "Recall class", "Last updated", "Archived"),
    "fr": ("Titre", "Catégorie", "Classe de rappel", "Dernière mise à jour", "Archivé"),
}
MAX_EXPORT = 64 * 1024**2
MAX_CATALOGUE = 1024**2


class TruncatedPublisherExport(ValueError):
    """The publisher export body ended before its declared Content-Length."""


class PublisherExportParseError(ValueError):
    """A complete publisher export body is not valid JSON."""


def byte_limit(url):
    if url == CATALOGUE:
        return MAX_CATALOGUE
    if url in {route for _, route in EXPORTS.values()}:
        return MAX_EXPORT
    raise ValueError("Unregistered Health Canada source")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _content_length(response):
    value = response.headers.get("Content-Length")
    return int(value) if value and value.strip().isdigit() else None


def _truncation(url, received, declared):
    detail = (f"received {received} of {declared} declared bytes" if declared is not None
              else f"received only {received} bytes before the connection closed")
    return TruncatedPublisherExport(f"Truncated publisher export from {url}: {detail}")


def fetch(url):
    limit = byte_limit(url)
    request = Request(url, headers={"User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)",
                                    "Accept": "application/json"})
    with build_opener(NoRedirect()).open(request, timeout=60) as response:
        declared = _content_length(response)
        try:
            body = response.read(limit + 1)
        except http.client.IncompleteRead as error:
            received = len(error.partial)
            if declared is None and error.expected is not None:
                declared = received + error.expected
            raise _truncation(url, received, declared) from error
        if response.status != 200 or not 0 < len(body) <= limit:
            raise ValueError("Incomplete or oversized Health Canada source")
        if declared is not None and len(body) < declared:
            raise _truncation(url, len(body), declared)
        return body


def parse_export(body, language):
    try:
        published = json.loads(body)
    except json.JSONDecodeError as error:
        raise PublisherExportParseError(
            f"Health Canada {language} export is not valid JSON: {error} "
            "(a parse error on a complete body, not a transport truncation)") from error
    if not isinstance(published, list) or not published:
        raise ValueError("Expected a nonempty publisher recall export")
    title_key, category_key, class_key, date_key, archive_key = HEADINGS[language]
    records = {}
    dates = []
    for row in published:
        nid, title, citation, archived = row["NID"], row[title_key], row["URL"], row[archive_key]
        if (not isinstance(nid, str) or not re.fullmatch(r"[1-9][0-9]*", nid) or nid in records
                or not isinstance(title, str) or not title.strip() or archived not in ("0", "1")):
            raise ValueError(f"Invalid or duplicate {language} recall identity {nid!r}")
        parsed = urlsplit(citation)
        _, target_language, path = parsed.path.split("/", 2)
        if parsed.scheme != "https" or parsed.netloc != PUBLISHER or target_language not in EXPORTS or not path:
            raise ValueError(f"Unrecognized publisher citation for recall {nid}")
        modified = row[date_key]
        if modified not in (None, ""):
            if not isinstance(modified, str) or date.fromisoformat(modified).isoformat() != modified:
                raise ValueError(f"Invalid publisher modification date for recall {nid}")
            dates.append(modified)
        records[nid] = {
            "id": f"{nid}/{language}", "publisherId": nid, "language": language,
            "title": title, "category": row[category_key], "recallClass": row[class_key],
            "organization": row["Organization"], "lastUpdated": modified or None,
            "archived": archived == "1", "citationUrl": citation, "citationLanguage": target_language,
        }
    if not dates:
        raise ValueError(f"The {language} export has no dated recall records")
    return records, {
        "records": len(records), "archived": sum(row["archived"] for row in records.values()),
        "undated": len(records) - len(dates), "oldestUpdated": min(dates), "latestUpdated": max(dates),
        "citationOtherLanguage": sum(row["citationLanguage"] != language for row in records.values()),
    }


def collect(_scope, acquire):
    catalogue = json.loads(acquire(CATALOGUE))
    package = catalogue["result"]
    resources = {entry["id"]: entry for entry in package["resources"]}
    if (catalogue.get("success") is not True or package.get("id") != DATASET
            or package.get("organization", {}).get("name") != "hc-sc"
            or len(resources) != len(package["resources"])):
        raise ValueError("Unexpected Health Canada catalogue identity")
    editions, coverage = {}, {}
    for language, (resource, url) in EXPORTS.items():
        entry = resources[resource]
        if entry.get("url") != url or entry.get("format") != "JSON" or entry.get("language") != [language]:
            raise ValueError(f"Unexpected Health Canada {language} export identity")
        editions[language], coverage[language] = parse_export(acquire(url), language)
    english, french = set(editions["en"]), set(editions["fr"])
    return {
        "schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
        "catalogueUrl": CATALOGUE, "records": [row for language in EXPORTS for row in editions[language].values()],
        "coverage": {"complete": True, "scope": "Health Canada bilingual bulk JSON export", "editions": coverage,
                     "pairedPublisherIds": len(english & french),
                     "englishOnlyPublisherIds": sorted(english - french), "frenchOnlyPublisherIds": sorted(french - english)},
    }


def compare(prior, current):
    if datetime.fromisoformat(prior["observedAt"]) >= datetime.fromisoformat(current["observedAt"]):
        raise ValueError("The recall comparison requires a later verified snapshot")
    before = {record["id"]: record for record in prior["records"]}
    after = {record["id"]: record for record in current["records"]}
    changes = []
    for identity, record in sorted(after.items()):
        earlier = before.get(identity)
        if earlier != record:
            changes.append({"kind": "added" if earlier is None else "corrected",
                            "before": earlier, "after": record})
    return {
        "collection": COLLECTION, "priorObservedAt": prior["observedAt"], "observedAt": current["observedAt"],
        "changes": changes,
        "unobservedEditions": [{"id": identity, "citationUrl": before[identity]["citationUrl"]}
                               for identity in sorted(before.keys() - after.keys())],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    mode.add_argument("--compare-archive", type=Path)
    parser.add_argument("--prior", type=Path, help="older verified snapshot for --compare-archive")
    args = parser.parse_args()
    if bool(args.compare_archive) != bool(args.prior):
        parser.error("--prior and --compare-archive must be supplied together")
    if args.output:
        result = archive_inventory(args.output, None, collect, fetch)
        print(json.dumps({"collection": COLLECTION, "coverage": result["coverage"]}))
    elif args.compare_archive:
        packets = []
        for manifest in (args.prior, args.compare_archive):
            receipt = replay_inventory(manifest, COLLECTION, collect, byte_limit)
            raw = manifest.read_bytes()
            if sha256(raw).hexdigest() != receipt["manifestSha256"]:
                raise ValueError("Recall manifest changed between verification and comparison")
            packets.append(json.loads(raw))
        print(json.dumps(compare(*packets)))
    else:
        print(json.dumps(replay_inventory(args.verify_archive, COLLECTION, collect, byte_limit)))


if __name__ == "__main__":
    main()
