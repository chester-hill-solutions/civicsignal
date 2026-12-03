#!/usr/bin/env python3
"""Print an evidence-bounded run ledger for private Workflows.

Only exact admitted occurrences in scripts/run-ledger-history.json can be
classified as expected. Actual Workflow instances remain visible, with
publication receipt status kept separate from Workflow status.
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
HISTORY = ROOT / "scripts/run-ledger-history.json"
BUCKET = "civicsignal-stage-weekly"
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


def instances(workflow, start, end):
    """List one day at a time, reporting whether every day was fully read."""
    rows, complete, errors, day = [], True, [], start.date()
    while day <= end.date():
        lower = max(start, datetime(day.year, day.month, day.day, tzinfo=timezone.utc))
        upper = min(end, datetime(day.year, day.month, day.day, tzinfo=timezone.utc) + timedelta(days=1))
        if lower < upper:
            try:
                page = json.loads(cf("workflows", "instances", "list", "--workflow-name", workflow,
                                     "--per-page", "100", "--start", lower.strftime("%Y-%m-%dT%H:%M:%SZ"),
                                     "--end", upper.strftime("%Y-%m-%dT%H:%M:%SZ")))
                if not isinstance(page, list):
                    raise ValueError("instance list was not an array")
                rows.extend(page)
                if len(page) >= 100:
                    complete = False
                    errors.append(f"list may be truncated on {day} (100 row page limit)")
            except (ValueError, subprocess.SubprocessError, OSError, TypeError) as error:
                complete = False
                errors.append(f"{day}: {error}")
        day += timedelta(days=1)
    return rows, complete, errors


def instance_get(workflow, instance_id):
    """Return (row, definitively_missing, error); ambiguous errors stay unknown."""
    try:
        value = json.loads(cf("workflows", "instances", "get", instance_id,
                              "--workflow-name", workflow, "--simple", "true"))
    except (ValueError, subprocess.SubprocessError, OSError, TypeError) as error:
        message = str(error)
        definitive = "404 Not Found" in message and "workflows.api.error.instance.not_found" in message
        return None, definitive, message
    if not isinstance(value, dict) or not value.get("status") or not value.get("queued"):
        return None, False, "exact instance GET omitted status or queued timestamp"
    # The exact metadata endpoint identifies the instance by its request path.
    return {**value, "id": instance_id, "created_on": value["queued"]}, False, None


def load_history():
    """Load exact, evidence-backed calendar occurrences; never infer old dates."""
    if not HISTORY.exists():
        return {"services": {}, "generatedAt": None}
    value = json.loads(HISTORY.read_text())
    if value.get("schemaVersion") != 1 or not isinstance(value.get("services"), dict):
        raise ValueError("run-ledger-history.json requires schemaVersion 1 and services object")
    for name, service in value["services"].items():
        if not isinstance(service, dict) or not isinstance(service.get("admittedOccurrences"), list):
            raise ValueError(f"history service {name} requires admittedOccurrences array")
        if service.get("workflow") is not None and (not isinstance(service["workflow"], str) or not service["workflow"].strip()):
            raise ValueError(f"history service {name} workflow override must be a nonempty string")
        identity = service.get("identityOverride")
        if identity is not None:
            if not isinstance(identity, dict) or not identity.get("observedAt") or not identity.get("evidence"):
                raise ValueError(f"history service {name} identity requires observedAt and evidence")
            evidence_path = Path(identity["evidence"])
            if evidence_path.is_absolute() or ".." in evidence_path.parts or not (ROOT / evidence_path).is_file():
                raise ValueError(f"history service {name} identity evidence must be an existing repo-relative path")
        seen = set()
        for occurrence in service["admittedOccurrences"]:
            if not isinstance(occurrence, dict):
                raise ValueError(f"history service {name} has a malformed occurrence")
            required = ("expectedAt", "cron", "collection", "instanceId", "evidence")
            if set(occurrence) != set(required):
                raise ValueError(f"history service {name} occurrence missing one of {required}")
            if not isinstance(occurrence["instanceId"], str) or not occurrence["instanceId"].strip():
                raise ValueError(f"history service {name} occurrence needs nonempty instanceId")
            if occurrence["instanceId"] in seen:
                raise ValueError(f"history service {name} repeats an admitted instance ID")
            seen.add(occurrence["instanceId"])
            evidence = occurrence["evidence"]
            if not isinstance(evidence, str) or not evidence or Path(evidence).is_absolute() or ".." in Path(evidence).parts:
                raise ValueError(f"history service {name} evidence must be a repo-relative path")
            if not (ROOT / evidence).is_file():
                raise ValueError(f"history evidence does not exist: {evidence}")
            try:
                parsed = datetime.fromisoformat(occurrence["expectedAt"].replace("Z", "+00:00"))
            except (TypeError, ValueError) as error:
                raise ValueError(f"invalid expectedAt for {name}: {occurrence['expectedAt']}") from error
            if parsed.tzinfo is None or parsed.utcoffset() != timedelta(0):
                raise ValueError(f"expectedAt must be UTC for {name}")
    return value


def trigger_source(row):
    trigger = row.get("trigger_source")
    if trigger is None and isinstance(row.get("trigger"), dict):
        trigger = row["trigger"].get("source")
    return trigger


def actual_row(value, service, workflow):
    try:
        created = datetime.fromisoformat(value["created_on"].replace("Z", "+00:00"))
        instance_id = value["id"]
    except (AttributeError, KeyError, TypeError, ValueError):
        return None
    if created.tzinfo is None or not isinstance(instance_id, str) or not instance_id:
        return None
    return {"service": service, "workflow": workflow,
            "createdAt": created.isoformat().replace("+00:00", "Z"),
            "workflowStatus": value.get("status", "unknown"),
            "trigger": trigger_source(value), "instanceId": instance_id}


def enrich_receipt(row, stored):
    instance_id = row["instanceId"]
    if instance_id in stored:
        entry = stored[instance_id]
        row.update(receiptStatus=entry.get("status"), receiptKey=entry.get("receiptKey"))
    elif row["service"] == "civicsignal-stage-publications":
        row.update(receipt(instance_id))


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
    parser.add_argument("--issues", action="store_true", help="print only missing, unknown, degraded or errored rows")
    parser.add_argument("--json", type=Path, help="write the full ledger as JSON to this path")
    parser.add_argument("--strict", action="store_true", help="exit 1 when a run/calendar is missing, unknown or degraded")
    args = parser.parse_args()
    if args.hours <= 0:
        parser.error("--hours must be positive")

    end = datetime.now(timezone.utc)
    start = end - timedelta(hours=args.hours)
    configured = [service for service in configs() if service["workflow"]]
    history = load_history()
    history_services = history["services"]
    if args.service:
        wanted = set(args.service)
        configured = [service for service in configured if service["name"] in wanted or service["workflow"] in wanted]
        history_services = {name: value for name, value in history_services.items()
                            if name in wanted or value.get("workflow") in wanted}

    services_by_name = {service["name"]: service for service in configured}
    for name, record in history_services.items():
        config = services_by_name.setdefault(name, {"name": name, "config": None, "crons": [],
                                                     "workflow": None, "containers": 0})
        if record.get("workflow"):
            config["workflow"] = record["workflow"]
    services = list(services_by_name.values())
    expected = []
    calendar_evidence = {}
    for service in services:
        name = service["name"]
        record = history_services.get(name)
        calendar_evidence[name] = {"coverage": "occurrence-only", "admittedOccurrences": 0,
                                   "reason": "Calendar coverage outside the admitted IDs is unknown."}
        identity = (record or {}).get("identityOverride")
        if identity:
            calendar_evidence[name]["identity"] = {"workflow": service["workflow"], **identity}
        if not record:
            continue
        workflow = record.get("workflow") or service["workflow"]
        for occurrence in record["admittedOccurrences"]:
            moment = datetime.fromisoformat(occurrence["expectedAt"].replace("Z", "+00:00"))
            if start <= moment <= end:
                expected.append({"service": name, "workflow": workflow,
                                 "collection": occurrence["collection"], "cron": occurrence["cron"],
                                 "expectedAt": occurrence["expectedAt"], "instanceId": occurrence["instanceId"],
                                 "evidence": occurrence["evidence"]})
                calendar_evidence[name]["admittedOccurrences"] += 1

    actual, list_state = {}, {}
    for service in services:
        name, workflow = service["name"], service["workflow"]
        if not workflow:
            list_state[name] = {"complete": False, "error": "workflow identity unavailable"}
            continue
        found_rows, complete, errors = instances(workflow, start, end)
        list_state[name] = {"complete": complete, "error": "; ".join(errors) or None}
        if errors:
            print(f"warning: {workflow}: {'; '.join(errors)}", file=sys.stderr)
        if not complete:
            calendar_evidence[name]["providerReason"] = list_state[name]["error"] or "instance list incomplete"
        for item in found_rows:
            row = actual_row(item, name, workflow)
            if row and start <= datetime.fromisoformat(row["createdAt"].replace("Z", "+00:00")) <= end:
                actual[(workflow, row["instanceId"])] = row

    rows = []
    for admission in expected:
        workflow, instance_id = admission["workflow"], admission["instanceId"]
        key = (workflow, instance_id)
        found = actual.get(key)
        missing, detail = False, None
        if found is None:
            fetched, missing, detail = instance_get(workflow, instance_id)
            if fetched:
                found = actual_row(fetched, admission["service"], workflow)
                if found:
                    actual[key] = found
                else:
                    detail = "exact instance GET did not return a valid instance timestamp"
        if found and found.get("trigger") == "binding":
            found.update(admission, expected=True, calendarEvidence="admitted")
            continue
        if found:
            detail = "admitted instance ID has a non-binding or unavailable trigger"
        rows.append({**admission, "workflowStatus": "MISSING" if missing else "UNKNOWN",
                     "trigger": found.get("trigger") if found else None,
                     "receiptStatus": None, "manual": False, "expected": True,
                     "detail": None if missing else detail, "calendarEvidence": "admitted"})

    if actual and not args.no_receipts:
        stored = stored_runs()
        with ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(lambda row: enrich_receipt(row, stored), actual.values()))
    for row in actual.values():
        row.setdefault("expected", False)
        row.setdefault("calendarEvidence", "unverified")
        row.setdefault("cron", None)
        row.setdefault("expectedAt", None)
        if row["service"] == "civicsignal-stage-publications":
            row.setdefault("collection", row["instanceId"].removeprefix("publication-").rsplit("-", 1)[0])
        else:
            row.setdefault("collection", None)
        row["manual"] = row.get("trigger") == "api"
        rows.append(row)

    def when(row):
        return row.get("expectedAt") or row.get("createdAt") or ""
    rows.sort(key=when)

    per_service = {}
    for service in services:
        name = service["name"]
        own = [row for row in rows if row["service"] == name]
        per_service[name] = {
            "calendarEvidence": calendar_evidence.get(name),
            "providerListComplete": list_state.get(name, {}).get("complete", False),
            "crons": len(service["crons"]),
            "expected": sum(1 for row in own if row.get("expected")),
            "started": sum(1 for row in own if row.get("expected") and row["workflowStatus"] not in ("MISSING", "UNKNOWN")),
            "missing": sum(1 for row in own if row["workflowStatus"] == "MISSING"),
            "unknown": sum(1 for row in own if row["workflowStatus"] == "UNKNOWN"),
            "errored": sum(1 for row in own if row["workflowStatus"] == "errored"),
            "degraded": sum(1 for row in own if row.get("receiptStatus") == "degraded"),
            "manual": sum(1 for row in own if row["manual"]),
        }
    summary = {"from": start.isoformat().replace("+00:00", "Z"),
               "to": end.isoformat().replace("+00:00", "Z"),
               "historyGeneratedAt": history.get("generatedAt"),
               "calendarEvidence": calendar_evidence,
               "unknownServices": sorted(calendar_evidence),
               "services": per_service,
               "totals": {key: sum(value.get(key, 0) for value in per_service.values())
                          for key in ("expected", "started", "missing", "unknown", "errored", "degraded", "manual")}}
    if args.issues:
        rows = [row for row in rows if row["workflowStatus"] in ("MISSING", "UNKNOWN", "errored")
                or row.get("receiptStatus") == "degraded"]

    if args.json:
        args.json.write_text(json.dumps({"summary": summary, "rows": rows}, indent=2) + "\n")

    print(f"window {summary['from']} -> {summary['to']}")
    print(f"{'worker':42} {'crns':>4} {'exp':>4} {'start':>5} {'miss':>4} {'unk':>4} {'err':>3} {'deg':>3} {'manual':>6}")
    for name, value in per_service.items():
        print(f"{name:42} {value['crons']:>4} {value['expected']:>4} {value['started']:>5} "
              f"{value['missing']:>4} {value['unknown']:>4} {value['errored']:>3} {value['degraded']:>3} {value['manual']:>6}")
    totals = summary["totals"]
    print(f"{'TOTAL':42} {'':>4} {totals['expected']:>4} {totals['started']:>5} "
          f"{totals['missing']:>4} {totals['unknown']:>4} {totals['errored']:>3} {totals['degraded']:>3} {totals['manual']:>6}")
    print()
    for name in summary["unknownServices"]:
        print(f"Calendar coverage outside admitted IDs is unknown: {name}")
    print()
    print(f"{'when (UTC)':17} {'worker':34} {'run':30} {'workflow':10} {'receipt':9} {'trigger':8} note")
    for row in rows:
        worker = row["service"].removeprefix("civicsignal-stage-")[:34]
        label = (row.get("collection") or row["instanceId"] or row.get("cron") or "unknown")[:30]
        note = row.get("detail") or ("manual" if row["manual"] else "")
        if not note and row["workflowStatus"] == "MISSING":
            note = f"cron {row['cron']}"
        elif not note and row.get("reason"):
            note = str(row["reason"]).splitlines()[0][:60]
        print(f"{when(row)[5:16].replace('T', ' '):17} {worker:34} {label:30} {row['workflowStatus']:10} "
              f"{str(row.get('receiptStatus') or '-'):9} {str(row.get('trigger') or '-'):8} {note}")
    if args.strict and (totals["missing"] or totals["unknown"] or totals["degraded"] or totals["errored"] or summary["unknownServices"]):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
