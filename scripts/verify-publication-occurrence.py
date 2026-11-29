#!/usr/bin/env python3
"""Independently read and replay one dated private Cloudflare publication."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services/institution-coverage/container"))
from snapshot import digest, restore  # noqa: E402

WORKFLOW = "civicsignal-stage-publications"
BUCKET = "civicsignal-stage-weekly"


def cf(*args, optional=False):
    result = subprocess.run(["cf", *args], capture_output=True, timeout=120)
    if result.returncode:
        if optional and b"[10007]" in result.stderr:
            return None
        raise ValueError(result.stderr.decode(errors="replace").strip() or "Cloudflare CLI read failed")
    return result.stdout


def verify_occurrence(collection, scheduled_time, trigger):
    base = f"weekly/publication-{collection}"
    instance = f"publication-{collection}-{scheduled_time}"
    receipt_key = f"{base}/runs/{instance}.json"

    def read(key, optional=False):
        return cf("r2", "objects", "get", key, "--bucket-name", BUCKET, optional=optional)

    def document(ref, directory):
        if not re.fullmatch(r"[a-f0-9]{64}", ref["sha256"]):
            raise ValueError(f"Invalid {directory} digest")
        key = f"{base}/{directory}/{ref['sha256']}.json"
        if ref["key"] != key:
            raise ValueError(f"Invalid {directory} object reference")
        raw = read(key)
        if len(raw) != ref["bytes"] or digest(raw) != ref["sha256"]:
            raise ValueError(f"Archived {directory} bytes differ from the receipt")
        return json.loads(raw)

    workflow = json.loads(cf("workflows", "instances", "get", instance, "--workflow-name", WORKFLOW))
    if workflow.get("status") != "complete":
        raise ValueError(f"Workflow {instance} status is {workflow.get('status')}")
    if (workflow.get("trigger", {}).get("source") != trigger
            or workflow.get("params") != {"collection": collection, "scheduledTime": scheduled_time}):
        raise ValueError("Workflow trigger or occurrence parameters differ from the requested event")

    receipt = json.loads(read(receipt_key))
    identity = {"instanceId": instance, "receiptKey": receipt_key,
                "collection": collection, "scheduledTime": scheduled_time}
    if any(receipt.get(key) != value for key, value in identity.items()):
        raise ValueError("Dated receipt does not match the Workflow occurrence")
    report = document(receipt["report"], "reports")
    if (report.get("collection"), report.get("scheduledTime")) != (collection, scheduled_time):
        raise ValueError("Archived report belongs to another occurrence")

    attempt = json.loads(read(f"{base}/latest-attempt.json"))
    complete_raw = read(f"{base}/latest-complete.json", optional=True)
    complete = json.loads(complete_raw) if complete_raw is not None else None
    latest = attempt["instanceId"] == instance
    if latest and (any(attempt.get(key) != value for key, value in identity.items())
                   or attempt["status"] != receipt["status"]):
        raise ValueError("Latest attempt pointer disagrees with its dated receipt")

    result = {**identity, "trigger": trigger, "workflowVersion": workflow["versionId"],
              "workflowCompletedAt": workflow["end"], "status": receipt["status"],
              "latestAttempt": attempt["instanceId"], "lastGood": complete,
              "report": receipt["report"], "inputState": receipt["inputState"]}
    if receipt["status"] == "degraded" and report.get("complete") is False:
        if latest and complete is not None and complete["state"] != receipt["inputState"]:
            raise ValueError("Degraded occurrence does not pin the last complete state")
        return {**result, "reason": receipt["reason"]}
    if (receipt["status"] != "complete" or report.get("complete") is not True
            or report.get("inputState") != receipt["inputState"] or receipt["state"] != report.get("workspace")):
        raise ValueError("Receipt and report disagree about the verified workspace")
    if latest and (attempt != complete or complete["state"] != receipt["state"]):
        raise ValueError("Latest complete pointer does not identify the verified workspace")

    manifest = document(receipt["state"], "manifests")
    with tempfile.TemporaryDirectory(prefix="civicsignal-publication-restore-") as workspace:
        restore(workspace, manifest, read, allowed=("archive",), prefix=base)
        replay = json.loads(subprocess.check_output([
            sys.executable, "-B", str(ROOT / "services/publications/run.py"), "--collection", collection,
            "--verify-archive", str(Path(workspace) / "archive/latest.json"),
        ], cwd=ROOT, timeout=240))
    if any(report.get(key) != value for key, value in replay.items()):
        raise ValueError("Independent archive replay differs from the hosted report")
    return {**result, "state": receipt["state"], "chunksVerified": len(manifest["chunks"]), "replay": replay}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("collection")
    parser.add_argument("scheduled_time", type=int, help="exact occurrence time in UTC epoch milliseconds")
    parser.add_argument("--trigger", choices=("binding", "api"), default="binding")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z][a-z0-9-]+", args.collection) or args.scheduled_time <= 0:
        parser.error("invalid collection or occurrence time")
    if args.trigger == "binding" and args.scheduled_time % 60_000:
        parser.error("a calendar occurrence starts on a UTC minute")
    try:
        result = verify_occurrence(args.collection, args.scheduled_time, args.trigger)
    except (ValueError, OSError, KeyError, subprocess.SubprocessError) as error:
        parser.exit(1, f"Publication verification failed: {error}\n")
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result["status"] == "complete" else 2


if __name__ == "__main__":
    sys.exit(main())
