import gzip
import importlib.util
import io
import json
from pathlib import Path
import sys
import unittest
from unittest import mock
from urllib.error import URLError


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("federal_open_data_catalogue",
                                              SCRIPTS / "federal-open-data-catalogue.py")
catalogue = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(catalogue)

PACKAGE_A = "11111111-1111-4111-8111-111111111111"
PACKAGE_B = "22222222-2222-4222-8222-222222222222"
PACKAGE_C = "33333333-3333-4333-8333-333333333333"
RESOURCE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
RESOURCE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
RESOURCE_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"


def package(identifier, name, jurisdiction, publisher, frequency, resource, **overrides):
    row = {
        "id": identifier, "name": name, "state": "active", "private": False,
        "jurisdiction": jurisdiction, "organization": {"name": publisher},
        "frequency": frequency, "type": "dataset", "title_translated": {"en": name, "fr": name},
        "data_series_name": {"en": "", "fr": ""}, "data_series_issue_identification": {"en": "", "fr": ""},
        "subject": ["information_and_communications"], "license_id": "ca-ogl-lgo",
        "collection": "primary", "date_modified": None, "metadata_modified": "2026-12-02T00:00:00",
        "num_resources": 1,
        "resources": [{"id": resource, "package_id": identifier,
                       "url": "https://open.canada.ca/data/en/dataset/" + identifier,
                       "format": "CSV", "resource_type": "api", "language": ["en", "fr"],
                       "last_modified": "2026-12-01", "datastore_active": True}],
    }
    row.update(overrides)
    return row


def snapshot(*packages):
    stream = io.BytesIO()
    with gzip.GzipFile(fileobj=stream, mode="wb", mtime=0) as expanded:
        for row in packages:
            expanded.write((json.dumps(row, ensure_ascii=False) + "\n").encode())
    return stream.getvalue()


def ckan(action, result):
    return json.dumps({"success": True, "result": result}).encode()


class FederalOpenDataCatalogueTests(unittest.TestCase):
    def setUp(self):
        self.packages = [
            package(PACKAGE_A, PACKAGE_A, "federal", "org-a", "P1D", RESOURCE_A, collection="fgp"),
            package(PACKAGE_B, PACKAGE_B, "provincial", "org-b", "P1Y", RESOURCE_B, collection="primary"),
            package(PACKAGE_C, PACKAGE_C, "federal", "org-a", "as_needed", RESOURCE_C, collection="geogratis"),
        ]
        self.raw = snapshot(*self.packages)
        self.descriptor = ckan(catalogue.DESCRIPTOR, {
            "id": catalogue.CATALOGUE_ID, "organization": {"name": "tbs-sct"}, "frequency": "P1D",
            "resources": [{"id": catalogue.RESOURCE_ID, "url": catalogue.SNAPSHOT, "format": "JSONL"}],
        })

    def get(self, names, count, federal=None):
        sources = {
            catalogue.SNAPSHOT: self.raw,
            catalogue.DESCRIPTOR: self.descriptor,
            catalogue.PUBLIC_LIST: ckan(catalogue.PUBLIC_LIST, names),
            catalogue.PUBLIC_SEARCH: ckan(catalogue.PUBLIC_SEARCH, {"count": count}),
            catalogue.FEDERAL_SEARCH: ckan(catalogue.FEDERAL_SEARCH, federal or self.federal()),
        }

        def read(target):
            self.assertIn(target, sources)
            return sources[target]
        return read

    def federal(self, packages=2, organization=None, frequency=None):
        return {
            "count": packages,
            "search_facets": {
                "organization": {"items": organization if organization is not None
                                 else [{"name": "org-a", "count": packages}]},
                "frequency": {"items": frequency if frequency is not None
                              else [{"name": "P1D", "count": 1}, {"name": "as_needed", "count": 1}]},
                "type": {"items": [{"name": "dataset", "count": packages}]},
            },
        }

    def names(self):
        return [row["name"] for row in self.packages]

    def test_byte_limit_only_accepts_the_declared_sources(self):
        self.assertEqual(catalogue.byte_limit(catalogue.SNAPSHOT), catalogue.BOUNDS[catalogue.SNAPSHOT])
        with self.assertRaisesRegex(ValueError, "Unexpected Open Data catalogue source"):
            catalogue.byte_limit("https://open.canada.ca/static/other.jsonl.gz")

    def test_fetch_routes_transport_failures_through_the_shared_retry(self):
        seen = []

        def disconnect(*_args):
            raise URLError("connection reset")

        with mock.patch.object(catalogue, "_fetch", disconnect), \
                mock.patch.object(catalogue, "retry_http", lambda url, call: seen.append(url) or call()):
            with self.assertRaises(URLError):
                catalogue.fetch(catalogue.SNAPSHOT)
        self.assertEqual(seen, [catalogue.SNAPSHOT])

    def test_declaration_classifies_frequencies_without_guessing(self):
        self.assertEqual(catalogue.declaration("P1D"), "recurring")
        self.assertEqual(catalogue.declaration("P0.5M"), "recurring")
        self.assertEqual(catalogue.declaration("continual"), "recurring")
        self.assertEqual(catalogue.declaration("as_needed"), "as_needed")
        self.assertEqual(catalogue.declaration("not_planned"), "not_planned")
        self.assertEqual(catalogue.declaration(""), "unspecified")
        self.assertEqual(catalogue.declaration("every second Tuesday"), "other_publisher_declaration")

    def test_compact_resource_keeps_endpoint_facts_and_drops_the_package_copy(self):
        row = self.packages[0]["resources"][0]
        compact = catalogue.compact_resource(row, PACKAGE_A)
        self.assertEqual(set(compact), {"id", "url", "format", "type", "languages", "lastModified", "datastoreActive"})
        self.assertEqual(compact["type"], "api")
        self.assertIs(compact["datastoreActive"], True)
        with self.assertRaisesRegex(ValueError, "Invalid resource identity"):
            catalogue.compact_resource({**row, "package_id": PACKAGE_B}, PACKAGE_A)
        with self.assertRaisesRegex(ValueError, "Invalid resource identity"):
            catalogue.compact_resource({**row, "language": "en"}, PACKAGE_A)

    def test_gather_indexes_only_federal_packages(self):
        names, records, totals = catalogue.gather(self.raw)
        self.assertEqual(names, {PACKAGE_A, PACKAGE_B, PACKAGE_C})
        self.assertEqual(set(records), {PACKAGE_A, PACKAGE_C})
        self.assertEqual(totals["jurisdictions"], {"federal": 2, "provincial": 1})
        self.assertEqual(totals["cadenceClass"], {"recurring": 1, "as_needed": 1})
        self.assertEqual(totals["federalResourceRows"], 2)

    def test_gather_rejects_duplicate_private_and_inactive_identities(self):
        duplicate = package(PACKAGE_A, "renamed", "federal", "org-a", "P1D", RESOURCE_A)
        with self.assertRaisesRegex(ValueError, "duplicate or nonpublic"):
            catalogue.gather(snapshot(self.packages[0], duplicate))
        for change in ({"private": True}, {"state": "deleted"}):
            with self.assertRaisesRegex(ValueError, "duplicate or nonpublic"):
                catalogue.gather(snapshot(package(PACKAGE_A, "a", "federal", "org-a", "P1D", RESOURCE_A, **change)))
        repeated_resource = package(PACKAGE_C, "c", "federal", "org-a", "P1D", RESOURCE_A)
        with self.assertRaisesRegex(ValueError, "repeats a resource ID"):
            catalogue.gather(snapshot(self.packages[0], repeated_resource))

    def test_collect_reconciles_live_identities_within_the_declared_bound(self):
        listed = self.names() + ["new-provincial-package"]
        packet = catalogue.collect(None, self.get(listed, len(listed)))
        drift = packet["totals"]["liveIdentityDrift"]
        self.assertEqual((drift["added"], drift["removed"], drift["bound"]), (1, 0, catalogue.IDENTITY_DRIFT))
        self.assertEqual(len(drift["addedSha256"]), 64)
        self.assertEqual(packet["coverage"]["federalPackages"], 2)
        self.assertEqual(packet["coverage"]["livePublicPackageIdentitiesMatched"], 3)
        self.assertEqual(packet["geospatial"]["recordsPerCollection"], {"fgp": 1, "geogratis": 1})
        self.assertEqual(packet["coverage"]["geospatial"]["packages"], 2)

    def test_collect_fails_closed_when_live_churn_exceeds_the_bound(self):
        original = catalogue.IDENTITY_DRIFT
        catalogue.IDENTITY_DRIFT = 1
        try:
            listed = self.names() + ["one-new", "two-new"]
            with self.assertRaisesRegex(ValueError, "identities or counts differ"):
                catalogue.collect(None, self.get(listed, len(listed)))
            withdrawn = self.names()[:1]
            with self.assertRaisesRegex(ValueError, "identities or counts differ"):
                catalogue.collect(None, self.get(withdrawn, len(withdrawn)))
        finally:
            catalogue.IDENTITY_DRIFT = original

    def test_collect_rejects_a_live_federal_facet_or_count_disagreement(self):
        with self.assertRaisesRegex(ValueError, "identities or counts differ"):
            catalogue.collect(None, self.get(self.names(), len(self.names()), self.federal(packages=3)))
        with self.assertRaisesRegex(ValueError, "differs from live CKAN facet"):
            catalogue.collect(None, self.get(self.names(), len(self.names()), self.federal(
                frequency=[{"name": "P1D", "count": 2}])))
        with self.assertRaisesRegex(ValueError, "differs from live CKAN facet"):
            catalogue.collect(None, self.get(self.names(), len(self.names()), self.federal(
                organization=[{"name": "org-a", "count": 1}, {"name": "org-b", "count": 1}])))

    def test_collect_rejects_a_catalogue_that_stopped_declaring_the_jsonl(self):
        self.descriptor = ckan(catalogue.DESCRIPTOR, {
            "id": catalogue.CATALOGUE_ID, "organization": {"name": "tbs-sct"}, "frequency": "P1W",
            "resources": [{"id": catalogue.RESOURCE_ID, "url": catalogue.SNAPSHOT, "format": "JSONL"}],
        })
        with self.assertRaisesRegex(ValueError, "no longer declares its daily JSONL file"):
            catalogue.collect(None, self.get(self.names(), len(self.names())))


if __name__ == "__main__":
    unittest.main()
