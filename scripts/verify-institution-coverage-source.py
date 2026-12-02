#!/usr/bin/env python3
"""Verify one Institution Coverage source against a native refresh and a pinned replay."""
import argparse
import json
import re
import subprocess
import sys
import time

WORKFLOW = "civicsignal-stage-institution-coverage"
BUCKET = "civicsignal-stage-weekly"
BASE = "weekly/institution-coverage"


def cf(*args):
    result = subprocess.run(["cf", *args], capture_output=True, timeout=120)
    if result.returncode:
        raise ValueError(result.stderr.decode(errors="replace").strip() or "Cloudflare CLI read failed")
    return result.stdout


def read(key):
    return cf("r2", "objects", "get", key, "--bucket-name", BUCKET)


def document(ref):
    if not re.fullmatch(r"[a-f0-9]{64}", ref["sha256"]):
        raise ValueError("Invalid archive reference digest")
    raw = read(ref["key"])
    if len(raw) != ref["bytes"]:
        raise ValueError("Archived object size differs from its receipt")
    import hashlib
    if hashlib.sha256(raw).hexdigest() != ref["sha256"]:
        raise ValueError("Archived object digest differs from its receipt")
    return json.loads(raw)


def attempt(receipt, source):
    matches = [row for row in receipt.get("attempts", []) if row.get("source") == source]
    if len(matches) != 1 or not matches[0].get("ok") or matches[0].get("exitCodes") != [0]:
        raise ValueError(f"{source} did not complete successfully in {receipt.get('instanceId')}")
    return matches[0]


def has_series(report, source):
    return any(isinstance(value, dict) and value.get("series") == source
               for value in report.get("sources", {}).values())


def wait_for_workflow(instance, timeout_seconds):
    for _ in range(timeout_seconds // 30):
        workflow = json.loads(cf("workflows", "instances", "get", instance, "--workflow-name", WORKFLOW))
        if workflow.get("status") in {"complete", "errored", "terminated"}:
            return workflow
        time.sleep(30)
    return workflow


def replay_instance(state, source, scheduled_time):
    instance = f"institution-coverage-{scheduled_time}"
    params = {"scheduledTime": scheduled_time, "mode": "replay", "state": state, "retrySource": source}
    body = json.dumps({"instance_id": instance, "params": params})
    cf("workflows", "instances", "create", WORKFLOW, "--body", body)
    # A targeted contracts replay can use the producer's full 7,200-second budget.
    workflow = wait_for_workflow(instance, 3 * 60 * 60)
    if workflow.get("status") != "complete":
        raise ValueError(f"Replay {instance} status is {workflow.get('status')}")
    return instance


def verify(refresh_time, source, trigger, replay_id=None):
    refresh_id = f"institution-coverage-{refresh_time}"
    # The Saturday refresh runs every producer; allow it to finish after the
    # scheduled readback starts rather than mistaking a running refresh for a failure.
    workflow = wait_for_workflow(refresh_id, 3 * 60 * 60)
    if workflow.get("status") != "complete":
        raise ValueError(f"Refresh {refresh_id} status is {workflow.get('status')}")
    if (workflow.get("trigger", {}).get("source") != trigger
            or workflow.get("params") != {"scheduledTime": refresh_time, "mode": "refresh"}):
        raise ValueError("Refresh trigger or parameters differ from the requested occurrence")
    refresh = json.loads(read(f"{BASE}/runs/{refresh_id}.json"))
    refresh_attempt = attempt(refresh, source)
    refresh_report = document(refresh["report"])
    refresh_state = document(refresh["state"])
    if not has_series(refresh_report, source):
        raise ValueError(f"Refresh report has no {source} provenance")
    replay_id = replay_id or replay_instance(refresh["state"], source, int(time.time() * 1000))
    replay = json.loads(read(f"{BASE}/runs/{replay_id}.json"))
    if replay.get("status") != "replay":
        raise ValueError(f"Replay {replay_id} status is {replay.get('status')}")
    replay_attempt = attempt(replay, source)
    replay_report = document(replay["report"])
    replay_state = document(replay["state"])
    if not has_series(replay_report, source):
        raise ValueError(f"Replay report has no {source} provenance")
    if any("data/corpus/federal-bulk" not in state.get("roots", []) for state in (refresh_state, replay_state)):
        raise ValueError("Verified workspace omits the federal bulk input root")
    return {
        "source": source,
        "refresh": {"instanceId": refresh_id, "status": refresh.get("status"),
                    "attempt": refresh_attempt, "reportSha256": refresh["report"]["sha256"]},
        "replay": {"instanceId": replay_id, "status": replay.get("status"),
                   "attempt": replay_attempt, "reportSha256": replay["report"]["sha256"]},
                "state": refresh["state"],
        "stateDigestsVerified": True,
        "reportDigestsMatch": refresh["report"]["sha256"] == replay["report"]["sha256"],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scheduled_time", type=int, help="native refresh occurrence in epoch milliseconds")
    parser.add_argument("source", choices=("proactive-travel", "proactive-hospitality", "proactive-contracts"))
    parser.add_argument("--trigger", choices=("binding", "api"), default="binding")
    parser.add_argument("--replay-instance", help="verify an existing replay instead of creating one")
    args = parser.parse_args()
    try:
        result = verify(args.scheduled_time, args.source, args.trigger, args.replay_instance)
    except (ValueError, OSError, KeyError, subprocess.SubprocessError) as error:
        parser.exit(1, f"Institution coverage verification failed: {error}\n")
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
