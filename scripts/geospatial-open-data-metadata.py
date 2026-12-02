#!/usr/bin/env python3
"""Verify the geospatial receipt that DAT-08 publishes in the archived Open Data catalogue."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path

from lib.geospatial_receipt import summarize

CATALOGUE = "federal-open-data-catalogue"
PUBLISHED = ("packages", "resources", "recordsPerCollection", "sinceBaseline")


def disagreement(published, derived):
    return sorted(field for field in set(published) | set(derived) if published.get(field) != derived.get(field))


def verify(path):
    """Re-derive the FGP and GeoGratis receipt from a DAT-08 manifest on disk."""
    raw = path.read_bytes()
    manifest = json.loads(raw)
    if manifest.get("collection") != CATALOGUE or manifest.get("coverage", {}).get("complete") is not True:
        raise ValueError(f"Not a complete {CATALOGUE} manifest: {path}")
    records = manifest["recordsByPackageId"]
    if not isinstance(records, dict):
        raise ValueError(f"The manifest has no package records: {path}")
    derived = summarize(records)
    published = manifest.get("geospatial")
    if not isinstance(published, dict):
        raise ValueError("The manifest carries no geospatial receipt")
    if published != derived:
        raise ValueError("The published geospatial receipt disagrees with the archived records: "
                         + ", ".join(disagreement(published, derived)))
    coverage = manifest["coverage"].get("geospatial")
    if coverage != {key: derived[key] for key in PUBLISHED}:
        raise ValueError("The coverage geospatial block disagrees with the archived records")
    return {"archive": path.name, "manifestSha256": sha256(raw).hexdigest(), "records": len(records),
            "packages": derived["packages"], "recordsPerCollection": derived["recordsPerCollection"],
            "resources": derived["resources"], "sinceBaseline": derived["sinceBaseline"],
            "verifiedAt": datetime.now(timezone.utc).isoformat()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, required=True,
                        help="A federal-open-data-catalogue manifest to re-derive and compare.")
    args = parser.parse_args()
    try:
        result = verify(args.archive)
    except (KeyError, OSError, TypeError, ValueError) as error:
        parser.exit(1, f"Geospatial metadata verification failed: {error}\n")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
