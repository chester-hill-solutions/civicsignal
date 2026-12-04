from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
from urllib.parse import quote
from urllib.request import Request, urlopen
from urllib.error import HTTPError
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import tomllib

ROOT = Path(__file__).resolve().parent
DEPLOYMENT = json.loads((ROOT/"deployment.json").read_text())
CONFIG = json.loads((ROOT/"wrangler.json").read_text())
BASE = "weekly/committee-replay-notices/imac-recurring"
ACCOUNT = CONFIG["account_id"]
BUCKET = "civicsignal-stage-weekly"


def read(key, size_limit):
    if not key.startswith(BASE + "/"):
        raise ValueError("Object is outside the private PAR-14 archive namespace")
    with (Path.home()/".wrangler/config/default.toml").open("rb") as stream:
        token = tomllib.load(stream)["oauth_token"]
    url = f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/r2/buckets/{BUCKET}/objects/{quote(key, safe='')}"
    query = Request(url, headers={"Authorization": f"Bearer {token}"})
    try:
        with urlopen(query, timeout=20) as response:
            body = response.read(size_limit + 1)
    except HTTPError as error:
        if error.code != 401:
            raise
        subprocess.run(["wrangler", "whoami"], check=True, stdout=subprocess.DEVNULL, timeout=30)
        with (Path.home()/".wrangler/config/default.toml").open("rb") as stream:
            token = tomllib.load(stream)["oauth_token"]
        query = Request(url, headers={"Authorization": f"Bearer {token}"})
        with urlopen(query, timeout=20) as response:
            body = response.read(size_limit + 1)
    if len(body) > size_limit:
        raise ValueError(f"Object exceeded size limit: {key}")
    return body


def occurrence(scheduled_time, maximum_wait):
    key = f"{BASE}/occurrences/{scheduled_time}.json"
    deadline = scheduled_time / 1000 + maximum_wait
    while True:
        if time.time() >= scheduled_time / 1000:
            try:
                data = read(key, 1024**2)
                return key, data
            except HTTPError as error:
                if error.code != 404:
                    raise
        if time.time() >= deadline:
            raise RuntimeError(f"No archived receipt for the exact scheduled occurrence {scheduled_time}")
        time.sleep(min(20, max(1, scheduled_time/1000 - time.time())) if time.time() < scheduled_time/1000 else 15)


def verify_objects(receipt):
    checksum = receipt["manifestSha256"]
    assert re.fullmatch(r"[a-f0-9]{64}", checksum)
    assert receipt["manifestKey"] == f"{BASE}/manifests/{checksum}.json"
    raw = read(receipt["manifestKey"], 8*1024**2)
    assert sha256(raw).hexdigest() == checksum
    packet = json.loads(raw)
    assert packet["coverage"] == receipt["coverage"]
    source_entries = packet["sources"]
    assert len(source_entries) == receipt["sourceEntries"] == receipt["houseAttempts"]
    assert len({row["url"] for row in source_entries}) == len(source_entries)
    assert sum(row["bytes"] for row in source_entries) == receipt["totalBytes"]
    unique = {}
    for row in source_entries:
        digest, size = row["sha256"], row["bytes"]
        assert re.fullmatch(r"[a-f0-9]{64}", digest) and 0 < size <= 8*1024**2
        assert unique.setdefault(digest, size) == size
    assert len(unique) == receipt["uniqueSourceObjects"]

    scratch = Path(tempfile.mkdtemp(prefix="native-r2-replay-", dir=ROOT))
    manifest = scratch / "latest.json"
    manifest.write_bytes(raw)
    inventory = scratch / "sources" / "inventories" / "committee-notices" / f"{checksum}.json"
    inventory.parent.mkdir(parents=True)
    inventory.write_bytes(raw)
    def restore(item):
        digest, size = item
        body = read(f"{BASE}/objects/{digest}", size)
        if len(body) != size or sha256(body).hexdigest() != digest:
            raise RuntimeError(f"R2 source did not match its receipt: {digest}")
        path = scratch / "sources" / "objects" / digest[:2] / digest
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(body)
    with ThreadPoolExecutor(max_workers=6) as executor:
        list(executor.map(restore, unique.items()))
    tool = ROOT/"scripts/committee-notices.py"
    result = subprocess.run([sys.executable, "-B", str(tool), "--verify-archive", str(manifest)],
                            timeout=140, check=True, text=True, capture_output=True)
    verification = json.loads(result.stdout.splitlines()[-1])
    assert verification["manifestSha256"] == checksum
    assert verification["sourcesVerified"] == receipt["sourceEntries"]
    assert verification["coverage"] == receipt["coverage"]
    return manifest, verification


def provider_instance(instance_id, receipt):
    environment = {**os.environ, "CLOUDFLARE_ACCOUNT_ID": ACCOUNT}
    deadline = time.monotonic() + 90
    while time.monotonic() < deadline:
        result = subprocess.run(["cf", "workflows", "instances", "get", instance_id,
                                 "--workflow-name", DEPLOYMENT["name"], "--profile", "default"],
                                env=environment, timeout=25, check=True, text=True, capture_output=True)
        metadata = json.loads(result.stdout)
        if metadata["status"] == "complete":
            assert metadata["trigger"]["source"] == "cron"
            assert metadata["schedule"]["cron"] == receipt["cron"]
            assert metadata["schedule"]["scheduledTime"] == receipt["deliveredTime"]
            assert -30_000 <= metadata["schedule"]["scheduledTime"] - receipt["scheduledTime"] <= 1_200_000
            assert metadata["output"]["scheduledTime"] == receipt["scheduledTime"]
            assert metadata["output"]["trigger"] == "native-workflow-schedule"
            assert metadata["output"]["outcome"] == receipt["outcome"]
            if receipt["outcome"] == "complete":
                assert metadata["output"]["manifestSha256"] == receipt["manifestSha256"]
            return {"queriedInstanceId": instance_id, **metadata}
        if metadata["status"] in ("errored", "terminated"):
            raise RuntimeError(f"Native Workflow {metadata['status']} after writing its receipt")
        time.sleep(3)
    raise RuntimeError("Native Workflow did not reach a complete terminal state")


if __name__ == "__main__":
    epoch = int(sys.argv[1]) if len(sys.argv) > 1 else DEPLOYMENT["bootstrap"]["scheduledTime"]
    key, raw = occurrence(epoch, 1200)
    result = json.loads(raw)
    assert result["trigger"] == "native-workflow-schedule" and result["scheduledTime"] == epoch
    if epoch == DEPLOYMENT["bootstrap"]["scheduledTime"]:
        assert result["cron"] == DEPLOYMENT["bootstrap"]["cron"]
    elif result["cron"] != "0 21 * * SUN":
        raise ValueError("Unexpected native schedule")
    instance_id = f"{result['cron']}-{epoch}"
    if epoch == DEPLOYMENT["bootstrap"]["scheduledTime"]:
        readback = DEPLOYMENT.get("bootstrapProviderReadback", DEPLOYMENT["readback"])
        live = [entry for entry in readback["workflow"]["schedules"] if entry["cron"] == result["cron"]]
        assert len(live) == 1 and live[0]["next_instance"] == instance_id
    assert result["instanceId"] == instance_id
    evidence = {"occurrenceKey": key, "occurrenceSha256": sha256(raw).hexdigest(), "receipt": result,
                "readbackAt": datetime.now(timezone.utc).isoformat(),
                "providerWorkflow": provider_instance(instance_id, result)}
    if result["outcome"] == "complete":
        manifest, proof = verify_objects(result)
        evidence.update(independentReplay=proof, detachedManifest=str(manifest))
    (ROOT / "first-native-readback.json").write_text(json.dumps(evidence, indent=2) + "\n")
    print(json.dumps({"outcome": result["outcome"], "instanceId": result["instanceId"],
                      "paired": result.get("coverage", {}).get("paired"), "reason": result.get("reason"),
                      "manifest": evidence.get("detachedManifest")}))
