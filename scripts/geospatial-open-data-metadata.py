#!/usr/bin/env python3
"""Reconcile federal geospatial metadata in the official Open Government JSONL snapshot."""

import argparse
from collections import Counter
import gzip
from hashlib import file_digest
import json
from pathlib import Path


COLLECTIONS = ("fgp", "geogratis")
LANGUAGES = ("en", "fr")


def inspect(snapshot):
    package_ids = set()
    resource_ids = set()
    scopes = {
        name: {field: Counter() for field in ("counts", "titleLanguage", "resourceLanguage",
                                               "formats", "publishers", "licences", "frequencies")}
        for name in COLLECTIONS
    }
    with gzip.open(snapshot, "rt", encoding="utf-8") as source:
        for line in source:
            record = json.loads(line)
            collection = record.get("collection")
            if collection not in scopes or record.get("jurisdiction") != "federal":
                continue
            if record.get("private") is not False or record.get("state") != "active":
                raise ValueError(f"Nonpublic package in federal catalogue: {record['id']}")
            identity = record["id"]
            if not identity or identity in package_ids:
                raise ValueError(f"Missing or repeated metadata package identity: {identity}")
            package_ids.add(identity)
            scope = scopes[collection]
            scope["counts"]["packages"] += 1
            scope["publishers"][record["organization"]["name"]] += 1
            scope["licences"][record.get("license_id") or "undeclared"] += 1
            scope["frequencies"][record.get("frequency") or "undeclared"] += 1
            titles = record["title_translated"]
            languages = {lang for lang in LANGUAGES if (titles.get(lang) or "").strip()}
            for lang in languages:
                scope["titleLanguage"][lang] += 1
            scope["titleLanguage"]["paired" if len(languages) == 2 else "missingEdition"] += 1
            resources = record["resources"]
            if len(resources) != record["num_resources"]:
                raise ValueError(f"Resource count differs from the snapshot package: {identity}")
            for item in resources:
                resource = item["id"]
                if not resource or resource in resource_ids:
                    raise ValueError(f"Missing or repeated metadata resource identity: {resource}")
                resource_ids.add(resource)
                scope["counts"]["resources"] += 1
                scope["formats"][item.get("format") or "undeclared"] += 1
                declared = set(item["language"])
                for lang in declared.intersection(LANGUAGES):
                    scope["resourceLanguage"][lang] += 1
                if set(LANGUAGES) <= declared:
                    scope["resourceLanguage"]["paired"] += 1
                if not declared.intersection(LANGUAGES):
                    scope["resourceLanguage"]["noEnglishOrFrenchDeclared"] += 1
                if not (item.get("url") or "").strip():
                    scope["counts"]["resourcesWithoutUrl"] += 1
    with snapshot.open("rb") as source:
        checksum = file_digest(source, "sha256").hexdigest()
    return {"snapshotSha256": checksum, "snapshotBytes": snapshot.stat().st_size, "collections": scopes}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(inspect(args.snapshot), ensure_ascii=False, sort_keys=True))
    except (KeyError, OSError, TypeError, ValueError) as error:
        parser.exit(1, f"Geospatial catalogue verification failed: {error}\n")


if __name__ == "__main__":
    main()
