#!/usr/bin/env python3
"""Prune publication-archive objects unreachable from a recovery point.

R2 keeps every object ever written under a collection prefix: chunks are
content-addressed and immutable, so a superseded workspace leaves its chunks
behind even though no manifest can reach them again. This tool lists a prefix,
follows the pointers the refresh code actually reads, and reports - or deletes -
only ``chunks/<sha256>`` objects that no live manifest references.

Manifests, reports, run receipts and pointers are never deleted: they are tiny
and they are the evidence of what happened. A manifest that is no longer live
therefore stays while its page objects become candidates.

Nothing is deleted until the active archive has been restored and replayed by
the collection's own ``--verify-archive``; after an apply the archive is
verified again. Dry-run is the default.
"""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services/institution-coverage/container"))
from snapshot import restore, validate_manifest  # noqa: E402

CHUNK_KEY = re.compile(r"^.+?/chunks/(?P<sha256>[0-9a-f]{64})$")
MANIFEST_KEY = re.compile(r"^(?P<base>.+?)/manifests/(?P<sha256>[0-9a-f]{64})\.json$")
POINTERS = ("latest-complete.json", "latest-attempt.json")
DEFAULT_BASE = "weekly/publication-federal-hydrometric-data"
DEFAULT_COLLECTION = "federal-hydrometric-data"
DEFAULT_BUCKET = "civicsignal-stage-weekly"


def digest(data):
    return sha256(data).hexdigest()


def checked_ref(ref, base):
    """Validate one {key, sha256, bytes} reference into a manifest."""
    if not isinstance(ref, dict):
        raise ValueError("Archive pointer has no state reference.")
    key, checksum, length = ref.get("key"), ref.get("sha256"), ref.get("bytes")
    if (not isinstance(key, str) or not isinstance(checksum, str)
            or not re.fullmatch(r"[0-9a-f]{64}", checksum)
            or key != f"{base}/manifests/{checksum}.json"
            or type(length) is not int or length <= 0):
        raise ValueError(f"Invalid archive reference: {ref!r}")
    return key


def read_optional(store, key):
    try:
        return store.read(key)
    except KeyError:
        return None


def root_manifests(store, base):
    """The manifests a recovery read can start from, and the pointer naming each."""
    roots = {}
    for name in POINTERS:
        body = read_optional(store, f"{base}/{name}")
        if body is None:
            continue
        state = json.loads(body).get("state")
        if state is not None:
            roots[f"{base}/{name}"] = checked_ref(state, base)
    seed = read_optional(store, f"{base}/bootstrap.json")
    if seed is not None:
        roots[f"{base}/bootstrap.json"] = checked_ref(json.loads(seed), base)
    if not roots:
        raise ValueError("The archive has no recovery pointer.")
    return roots


def manifest_chunks(store, base, key):
    body = store.read(key)
    checksum = key.rsplit("/", 1)[-1].removesuffix(".json")
    if digest(body) != checksum:
        raise ValueError(f"Archive manifest does not match its name: {key}")
    manifest = json.loads(body)
    validate_manifest(manifest, allowed=("archive",), prefix=base)
    return [chunk["key"] for chunk in manifest["chunks"]]


class Plan:
    def __init__(self, base, roots, protected, candidates, objects, total_bytes):
        self.base = base
        self.roots = roots
        self.protected = protected
        self.candidates = candidates
        self.objects = objects
        self.total_bytes = total_bytes

    @property
    def candidate_bytes(self):
        return sum(obj.size for obj in self.candidates)

    def summary(self):
        return {
            "prefix": self.base,
            "objects": self.objects,
            "bytes": self.total_bytes,
            "recoveryPointers": self.roots,
            "protectedChunks": [{"key": key, "manifest": self.protected[key]}
                                for key in sorted(self.protected)],
            "candidates": [{"key": obj.key, "bytes": obj.size}
                           for obj in sorted(self.candidates, key=lambda item: item.key)],
            "candidateObjects": len(self.candidates),
            "candidateBytes": self.candidate_bytes,
            "keptMetadataObjects": self.objects - len(self.protected) - len(self.candidates),
            "afterObjects": self.objects - len(self.candidates),
            "afterBytes": self.total_bytes - self.candidate_bytes,
        }


def plan(store, base):
    """Classify the prefix: chunks reachable from a root manifest versus residue."""
    objects = store.list(base + "/")
    if not objects:
        raise ValueError(f"No objects under {base}/")
    index = {obj.key: obj for obj in objects}
    roots = root_manifests(store, base)
    protected = {}
    for pointer, manifest_key in roots.items():
        if manifest_key not in index:
            raise ValueError(f"{pointer} references a missing manifest: {manifest_key}")
        for chunk in manifest_chunks(store, base, manifest_key):
            if chunk not in index:
                raise ValueError(f"A live manifest references a missing chunk: {chunk}")
            protected.setdefault(chunk, manifest_key)
    candidates = [obj for obj in objects if CHUNK_KEY.match(obj.key) and obj.key not in protected]
    return Plan(base, roots, protected, candidates, len(objects), sum(obj.size for obj in objects))


def restore_active(store, base, workspace):
    """Restore the latest verified workspace and return its archive inventory path."""
    pointer = json.loads(store.read(f"{base}/latest-complete.json"))
    state = pointer.get("state")
    checked_ref(state, base)
    body = store.read(state["key"])
    if len(body) != state["bytes"] or digest(body) != state["sha256"]:
        raise ValueError("The active archive manifest failed verification.")
    manifest = json.loads(body)
    validate_manifest(manifest, allowed=("archive",), prefix=base)
    expected = {chunk["key"]: chunk["sha256"] for chunk in manifest["chunks"]}

    def read_chunk(key):
        data = store.read(key)
        if expected.get(key) != digest(data):
            raise ValueError(f"Archive chunk failed verification: {key}")
        return data

    workspace.mkdir(parents=True, exist_ok=True)
    restore(workspace, manifest, read_chunk, allowed=("archive",), prefix=base)
    return workspace / "archive" / "latest.json"


def verify_active(store, base, collection, workspace):
    """Replay the active archive with the collection's own verifier."""
    path = restore_active(store, base, workspace)
    registry = json.loads((ROOT / "services/publications/collections.json").read_text())
    entry = registry["collections"][collection]
    raw = path.read_bytes()
    timeout = registry.get("defaults", {}).get("verifyTimeoutSeconds", 900)
    result = subprocess.run(
        ["python3", "-B", f"scripts/{entry['script']}", "--verify-archive", str(path), *entry.get("verifyArgs", ())],
        cwd=ROOT, capture_output=True, text=True, timeout=timeout)
    if result.returncode != 0:
        detail = (result.stderr or result.stdout).strip().splitlines()[-8:]
        raise RuntimeError(f"{entry['script']} --verify-archive failed: " + " | ".join(detail)[-2000:])
    receipt = json.loads(result.stdout)
    if receipt.get("collection") != collection or receipt.get("manifestSha256") != digest(raw):
        raise ValueError("The archive replayed a different manifest.")
    return receipt


def prune(store, base, verify, *, apply=False):
    """Verify, plan, optionally delete, then verify again. Returns (before, after)."""
    verify()
    current = plan(store, base)
    if not apply or not current.candidates:
        return current, None
    for obj in current.candidates:
        store.delete(obj.key)
    after = plan(store, base)
    verify()
    return current, after


class CliStore:
    """The R2 operations this tool needs, through the Cloudflare CLI."""

    def __init__(self, bucket, account=None):
        self.bucket = bucket
        self.env = dict(os.environ)
        if account:
            self.env["CLOUDFLARE_ACCOUNT_ID"] = account

    def _run(self, *args):
        result = subprocess.run(["cf", *args], capture_output=True, env=self.env)
        if result.returncode != 0:
            detail = result.stderr.decode("utf-8", "replace").strip().splitlines()[-4:]
            raise RuntimeError(" ".join(detail) or f"cf {' '.join(args)} failed")
        return result.stdout

    def list(self, prefix):
        found = []
        start = None
        while True:
            args = ["r2", "objects", "list", "--bucket-name", self.bucket,
                    "--prefix", prefix, "--per-page", "1000"]
            if start:
                args += ["--start-after", start]
            page = json.loads(self._run(*args) or b"[]")
            found.extend(StoredObject(row["key"], row["size"]) for row in page)
            if len(page) < 1000:
                return found
            start = page[-1]["key"]

    def read(self, key):
        try:
            return self._run("r2", "objects", "get", key, "--bucket-name", self.bucket)
        except RuntimeError as error:
            if "does not exist" in str(error) or "404" in str(error):
                raise KeyError(key) from error
            raise

    def delete(self, key):
        try:
            self._run("r2", "objects", "delete", key, "--bucket-name", self.bucket, "--force")
        except RuntimeError as error:
            if "does not exist" in str(error) or "404" in str(error):
                return
            raise


class StoredObject:
    def __init__(self, key, size):
        self.key = key
        self.size = size

    def __repr__(self):
        return f"StoredObject({self.key!r}, {self.size})"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--collection", default=DEFAULT_COLLECTION)
    parser.add_argument("--base", default=DEFAULT_BASE)
    parser.add_argument("--bucket", default=DEFAULT_BUCKET)
    parser.add_argument("--account", default=os.environ.get("CLOUDFLARE_ACCOUNT_ID"))
    parser.add_argument("--apply", action="store_true", help="delete the listed candidates (default: dry run)")
    args = parser.parse_args(argv)
    store = CliStore(args.bucket, args.account)

    def verify():
        with TemporaryDirectory() as directory:
            return verify_active(store, args.base, args.collection, Path(directory) / "workspace")

    before, after = prune(store, args.base, verify, apply=args.apply)
    print(json.dumps({"mode": "apply" if args.apply else "dry-run", "before": before.summary(),
                      "after": after.summary() if after else None}, indent=2))
    if not args.apply:
        print("dry run: no objects deleted (pass --apply)")
    return 0


if __name__ == "__main__":
    sys.exit(main())