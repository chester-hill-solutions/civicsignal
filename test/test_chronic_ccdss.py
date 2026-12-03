"""Chronic CCDSS collector: bounded source, recorded scope, parity, replay."""

import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "chronic-ccdss.py"
sys.path.insert(0, str(SCRIPT.parents[1]))
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("chronic_ccdss", SCRIPT)
chronic = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(chronic)

from lib.parliament_intake import archive_inventory, replay_inventory  # noqa: E402


def synthetic_row(pt, sex, year, flag="0", value="4.2", age="1+"):
    hidden = flag in chronic.HIDDEN_FLAGS
    return {
        "pt": pt, "dis_id": "1", "indicator": "2", "year": year, "sex": sex, "age": age, "flag": flag,
        "value": "" if hidden else value, "standardError": "" if hidden else "0.01",
        "lower": "" if hidden else "4.1", "upper": "" if hidden else "4.3", "RateCV": "" if hidden else "0.24",
        "num": "" if hidden else "100", "den": "" if hidden else "2380", "count": "" if hidden else "100",
        "variance": "" if hidden else "0.0001",
    }


def synthetic_payload(extra_years=(), flagged=frozenset(), extra_rows=()):
    rows = []
    for pt in chronic.PTS:
        for sex in chronic.SEXES:
            for year in list(y[0:4] for y in chronic.FISCAL_YEARS) + list(extra_years):
                key = (pt, sex, year)
                flag = "3" if key in flagged else "0"
                rows.append(synthetic_row(pt, sex, year, flag=flag))
    rows.extend(extra_rows)
    return rows


class SelectionTests(unittest.TestCase):
    def test_fiscal_label_en_dash_and_covid_star(self):
        self.assertEqual(chronic.fiscal_label("2000"), "2000\u20132001")
        self.assertEqual(chronic.fiscal_label("2020"), "2020\u20132021*")
        self.assertEqual(chronic.fiscal_label("2021"), "2021\u20132022*")
        self.assertEqual(chronic.fiscal_label("2022"), "2022\u20132023*")
        self.assertEqual(chronic.fiscal_label("2023"), "2023\u20132024")
        self.assertEqual(chronic._recorded_fiscal("2020\u20132021*"), "2020-2021")

    def test_recorded_scope_filtering_drops_other_ages_and_years(self):
        payload = synthetic_payload(extra_years=("2024",))
        payload.append(synthetic_row("CA", "B", "2024", age="20-24"))   # other age breakdown
        payload.append(synthetic_row("CA", "B", "2024", age="80+"))
        total, selected = chronic.select_rows(payload)
        self.assertEqual(total, len(payload))
        # recorded 14x3x24 + extra-year 14x3; other-age rows filtered out
        self.assertEqual(len(selected), len(chronic.PTS) * len(chronic.SEXES) * (len(chronic.FISCAL_YEARS) + 1))

    def test_unknown_geography_sex_condition_measure_fail_closed(self):
        base = synthetic_row("CA", "B", "2000")
        for mutate in (
            {"pt": "ZZ"}, {"sex": "X"}, {"dis_id": "2"}, {"indicator": "5"}, {"age": "1+"},  # age ok
            {"year": "20x0"}, {"flag": "9"},
        ):
            row = {**base, **mutate}
            payload = synthetic_payload(extra_rows=[row])
            if mutate.get("age") == "1+":
                continue
            with self.assertRaises(ValueError, msg=str(mutate)):
                chronic.select_rows(payload)

    def test_flagged_row_must_not_carry_values(self):
        row = synthetic_row("CA", "B", "2000", flag="3", value="4.2")
        with self.assertRaises(ValueError):
            chronic.select_rows(synthetic_payload(extra_rows=[row]))

    def test_duplicate_source_row_fails_closed(self):
        row = synthetic_row("CA", "B", "2000")
        with self.assertRaises(ValueError):
            chronic.select_rows(synthetic_payload(extra_rows=[row]))

    def test_negative_or_nonfinite_numeric_fails_closed(self):
        for bad in ("-1", "NaN", "inf", "x"):
            row = synthetic_row("CA", "B", "2000", value=bad)
            with self.assertRaises(ValueError, msg=bad):
                chronic.select_rows(synthetic_payload(extra_rows=[row]))


class BuildTests(unittest.TestCase):
    def test_recorded_scope_counts_from_source_not_hardcoded(self):
        _, selected = chronic.select_rows(synthetic_payload(extra_years=("2024",)))
        records, expected, in_scope = chronic.build_records(selected)
        per_language = len(chronic.PTS) * len(chronic.SEXES) * len(chronic.FISCAL_YEARS)
        self.assertEqual(expected, per_language)
        self.assertEqual(in_scope, per_language)
        self.assertEqual(len(records), 2 * per_language)
        self.assertEqual(sum(1 for r in records if r["language"] == "en"), per_language)
        self.assertEqual(sum(1 for r in records if r["language"] == "fr"), per_language)
        # recorded year-2024-2025 cells are excluded from recorded scope
        self.assertNotIn("2024\u20132025", {r["fiscalYear"] for r in records})

    def test_missing_recorded_source_cell_fails_closed(self):
        payload = synthetic_payload()
        payload.pop()   # drop one recorded source cell
        _, selected = chronic.select_rows(payload)
        with self.assertRaises(ValueError):
            chronic.build_records(selected)

    def test_flagged_rows_blank_numeric_and_counted(self):
        flagged = {("CA", "B", chronic.FISCAL_YEARS[0][0:4])}
        _, selected = chronic.select_rows(synthetic_payload(flagged=flagged))
        records, _, _ = chronic.build_records(selected)
        hits = [r for r in records if r["geographyId"] == "CA" and r["sex"] == "B" and r["fiscalYear"].startswith(chronic.FISCAL_YEARS[0][0:4])]
        self.assertTrue(hits)
        for r in hits:
            self.assertTrue(r["suppressed"])
            self.assertTrue(all(r[f] is None for f in chronic.NUMERIC_FIELDS))

    def test_recorded_french_labels(self):
        _, selected = chronic.select_rows(synthetic_payload())
        records, _, _ = chronic.build_records(selected)
        fr = {r["geographyId"]: r for r in records if r["language"] == "fr" and r["sex"] == "B"}
        self.assertEqual(fr["PE"]["geography"], "\u00cele-du-Prince-\u00c9douard")
        self.assertEqual(fr["QC"]["geography"], "Qu\u00e9bec")
        self.assertEqual(fr["BC"]["geography"], "Colombie-Britannique")
        self.assertEqual(fr["NT"]["geography"], "Territoires du Nord-Ouest")
        sex = {r["sex"]: r["sexName"] for r in records if r["language"] == "fr"}
        self.assertEqual(sex, {"B": "Hommes et femmes", "F": "Femmes", "M": "Hommes"})
        self.assertEqual(chronic.HEADERS["fr"], ["G\u00e9ographie", "Sexe", "Type de groupe d'\u00e2ge", "Groupe d'\u00e2ge",
                                                 "Ann\u00e9e financi\u00e8re", "pr\u00e9valence (%)", "\u00c9cart type",
                                                 "IC 95% inf\u00e9rieur", "IC 95% sup\u00e9rieur", "pr\u00e9valence CV (%)",
                                                 "Nombre de cas", "Population"])


class CollectTests(unittest.TestCase):
    def _collect(self, payload):
        return chronic.collect(None, lambda url: json.dumps(payload).encode("utf-8"))

    def test_one_bounded_source_url_only(self):
        self.assertEqual(len(chronic.SOURCE_URLS), 1)
        url = chronic.SOURCE_URLS[0]
        self.assertTrue(url.startswith(chronic.API_URL + "?q="))
        self.assertIn("FROM+data", url)
        self.assertIn("dis_id+%3D+1", url)
        self.assertIn("indicator+%3D+2", url)
        self.assertEqual(chronic.byte_limit(url), chronic.MAX_BYTES)
        with self.assertRaises(ValueError):
            chronic.byte_limit(url + "&x=1")
        with self.assertRaises(ValueError):
            chronic.byte_limit("https://example.com/")

    def test_collect_schema_parity_and_counts(self):
        packet = self._collect(synthetic_payload(extra_years=("2024",)))
        self.assertEqual(packet["collection"], "chronic-ccdss")
        self.assertEqual(packet["schemaVersion"], 1)
        self.assertEqual(packet["measure"]["indicator"], "2")
        self.assertEqual(packet["measure"]["recordedMeasureParameter"], "s=5")
        self.assertEqual(packet["condition"]["disId"], "1")
        cov = packet["coverage"]
        self.assertTrue(cov["complete"])
        per_language = len(chronic.PTS) * len(chronic.SEXES) * len(chronic.FISCAL_YEARS)
        self.assertEqual(cov["recordsPerLanguage"], {"en": per_language, "fr": per_language})
        self.assertEqual(cov["recordsPerLanguageExpected"], per_language)
        self.assertNotIn("sources", packet)   # archive_inventory adds it
        # bilingual numeric parity
        keys = {}
        for r in packet["records"]:
            key = (r["geographyId"], r["sex"], r["fiscalYear"])
            numerics = tuple(r[f] for f in chronic.NUMERIC_FIELDS)
            keys.setdefault(key, set()).add(numerics)
        self.assertTrue(all(len(v) == 1 for v in keys.values()))

    def test_collect_requires_single_json_array(self):
        with self.assertRaises(ValueError):
            self._collect({"not": "a list"})
        with self.assertRaises(ValueError):
            chronic.collect(None, lambda url: b"not json")

    def test_rows_to_csv_recorded_schema(self):
        packet = self._collect(synthetic_payload())
        for lang, header0 in (("en", "Geography,Sex,Age group type,Age group,Fiscal year"),
                              ("fr", "G\u00e9ographie,Sexe,Type de groupe d'\u00e2ge,Groupe d'\u00e2ge,Ann\u00e9e financi\u00e8re")):
            csv = chronic.rows_to_csv(packet["records"], lang).decode("utf-8")
            lines = csv.split("\n")
            self.assertEqual(lines[0], ",".join(chronic.HEADERS[lang]))
            self.assertTrue(lines[0].startswith(header0))
            self.assertEqual(len(lines) - 1, len(chronic.PTS) * len(chronic.SEXES) * len(chronic.FISCAL_YEARS))
            self.assertEqual(len(lines[1].split(",")), len(chronic.HEADERS[lang]))


class ReplayTests(unittest.TestCase):
    def test_archive_and_replay_roundtrip(self):
        payload = synthetic_payload()
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "latest.json"
            packet = archive_inventory(output, None, chronic.collect,
                                       lambda url: json.dumps(payload).encode("utf-8"), retain_complete=True)
            self.assertEqual(packet["collection"], "chronic-ccdss")
            self.assertEqual(len(packet["sources"]), 1)
            self.assertEqual(packet["sources"][0]["url"], chronic.SOURCE_URLS[0])
            receipt = replay_inventory(output, "chronic-ccdss", chronic.collect, chronic.byte_limit)
            self.assertEqual(receipt["collection"], "chronic-ccdss")
            self.assertEqual(receipt["sourcesVerified"], 1)
            self.assertTrue(receipt["manifestSha256"])

    def test_replay_offline_uses_archived_bytes_only(self):
        payload = synthetic_payload()
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "latest.json"
            archive_inventory(output, None, chronic.collect, lambda url: json.dumps(payload).encode("utf-8"))
            # no network: replay reconstructs purely from retained source objects
            receipt = replay_inventory(output, "chronic-ccdss", chronic.collect, chronic.byte_limit)
            self.assertEqual(receipt["sourcesVerified"], 1)


class FetchTests(unittest.TestCase):
    def test_redirect_refused(self):
        handler = chronic.ExactUrl()
        request = type("R", (), {"full_url": chronic.SOURCE_URLS[0]})()
        with self.assertRaises(ValueError):
            handler.redirect_request(request, None, 301, "Moved", {}, "https://example.com/")

    def test_http_retry_wraps_transport_failure_with_url(self):
        import urllib.error
        calls = {"n": 0}

        def boom():
            calls["n"] += 1
            raise urllib.error.URLError("reset")

        original_sleep = chronic.retry_http.__defaults__  # noqa: F841
        import lib.http_retry as hr
        saved = hr.time.sleep
        hr.time.sleep = lambda *_: None
        try:
            with self.assertRaises(ValueError) as ctx:
                chronic.retry_http(chronic.SOURCE_URLS[0], boom)
            self.assertIn(chronic.SOURCE_URLS[0], str(ctx.exception))
            self.assertEqual(calls["n"], 3)
        finally:
            hr.time.sleep = saved


if __name__ == "__main__":
    unittest.main()
