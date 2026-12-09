import importlib.util
import json
from io import StringIO
from pathlib import Path
import sys
import unittest
from unittest.mock import patch


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("federal_hydrometric_data", SCRIPTS / "federal-hydrometric-data.py")
hydrometric = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(hydrometric)


def station(number, name, status_en="Active", status_fr="Active", real_time=0):
    return {
        "type": "Feature",
        "id": number,
        "properties": {
            "STATION_NAME": name,
            "STATION_NUMBER": number,
            "PROV_TERR_STATE_LOC": "ON",
            "STATUS_EN": status_en,
            "STATUS_FR": status_fr,
            "REAL_TIME": real_time,
        },
        "geometry": {"type": "Point", "coordinates": [-75.7, 45.4]},
    }


def packaged():
    return {
        "success": True,
        "result": {
            "id": hydrometric.DATASET_ID,
            "license_id": "ca-ogl-lgo",
            "metadata_modified": "2025-10-16T14:22:04.085297",
            "resources": [
                {"url": hydrometric.DIRECTORY},
                *({"url": origin + hydrometric.METADATA} for origin in (hydrometric.API["en"], hydrometric.API["fr"])),
            ],
        },
    }


def responder(routes):
    seen = []

    def get(url):
        seen.append(url)
        if url not in routes:
            raise AssertionError(f"unexpected request: {url}")
        value = routes[url]
        return value if isinstance(value, bytes) else json.dumps(value).encode()

    return get, seen


def station_routes(edition, features):
    origin = hydrometric.API[edition]
    language = "&lang=fr" if edition == "fr" else ""
    routes = {
        origin + hydrometric.METADATA + "?f=json" + language: {
            "id": hydrometric.PRODUCT, "title": "Hydrometric Data - Monitoring Stations"},
        origin + hydrometric.ITEMS + "?f=json&limit=1000" + language: {
            "type": "FeatureCollection", "numberMatched": len(features), "numberReturned": len(features),
            "features": features, "links": []},
    }
    for item in features:
        routes[origin + hydrometric.ITEMS + f"/{item['id']}?f=json" + language] = item
    return routes


class CatalogueAllowListTests(unittest.TestCase):
    def test_fetch_flushes_current_validated_url_to_stderr(self):
        output = StringIO()
        with patch.object(hydrometric, "read", return_value=b"response"), \
                patch.object(hydrometric, "retry_http", side_effect=lambda _url, call: call()), \
                patch.object(hydrometric.sys, "stderr", output):
            self.assertEqual(hydrometric.fetch(hydrometric.PACKAGE), b"response")
        self.assertEqual(output.getvalue(), f"[hydrometric] GET {hydrometric.PACKAGE}\n")

    def test_accepts_only_registered_station_catalogue_urls(self):
        en, fr = hydrometric.API["en"], hydrometric.API["fr"]
        allowed = [
            hydrometric.PACKAGE,
            en + hydrometric.METADATA + "?f=json",
            en + hydrometric.ITEMS + "?f=json&limit=1000",
            en + hydrometric.ITEMS + "?offset=1000&limit=1000",
            en + hydrometric.ITEMS + "/01AA002?f=json",
            fr + hydrometric.METADATA + "?f=json&lang=fr",
            fr + hydrometric.ITEMS + "?f=json&limit=1000&lang=fr",
            fr + hydrometric.ITEMS + "/02AB001?f=json&lang=fr",
        ]
        for url in allowed:
            with self.subTest(url=url):
                self.assertGreater(hydrometric.catalogue_byte_limit(url), 0)

    def test_rejects_the_bulk_release_and_unregistered_queries(self):
        en = hydrometric.API["en"]
        rejected = [
            hydrometric.DIRECTORY,
            hydrometric.DIRECTORY + "Hydat_sqlite3_20261019.zip",
            en + hydrometric.ITEMS + "?f=xml&limit=1000",
            en + hydrometric.ITEMS + "?f=json&limit=10",
            en + hydrometric.ITEMS + "?f=json&limit=1000&offset=1",
            en + hydrometric.ITEMS + "?f=json&limit=1000&offset=-1000",
            en + hydrometric.ITEMS + "?f=json&limit=1000&lang=de",
            en + hydrometric.ITEMS + "?f=json&limit=1000&foo=1",
            en + hydrometric.ITEMS + "?f=json&limit=1000#fragment",
            en + "/collections/hydrometric-daily-mean/items?f=json&limit=1000",
            "https://example.com/collections/hydrometric-stations/items?f=json&limit=1000",
            "http://api.weather.gc.ca/collections/hydrometric-stations?f=json",
        ]
        for url in rejected:
            with self.subTest(url=url):
                with self.assertRaisesRegex(ValueError, "Unexpected hydrometric catalogue source"):
                    hydrometric.catalogue_byte_limit(url)

    def test_bulk_limit_accepts_only_the_dated_release(self):
        self.assertEqual(hydrometric.byte_limit(hydrometric.DIRECTORY), 2_000_000)
        self.assertEqual(hydrometric.byte_limit(
            hydrometric.DIRECTORY + "Hydat_sqlite3_20261019.zip"), 500_000_000)
        for url in (hydrometric.DIRECTORY + "Hydat_sqlite3.zip",
                    hydrometric.DIRECTORY + "Hydat_sqlite3_2026.zip",
                    hydrometric.DIRECTORY + "README.txt"):
            with self.subTest(url=url):
                with self.assertRaises(ValueError):
                    hydrometric.byte_limit(url)


class StabilityTests(unittest.TestCase):
    def test_drops_the_per_request_timestamp_from_station_pages(self):
        url = hydrometric.API["en"] + hydrometric.ITEMS + "?f=json&limit=1000"
        body = json.dumps({"type": "FeatureCollection", "timeStamp": "2026-12-09T16:12:03Z",
                           "features": []}).encode()
        stable = json.loads(hydrometric.stabilise(url, body))
        self.assertNotIn("timeStamp", stable)
        for other in (hydrometric.PACKAGE, hydrometric.DIRECTORY + "Hydat_sqlite3_20261019.zip"):
            with self.subTest(url=other):
                self.assertEqual(hydrometric.stabilise(other, body), body)

    def test_leaves_a_body_without_a_timestamp_byte_identical(self):
        url = hydrometric.API["fr"] + hydrometric.METADATA + "?f=json&lang=fr"
        body = b'{"id": "hydrometric-stations", "title": "x"}'
        self.assertEqual(hydrometric.stabilise(url, body), body)


class StationSelectionTests(unittest.TestCase):
    def test_edge_stations_selects_first_and_last_identity(self):
        records = {key: {} for key in ("02AB001", "01AA002", "05CD003")}
        self.assertEqual(hydrometric.edge_stations(records), ["01AA002", "05CD003"])
        self.assertEqual(hydrometric.edge_stations({"01AA002": {}}), ["01AA002"])
        with self.assertRaisesRegex(ValueError, "Station inventory is empty"):
            hydrometric.edge_stations({})

    def test_feature_rejects_identity_and_bilingual_status_mismatch(self):
        bad = station("01AA002", "RIVER")
        bad["id"] = "01AA003"
        with self.assertRaisesRegex(ValueError, "Invalid publisher station record"):
            hydrometric.feature(bad)
        with self.assertRaisesRegex(ValueError, "Invalid publisher station record"):
            hydrometric.feature(station("01AA002", "RIVER", "Discontinued", ""))
        with self.assertRaisesRegex(ValueError, "Invalid publisher station record"):
            hydrometric.feature(station("01AA002", ""))

    def test_collection_pages_records_and_confirms_exact_lookups(self):
        features = [station("01AA002", "RIVER A"), station("02AB001", "RIVER B", "Discontinued", "Fermée")]
        get, seen = responder(station_routes("en", features))
        records, check = hydrometric.collection("en", get)
        self.assertEqual(list(records), ["01AA002", "02AB001"])
        self.assertEqual(check["numberMatched"], 2)
        self.assertEqual(check["pageOffsets"], [0])
        self.assertEqual(list(check["exactStationLookups"]), ["01AA002", "02AB001"])
        self.assertEqual(len(seen), 4)

    def test_collection_rejects_a_next_link_in_the_other_language(self):
        features = [station("01AA002", "RIVER A")]
        routes = station_routes("fr", features)
        items = hydrometric.API["fr"] + hydrometric.ITEMS + "?f=json&limit=1000&lang=fr"
        routes[items]["numberMatched"] = 2
        routes[items]["links"] = [{"rel": "next",
                                   "href": hydrometric.API["en"] + hydrometric.ITEMS + "?offset=1000&limit=1000&lang=en"}]
        get, _ = responder(routes)
        with self.assertRaisesRegex(ValueError, "Invalid station API pagination link"):
            hydrometric.collection("fr", get)

    def test_collection_rejects_a_pagination_link_with_the_wrong_offset(self):
        features = [station("01AA002", "RIVER A")]
        routes = station_routes("en", features)
        items = hydrometric.API["en"] + hydrometric.ITEMS + "?f=json&limit=1000"
        routes[items]["numberMatched"] = 2
        routes[items]["links"] = [{"rel": "next",
                                   "href": hydrometric.API["en"] + hydrometric.ITEMS + "?offset=2000&limit=1000"}]
        get, _ = responder(routes)
        with self.assertRaisesRegex(ValueError, "Invalid station API pagination link"):
            hydrometric.collection("en", get)


class CatalogueCollectionTests(unittest.TestCase):
    def test_collect_archives_records_without_requesting_hydat(self):
        en_features = [station("01AA002", "RIVER A"), station("02AB001", "RIVER B", "Discontinued", "Fermée", 1)]
        routes = {hydrometric.PACKAGE: packaged()}
        routes.update(station_routes("en", en_features))
        routes.update(station_routes("fr", en_features))
        get, seen = responder(routes)
        packet = hydrometric.collect(None, get)
        self.assertEqual(packet["schemaVersion"], hydrometric.SCHEMA_CATALOGUE)
        self.assertFalse(packet["coverage"]["hydatIncluded"])
        self.assertEqual(packet["coverage"]["stationsPerLanguage"], {"en": 2, "fr": 2})
        self.assertEqual([record["stationNumber"] for record in packet["records"]], ["01AA002", "02AB001"])
        self.assertEqual(packet["records"][1], {
            "stationNumber": "02AB001", "name": "RIVER B", "jurisdiction": "ON",
            "statusEn": "Discontinued", "statusFr": "Fermée", "realTime": 1,
            "longitude": -75.7, "latitude": 45.4})
        self.assertNotIn("properties", packet["records"][0])
        self.assertNotIn("geometry", packet["records"][0])
        self.assertEqual(packet["coverage"]["stationStatus"], {"Active": 1, "Discontinued": 1})
        self.assertEqual(packet["coverage"]["realTimeStations"], 1)
        self.assertFalse(any("collaboration.cmc.ec.gc.ca" in url for url in seen))

    def test_full_schema_still_replays_retained_archives(self):
        features = [station("01AA002", "RIVER A")]
        routes = {hydrometric.PACKAGE: packaged()}
        routes.update(station_routes("en", features))
        routes.update(station_routes("fr", features))
        get, _ = responder(routes)
        packet = hydrometric.collect_catalogue_full(None, get)
        self.assertEqual(packet["schemaVersion"], hydrometric.SCHEMA_CATALOGUE_FULL)
        self.assertEqual(packet["records"][0]["properties"]["STATION_NAME"], "RIVER A")

    def test_collect_fails_closed_when_the_languages_disagree(self):
        routes = {hydrometric.PACKAGE: packaged()}
        routes.update(station_routes("en", [station("01AA002", "RIVER A")]))
        routes.update(station_routes("fr", [station("01AA002", "RIVIERE A")]))
        get, _ = responder(routes)
        with self.assertRaisesRegex(ValueError, "disagree on stable IDs or station fields"):
            hydrometric.collect(None, get)


if __name__ == "__main__":
    unittest.main()
