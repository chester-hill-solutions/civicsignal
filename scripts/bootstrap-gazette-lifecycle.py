#!/usr/bin/env python3
"""Build a bounded historical Canada Gazette Part II regulatory-lifecycle seed.

Reuses the existing lifecycle collector (`archive_issue` / `replay_issue` in
scripts/gazette-regulatory-lifecycle.py) and the incremental lifecycle contract
in services/gazette/lifecycle.py (checkpoint schemaVersion 1, per-issue
`lifecycle/<issue>/latest.json`, `checkpoint.json`, `report.json`). It does
not fork or re-implement any collection logic; it only selects a bounded set of
regular Part II issues, acquires each once, replays each from retained bytes,
rebuilds the checkpoint and report, and packages a hosted snapshot reference
(`bootstrap.json`) using services/institution-coverage/container/snapshot.py.

Scratch layout produced (nothing else is printed but a size summary):

    <seed>/lifecycle/<issue>/latest.json
    <seed>/lifecycle/<issue>/sources/objects/<sha[:2]>/<sha>
    <seed>/lifecycle/<issue>/sources/inventories/gazette-regulatory-lifecycle/<sha>.json
    <seed>/lifecycle/checkpoint.json
    <seed>/lifecycle/report.json
    <seed>/bootstrap.json                 hosted snapshot reference {key,sha256,bytes}
    <seed>/package/archive/lifecycle/...  staged copy captured into the snapshot
    <seed>/package/chunks/<sha256>        16 MiB chunks (R2 key <prefix>/chunks/<sha>)
    <seed>/package/manifests/<sha>.json   snapshot manifest (R2 key <prefix>/manifests/<sha>.json)

Rerunning against an existing scratch directory re-verifies retained issues
offline, skips re-acquisition of already verified issues, rebuilds the
checkpoint and report deterministically, and performs no network fetch for
already archived issues.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from lib.parliament_intake import atomic_write  # noqa: E402

SERVICE = ROOT / "services" / "gazette" / "lifecycle.py"
COVERAGE_CONTAINER = ROOT / "services" / "institution-coverage" / "container"
for _path in (SERVICE.parent.parent, COVERAGE_CONTAINER):
    if str(_path) not in sys.path:
        sys.path.insert(0, str(_path))

import importlib.util  # noqa: E402

_SPEC = importlib.util.spec_from_file_location("gazette_lifecycle_service", SERVICE)
service = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(service)
lifecycle = service.lifecycle

# services.gazette.lifecycle.declared_statutory calls registration_ids() on the
# annual-index SI/TR cell, which raises on a "<PREFIX>/<year>-" empty-no-SI cell
# (e.g. "SI/2025-"). The collector's own statutory_catalogue treats that cell as
# "no statutory instrument". Patch at runtime only (the shared file is untouched):
# return no declarations when the cell is exactly "<prefix>/<year>-".
_service_declared_statutory = service.declared_statutory


def _declared_statutory_allow_empty(body, year, day, language):
    cells = lifecycle.regular_issue_row(body, year, day, language)
    prefix = lifecycle.STATUTORY_PREFIX[language]
    if cells[3].text() == f"{prefix}/{year}-":
        return []
    return _service_declared_statutory(body, year, day, language)


service.declared_statutory = _declared_statutory_allow_empty

import snapshot  # noqa: E402  (services/institution-coverage/container)

# Canada Gazette Part II volume numbering: volume = year - 1466 (vol 156 = 2022).
FIRST_VOLUME = 156
VOLUME_YEAR_OFFSET = 1866
DEFAULT_VOLUMES = (156, 157, 158, 159, 160)
COLLECTION = service.COLLECTION
LIFECYCLE_DIR = "lifecycle"
PREFIX = "weekly/gazette"
BOOTSTRAP = "bootstrap.json"
MAX_REPORT_BYTES = service.MAX_REPORT_BYTES


def volume_year(volume: int) -> int:
    return volume + VOLUME_YEAR_OFFSET


def _day(value) -> str:
    return service.day_value(value, "issue")


def discover_issues(fetch, volumes, through):
    """Bounded regular-issue selection: regular Part II days from the official annual indexes."""
    if through is None:
        raise ValueError("--through is required")
    through = _day(through)
    days = set()
    years = {volume_year(int(v)) for v in volumes}
    for year in sorted(years):
        for day in service.annual_calendar(fetch, str(year)):
            if day <= through:
                days.add(day)
    return sorted(days)


def _is_regular_retained(root, day) -> bool:
    manifest = Path(root) / day / "latest.json"
    if not manifest.is_file() or manifest.is_symlink():
        return False
    packet = json.loads(manifest.read_bytes())
    return packet.get("collection") == lifecycle.COLLECTION and packet.get("issueDate") == day


def build_seed(seed, issues, *, fetch=None, version=5, prefix=PREFIX):
    """Acquire + replay a bounded regular Part II issue set into <seed>/lifecycle.

    Already verified retained issues are replayed offline and never re-acquired;
    the checkpoint and report are rebuilt from retained manifests, not incremented.
    """
    if fetch is None:
        fetch = lifecycle.fetch
    seed = Path(seed)
    root = seed / LIFECYCLE_DIR
    issues = sorted({_day(day) for day in issues})
    if not issues:
        raise ValueError("No bounded regular Part II issues were selected.")
    root.mkdir(parents=True, exist_ok=True)

    verified_days = []
    for day in issues:
        verified = service.verify_issue(root, day)
        if verified is None:
            lifecycle.archive_issue(root / day / "latest.json", day, fetch, version=version)
            verified = service.verify_issue(root, day)
            if verified is None:
                raise ValueError(f"The lifecycle issue did not publish a verifiable manifest: {day}")
        verified_days.append(day)

    verified_days = sorted(set(verified_days))
    last = verified_days[-1]
    last_manifest = root / last / "latest.json"
    manifest_bytes = last_manifest.read_bytes()
    from hashlib import sha256
    manifest_sha = sha256(manifest_bytes).hexdigest()

    verified_proposals = 0
    for day in verified_days:
        packet = json.loads((root / day / "latest.json").read_bytes())
        verified_proposals += sum(row.get("proposalStatus") == "verified-bilingual-proposal"
                                  for row in packet["records"])

    checkpoint = service.write_checkpoint(root, last, manifest_sha, len(verified_days), verified_proposals)

    window = {"since": issues[0], "through": last, "newIssues": verified_days,
              "remainingInWindow": 0, "maxIssues": len(verified_days)}
    report = service.build_report(root, checkpoint, window)
    body = service.canonical(report)
    if len(body) > MAX_REPORT_BYTES:
        raise ValueError("The lifecycle report exceeds its bound; a paginated read model is required.")
    atomic_write(root / service.REPORT, body)

    # Re-read through the service validator to prove the emitted checkpoint is valid.
    service.read_checkpoint(root)

    reference = package(seed, prefix=prefix)
    return {"checkpoint": checkpoint, "report": report, "bootstrap": reference}


def package(seed, *, prefix=PREFIX):
    """Capture <seed>/lifecycle into a verified snapshot and write bootstrap.json."""
    seed = Path(seed)
    lifecycle_root = seed / LIFECYCLE_DIR
    if not lifecycle_root.is_dir():
        raise ValueError("No lifecycle seed directory to package.")
    package_root = seed / "package"
    if package_root.exists():
        shutil.rmtree(package_root)
    chunks = package_root / "chunks"
    manifests = package_root / "manifests"
    chunks.mkdir(parents=True, exist_ok=True)
    manifests.mkdir(parents=True, exist_ok=True)

    def put_chunk(key, data):
        name = key.rsplit("/", 1)[-1]
        target = chunks / name
        if not target.exists():
            atomic_write(target, data)

    # Stage the capture copy in a temp dir so only chunks + manifest are retained.
    import tempfile
    with tempfile.TemporaryDirectory(prefix="gazette-lifecycle-package-") as temporary:
        staged_archive = Path(temporary) / "archive"
        staged_archive.mkdir(parents=True)
        shutil.copytree(lifecycle_root, staged_archive / LIFECYCLE_DIR)
        manifest = snapshot.capture(Path(temporary), ("archive",), put_chunk, allowed=("archive",), prefix=prefix)
    raw = snapshot.canonical(manifest)
    checksum = snapshot.digest(raw)
    atomic_write(manifests / (checksum + ".json"), raw)
    reference = {"key": f"{prefix}/manifests/{checksum}.json", "sha256": checksum, "bytes": len(raw)}
    atomic_write(seed / BOOTSTRAP, snapshot.canonical(reference) + b"\n")
    return reference


def _iter_seed_files(root):
    for path in sorted(Path(root).rglob("*")):
        if path.is_file() and not path.is_symlink():
            yield path


def size_summary(root):
    files = list(_iter_seed_files(root))
    total = sum(p.stat().st_size for p in files)
    return total, len(files)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--seed", type=Path, required=True, help="Scratch seed directory to create")
    parser.add_argument("--volume", type=int, action="append", default=None,
                        help="Gazette Part II volume number (repeatable; default 156-160)")
    parser.add_argument("--through", required=True, help="Explicit upper bound YYYY-MM-DD; only issues on or before are selected")
    parser.add_argument("--issue", action="append", default=None,
                        help="Explicit bounded regular issue YYYY-MM-DD (repeatable; overrides --volume discovery)")
    parser.add_argument("--version", type=int, default=5, choices=(4, 5, 6), help="Lifecycle parser version")
    parser.add_argument("--prefix", default=PREFIX, help="R2 key prefix for the packaged snapshot (default weekly/gazette)")
    args = parser.parse_args(argv)

    fetch = lifecycle.fetch
    if args.issue:
        issues = sorted({_day(i) for i in args.issue})
    else:
        volumes = args.volume if args.volume else list(DEFAULT_VOLUMES)
        issues = discover_issues(fetch, volumes, _day(args.through))
        # Bound to the requested window; never scan beyond --through.
        issues = [d for d in issues if d <= _day(args.through)]

    result = build_seed(args.seed, issues, fetch=fetch, version=args.version, prefix=args.prefix)
    total_bytes, file_count = size_summary(args.seed)
    checkpoint = result["checkpoint"]
    print(json.dumps({
        "bytes": total_bytes, "files": file_count,
        "issues": checkpoint["issuesVerified"],
        "lifecycleBytes": sum(p.stat().st_size for p in _iter_seed_files(args.seed / LIFECYCLE_DIR)),
        "lastVerifiedIssue": checkpoint["lastVerifiedIssue"],
        "verifiedProposals": checkpoint["verifiedProposals"],
    }, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
