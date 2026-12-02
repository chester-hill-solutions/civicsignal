#!/usr/bin/env python3
"""Seed a private Publications collection archive and its bootstrap pointer."""

import argparse
import importlib.util
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

REPO = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "publication_bootstrap", REPO / "scripts" / "bootstrap-institution-coverage.py"
)
bootstrap = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bootstrap)

COLLECTION = re.compile(r"[a-z][a-z0-9]*(?:-[a-z0-9]+)*")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("collection", help="Publications collection name")
    parser.add_argument("--archive", type=Path, help="Existing local archive directory to seed")
    parser.add_argument("--jobs", type=int, choices=range(1, 9), default=4)
    parser.add_argument("--dry-run", action="store_true", help="Hash locally without uploading")
    args = parser.parse_args()
    if not COLLECTION.fullmatch(args.collection):
        parser.error("The collection name must be lowercase words separated by hyphens")
    seed = args.archive.resolve() if args.archive is not None else None
    if seed is not None:
        if not seed.is_dir():
            parser.error("--archive must be a directory")
        verified = subprocess.run(
            [sys.executable, "-B", "services/publications/run.py",
             "--collection", args.collection,
             "--verify-archive", str(seed / "latest.json")],
            cwd=REPO, capture_output=True, timeout=300,
        )
        if verified.returncode:
            detail = verified.stderr.decode(errors="replace").strip()
            parser.error(f"--archive does not verify as {args.collection}: {detail[-1000:]}")

    prefix = f"weekly/publication-{args.collection}"
    with tempfile.TemporaryDirectory(prefix="publication-bootstrap-") as temporary:
        workspace = Path(temporary)
        archive = workspace / "archive"
        archive.mkdir()
        if seed is not None:
            shutil.copytree(seed, archive, dirs_exist_ok=True)

        def put(key, data, content_type):
            if not args.dry_run:
                bootstrap.upload(key, data, content_type)

        reference = bootstrap.publish(
            workspace, args.jobs, put, roots=("archive",), prefix=prefix
        )
        pointer = json.dumps(reference, sort_keys=True, separators=(",", ":")).encode()
        if not args.dry_run:
            bootstrap.upload(f"{prefix}/bootstrap.json", pointer, "application/json")
        print(json.dumps(reference, sort_keys=True))


if __name__ == "__main__":
    main()