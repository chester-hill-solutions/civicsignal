#!/usr/bin/env python3
"""Seed the private Cloudflare Parliament archive. Stdout is the manifest reference."""
import argparse
from contextlib import closing
from hashlib import md5
import importlib.util
from pathlib import Path
import shutil
import sqlite3
import sys
import tempfile

REPO = Path(__file__).resolve().parents[1]
PARLIAMENT_SPEC = importlib.util.spec_from_file_location(
    "parliament_run", REPO / "services/parliament/run.py")
parliament = importlib.util.module_from_spec(PARLIAMENT_SPEC)
PARLIAMENT_SPEC.loader.exec_module(parliament)
DATABASE, PACKETS, PREFIX = parliament.DATABASE, parliament.PACKETS, parliament.PREFIX
verify_archive = parliament.verify_archive

SPEC = importlib.util.spec_from_file_location("coverage_bootstrap", Path(__file__).with_name("bootstrap-institution-coverage.py"))
bootstrap = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bootstrap)

CONTROLS_ROOT = "archive/house-speaker-rulings/citation-controls"
HOUSE_SPEAKER_RULINGS_ROOT = Path("data/corpus/house-speaker-rulings")
EXPECTED_CITATIONS = {"citedEditions": 62, "originalsVerified": 54, "sittingsVerified": 27}


def publish_controls(workspace, source, put):
    """Seed only the retained House Speaker citation originals."""
    controls = workspace / CONTROLS_ROOT
    controls.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(source / "citation-controls", controls)
    sys.path.insert(0, str(REPO / "scripts"))
    spec = importlib.util.spec_from_file_location(
        "house_speaker_rulings", REPO / "scripts/house-speaker-rulings.py")
    rulings = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(rulings)
    citations = rulings.verify_citations(
        source / "archive/latest.json", controls / "full-citation-coverage.json")
    if citations != EXPECTED_CITATIONS:
        raise ValueError(f"House Speaker citation controls differ from the retained scope: {citations}")
    print(f"Verified House Speaker citations: {citations}.", file=sys.stderr)
    return bootstrap.publish(workspace, 3, put, roots=(CONTROLS_ROOT,), prefix=PREFIX)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, default=REPO)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--controls-only", action="store_true",
                        help="Seed only the retained House Speaker citation controls.")
    args = parser.parse_args()
    present = {} if args.dry_run else bootstrap.existing_chunks(PREFIX)

    def put(key, data, content_type):
        if not args.dry_run and present.get(key) != (len(data), md5(data, usedforsecurity=False).hexdigest()):
            bootstrap.upload(key, data, content_type)

    with tempfile.TemporaryDirectory(prefix="parliament-bootstrap-") as temporary:
        workspace = Path(temporary)
        if args.controls_only:
            source = (args.workspace / HOUSE_SPEAKER_RULINGS_ROOT).resolve(strict=True)
            ref = publish_controls(workspace, source, put)
        else:
            archive = workspace / "archive"
            archive.mkdir()
            original = (args.workspace / "data/corpus/parliament-intake").resolve(strict=True)
            with closing(sqlite3.connect((original / DATABASE).as_uri() + "?mode=ro", uri=True)) as local, \
                    closing(sqlite3.connect(archive / DATABASE)) as copy:
                local.backup(copy)
            for name in PACKETS:
                shutil.copyfile(original / name, archive / name)
            shutil.copytree(original / "sources", archive / "sources")
            collections, objects = verify_archive(archive)
            print(f"Verified {objects} official source objects and {len(collections)} bilingual collections.", file=sys.stderr)
            ref = bootstrap.publish(workspace, 3, put, roots=("archive",), prefix=PREFIX)
    sys.stdout.buffer.write(bootstrap.snapshot.canonical(ref) + b"\n")


if __name__ == "__main__":
    main()
