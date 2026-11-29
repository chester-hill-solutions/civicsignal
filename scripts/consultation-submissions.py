#!/usr/bin/env python3
"""Archive publicly listed originals for one explicitly pinned TBS consultation."""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.parse import urljoin, urlsplit
sys.path.insert(0, str(Path(__file__).resolve().parent))
from lib.parliament_intake import atomic_write

COLLECTION = "consultation-submissions"
PACKAGE_ID = "d2adf91c-0a6c-45dc-8129-89260f735dad"
API = f"https://open.canada.ca/data/api/action/package_show?id={PACKAGE_ID}"
DOWNLOAD_PREFIX = f"https://open.canada.ca/data/dataset/{PACKAGE_ID}/resource/"
MAX_METADATA = 2 * 1024 * 1024
MAX_ORIGINAL = 8 * 1024 * 1024
MAX_TOTAL = 160 * 1024 * 1024
MAX_MANIFEST = 4 * 1024 * 1024
MAX_RESOURCES = 100
EXPECTED_PUBLISHER_ID = "81765FCD-32B3-4708-A593-3AA00705E62B"
APPROVED_ATTACHMENT_HOST = "opencanada.blob.core.windows.net"


class AcquisitionFailure(ValueError):
    def __init__(self, failures):
        self.failures = failures
        self.status_counts = {}
        for failure in failures:
            key = str(failure.get("httpStatus") or "transport-or-validation")
            self.status_counts[key] = self.status_counts.get(key, 0) + 1
        super().__init__("one or more declared originals could not be verified")


def resource_url(resource):
    rid = resource.get("id")
    url = resource.get("url")
    if not isinstance(rid, str) or not re.fullmatch(r"[0-9a-fA-F-]{36}", rid):
        raise ValueError("resource has invalid publisher UUID")
    expected = DOWNLOAD_PREFIX + rid + "/download/"
    if not isinstance(url, str) or not url.startswith(expected) or urlsplit(url).scheme != "https":
        raise ValueError("resource URL is not the configured publisher download route")
    p = urlsplit(url)
    if p.hostname != "open.canada.ca" or p.username or p.password or p.query or p.fragment:
        raise ValueError("resource URL is outside the configured publisher")
    return url


def validate_original(body, fmt, content_type):
    if not 0 < len(body) <= MAX_ORIGINAL:
        raise ValueError("empty or oversized submission original")
    f = (fmt or "").strip().casefold()
    ct = (content_type or "").split(";", 1)[0].strip().casefold()
    if f == "pdf":
        if (not body.startswith(b"%PDF-") or b"%%EOF" not in body[-2048:]
                or ct not in ("application/pdf", "application/octet-stream")):
            raise ValueError("PDF bytes or media type do not match publisher metadata")
    elif f == "rtf":
        if (not body.lstrip().startswith(b"{\\rtf") or not body.rstrip().endswith(b"}")
                or ct not in ("application/rtf", "text/rtf", "application/octet-stream")):
            raise ValueError("RTF bytes or media type do not match publisher metadata")
    else:
        raise ValueError("unsupported publisher resource format")


def fetch(url, limit):
    current = url
    allowed = {"open.canada.ca", APPROVED_ATTACHMENT_HOST}
    with tempfile.TemporaryDirectory(prefix="consultation-fetch-") as directory:
        headers_path = Path(directory) / "headers"
        body_path = Path(directory) / "body"
        for _ in range(6):
            p = urlsplit(current)
            if p.scheme != "https" or p.hostname not in allowed or p.username or p.password:
                raise ValueError("source is outside approved HTTPS publisher hosts")
            result = subprocess.run(["curl", "--disable", "--silent", "--show-error", "--proto", "=https",
                "--max-redirs", "0", "--connect-timeout", "5", "--max-time", "35",
                "--max-filesize", str(limit), "--dump-header", str(headers_path), "--output", str(body_path),
                "--write-out", "%{http_code}\\n%{content_type}", current],
                capture_output=True, timeout=40, check=False)
            details = result.stdout.decode("ascii", errors="replace").splitlines()
            status = int(details[0]) if details and details[0].isdigit() else 0
            content_type = details[1].split(";", 1)[0].strip().lower() if len(details) > 1 else ""
            raw_headers = headers_path.read_bytes() if headers_path.exists() else b""
            location = None
            for line in raw_headers.decode("latin-1", errors="replace").splitlines():
                if line.lower().startswith("location:"):
                    location = line.partition(":")[2].strip()
            if status in (301, 302, 303, 307, 308) and location:
                current = urljoin(current, location)
                continue
            body = body_path.read_bytes() if body_path.exists() else b""
            if result.returncode or status != 200 or len(body) > limit:
                raise PublisherResponseError(status or None)
            return body, content_type
    raise ValueError("publisher redirect limit exceeded")


class PublisherResponseError(ValueError):
    def __init__(self, status):
        self.code = status
        super().__init__("publisher response was unsuccessful or exceeded its byte bound")


def package_metadata(fetcher=fetch):
    raw, _ = fetcher(API, MAX_METADATA)
    obj = json.loads(raw)
    if not obj.get("success") or obj.get("result", {}).get("id") != PACKAGE_ID:
        raise ValueError("CKAN package identity mismatch")
    if obj["result"].get("organization", {}).get("id", "").upper() != EXPECTED_PUBLISHER_ID:
        raise ValueError("CKAN publisher organization identity mismatch")
    resources = obj["result"].get("resources")
    if not isinstance(resources, list) or not 0 < len(resources) <= MAX_RESOURCES:
        raise ValueError("invalid or oversized CKAN resource list")
    ids = [r.get("id") for r in resources]
    if len(ids) != len(set(ids)):
        raise ValueError("duplicate publisher resource UUID")
    for r in resources:
        resource_url(r)
        if (r.get("format") or "").strip().casefold() not in ("pdf", "rtf"):
            raise ValueError("unsupported declared resource format")
    return obj["result"], raw


def _store(root, body):
    digest = sha256(body).hexdigest()
    path = root / "sources" / "objects" / digest[:2] / digest
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError("existing archive object failed checksum")
    if not path.exists():
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
            f.write(body)
            tmp = Path(f.name)
        tmp.replace(path)
    return {"sha256": digest, "bytes": len(body), "object": str(path.relative_to(root))}


def collect(output, fetcher=fetch, observed_at=None):
    output = Path(output)
    root = output.parent
    package, raw = package_metadata(fetcher)
    metadata = _store(root, raw)
    rows, failures, total = [], [], len(raw)
    resources = sorted(package["resources"], key=lambda r: r["id"])
    for r in resources:
        row = {"resourceId": r["id"], "sourceUrl": resource_url(r), "format": r.get("format"),
               "language": r.get("language"), "publisherFields": {k: r[k] for k in
                ("created", "last_modified", "metadata_modified", "revision_timestamp", "hash", "name") if r.get(k) is not None}}
        try:
            if total >= MAX_TOTAL:
                raise ValueError("declared total byte ceiling reached")
            body, media = fetcher(row["sourceUrl"], min(MAX_ORIGINAL, MAX_TOTAL-total))
            validate_original(body, row["format"], media)
            archived = _store(root, body)
            total += len(body)
            row.update({"status": "verified", "mediaType": media, "original": archived})
        except (OSError, ValueError, subprocess.SubprocessError) as e:
            # Keep failure detail bounded and free of URLs, filenames, and redirect targets.
            row.update({"status": "failed", "failure": type(e).__name__,
                        "httpStatus": getattr(e, "code", None)})
            failures.append(r["id"])
        rows.append(row)
    if failures:
        raise AcquisitionFailure([row for row in rows if row["status"] == "failed"])
    observed_at = observed_at or datetime.now(timezone.utc).isoformat()
    instant = datetime.fromisoformat(observed_at.replace("Z", "+00:00"))
    if instant.utcoffset() is None:
        raise ValueError("observedAt must include a timezone")
    declared_ids = [r["id"] for r in resources]
    formats = {}
    for r in resources:
        fmt = r.get("format", "").strip().upper()
        formats[fmt] = formats.get(fmt, 0) + 1
    packet = {"schemaVersion": 1, "collection": COLLECTION, "scope": {"packageId": PACKAGE_ID, "resourceIds": declared_ids},
      "observedAt": observed_at, "package": {"id": package["id"], "title": package.get("title"),
       "publisher": package.get("organization", {}).get("title"), "metadataModified": package.get("metadata_modified")},
      "metadataOriginal": metadata, "records": rows,
      "coverage": {"complete": len(rows) == len(declared_ids) and not failures,
       "declaredResources": len(declared_ids), "attemptedResources": len(rows),
       "verifiedOriginals": sum(r["status"] == "verified" for r in rows), "failedDownloads": len(failures),
       "failedResourceIds": failures, "resourceIds": declared_ids,
       "formatCounts": formats,
       "outcomeSubstantiveSubmissionCount": 78,
       "outcomeCountRelationship": "publisher report count is separate from catalogued resource count; no missing records inferred"},
      "sources": [{"url": API, **metadata}] + [{"url": r["sourceUrl"], **r["original"]} for r in rows if r["status"] == "verified"]}
    output.parent.mkdir(parents=True, exist_ok=True)
    raw_manifest = (json.dumps(packet, ensure_ascii=False, indent=2) + "\n").encode()
    (root / "sources" / "inventories" / COLLECTION).mkdir(parents=True, exist_ok=True)
    inv = root / "sources" / "inventories" / COLLECTION / (sha256(raw_manifest).hexdigest() + ".json")
    atomic_write(inv, raw_manifest)
    atomic_write(output, raw_manifest)
    return packet


def verify_archive(path):
    path = Path(path)
    if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_MANIFEST:
        raise ValueError("invalid consultation-submissions manifest")
    raw = path.read_bytes(); packet = json.loads(raw)
    if packet.get("collection") != COLLECTION or packet.get("scope", {}).get("packageId") != PACKAGE_ID:
        raise ValueError("unsupported consultation-submissions archive scope")
    instant = datetime.fromisoformat(packet["observedAt"].replace("Z", "+00:00"))
    if instant.utcoffset() is None:
        raise ValueError("observedAt must include timezone")
    root = path.parent
    inv = root / "sources" / "inventories" / COLLECTION / (sha256(raw).hexdigest() + ".json")
    if not inv.is_file() or inv.is_symlink() or inv.read_bytes() != raw:
        raise ValueError("manifest inventory checksum mismatch")
    ids = packet["scope"]["resourceIds"]
    rows = packet["records"]
    if [r["resourceId"] for r in rows] != ids or len(set(ids)) != len(ids):
        raise ValueError("resource identities or declared scope do not reconcile")
    sources = packet.get("sources")
    if not isinstance(sources, list) or not sources:
        raise ValueError("archive has no source receipts")
    source_by_url = {s.get("url"): s for s in sources if isinstance(s, dict)}
    if len(source_by_url) != len(sources):
        raise ValueError("duplicate or malformed source receipt")
    meta_ref = packet.get("metadataOriginal", {})
    meta_digest = meta_ref.get("sha256", "")
    if meta_ref.get("object") != f"sources/objects/{meta_digest[:2]}/{meta_digest}":
        raise ValueError("CKAN metadata object path is not canonical")
    if source_by_url.get(API, {}).get("sha256") != meta_ref.get("sha256") or source_by_url.get(API, {}).get("bytes") != meta_ref.get("bytes"):
        raise ValueError("metadata receipt does not match CKAN source receipt")
    meta_blob = root / meta_ref.get("object", "")
    if (meta_blob.is_symlink() or not meta_blob.is_file() or meta_blob.stat().st_size != meta_ref.get("bytes")
            or sha256(meta_blob.read_bytes()).hexdigest() != meta_ref.get("sha256")):
        raise ValueError("CKAN metadata original is missing or fails its digest")
    metadata = json.loads(meta_blob.read_bytes())
    if not metadata.get("success") or metadata.get("result", {}).get("id") != PACKAGE_ID:
        raise ValueError("archived CKAN metadata identity mismatch")
    if metadata["result"].get("organization", {}).get("id", "").upper() != EXPECTED_PUBLISHER_ID:
        raise ValueError("archived CKAN publisher identity mismatch")
    declared = {r.get("id"): r for r in metadata["result"].get("resources", [])}
    if set(declared) != set(ids):
        raise ValueError("declared resource scope differs from retained CKAN metadata")
    for row in rows:
        resource_url({"id": row["resourceId"], "url": row["sourceUrl"]})
        original_decl = declared[row["resourceId"]]
        if row.get("format", "").casefold() != (original_decl.get("format") or "").strip().casefold():
            raise ValueError("resource format differs from retained CKAN metadata")
        if row["sourceUrl"] != resource_url(original_decl):
            raise ValueError("resource URL differs from retained CKAN metadata")
        expected_fields = {k: original_decl[k] for k in
            ("created", "last_modified", "metadata_modified", "revision_timestamp", "hash", "name")
            if original_decl.get(k) is not None}
        if row.get("language") != original_decl.get("language") or row.get("publisherFields") != expected_fields:
            raise ValueError("resource language or publisher fields differ from retained CKAN metadata")
        if row["status"] == "verified":
            item = row["original"]; f = item["object"]
            expected_path = f"sources/objects/{item['sha256'][:2]}/{item['sha256']}"
            if f != expected_path or source_by_url.get(row["sourceUrl"], {}).get("sha256") != item["sha256"]:
                raise ValueError("original object path or source receipt is not canonical")
            blob = root / f
            if blob.is_symlink() or not blob.is_file() or blob.stat().st_size != item["bytes"]:
                raise ValueError("missing or invalid archived original")
            body = blob.read_bytes()
            if sha256(body).hexdigest() != item["sha256"]:
                raise ValueError("archived original checksum mismatch")
            validate_original(body, row["format"], row["mediaType"])
        elif row["status"] != "failed":
            raise ValueError("unsupported resource acquisition status")
    expected_source_urls = {API} | {r["sourceUrl"] for r in rows if r["status"] == "verified"}
    if set(source_by_url) != expected_source_urls:
        raise ValueError("source receipts do not match verified declared originals")
    verified = sum(row.get("status") == "verified" for row in rows)
    failed = [row["resourceId"] for row in rows if row.get("status") != "verified"]
    cov = packet["coverage"]
    declared_formats = {}
    for resource in declared.values():
        fmt = (resource.get("format") or "").strip().upper()
        declared_formats[fmt] = declared_formats.get(fmt, 0) + 1
    format_counts = {fmt: sum((row.get("format") or "").strip().upper() == fmt for row in rows)
                     for fmt in declared_formats}
    if (cov.get("declaredResources") != len(ids) or cov.get("attemptedResources") != len(rows)
            or cov.get("verifiedOriginals") != verified or cov.get("failedDownloads") != len(failed)
            or cov.get("failedResourceIds") != failed or cov.get("complete") != (len(rows) == len(ids) and not failed)
            or cov.get("resourceIds") != ids or cov.get("formatCounts") != declared_formats
            or format_counts != declared_formats
            or packet.get("package", {}).get("title") != metadata["result"].get("title")
            or packet.get("package", {}).get("publisher") != metadata["result"].get("organization", {}).get("title")
            or packet.get("package", {}).get("metadataModified") != metadata["result"].get("metadata_modified")):
        raise ValueError("coverage does not reconcile to declared scope")
    return packet


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    args = parser.parse_args(); path = args.output or args.verify_archive
    try:
        packet = collect(path) if args.output else verify_archive(path)
    except AcquisitionFailure as e:
        print(json.dumps({"collection": COLLECTION, "error": str(e), "failedDownloads": len(e.failures),
                          "httpStatusCounts": e.status_counts}, ensure_ascii=False), file=sys.stderr)
        raise SystemExit(2)
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as e:
        parser.error(str(e))
    print(json.dumps({"collection": COLLECTION, "manifestSha256": sha256(path.read_bytes()).hexdigest(),
      "coverage": packet["coverage"], "records": len(packet["records"]), "sources": len(packet["sources"]),
      "verifiedOriginals": packet["coverage"]["verifiedOriginals"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
