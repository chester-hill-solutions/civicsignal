import gzip
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from lib.geospatial_receipt import BASELINE, summarize


def script(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


verifier = script("geospatial-open-data-metadata")
catalogue = script("federal-open-data-catalogue")


def package_id(seed):
    return f"{seed:08x}-0000-4000-8000-{seed:012x}"


def resource(identity, format="CSV", languages=("en", "fr")):
    return {"id": identity, "url": f"https://example.test/{identity}.csv", "format": format,
            "type": "file", "languages": list(languages), "lastModified": None, "datastoreActive": False}


def package(collection, *, publisher="nrc-cnrc", licence="ca-ogl-lgo", frequency="P1Y",
            titles=("Sample", "Exemple"), resources=()):
    return {"name": f"pkg-{package_id(len(resources))}", "publisher": publisher,
            "title": dict(zip(("en", "fr"), titles)), "type": "dataset", "frequency": frequency,
            "cadence": "recurring", "seriesName": {}, "seriesIssue": None, "subject": [],
            "licenseId": licence, "collection": collection, "sourceModified": None,
            "metadataModified": "2026-11-02T00:00:00", "resources": list(resources)}


def standard():
    return {
        package_id(1): package("fgp", resources=[resource(package_id(11), "GeoTIF"),
                                                  resource(package_id(12), "WMS", ("en",))]),
        package_id(2): package("fgp", publisher="nrc-cnr", frequency="", licence=None,
                               resources=[resource(package_id(21), None, ())]),
        package_id(3): package("geogratis", publisher="nrcan-rncan", resources=[resource(package_id(31), "COG")]),
        package_id(4): package("other", resources=[]),
    }


class SummarizeTests(unittest.TestCase):
    def test_counts_both_collections_and_skips_the_rest_of_the_catalogue(self):
        summary = summarize(standard())
        self.assertEqual(summary["packages"], 3)
        self.assertEqual(summary["resources"], 4)
        self.assertEqual(summary["recordsPerCollection"], {"fgp": 2, "geogratis": 1})
        fgp = summary["collections"]["fgp"]
        self.assertEqual(fgp["counts"], {"packages": 2, "resources": 3})
        self.assertEqual(fgp["publishers"], {"nrc-cnrc": 1, "nrc-cnr": 1})
        self.assertEqual(fgp["formats"], {"GeoTIF": 1, "WMS": 1, "undeclared": 1})
        self.assertEqual(fgp["frequencies"], {"P1Y": 1, "undeclared": 1})
        self.assertEqual(fgp["licences"], {"ca-ogl-lgo": 1, "undeclared": 1})
        self.assertEqual(fgp["titleLanguage"], {"en": 2, "fr": 2, "paired": 2})
        self.assertEqual(fgp["resourceLanguage"], {"en": 2, "fr": 1, "paired": 1, "noEnglishOrFrenchDeclared": 1})
        self.assertEqual(summary["collections"]["geogratis"]["publishers"], {"nrcan-rncan": 1})
        self.assertEqual(set(fgp), {"counts", "titleLanguage", "resourceLanguage", "formats",
                                    "publishers", "licences", "frequencies"})

    def test_fails_closed_on_an_empty_geospatial_selection(self):
        with self.assertRaisesRegex(ValueError, "no FGP or GeoGratis package"):
            summarize({package_id(4): package("other")})

    def test_fails_closed_on_a_duplicate_package_identity(self):
        record = package("fgp")
        with self.assertRaisesRegex(ValueError, "Duplicate catalogue package identity"):
            summarize([(package_id(1), record), (package_id(1), record)])

    def test_reports_drift_as_a_delta_from_the_recorded_replay(self):
        summary = summarize(standard())
        self.assertEqual(summary["sinceBaseline"]["delta"], {"fgp": 2 - 2280, "geogratis": 1 - 9799})
        self.assertFalse(summary["sinceBaseline"]["matches"])
        self.assertEqual(summary["sinceBaseline"]["recorded"], {"fgp": 2280, "geogratis": 9799})

    def test_reports_no_delta_when_the_archive_still_matches_the_replay(self):
        records = {package_id(seed): package("fgp") for seed in range(1, BASELINE["fgp"] + 1)}
        records.update({package_id(seed): package("geogratis")
                        for seed in range(100_000, 100_000 + BASELINE["geogratis"])})
        summary = summarize(records)
        self.assertEqual(summary["recordsPerCollection"], BASELINE)
        self.assertEqual(summary["sinceBaseline"]["delta"], {"fgp": 0, "geogratis": 0})
        self.assertTrue(summary["sinceBaseline"]["matches"])


class VerifierTests(unittest.TestCase):
    def manifest_file(self, records, *, geospatial=None, coverage=None, collection="federal-open-data-catalogue"):
        derived = summarize(records) if geospatial is None else geospatial
        packet = {"schemaVersion": 1, "collection": collection, "observedAt": "2026-12-02T21:00:00+00:00",
                  "recordsByPackageId": records, "geospatial": derived,
                  "coverage": {"complete": True, "federalPackages": len(records),
                               "geospatial": {key: derived[key] for key in verifier.PUBLISHED}
                               if coverage is None else coverage}}
        path = Path(self.enterContext(tempfile.TemporaryDirectory())) / "latest.json"
        path.write_text(json.dumps(packet, ensure_ascii=False), encoding="utf-8")
        return path

    def run_verifier(self, path):
        with patch.object(sys, "argv", ["verifier", "--archive", str(path)]):
            with patch("sys.stdout", new_callable=io.StringIO):
                verifier.main()
            with patch("sys.stdout", new_callable=io.StringIO) as printed:
                verifier.main()
        return json.loads(printed.getvalue())

    def test_accepts_a_manifest_that_carries_the_derived_receipt(self):
        receipt = self.run_verifier(self.manifest_file(standard()))
        self.assertEqual(receipt["packages"], 3)
        self.assertEqual(receipt["recordsPerCollection"], {"fgp": 2, "geogratis": 1})
        self.assertEqual(receipt["sinceBaseline"]["delta"]["fgp"], -2278)
        self.assertEqual(len(receipt["manifestSha256"]), 64)

    def test_rejects_a_published_block_that_disagrees_with_the_records(self):
        derived = summarize(standard())
        tampered = json.loads(json.dumps(derived))
        tampered["collections"]["fgp"]["formats"]["GeoTIF"] = 2
        path = self.manifest_file(standard(), geospatial=tampered)
        with self.assertRaisesRegex(ValueError, "collections"):
            verifier.verify(path)

    def test_rejects_a_coverage_block_that_disagrees_with_the_records(self):
        derived = summarize(standard())
        path = self.manifest_file(standard(), coverage={"packages": 3, "resources": 4,
                                                        "recordsPerCollection": {"fgp": 2, "geogratis": 2},
                                                        "sinceBaseline": derived["sinceBaseline"]})
        with self.assertRaisesRegex(ValueError, "coverage geospatial block"):
            verifier.verify(path)

    def test_rejects_a_manifest_without_the_receipt_or_the_wrong_collection(self):
        path = self.manifest_file(standard())
        packet = json.loads(path.read_text())
        del packet["geospatial"]
        path.write_text(json.dumps(packet))
        with self.assertRaisesRegex(ValueError, "no geospatial receipt"):
            verifier.verify(path)
        with self.assertRaisesRegex(ValueError, "Not a complete"):
            verifier.verify(self.manifest_file(standard(), collection="statcan-wds-catalogue"))


class PublicationsWiringTests(unittest.TestCase):
    package_id = package_id(1)
    catalogue_id = "c4c5c7f1-bfa6-4ff6-b4a0-c164cb2060f7"
    resource_id = "27f49273-d645-4950-9a58-c3086d833d57"

    def snapshot(self):
        rows = [
            {"id": self.package_id, "name": "elevation", "state": "active", "private": False,
             "jurisdiction": "federal", "organization": {"name": "nrc-cnrc"}, "type": "dataset",
             "title_translated": {"en": "Elevation", "fr": "Élévation"}, "frequency": "P1Y",
             "collection": "fgp", "license_id": "ca-ogl-lgo", "metadata_modified": "2026-11-02T00:00:00",
             "date_modified": "2026-11-01", "num_resources": 1,
             "resources": [{"id": package_id(11), "package_id": self.package_id, "url": "https://example.test/a.tif",
                            "format": "GeoTIF", "resource_type": "file", "language": ["en", "fr"],
                            "last_modified": None, "datastore_active": False}]},
            {"id": package_id(2), "name": "imagery", "state": "active", "private": False,
             "jurisdiction": "federal", "organization": {"name": "nrcan-rncan"}, "type": "dataset",
             "title_translated": {"en": "Imagery", "fr": "Imagerie"}, "frequency": "as_needed",
             "collection": "geogratis", "license_id": "ca-ogl-lgo", "metadata_modified": "2026-11-02T00:00:00",
             "date_modified": "2026-11-01", "num_resources": 0, "resources": []},
            {"id": package_id(3), "name": "other", "state": "active", "private": False,
             "jurisdiction": "federal", "organization": {"name": "nrc-cnrc"}, "type": "dataset",
             "title_translated": {"en": "Other", "fr": "Autre"}, "frequency": "P1Y",
             "collection": "other", "license_id": "ca-ogl-lgo", "metadata_modified": "2026-11-02T00:00:00",
             "date_modified": "2026-11-01", "num_resources": 0, "resources": []},
        ]
        return gzip.compress("".join(json.dumps(row) + "\n" for row in rows).encode())

    def test_the_hosted_manifest_carries_the_geospatial_receipt_and_its_coverage(self):
        catalogue_url = "https://open.canada.ca/data/en/api/3/action/package_show?id=" + self.catalogue_id
        snapshot = self.snapshot()
        responses = {
            catalogue_url: {"success": True, "result": {
                "id": self.catalogue_id, "organization": {"name": "tbs-sct"}, "frequency": "P1D",
                "resources": [{"id": self.resource_id, "url": catalogue.SNAPSHOT, "format": "JSONL"}]}},
            catalogue.PUBLIC_LIST: {"success": True, "result": ["elevation", "imagery", "other"]},
            catalogue.PUBLIC_SEARCH: {"success": True, "result": {"count": 3}},
            catalogue.FEDERAL_SEARCH: {"success": True, "result": {
                "count": 3, "search_facets": {
                    "organization": {"items": [{"name": "nrc-cnrc", "count": 2}, {"name": "nrcan-rncan", "count": 1}]},
                    "frequency": {"items": [{"name": "P1Y", "count": 2}, {"name": "as_needed", "count": 1}]},
                    "type": {"items": [{"name": "dataset", "count": 3}]}}}},
        }
        packet = catalogue.collect(None, lambda url: snapshot if url == catalogue.SNAPSHOT
                                   else json.dumps(responses[url]).encode())
        summary = packet["geospatial"]
        self.assertEqual(summary["recordsPerCollection"], {"fgp": 1, "geogratis": 1})
        self.assertEqual(summary["collections"]["fgp"]["formats"], {"GeoTIF": 1})
        self.assertEqual(summary["sinceBaseline"]["delta"], {"fgp": 1 - 2280, "geogratis": 1 - 9799})
        self.assertEqual(packet["coverage"]["geospatial"]["packages"], 2)
        self.assertEqual(packet["coverage"]["geospatial"]["sinceBaseline"], summary["sinceBaseline"])


if __name__ == "__main__":
    unittest.main()
