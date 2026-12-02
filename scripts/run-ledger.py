#!/usr/bin/env python3
"""Print the expected-versus-actual run ledger for the private publication Workflows.

The expected side comes from the collection registry and its cron batches. The
actual side is the Workflow instance list plus each dated receipt. Receipt status
is authoritative: a Workflow can be `complete` while its receipt is `degraded`.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
REGISTRY = ROOT / "services/publications/collections.json"
BUCKET = "civicsignal-stage-weekly"
PUBLICATIONS = "civicsignal-stage-publications"
SERVICES = {
    "publications": ("civicsignal-stage-publications", "publication-"),
    "parliament": ("civicsignal-stage-parliament", "parliament-"),
    "institution-coverage": ("civicsignal-stage-institution-coverage", "institution-coverage-"),
}
WEEKDAYS = {"SUN": 6, "MON": 0, "TUE": 1, "WED": 2, "THU": 3, "FRI": 4, "SAT": 5}


def cf(*args):
    result = subprocess.run(["cf", *args], capture_output=True, timeout=120)
    if result.returncode:
        raise ValueError(result.stderr.decode(errors="replace").strip() or "Cloudflare CLI read failed")
    return result.stdout


def cron_matches(cron, moment):
    minute, hour, _day, _month, weekday = cron.split()
    if int(minute) != moment.minute or int(hour) != moment.hour:
        return False
    if weekday == "*":
        return True
    days = set()
    for part in weekday.split(","):
        if "-" in part:
            first, last = part.split("-")
            days |= set(range(WEEKDAYS[first], WEEKDAYS[last] + 1))
        else:
            days.add(WEEKDAYS[part])
    return moment.weekday() in days


def expected_publications(start, end):
    registry = json.loads(REGISTRY.read_text())
    crons = registry["crons"]
    expected = {}
    moment = start
    while moment <= end:
        for cron in crons:
            if not cron_matches(cron, moment):
                continue
            epoch = int(moment.timestamp()) * 1000
            for collection, entry in registry["collections"].items():
                if cron in entry["batches"]:
                    expected[f"publication-{collection}-{epoch}"] = {
                        "service": "publications", "collection": collection, "cron": cron,
                        "expectedAt": moment.isoformat().replace("+00:00", "Z"),
                        "instanceId": f"publication-{collection}-{epoch}",
                    }
        moment += timedelta(minutes=1)
    return expected


def instances(service, start):
    workflow, _ = SERVICES[service]
    rows = json.loads(cf("workflows", "instances", "list", "--workflow-name", workflow))
    result = {}
    for row in rows:
        created = datetime.fromisoformat(row["created_on"].replace("Z", "+00:00"))
        if created >= start:
            result[row["id"]] = {
                "service": service,
                "createdAt": created.isoformat().replace("+00:00", "Z"),
                "workflowStatus": row["status"],
                "trigger": row.get("trigger_source"),
            }
    return result


def receipt(instance_id):
    collection = instance_id.removeprefix("publication-").rsplit("-", 1)[0]
    key = f"weekly/publication-{collection}/runs/{instance_id}.json"
    try:
        body = json.loads(cf("r2", "objects", "get", key, "--bucket-name", BUCKET))
    except ValueError:
        return {"receiptKey": key, "receiptStatus": None, "reason": None}
    return {
        "receiptKey": key,
        "receiptStatus": body.get("status"),
        "reason": body.get("reason"),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hours", type=int, default=48, help="window ending now (default 48)")
    parser.add_argument("--service", action="append", choices=sorted(SERVICES),
                        help="service to include (default publications)")
    parser.add_argument("--no-receipts", action="store_true", help="skip R2 receipt reads")
    parser.add_argument("--json", action="store_true", help="print the ledger as JSON")
    parser.add_argument("--strict", action="store_true", help="exit 1 when a run is missing or degraded")
    args = parser.parse_args()
    if args.hours <= 0:
        parser.error("--hours must be positive")
    services = args.service or ["publications"]

    end = datetime.now(timezone.utc)
    start = end - timedelta(hours=args.hours)
    expected = expected_publications(start, end) if "publications" in services else {}
    actual = {}
    for service in services:
        actual.update(instances(service, start))

    if not args.no_receipts:
        pending = [row["instanceId"] for row in actual.values() if row["service"] == "publications"]
        with ThreadPoolExecutor(max_workers=8) as pool:
            receipts = dict(zip(pending, pool.map(receipt, pending)))
        for instance_id, value in receipts.items():
            actual[instance_id].update(value)

    rows = []
    for instance_id in sorted(set(expected) | set(actual), key=lambda key: (expected.get(key) or actual.get(key)).get("expectedAt", (actual.get(key) or {}).get("createdAt"))):
        if instance_id in actual:
            row = {**actual[instance_id], "instanceId": instance_id}
            row["expectedAt"] = expected.get(instance_id, {}).get("expectedAt")
            row["collection"] = expected.get(instance_id, {}).get("collection") or (
                instance_id[len("publication-"):].rsplit("-", 1)[0] if row["service"] == "publications" else None)
            row["cron"] = expected.get(instance_id, {}).get("cron")
            row["manual"] = instance_id not in expected
        else:
            row = {**expected[instance_id], "workflowStatus": "MISSING", "trigger": None,
                   "receiptStatus": None, "manual": False}
        rows.append(row)

    summary = {
        "from": start.isoformat().replace("+00:00", "Z"),
        "to": end.isoformat().replace("+00:00", "Z"),
        "expected": len(expected),
        "actual": len(actual),
        "manual": sum(1 for row in rows if row["manual"]),
        "missing": sum(1 for row in rows if row["workflowStatus"] == "MISSING"),
        "errored": sum(1 for row in rows if row["workflowStatus"] == "errored"),
        "degraded": sum(1 for row in rows if row.get("receiptStatus") == "degraded"),
        "complete": sum(1 for row in rows if row.get("receiptStatus") == "complete"),
    }
    if args.json:
        print(json.dumps({"summary": summary, "rows": rows}, indent=2))
    else:
        print(f"window {summary['from']} -> {summary['to']}")
        print(f"expected {summary['expected']} · started {summary['actual']} · manual {summary['manual']} · "
              f"missing {summary['missing']} · errored {summary['errored']} · degraded {summary['degraded']}")
        print()
        print(f"{'when (UTC)':17} {'service':21} {'collection':34} {'workflow':10} {'receipt':9} {'trigger':8} note")
        for row in rows:
            when = (row.get("expectedAt") or row.get("createdAt") or "")[5:16].replace("T", " ")
            receipt_status = row.get("receiptStatus") or "-"
            note = "manual" if row["manual"] else ""
            if row["workflowStatus"] == "MISSING":
                note = f"cron {row['cron']}"
            elif row.get("reason"):
                note = row["reason"].splitlines()[0][:60]
            print(f"{when:17} {row['service']:21} {str(row.get('collection'))[:34]:34} "
                  f"{row['workflowStatus']:10} {receipt_status:9} {str(row.get('trigger')):8} {note}")
    if args.strict and (summary["missing"] or summary["degraded"] or summary["errored"]):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
