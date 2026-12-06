"""PAR-14 notices-only retention and replay for the committee-replay container.

Retention precedes verification: publisher bytes are content-addressed in R2 and
state.json commits each source before the candidate manifest is written. The head
latest.json is replaced only after an independent replay from R2-retained bytes
reproduces the candidate manifest exactly. A failed replay keeps the prior head.
"""
from datetime import datetime, timezone
from hashlib import sha256
import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
COLLECTION = "committee-notices"
OUTCOMES = ("verified", "partial", "refused", "challenged", "timeout", "not-modified")
_MODULE = None


def collector():
    """Load the House notice collector without importing a hyphenated module name."""
    global _MODULE
    if _MODULE is None:
        spec = importlib.util.spec_from_file_location("committee_notices", ROOT / "scripts/committee-notices.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        _MODULE = module
    return _MODULE


def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def canonical(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()


def occurrence_key(occurrence, suffix):
    # Archive.read/put use the raw key: the gateway prefix is part of it.
    return f"weekly/committee-notices/{occurrence}/{suffix}"


def read_json(archive, key):
    try:
        return json.loads(archive.read(key))
    except Exception:
        return None


def _load_state(archive, occurrence, max_committees):
    key = occurrence_key(occurrence, "state.json")
    state = read_json(archive, key) or {}
    state.setdefault("schemaVersion", 1)
    state.setdefault("occurrence", occurrence)
    state.setdefault("sources", [])
    state.setdefault("requested", [])
    state.setdefault("failures", [])
    state.setdefault("counts", {"requests": 0, "reused": 0, "bytes": 0})
    state.setdefault("slice", {"maxCommittees": max_committees})
    if state["slice"].get("maxCommittees") != max_committees:
        raise ValueError("The notices occurrence was started with a different committee bound.")
    return key, state


def _save(archive, key, state):
    state["updatedAt"] = now()
    archive.put(key, canonical(state))


def _retained(archive, occurrence, receipt):
    body = archive.read(occurrence_key(occurrence, "sources/objects/" + receipt["sha256"]))
    if len(body) != receipt["bytes"] or sha256(body).hexdigest() != receipt["sha256"]:
        raise ValueError("Retained notice object does not match its receipt: " + receipt["url"])
    return body


def _sync_failures(state, packet):
    known = {entry["url"]: entry for entry in state["failures"]}
    for failure in packet.get("failures", []):
        entry = known.get(failure["url"])
        if entry is None:
            entry = {"url": failure["url"], "checkedAt": now(), "attempts": 1}
            state["failures"].append(entry)
        entry.update({key: failure.get(key) for key in ("outcome", "httpStatus", "detail")})


def _replay(archive, occurrence, manifest, max_committees):
    module = collector()
    packet = json.loads(manifest)
    sources = packet.pop("sources")
    pinned = {entry["url"]: entry for entry in packet.get("failures", [])}
    position = 0
    verified_bytes = 0

    def acquire(url):
        nonlocal position, verified_bytes
        if position < len(sources) and sources[position]["url"] == url:
            receipt = sources[position]
            position += 1
            body = _retained(archive, occurrence, receipt)
            verified_bytes += len(body)
            return body
        if url in pinned:
            entry = pinned[url]
            status = entry.get("httpStatus")
            raise ValueError(f"{url}: HTTP {status}" if status else f"{url}: {entry.get('outcome')}")
        raise ValueError(f"Missing or out-of-order retained source: {url}")

    expected = module.collect_notices(None, acquire, max_committees=max_committees, failures=pinned)
    expected["observedAt"] = packet["observedAt"]
    if expected != packet or position != len(sources):
        raise ValueError("The retained notice manifest does not replay from R2 bytes.")
    return len(sources), verified_bytes


def _report(state, packet, sources_verified, bytes_verified):
    outcomes = {name: 0 for name in OUTCOMES}
    outcomes["verified"] = len(packet.get("records", []))
    for failure in packet.get("failures", []):
        outcomes[failure["outcome"]] = outcomes.get(failure["outcome"], 0) + 1
    head = state.get("lastGood")
    failures = [{
        "url": entry["url"], "outcome": entry.get("outcome"), "httpStatus": entry.get("httpStatus"),
        "checkedAt": entry["checkedAt"], "attempts": entry.get("attempts", 1), "lastGood": head is not None,
    } for entry in state["failures"]]
    return {
        "occurrence": state["occurrence"],
        "manifest": state.get("candidate"),
        "previousManifest": state.get("previous"),
        "lastGood": head,
        "coverage": packet.get("coverage"),
        "outcomes": outcomes,
        "failures": failures,
        "replayed": True,
        "sourcesVerified": sources_verified,
        "bytesVerified": bytes_verified,
        "requests": state["counts"]["requests"],
        "reused": state["counts"]["reused"],
    }


def retain_and_verify(archive, occurrence, max_committees=None):
    """Acquire notices into R2, replay them from R2, then publish the head manifest."""
    module = collector()
    state_key, state = _load_state(archive, occurrence, max_committees)
    max_committees = state["slice"].get("maxCommittees")
    receipts = {receipt["url"]: receipt for receipt in state["sources"]}
    requested = state["requested"]
    requested_set = set(requested)
    state["counts"] = {"requests": 0, "reused": 0, "bytes": 0}
    state["failures"] = []
    state["phase"] = "acquiring"
    _save(archive, state_key, state)

    def acquire(url):
        if url not in requested_set:
            requested.append(url)
            requested_set.add(url)
        receipt = receipts.get(url)
        if receipt:
            try:
                body = _retained(archive, occurrence, receipt)
                state["counts"]["reused"] += 1
                return body
            except Exception:
                receipts.pop(url, None)
                state["sources"] = [entry for entry in state["sources"] if entry["url"] != url]
        state["counts"]["requests"] += 1
        try:
            body = module.fetch(url)
        except Exception as error:
            state["failures"].append({**module.failure_outcome(error), "url": url,
                                      "checkedAt": now(), "attempts": 3})
            _save(archive, state_key, state)
            raise
        digest = sha256(body).hexdigest()
        archive.put(occurrence_key(occurrence, "sources/objects/" + digest), body)
        entry = {"url": url, "sha256": digest, "bytes": len(body)}
        receipts[url] = entry
        state["sources"].append(entry)
        state["counts"]["bytes"] += len(body)
        state["cursor"] = {"lastCommittedUrl": url}
        _save(archive, state_key, state)
        return body

    try:
        packet = module.collect_notices(None, acquire, max_committees=max_committees)
    except Exception:
        state["phase"] = "failed"
        _save(archive, state_key, state)
        raise

    packet["sources"] = [receipts[url] for url in requested if url in receipts]
    _sync_failures(state, packet)
    manifest = canonical(packet)
    manifest_sha = sha256(manifest).hexdigest()
    candidate_key = occurrence_key(occurrence, f"sources/inventories/{COLLECTION}/{manifest_sha}.json")
    archive.put(candidate_key, manifest)
    state["candidate"] = {"key": candidate_key, "sha256": manifest_sha, "bytes": len(manifest)}
    state["phase"] = "verifying"
    _save(archive, state_key, state)

    head_key = occurrence_key(occurrence, "latest.json")
    try:
        previous_body = archive.read(head_key)
        previous = {"key": head_key, "sha256": sha256(previous_body).hexdigest(), "bytes": len(previous_body)}
    except Exception:
        previous = None

    try:
        sources_verified, bytes_verified = _replay(archive, occurrence, manifest, max_committees)
    except Exception as error:
        state["phase"] = "failed"
        state["reason"] = str(error)[-500:]
        _save(archive, state_key, state)
        raise

    archive.put(head_key, manifest)
    state["previous"] = previous
    state["lastGood"] = {"key": head_key, "sha256": manifest_sha, "bytes": len(manifest)}
    state["phase"] = "verified"
    state["completedAt"] = now()
    _save(archive, state_key, state)
    return _report(state, packet, sources_verified, bytes_verified)
