#!/usr/bin/env python3
"""Compare live Orders in Council evidence with a verified publication archive."""

import argparse
from collections import Counter
from datetime import date, datetime, timedelta, timezone
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "services/institution-coverage/container"))

from snapshot import digest, restore  # noqa: E402


def load_collector():
    path = ROOT / "scripts/orders-in-council.py"
    spec = importlib.util.spec_from_file_location("orders_in_council", path)
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load Orders in Council collector at {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


collector = load_collector()

DEFAULT_RECEIPT = "weekly/publication-orders-in-council/runs/publication-orders-in-council-1795886520000.json"
DEFAULT_BUCKET = "civicsignal-stage-weekly"
COLLECTION_PREFIX = "weekly/publication-orders-in-council"


def cf(*args):
    account = os.environ.get("CLOUDFLARE_ACCOUNT_ID")
    if not account:
        raise ValueError("CLOUDFLARE_ACCOUNT_ID must be set")
    result = subprocess.run(
        ["cf", *args], env={**os.environ, "CLOUDFLARE_ACCOUNT_ID": account},
        capture_output=True, timeout=120,
    )
    if result.returncode:
        raise ValueError(result.stderr.decode(errors="replace").strip() or "Cloudflare CLI read failed")
    return result.stdout


def read_object(key, bucket):
    return cf("r2", "objects", "get", key, "--bucket-name", bucket)


def verified_document(ref, directory, bucket):
    checksum = ref.get("sha256")
    if not isinstance(checksum, str) or len(checksum) != 64 or any(c not in "0123456789abcdef" for c in checksum):
        raise ValueError(f"Invalid {directory} digest")
    key = f"{COLLECTION_PREFIX}/{directory}/{checksum}.json"
    if ref.get("key") != key:
        raise ValueError(f"Invalid {directory} object reference")
    raw = read_object(key, bucket)
    if len(raw) != ref.get("bytes") or digest(raw) != checksum:
        raise ValueError(f"Archived {directory} bytes differ from the receipt")
    return json.loads(raw)


def fetch_last_good(receipt_key, bucket):
    receipt = json.loads(read_object(receipt_key, bucket))
    if receipt.get("collection") != "orders-in-council" or receipt.get("receiptKey") != receipt_key:
        raise ValueError("Receipt does not identify the requested Orders in Council publication")
    manifest = verified_document(receipt["state"], "manifests", bucket)
    with tempfile.TemporaryDirectory(prefix="civicsignal-orders-restore-") as workspace:
        restore(workspace, manifest, lambda key: read_object(key, bucket),
                allowed=("archive",), prefix=COLLECTION_PREFIX)
        packet = json.loads((Path(workspace) / "archive/latest.json").read_bytes())
    if packet.get("collection") != "orders-in-council":
        raise ValueError("Restored archive is not an Orders in Council packet")
    return receipt, packet


def _records_by_key(packet):
    records = packet["records"]
    indexed = {record["key"]: record for record in records}
    if len(indexed) != len(records):
        raise ValueError("Packet contains duplicate record keys")
    return indexed


def _counts(packet):
    records = packet["records"]
    statuses = Counter(record["status"] for record in records)
    attachments = Counter(
        edition["attachment"]["status"]
        for record in records for edition in record.get("editions", {}).values()
    )
    return {
        "records": len(records),
        "statuses": dict(sorted(statuses.items())),
        "attachments": dict(sorted(attachments.items())),
    }


def compare(last_good_packet, current_packet):
    """Return record and language-edition evidence differences without mutating inputs."""
    previous = _records_by_key(last_good_packet)
    current = _records_by_key(current_packet)
    missing_keys = sorted(previous.keys() - current.keys())
    added_keys = sorted(current.keys() - previous.keys())
    window = current_packet.get("dateScope", {})
    first, last = window.get("fromDate"), window.get("toDate")
    missing_in_window = []
    for key in missing_keys:
        dates = {
            edition.get("dateMade")
            for edition in previous[key].get("editions", {}).values()
            if edition.get("dateMade")
        }
        if first and last and any(first <= made <= last for made in dates):
            missing_in_window.append(key)
    status_changes = []
    attachment_changes = []
    evidence_declined = bool(missing_in_window)

    for key in sorted(previous.keys() & current.keys()):
        before, after = previous[key], current[key]
        if before.get("status") != after.get("status"):
            status_changes.append({"key": key, "from": before.get("status"), "to": after.get("status")})
        old_editions = before.get("editions", {})
        new_editions = after.get("editions", {})
        for language in sorted(old_editions.keys() | new_editions.keys()):
            old_edition, new_edition = old_editions.get(language), new_editions.get(language)
            old_status = old_edition["attachment"]["status"] if old_edition else None
            new_status = new_edition["attachment"]["status"] if new_edition else None
            if old_status != new_status:
                change = {"key": key, "language": language, "from": old_status, "to": new_status}
                if new_edition:
                    if "reason" in new_edition["attachment"]:
                        change["reason"] = new_edition["attachment"]["reason"]
                    if "httpStatus" in new_edition["attachment"]:
                        change["httpStatus"] = new_edition["attachment"]["httpStatus"]
                attachment_changes.append(change)
                if old_status == "archived" and new_status in {"unavailable", "identity-gap"}:
                    evidence_declined = True

    return {
        "missing": missing_keys,
        "missingInWindow": missing_in_window,
        "added": added_keys,
        "statusChanges": status_changes,
        "attachmentChanges": attachment_changes,
        "evidenceDeclined": evidence_declined,
    }


def run(args):
    finish = args.as_of or datetime.now(timezone.utc).date()
    days = collector.DEFAULT_DAYS if args.days is None else args.days
    if not 1 <= days <= collector.MAX_DAYS:
        raise ValueError(f"Use a date window from 1 to {collector.MAX_DAYS} days")
    start, finish = collector.parse_scope((finish - timedelta(days=days - 1)).isoformat(), finish.isoformat())

    receipt, last_good_packet = fetch_last_good(args.last_good_receipt, args.bucket)
    current_packet = collector.collect(None, collector.transport(start, finish), start=start, finish=finish)
    result = {
        "lastGood": {
            "instanceId": receipt["instanceId"],
            "dateScope": last_good_packet["dateScope"],
            "counts": _counts(last_good_packet),
        },
        "current": {"dateScope": current_packet["dateScope"], "counts": _counts(current_packet)},
        **compare(last_good_packet, current_packet),
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    encoded = json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    args.output.write_text(encoded, encoding="utf-8")
    print(encoded, end="")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--last-good-receipt", default=DEFAULT_RECEIPT, help="R2 key for the verified publication receipt")
    parser.add_argument("--bucket", default=DEFAULT_BUCKET)
    parser.add_argument("--as-of", type=date.fromisoformat, help="Inclusive date-made cutoff (defaults to UTC today)")
    parser.add_argument("--days", type=int, default=collector.DEFAULT_DAYS)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        run(args)
    except (AttributeError, KeyError, OSError, OverflowError, subprocess.SubprocessError, TypeError, ValueError) as error:
        print(f"Orders in Council comparison failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
