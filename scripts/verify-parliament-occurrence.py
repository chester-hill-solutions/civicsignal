#!/usr/bin/env python3
"""Independently restore and replay one Parliament Workflow occurrence."""
import argparse
import importlib.util
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services/institution-coverage/container"))
from snapshot import digest, restore  # noqa: E402

WORKFLOW = "civicsignal-stage-parliament"
BUCKET = "civicsignal-stage-weekly"
BASE = "weekly/parliament"


def cf(*args):
    result = subprocess.run(["cf", *args], capture_output=True, timeout=120)
    if result.returncode:
        raise ValueError(result.stderr.decode(errors="replace").strip() or "Cloudflare CLI read failed")
    return result.stdout


def verify_occurrence(scheduled_time, trigger):
    instance = f"parliament-{scheduled_time}"
    receipt_key = f"{BASE}/runs/{instance}.json"

    def read(key):
        return cf("r2", "objects", "get", key, "--bucket-name", BUCKET)

    def document(ref, directory):
        if not re.fullmatch(r"[a-f0-9]{64}", ref["sha256"]):
            raise ValueError(f"Invalid {directory} digest")
        key = f"{BASE}/{directory}/{ref['sha256']}.json"
        if ref["key"] != key:
            raise ValueError(f"Invalid {directory} reference")
        raw = read(key)
        if len(raw) != ref["bytes"] or digest(raw) != ref["sha256"]:
            raise ValueError(f"Archived {directory} bytes differ from the receipt")
        return json.loads(raw)

    workflow = json.loads(cf("workflows", "instances", "get", instance, "--workflow-name", WORKFLOW))
    if workflow.get("status") != "complete":
        raise ValueError(f"Workflow {instance} status is {workflow.get('status')}")
    if (workflow.get("trigger", {}).get("source") != trigger
            or workflow.get("params") != {"scheduledTime": scheduled_time}):
        raise ValueError("Workflow trigger or parameters differ from the requested occurrence")
    receipt = json.loads(read(receipt_key))
    identity = {"instanceId": instance, "receiptKey": receipt_key, "scheduledTime": scheduled_time}
    if any(receipt.get(key) != value for key, value in identity.items()):
        raise ValueError("Dated receipt does not match the Workflow occurrence")
    if receipt["status"] != "complete":
        raise ValueError(f"Receipt status is {receipt['status']}: {receipt.get('reason')}")
    report = document(receipt["report"], "reports")
    if report.get("scheduledTime") != scheduled_time or report.get("complete") is not True:
        raise ValueError("Archived report belongs to another occurrence or is incomplete")
    manifest = document(receipt["state"], "manifests")

    spec = importlib.util.spec_from_file_location("parliament_run", ROOT / "services/parliament/run.py")
    parliament = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(parliament)

    with tempfile.TemporaryDirectory(prefix="parliament-verify-") as workspace:
        restore(workspace, manifest, read, allowed=("archive",), prefix=BASE)
        archive = Path(workspace) / "archive"
        collections, sources = parliament.verify_archive(archive)
        sessional = parliament.sessional_papers(archive)
        senate = parliament.senate_responses(archive)
        library = parliament.verify_library_sessional_papers(archive)
        if collections != report["collections"] or sources != report["sourceObjectsVerified"]:
            raise ValueError("Independent Parliament base replay differs from the hosted report")
        if report["verifiedCollections"] != len(collections):
            raise ValueError("Verified collection count differs from the hosted report")
        for name, derived in (("sessionalPapers", sessional), ("senateResponses", senate),
                              ("librarySessionalPapers", library)):
            hosted = report[name]
            if name == "librarySessionalPapers" and hosted.get("complete") is False:
                # The base occurrence stays complete when this bounded phase degrades.
                if hosted.get("lastVerified") != derived.get("publication"):
                    raise ValueError("Library sessional-paper last-good publication differs from the restored archive")
                continue
            if derived.get("complete") is not True or hosted.get("complete") is not True:
                raise ValueError(f"{name} is not complete")
            if derived.get("publication") != hosted.get("publication"):
                raise ValueError(f"{name} replay differs from the hosted publication")
        if senate["publication"]["records"] <= 0:
            raise ValueError("Senate response-tabling index is empty")
        if library["publication"]["sourceReceipts"] <= 0:
            raise ValueError("Library sessional-paper originals have no source receipts")
        hosted_house = report["houseSpeakerRulings"]
        house = None
        if hosted_house.get("complete") is False:
            if hosted_house.get("lastVerified") is None:
                if (archive / parliament.HOUSE_SPEAKER_RULINGS_ROOT / "latest.json").exists():
                    raise ValueError("House Speaker rulings report omits the retained last-good publication")
            else:
                house = parliament.verify_house_speaker_rulings(archive)
                if hosted_house["lastVerified"] != house["publication"]:
                    raise ValueError("House Speaker rulings last-good publication differs from the restored archive")
        else:
            house = parliament.verify_house_speaker_rulings(archive)
            if hosted_house.get("publication") != house["publication"]:
                raise ValueError("House Speaker rulings replay differs from the hosted publication")
        return {
            **identity,
            "trigger": trigger,
            "workflowVersion": workflow["versionId"],
            "workflowCompletedAt": workflow["end"],
            "status": receipt["status"],
            "state": receipt["state"],
            "report": receipt["report"],
            "verifiedCollections": len(collections),
            "sourceObjectsVerified": sources,
            "sessionalPapers": {"status": sessional["status"], "publication": sessional["publication"]},
            "senateResponses": {"status": report["senateResponses"]["status"], "publication": senate["publication"]},
            "librarySessionalPapers": {"status": report["librarySessionalPapers"]["status"],
                                       "publication": library["publication"]},
            "houseSpeakerRulings": {"status": hosted_house["status"],
                                    "publication": (house or hosted_house).get("publication")},
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scheduled_time", type=int)
    parser.add_argument("--trigger", choices=("binding", "api"), default="binding")
    args = parser.parse_args()
    if args.scheduled_time <= 0:
        parser.error("invalid occurrence time")
    try:
        result = verify_occurrence(args.scheduled_time, args.trigger)
    except (ValueError, OSError, KeyError, subprocess.SubprocessError) as error:
        parser.exit(1, f"Parliament verification failed: {error}\n")
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
