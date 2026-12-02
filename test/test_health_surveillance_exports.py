"""The weekly exports are a publisher transform over public CSVs, not a browser download."""

import csv
from decimal import Decimal
from io import BytesIO, StringIO
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from zipfile import ZipFile

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "health-surveillance-exports.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("health_surveillance_exports", SCRIPT)
exports = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(exports)

LAB = (
    "region,province,week,weekorder,year,date,virus,tests,detections,percentpositive\n"
    "Prairies,Alberta,35,1,2026,2026-09-05,SARS-CoV-2,40,2,5.0\n"
    "Canada,Canada,35,1,2026,2026-09-05,SARS-CoV-2,100,5,5.0\n"
    "Canada,Canada,36,2,2026,2026-09-12,RSV,0,0,0.0\n"
).encode()
OUTBREAKS = (
    "Virus,Setting,YearWeek,Week,Week_Ending_Date,Count\n"
    "COVID-19,Acute care,202635,35,2026-09-05,9\n"
    "COVID-19,Long-term care,202635,35,2026-09-05,3\n"
    "Influenza,Acute care,202635,35,2026-09-05,0\n"
).encode()
HOSPITALIZATIONS = (
    "YearWeek,Week,Week_Ending_Date,Virus,Age_group,Count,Rate\n"
    "202635,35,2026-09-05,COVID-19,All,4,0.1\n"
    "202635,35,2026-09-05,COVID-19,0 to 4,2,0.2\n"
).encode()
RAW = {"laboratory": LAB, "outbreaks": OUTBREAKS, "hospitalizations": HOSPITALIZATIONS}
EN_LAB = (
    b"\xef\xbb\xbfJurisdiction,Surveillance year,Surveillance week,Week ending date,Year_Week,Virus,Tests,Detections,Percent of tests positive\n"
    b'"Canada","2026","35","2026-09-05","202635","SARS-CoV-2",100,5,5\n'
    b'"Canada","2026","36","2026-09-12","202636","RSV","0.0","0.0","0.0"'
)
FR_LAB_HEADER = "Jurisdiction,Surveillance an,Semaine de surveillance,Week ending date,Année_Semaine,Virus,Tests,Détections,Pourcentage de tests positifs"
FR_CLINICAL = b"\xef\xbb\xbf" + (
    "Jurisdiction,Surveillance an,Semaine de surveillance,Week ending date,Année_Semaine,Virus,Mesure,Compte\n"
    '"Canada","2026","35","2026-09-05","202635","COVID-19","Les éclosions",12\n'
    '"Canada","2026","35","2026-09-05","202635","Grippe","Les éclosions","0.0"\n'
    '"Canada","2026","35","2026-09-05","202635","COVID-19","Les hospitalisations",4'
).encode()


def workbook_bytes():
    buffer = BytesIO()
    with ZipFile(buffer, "w") as book:
        book.writestr("xl/workbook.xml", "<workbook/>")
    return buffer.getvalue()


def weekly_page(lang):
    return (f'<html lang="{lang}"><a id="labDataDownload"></a>'
            '<a id="clinicalDataDownload"></a></html>').encode()


class PublisherExportTests(unittest.TestCase):
    def test_reproduces_the_laboratory_export_bytes(self):
        self.assertEqual(exports.publisher_export(RAW, "en", "lab"), EN_LAB)

    def test_reproduces_the_french_clinical_export_bytes(self):
        self.assertEqual(exports.publisher_export(RAW, "fr", "clinical"), FR_CLINICAL)

    def test_prints_the_publisher_language_headers(self):
        self.assertEqual(",".join(exports.export_header("fr", "lab")), FR_LAB_HEADER)

    def test_rejects_a_changed_publisher_transform(self):
        script = "\n".join(exports.TRANSFORM).replace('+d.Count == 0 ? "0.0" : +d.Count,', "").encode()
        with self.assertRaisesRegex(ValueError, "re-verify the downloadableData port"):
            exports.check_transform(script)

    def test_accepts_the_pinned_transform(self):
        exports.check_transform("\n".join(exports.TRANSFORM).encode())


class WeeklySelectionTests(unittest.TestCase):
    def test_keeps_only_national_laboratory_and_all_age_rows(self):
        records = exports.raw_weekly(RAW)
        self.assertEqual(set(records["lab"]), {("2026-09-05", "SARS-CoV-2"), ("2026-09-12", "RSV")})
        self.assertEqual(records["lab"][("2026-09-05", "SARS-CoV-2")], (Decimal(100), Decimal(5), Decimal("5.0")))
        self.assertEqual(set(records["clinical"]), {
            ("2026-09-05", "COVID-19", "Outbreaks"), ("2026-09-05", "Influenza", "Outbreaks"),
            ("2026-09-05", "COVID-19", "Hospitalizations")})

    def test_rolls_outbreaks_across_settings(self):
        self.assertEqual(exports.raw_weekly(RAW)["clinical"][("2026-09-05", "COVID-19", "Outbreaks")], (Decimal(12),))

    def test_rejects_a_repeated_publisher_setting(self):
        raw = dict(RAW, outbreaks=OUTBREAKS + b"COVID-19,Acute care,202635,35,2026-09-05,9\n")
        with self.assertRaisesRegex(ValueError, "Repeated clinical setting"):
            exports.raw_weekly(raw)

    def test_rejects_an_export_that_disagrees_with_the_aggregates(self):
        changed = EN_LAB.replace(b",100,5,5", b",100,6,5")
        with self.assertRaisesRegex(ValueError, "disagrees with its national aggregate inputs"):
            exports.checked_export(changed, exports.raw_weekly(RAW)["lab"], "lab", "en")

    def test_reconciles_both_language_exports_with_one_aggregate(self):
        expected = exports.raw_weekly(RAW)
        for lang in ("en", "fr"):
            for kind in ("lab", "clinical"):
                with self.subTest(lang=lang, kind=kind):
                    report = exports.checked_export(exports.publisher_export(RAW, lang, kind), expected[kind], kind, lang)
                    self.assertEqual(report["firstWeekEnding"], "2026-09-05")
                    self.assertEqual(report["lastWeekEnding"], "2026-09-12" if kind == "lab" else "2026-09-05")


class ArchiveContractTests(unittest.TestCase):
    def sources(self):
        responses = {}
        for lang, host in exports.HOSTS.items():
            responses.update({host + path: body for path, body in (
                (exports.INPUTS["releaseDate"], b"2026-11-27 11:27:35"),
                (exports.INPUTS["laboratory"], LAB),
                (exports.INPUTS["outbreaks"], OUTBREAKS),
                (exports.INPUTS["hospitalizations"], HOSPITALIZATIONS),
                (exports.INPUTS["dictionary"], workbook_bytes()),
                (exports.INPUTS["browserScript"], "\n".join(exports.TRANSFORM).encode()),
                (exports.INPUTS["exploreScript"], b"// explore"),
            )})
            responses[exports.WEEKLY[lang]] = weekly_page(lang)
        return responses

    def test_collects_and_replays_the_same_manifest(self):
        responses = self.sources()
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            packet = exports.archive_inventory(output, None, exports.collect, responses.__getitem__, retain_complete=True)
            self.assertEqual(packet["coverage"]["weeklyLaboratoryRowsPerLanguage"], 2)
            self.assertEqual(packet["coverage"]["weeklyClinicalRowsPerLanguage"], 3)
            self.assertEqual(len(packet["sources"]), 16)
            receipt = exports.replay_inventory(output, exports.COLLECTION, exports.collect, exports.byte_limit)
            self.assertEqual(receipt["collection"], exports.COLLECTION)
            self.assertEqual(receipt["sourcesVerified"], 16)
            self.assertEqual(receipt["coverage"], packet["coverage"])

    def test_bounded_source_list_rejects_an_unlisted_url(self):
        with self.assertRaisesRegex(ValueError, "Unexpected health surveillance source"):
            exports.byte_limit("https://health-infobase.canada.ca/ccdss/data-tool/?G=00&M=5&V=1")
