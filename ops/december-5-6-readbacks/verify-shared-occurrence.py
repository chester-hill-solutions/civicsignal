#!/usr/bin/env python3
"""Read and independently replay a dated Gazette or Institution Coverage occurrence."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
from importlib.util import module_from_spec, spec_from_file_location
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path.cwd()
sys.path.insert(0, str(ROOT / "services/institution-coverage/container"))
from snapshot import DEFAULT_ROOTS, LEGACY_ROOTS, restore

BUCKET = "civicsignal-stage-weekly"
TERMINAL_FAILURES = {"errored", "terminated"}
EPOCHS = {"gazette": 1796482800000, "institution-coverage": 1796486400000}
COVERAGE_SOURCES = ("proactive-travel", "proactive-hospitality", "proactive-contracts")
NO_NETWORK = """
import runpy
import sys
from pathlib import Path
def deny_socket(event, args):
    if event.startswith("socket."):
        raise RuntimeError(f"Unexpected network activity during the offline replay: {event}")
sys.addaudithook(deny_socket)
sys.argv = sys.argv[1:]
sys.path.insert(0, str(Path(sys.argv[0]).resolve().parent))
runpy.run_path(sys.argv[0], run_name="__main__")
"""


def cf(*args, missing=False):
    result = subprocess.run(["cf", *args, "--profile", "default"], capture_output=True, timeout=180)
    if result.returncode == 0:
        return result.stdout
    if missing and any(marker in result.stderr for marker in (b"404", b"NoSuchKey", b"not found")):
        return None
    raise ValueError(result.stderr.decode(errors="replace").strip() or "Cloudflare read failed")


def read(key, missing=False):
    return cf("r2", "objects", "get", key, "--bucket-name", BUCKET, missing=missing)


def sha(data):
    return sha256(data).hexdigest()


def pinned(prefix, section, ref):
    digest = ref["sha256"]
    if not re.fullmatch(r"[a-f0-9]{64}", digest) or ref["key"] != f"{prefix}/{section}/{digest}.json":
        raise ValueError("Invalid content-addressed reference")
    raw = read(ref["key"])
    if len(raw) != ref["bytes"] or sha(raw) != digest:
        raise ValueError(f"Pinned object differs from its reference: {ref['key']}")
    return raw


def module(path, name):
    spec = spec_from_file_location(name, ROOT / path)
    loaded = module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


def offline(script, *arguments, cwd):
    return subprocess.run(
        [sys.executable, "-B", "-c", NO_NETWORK, str(ROOT / script), *map(str, arguments)],
        cwd=cwd, capture_output=True, timeout=1800, text=True, check=True,
    ).stdout


def gazette_replay(output, workspace, report, prefix):
    lifecycle = module("services/gazette/lifecycle.py", "gazette_lifecycle")
    phase = report["lifecycle"]
    root = workspace / "archive/lifecycle"
    checkpoint = lifecycle.read_checkpoint(root)
    if not phase["complete"]:
        return {"status": "degraded", "reason": phase["reason"], "restoredCheckpoint": checkpoint}
    if checkpoint is None or any(checkpoint.get(key) != value for key, value in phase["checkpoint"].items()):
        raise ValueError("Restored Gazette checkpoint differs from the dated phase")
    count = sum(lifecycle.verify_issue(root, path.name) is not None for path in root.iterdir() if path.is_dir())
    if count != checkpoint["issuesVerified"]:
        raise ValueError("Restored Gazette issue count differs from its checkpoint")
    raw = pinned(prefix, "reports", phase["report"])
    (output / "lifecycle-report.json").write_bytes(raw)
    archived = json.loads(raw)
    rebuilt = lifecycle.build_report(root, checkpoint, phase["window"])
    for item in (archived, rebuilt):
        item.pop("generatedAt")
    if archived != rebuilt or any(archived[key] != phase[key] for key in ("checkpoint", "window", "coverage")):
        raise ValueError("The rebuilt lifecycle report differs from its archived content")
    return {"status": phase["status"], "issuesVerified": count, "checkpoint": phase["checkpoint"],
            "reportSha256": phase["report"]["sha256"], "coverage": phase["coverage"]}


def coverage_replay(output, workspace, receipt, report, prefix):
    # Use the producer's exact R2 hydration contract, with only the read source replaced.
    runner = module("services/institution-coverage/container/run.py", "coverage_snapshot_runner")
    runner.SCRATCH = output

    def bounded_read(key, limit=runner.LIMIT):
        raw = read(key)
        if not raw or len(raw) > limit:
            raise ValueError(f"Pinned input exceeds its expected size: {key}")
        return raw

    runner.object_read = bounded_read
    objects = runner.hydrate_objects(receipt["inputs"])
    projection = output / "consultations-projection.json"
    projection.write_bytes(pinned(prefix, "consultations", receipt["consultations"]["projection"]))
    discovery = receipt["discovery"]
    discovery_raw = bounded_read(discovery["key"], 8192)
    if len(discovery_raw) != discovery["bytes"] or sha(discovery_raw) != discovery["sha256"]:
        raise ValueError("Pinned discovery receipt differs from the native inputs")
    (output / "discovery-receipt.json").write_bytes(discovery_raw)

    (workspace / "docs/evidence").mkdir(parents=True)
    (workspace / "docs/evidence/2026-11-23").symlink_to(ROOT / "docs/evidence/2026-11-23", target_is_directory=True)
    reduced = output / "coverage-offline-report.json"
    offline("scripts/federal-institution-coverage.py", "--include-acquisitions", "--hosted-objects", objects,
            "--hosted-consultations", projection, "--output", reduced, cwd=workspace)
    if json.loads(reduced.read_bytes()) != report:
        raise ValueError("Independent offline reduction differs from the archived coverage report")

    sources = {}
    for source in COVERAGE_SOURCES:
        attempts = [row for row in receipt["attempts"] if row["source"] == source]
        evidence = [row for row in report["sources"].values() if isinstance(row, dict) and row.get("series") == source]
        current_ok = len(attempts) == 1 and attempts[0]["ok"] and attempts[0]["exitCodes"] == [0]
        sources[source] = {"acquisition": "passed" if current_ok else "degraded", "attempts": attempts,
                           "matchingReportEntries": len(evidence)}
        if evidence:
            sources[source]["offlineReplay"] = json.loads(offline(
                "scripts/federal-bulk.py", "verify", source, "--root", workspace / "data/corpus/federal-bulk",
                cwd=workspace))
    return {"reportMatches": True, "freshness": receipt["inputFreshness"], "sources": sources,
            "degradedProducers": [row for row in receipt["attempts"] if not row["ok"]]}


def verify(name, epoch, output):
    planned = EPOCHS[name]
    if datetime.now(timezone.utc).timestamp() * 1000 < planned:
        raise ValueError("The planned occurrence is still in the future")
    if epoch != planned and (name != "institution-coverage" or not 0 < epoch - planned <= 20 * 60 * 1000):
        raise ValueError("Observed epoch is outside the bounded scheduled delivery window")
    workflow_name = f"civicsignal-stage-{name}"
    instance = f"{name}-{epoch}"
    prefix = f"weekly/{name}"
    output.mkdir(parents=True, exist_ok=False)
    raw = cf("workflows", "instances", "get", instance, "--workflow-name", workflow_name)
    workflow = json.loads(raw)
    (output / "provider.json").write_bytes(raw)
    params = {"scheduledTime": epoch}
    if name == "institution-coverage":
        params["mode"] = "refresh"
    if workflow["trigger"]["source"] != "binding" or workflow["params"] != params:
        raise ValueError("Provider trigger or parameters do not match the scheduled refresh")
    if workflow["status"] != "complete":
        return {"instanceId": instance, "outcome": "workflow-failed" if workflow["status"] in TERMINAL_FAILURES
                else "pending-provider", "workflowStatus": workflow["status"]}

    receipt_key = f"{prefix}/runs/{instance}.json"
    raw = read(receipt_key)
    (output / "receipt.json").write_bytes(raw)
    receipt = json.loads(raw)
    receipt_status = receipt["status"]
    if (receipt["instanceId"], receipt["scheduledTime"], receipt["receiptKey"]) != (instance, epoch, receipt_key):
        raise ValueError("Dated receipt identity differs from the provider instance")
    provider_output = workflow["output"]
    if (provider_output["receiptKey"], provider_output["status"], provider_output.get("report")) != (
            receipt_key, receipt_status, receipt.get("report")):
        raise ValueError("Provider terminal output differs from the dated receipt")
    if receipt_status not in {"complete", "degraded"}:
        raise ValueError(f"Unexpected dated refresh receipt status: {receipt_status}")

    result = {"instanceId": instance, "plannedEpoch": planned, "observedEpoch": epoch, "workflowStatus": "complete",
              "workflowVersion": workflow["versionId"], "receiptStatus": receipt_status, "receiptSha256": sha(raw),
              "receiptKey": receipt_key, "observedAt": datetime.now(timezone.utc).isoformat()}
    for pointer in ("latest-attempt", "latest-complete"):
        pointer_raw = read(f"{prefix}/{pointer}.json", missing=True)
        if pointer_raw is not None:
            (output / f"{pointer}.json").write_bytes(pointer_raw)
            result[pointer] = {"sha256": sha(pointer_raw), **json.loads(pointer_raw)}
        else:
            result[pointer] = None
    if receipt_status == "degraded" and result["latest-complete"] and result["latest-complete"]["instanceId"] == instance:
        raise ValueError("Degraded receipt advanced the latest-complete pointer")

    ref = receipt.get("report")
    if ref is not None:
        raw_report = pinned(prefix, "reports", ref)
        (output / "report.json").write_bytes(raw_report)
        report = json.loads(raw_report)
        result["reportSha256"] = ref["sha256"]
    if name == "gazette" and receipt_status == "degraded":
        result.update(outcome="degraded", reason=receipt["reason"], inputState=receipt.get("inputState"))
        last_good = result["latest-complete"]
        if not last_good or last_good["scheduledTime"] < epoch:
            if (last_good or {}).get("state") != receipt.get("inputState"):
                raise ValueError("Retained Gazette complete state differs from the degraded run input")
        return result

    state = receipt["state"]
    raw_manifest = pinned(prefix, "manifests", state)
    (output / "workspace-manifest.json").write_bytes(raw_manifest)
    workspace = output / "workspace"
    workspace.mkdir()
    manifest = json.loads(raw_manifest)
    roots = ("archive",) if name == "gazette" else DEFAULT_ROOTS + LEGACY_ROOTS
    restore(workspace, manifest, read, allowed=roots, prefix=prefix)
    replay = gazette_replay(output, workspace, report, prefix) if name == "gazette" else coverage_replay(
        output, workspace, receipt, report, prefix)
    result.update(outcome="degraded" if replay.get("status") == "degraded" else receipt_status,
                  workspaceSha256=state["sha256"], chunksVerified=len(manifest["chunks"]), replay=replay)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("service", choices=tuple(EPOCHS))
    parser.add_argument("output", type=Path)
    parser.add_argument("--observed-epoch", type=int)
    args = parser.parse_args()
    result = verify(args.service, args.observed_epoch or EPOCHS[args.service], args.output.resolve())
    path = args.output / "verification.json"
    path.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result))
