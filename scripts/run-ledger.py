#!/usr/bin/env python3
"""Print the expected-versus-actual run ledger for every private Workflow.

Expected occurrences come from each Worker's cron triggers (and, for
publications, from the collection registry and its batches). Actual rows come
from the Workflow instance lists, and a publication row also carries its dated
receipt status. Workflow status is not publication status: a complete instance
can carry a degraded receipt.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import glob
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
REGISTRY = ROOT / "services/publications/collections.json"
BUCKET = "civicsignal-stage-weekly"
WEEKDAYS = {"SUN": 6, "MON": 0, "TUE": 1, "WED": 2, "THU": 3, "FRI": 4, "SAT": 5}
COMMENT = re.compile(r"^\s*//.*$", re.M)


def cf(*args):
    result = subprocess.run(["cf", *args], capture_output=True, timeout=120)
    if result.returncode:
        raise ValueError(result.stderr.decode(errors="replace").strip() or "Cloudflare CLI read failed")
    return result.stdout


def configs():
    rows = []
    for path in sorted(glob.glob(str(ROOT / "services/**/wrangler.jsonc"), recursive=True)):
        text = COMMENT.sub("", Path(path).read_text())
        try:
            value = json.loads(text)
        except ValueError:
            continue
        crons = value.get("triggers", {}).get("crons", []) or []
        workflows = value.get("workflows", []) or []
        workflows = [workflow for workflow in workflows if not workflow.get("script_name")]
        name = value.get("name")
        if not name:
            continue
        rows.append({
            "config": str(Path(path).relative_to(ROOT)),
            "name": name,
            "crons": crons,
            "workflow": workflows[0]["name"] if workflows else None,
            "containers": len(value.get("containers", []) or []),
        })
    return rows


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


def registry():
    return json.loads(REGISTRY.read_text())


def expected_rows(service, start, end):
    """Expected occurrences in the window. Publications expand per collection."""
    rows = []
    value = registry() if service["name"] == "civicsignal-stage-publications" else None
    moment = start.replace(second=0, microsecond=0)
    while moment <= end:
        for cron in service["crons"]:
            if not cron_matches(cron, moment):
                continue
            if value is not None:
                epoch = int(moment.timestamp()) * 1000
                for collection, entry in value["collections"].items():
                    if cron in entry["batches"]:
                        rows.append({
                            "service": service["name"], "workflow": service["workflow"],
                            "collection": collection, "cron": cron,
                            "expectedAt": moment.isoformat().replace("+00:00", "Z"),
                            "instanceId": f"publication-{collection}-{epoch}",
                        })
            else:
                rows.append({
                    "service": service["name"], "workflow": service["workflow"],
                    "collection": None, "cron": cron,
                    "expectedAt": moment.isoformat().replace("+00:00", "Z"),
                    "instanceId": None,
                })
        moment += timedelta(minutes=1)
    return rows


def instances(workflow, start, end):
    """List one day at a time; the CLI exposes no cursor in its array output."""
    rows, day = [], start.date()
    while day <= end.date():
        lower = max(start, datetime(day.year, day.month, day.day, tzinfo=timezone.utc))
        upper = min(end, datetime(day.year, day.month, day.day, tzinfo=timezone.utc) + timedelta(days=1))
        if lower < upper:
            page = json.loads(cf("workflows", "instances", "list", "--workflow-name", workflow,
                                 "--per-page", "100", "--start", lower.strftime("%Y-%m-%dT%H:%M:%SZ"),
                                 "--end", upper.strftime("%Y-%m-%dT%H:%M:%SZ")))
            rows.extend(page)
            if len(page) >= 100:
                print(f"warning: {workflow} exceeded 100 instances on {day}", file=sys.stderr)
        day += timedelta(days=1)
    return rows


def stored_runs():
    """Read the ledger objects the Workflows write after each receipt."""
    keys = json.loads(cf("r2", "objects", "list", "--bucket-name", BUCKET, "--prefix", "weekly/ledger/"))

    def read(key):
        try:
            return json.loads(cf("r2", "objects", "get", key, "--bucket-name", BUCKET))
        except ValueError:
            return None
    with ThreadPoolExecutor(max_workers=8) as pool:
        rows = pool.map(read, [entry["key"] for entry in keys])
    return {row["instanceId"]: row for row in rows if row and row.get("instanceId")}


def receipt(instance_id):
    collection = instance_id.removeprefix("publication-").rsplit("-", 1)[0]
    key = f"weekly/publication-{collection}/runs/{instance_id}.json"
    try:
        body = json.loads(cf("r2", "objects", "get", key, "--bucket-name", BUCKET))
    except ValueError:
        return {"receiptKey": key, "receiptStatus": None, "reason": None}
    return {"receiptKey": key, "receiptStatus": body.get("status"), "reason": body.get("reason")}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hours", type=int, default=168, help="window ending now (default 168)")
    parser.add_argument("--service", action="append", help="limit to a Worker or workflow name")
    parser.add_argument("--no-receipts", action="store_true", help="skip publication receipt reads")
    parser.add_argument("--issues", action="store_true", help="print only missing, degraded or errored rows")
    parser.add_argument("--json", type=Path, help="write the full ledger as JSON to this path")
    parser.add_argument("--strict", action="store_true", help="exit 1 when a run is missing or degraded")
    args = parser.parse_args()
    if args.hours <= 0:
        parser.error("--hours must be positive")

    end = datetime.now(timezone.utc)
    start = end - timedelta(hours=args.hours)
    services = [service for service in configs() if service["workflow"]]
    if args.service:
        wanted = set(args.service)
        services = [service for service in services if service["name"] in wanted or service["workflow"] in wanted]

    unreadable = set()
    expected = []
    for service in services:
        expected.extend(expected_rows(service, start, end))
    actual = {}
    for service in services:
        try:
            rows = instances(service["workflow"], start, end)
        except ValueError as error:
            if "not_found" in str(error):
                unreadable.add(service["name"])
            print(f"warning: {service['workflow']}: {error}", file=sys.stderr)
            continue
        for row in rows:
            created = datetime.fromisoformat(row["created_on"].replace("Z", "+00:00"))
            if created >= start:
                actual[row["id"]] = {
                    "service": service["name"], "workflow": service["workflow"],
                    "createdAt": created.isoformat().replace("+00:00", "Z"),
                    "workflowStatus": row["status"], "trigger": row.get("trigger_source"),
                    "instanceId": row["id"],
                }

    expected = [row for row in expected if row["service"] not in unreadable]
    if not args.no_receipts:
        stored = stored_runs()
        fallback = []
        for instance_id, row in actual.items():
            if instance_id in stored:
                row["receiptStatus"] = stored[instance_id].get("status")
                row["receiptKey"] = stored[instance_id].get("receiptKey")
            elif row["service"] == "civicsignal-stage-publications":
                fallback.append(instance_id)
        with ThreadPoolExecutor(max_workers=8) as pool:
            receipts = dict(zip(fallback, pool.map(receipt, fallback)))
        for instance_id, value in receipts.items():
            actual[instance_id].update(value)

    # Publications match by exact instance id; every other service matches an
    # instance created in the expected cron minute.
    by_minute = {}
    for row in expected:
        if row["instanceId"] is None:
            by_minute[(row["service"], row["expectedAt"])] = row
    matched = {row["instanceId"] for row in expected if row["instanceId"] in actual}
    matched_keys = set()
    for instance_id, row in actual.items():
        if instance_id in matched:
            row["expected"] = True
            continue
        key = (row["service"], row["createdAt"][:16] + ":00Z")
        row["expected"] = key in by_minute
        if row["expected"]:
            matched_keys.add(key)

    rows = []
    for row in expected:
        if row["instanceId"] and row["instanceId"] in actual:
            continue
        if row["instanceId"] is None and (row["service"], row["expectedAt"]) in matched_keys:
            continue
        rows.append({**row, "workflowStatus": "MISSING", "trigger": None, "receiptStatus": None, "manual": False})
    for row in actual.values():
        rows.append({**row, "cron": None, "expectedAt": None, "collection": row.get("collection"),
                     "manual": not row["expected"]})
        if row["service"] == "civicsignal-stage-publications":
            rows[-1]["collection"] = row["instanceId"].removeprefix("publication-").rsplit("-", 1)[0]

    def when(row):
        return row.get("expectedAt") or row.get("createdAt") or ""
    rows.sort(key=when)
    if args.issues:
        rows = [row for row in rows if row["workflowStatus"] in ("MISSING", "errored")
                or row.get("receiptStatus") == "degraded"]

    per_service = {}
    for service in services:
        name = service["name"]
        own = [row for row in rows if row["service"] == name]
        if name in unreadable:
            per_service[name] = {"unreadable": True}
            continue
        per_service[name] = {
            "crons": len(service["crons"]),
            "expected": sum(1 for row in own if not row["manual"]),
            "started": sum(1 for row in own if row["workflowStatus"] != "MISSING"),
            "missing": sum(1 for row in own if row["workflowStatus"] == "MISSING"),
            "errored": sum(1 for row in own if row["workflowStatus"] == "errored"),
            "degraded": sum(1 for row in own if row.get("receiptStatus") == "degraded"),
            "manual": sum(1 for row in own if row["manual"]),
        }
    summary = {
        "from": start.isoformat().replace("+00:00", "Z"),
        "to": end.isoformat().replace("+00:00", "Z"),
        "services": per_service,
        "totals": {key: sum(value.get(key, 0) for value in per_service.values())
                   for key in ("expected", "started", "missing", "errored", "degraded", "manual")},
    }

    if args.json:
        args.json.write_text(json.dumps({"summary": summary, "rows": rows}, indent=2) + "\n")

    print(f"window {summary['from']} -> {summary['to']}")
    print(f"{'worker':42} {'crns':>4} {'exp':>4} {'start':>5} {'miss':>4} {'err':>3} {'deg':>3} {'manual':>6}")
    for name, value in per_service.items():
        if value.get("unreadable"):
            print(f"{name:42} {value.get('crons', 0):>4} {'n/a':>4} {'n/a':>5} {'n/a':>4} {'n/a':>3} {'n/a':>3} {'n/a':>6}")
            continue
        print(f"{name:42} {value['crons']:>4} {value['expected']:>4} {value['started']:>5} "
              f"{value['missing']:>4} {value['errored']:>3} {value['degraded']:>3} {value['manual']:>6}")
    totals = summary["totals"]
    print(f"{'TOTAL':42} {'':>4} {totals['expected']:>4} {totals['started']:>5} "
          f"{totals['missing']:>4} {totals['errored']:>3} {totals['degraded']:>3} {totals['manual']:>6}")
    print()
    print(f"{'when (UTC)':17} {'worker':34} {'run':30} {'workflow':10} {'receipt':9} {'trigger':8} note")
    for row in rows:
        worker = row["service"].removeprefix("civicsignal-stage-")[:34]
        label = (row.get("collection") or row["instanceId"] or row["cron"])[:30]
        note = ""
        if row["manual"]:
            note = "manual"
        elif row["workflowStatus"] == "MISSING":
            note = f"cron {row['cron']}"
        elif row.get("reason"):
            note = str(row["reason"]).splitlines()[0][:60]
        print(f"{when(row)[5:16].replace('T', ' '):17} {worker:34} {label:30} {row['workflowStatus']:10} "
              f"{str(row.get('receiptStatus') or '-'):9} {str(row.get('trigger') or '-'):8} {note}")
    if args.strict and (totals["missing"] or totals["degraded"] or totals["errored"]):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
