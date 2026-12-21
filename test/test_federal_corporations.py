"""Tests the federal corporation bulk pairing, monthly edition and archive replay."""
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "federal-corporations.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("federal_corporations", SCRIPT)
fc = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(fc)

FILLER = ("Registered office", "City", "Province", "Country", "Postal code", "Activity code",
          "Registration date", "Amendment date", "Annual return year", "Annual return month", "Statement year")


def catalogue(extra=None):
    resources = []
    for scope, pair in fc.RESOURCES.items():
        for lang, (resource_id, name) in pair.items():
            resources.append({"id": resource_id, "format": "CSV", "language": [lang],
                              "url": fc.CDN + name, "last_modified": "2026-11-28T00:00:00.000Z"})
    resources.extend(extra or [])
    return {"success": True, "result": {
        "id": fc.PACKAGE_ID, "organization": {"name": "ic"}, "license_id": "ca-ogl-lgo",
        "frequency": "P1D", "metadata_modified": "2026-11-28T05:00:00.000000",
        "resources": resources}}


def edition_slug(lang, year=2026, month=9):
    return f"{fc.month_identity(fc.MONTH_NAMES[lang][month - 1])}-{year}"


def listing(lang, editions=((2026, 9),)):
    base = fc.MONTHLY[lang]
    names = fc.MONTH_NAMES[lang]
    links = "".join(f'<a href="{base}/{edition_slug(lang, year, month)}">{names[month - 1]} {year}</a>'
                    for year, month in editions)
    return f'<!DOCTYPE html><html lang="{lang}"><body><main>{links}</main></body></html>'


def month_page(lang):
    base = fc.MONTHLY[lang]
    links = "".join(f'<a href="{base}/{row[lang]}">{kind}</a>' for kind, row in fc.TRANSACTIONS.items())
    return f'<html lang="{lang}"><body><main>{links}<a href="{base}/other-category">Other</a></main></body></html>'


def transaction_page(lang, kind):
    other = "fr" if lang == "en" else "en"
    peer = fc.MONTHLY[other] + "/" + fc.TRANSACTIONS[kind][other]
    link = f'<link rel="alternate" hreflang="{other}" href="{peer}">'
    if kind == "certificateNotice":
        notice = ("Corporate number 7654321-0 was corrected on the original certificate dated 2020-01-31."
                  if lang == "en" else
                  "Numéro de société 7654321-0 corrigé sur le certificat original daté 2020-01-31.")
        main = f"<p>{notice}</p>"
    elif kind == "dissolution":
        main = ("<table><tr><th>Corporation number</th><th>Legal name</th><th>Date</th></tr>"
                "<tr><td>1234567-8</td><td>Example Holdings Ltd.</td><td>2026-09-04</td></tr></table>")
    else:
        main = ("<table><tr><th>Corporation number</th><th>Old name</th><th>New name</th><th>Date</th></tr>"
                "<tr><td>2222222-2</td><td>Example Holdings Inc.</td><td>Example Holdings Group Ltd.</td>"
                "<td>2026-09-11</td></tr></table>")
    return f'<html lang="{lang}"><head>{link}</head><body><main>{main}</main></body></html>'


def csv_body(lang, rows):
    header = list(fc.IDENTITY_FIELDS[lang]) + list(FILLER)
    body = [",".join(header)]
    for printed, status, name in rows:
        translated = fc.STATUS_PAIRS.get(status, status) if lang == "fr" else status
        valued = [printed, "123456789RC0001", name, "", "Canada Business Corporations Act",
                  translated, "Detail", *([""] * len(FILLER))]
        body.append(",".join(valued))
    return ("\n".join(body) + "\n").encode()


# Bilingual rows. The publisher prints the same identity and status pair in both editions.
REGISTRY = {
    "activeCbca": [("1234567-8", "Active", "Example Holdings Ltd."),
                   ("7654321-0", "Active", "Example Notice Ltd.")],
    "activeOther": [("2222222-2", "Active", "Example Holdings Group Ltd.")],
    "inactiveCbca": [("3333333-3", "Inactive", "Example Dormant Inc.")],
    "inactiveOther": [("4444444-4", "Dissolved", "Example Dissolved Inc.")],
}


def fixtures():
    pages = {fc.CATALOGUE: json.dumps(catalogue()).encode()}
    for lang in ("en", "fr"):
        pages[fc.MONTHLY[lang]] = listing(lang).encode()
        pages[fc.MONTHLY[lang] + "/" + edition_slug(lang)] = month_page(lang).encode()
        for kind in fc.TRANSACTIONS:
            pages[fc.MONTHLY[lang] + "/" + fc.TRANSACTIONS[kind][lang]] = transaction_page(lang, kind).encode()
    for scope, pair in fc.RESOURCES.items():
        for lang, (_, name) in pair.items():
            pages[fc.CDN + name] = csv_body(lang, REGISTRY[scope])
    return pages


class FederalCorporationsTest(unittest.TestCase):
    def test_archive_pairs_bilingual_registry_and_replays(self):
        pages = fixtures()
        with tempfile.TemporaryDirectory() as tmp, patch.object(fc, "VERIFIED_PAIRED_FLOOR", 5):
            output = Path(tmp) / "latest.json"
            packet = fc.archive_inventory(output, None, fc.collect, pages.__getitem__)
            coverage = packet["coverage"]
            self.assertTrue(coverage["complete"])
            self.assertEqual(coverage["pairedCorporations"], 5)
            self.assertEqual(coverage["pairedFloor"], 5)
            self.assertEqual(packet["monthly"]["edition"], "2026-09")
            self.assertEqual(packet["monthly"]["languages"]["en"]["editionUrl"],
                             fc.MONTHLY["en"] + "/" + edition_slug("en"))
            self.assertEqual({scope: facts["pairedRows"] for scope, facts in coverage["bulkScopes"].items()},
                             {"activeCbca": 2, "activeOther": 1, "inactiveCbca": 1, "inactiveOther": 1})
            self.assertEqual(coverage["eventsPerLanguage"],
                             {"dissolution": 1, "nameChange": 1, "certificateNotice": 1})
            self.assertEqual(packet["monthly"]["snapshotComparisons"]["nameChange"],
                             {"snapshotAgrees": 1, "absentFromSnapshot": 0, "snapshotDiffers": 0})
            self.assertEqual(packet["monthly"]["snapshotComparisons"]["certificateNotice"],
                             {"presentInSnapshot": 1, "absentFromSnapshot": 0, "snapshotDiffers": 0})
            self.assertEqual(len(packet["sources"]), 19)

            receipt = fc.replay_inventory(output, fc.COLLECTION, fc.collect, fc.byte_limit)
            self.assertEqual(receipt["collection"], "federal-corporations")
            self.assertEqual(receipt["sourcesVerified"], 19)
            self.assertEqual(receipt["coverage"]["pairedCorporations"], 5)

    def test_verified_floor_fails_closed(self):
        pages = fixtures()
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(ValueError, "below its verified floor"):
                fc.archive_inventory(Path(tmp) / "latest.json", None, fc.collect, pages.__getitem__)
            self.assertFalse((Path(tmp) / "latest.json").exists())

    def test_tampered_source_fails_replay(self):
        pages = fixtures()
        with tempfile.TemporaryDirectory() as tmp, patch.object(fc, "VERIFIED_PAIRED_FLOOR", 5):
            output = Path(tmp) / "latest.json"
            packet = fc.archive_inventory(output, None, fc.collect, pages.__getitem__)
            first = packet["sources"][0]
            object_path = Path(tmp) / "sources" / "objects" / first["sha256"][:2] / first["sha256"]
            object_path.write_bytes(pages[fc.CATALOGUE] + b" ")
            with self.assertRaisesRegex(ValueError, "archived source object"):
                fc.replay_inventory(output, fc.COLLECTION, fc.collect, fc.byte_limit)

    def test_month_selector_takes_the_newest_listed_edition(self):
        page = fc.tree(listing("en", editions=((2026, 9), (2026, 10))))
        self.assertEqual(fc.current_edition(page, "en"),
                         {"url": fc.MONTHLY["en"] + "/" + edition_slug("en", 2026, 10),
                          "label": "October 2026", "edition": "2026-10"})
        self.assertEqual(fc.current_edition(fc.tree(listing("fr")), "fr")["edition"], "2026-09")

    def test_month_selector_requires_the_publisher_label(self):
        page = fc.tree(f'<html lang="en"><main><a href="{fc.MONTHLY["en"]}/september-2026">August 2026</a></main></html>')
        with self.assertRaisesRegex(ValueError, "no longer names its edition"):
            fc.current_edition(page, "en")
        with self.assertRaisesRegex(ValueError, "lists no monthly transaction edition"):
            fc.current_edition(fc.tree('<html lang="en"><main></main></html>'), "en")

    def test_byte_limit_allows_only_registered_publishers(self):
        self.assertEqual(fc.byte_limit(fc.CDN + "corporations-active-cbca-en.csv"), 220_000_000)
        self.assertEqual(fc.byte_limit(fc.CATALOGUE), 6_000_000)
        self.assertEqual(fc.byte_limit(fc.MONTHLY["en"]), 6_000_000)
        self.assertEqual(fc.byte_limit(fc.MONTHLY["fr"] + "/octobre-2026"), 6_000_000)
        self.assertEqual(fc.byte_limit(fc.MONTHLY["en"] + "/" + fc.TRANSACTIONS["nameChange"]["en"]), 6_000_000)
        for rejected in (fc.CDN + "corporations-unknown.csv", "https://example.com/corporations.csv",
                         fc.MONTHLY["en"] + "/2026-09", fc.MONTHLY["en"] + "/not-a-month-2026"):
            with self.assertRaisesRegex(ValueError, "Unexpected corporation publisher source"):
                fc.byte_limit(rejected)

    def test_package_selects_the_eight_registered_csvs(self):
        extra = [{"id": "9f1e7c2a-1111-4222-8333-444455556666", "format": "XML", "language": ["en"],
                  "url": "https://open.canada.ca/data/dataset/example.xml"}]
        sources, modified = fc.package(lambda url: json.dumps(catalogue(extra)).encode())
        self.assertEqual(modified, "2026-11-28T05:00:00.000000")
        self.assertEqual(set(sources), set(fc.RESOURCES))
        tampered = catalogue()
        tampered["result"]["resources"][0]["url"] = fc.CDN + "corporations-elsewhere.csv"
        with self.assertRaisesRegex(ValueError, "Registered corporation CSV reference differs"):
            fc.package(lambda url: json.dumps(tampered).encode())

    def test_register_rejects_bilingual_status_conflict(self):
        pair = {"en": {"url": "en"}, "fr": {"url": "fr"}}
        pages = {"en": csv_body("en", [("1234567-8", "Active", "Example Ltd.")]),
                 "fr": csv_body("fr", [("1234567-8", "Inactif", "Example Ltd.")])}
        with self.assertRaisesRegex(ValueError, "bilingual status conflict"):
            fc.register(pages.__getitem__, pair, set(), {}, "activeCbca")

    def test_register_rejects_a_number_in_two_scopes(self):
        pair = {"en": {"url": "en"}, "fr": {"url": "fr"}}
        pages = {"en": csv_body("en", [("1234567-8", "Active", "Example Ltd.")]),
                 "fr": csv_body("fr", [("1234567-8", "Actif", "Example Ltd.")])}
        seen = {fc.number("1234567-8")}
        with self.assertRaisesRegex(ValueError, "Registry number or bilingual status conflict"):
            fc.register(pages.__getitem__, pair, seen, {}, "activeCbca")

    def test_register_tolerates_an_exact_duplicate_row(self):
        pair = {"en": {"url": "en"}, "fr": {"url": "fr"}}
        row = ("1234567-8", "Inactive", "Example Ltd.")
        pages = {"en": csv_body("en", [row, row]), "fr": csv_body("fr", [row, row])}
        facts = fc.register(pages.__getitem__, pair, set(), {}, "inactiveCbca")
        self.assertEqual(facts["pairedRows"], 1)
        self.assertEqual(facts["publisherDuplicateRows"], 1)

    def test_register_rejects_a_differing_duplicate_row(self):
        pair = {"en": {"url": "en"}, "fr": {"url": "fr"}}
        pages = {"en": csv_body("en", [("1234567-8", "Inactive", "First Ltd."),
                                       ("1234567-8", "Inactive", "Second Ltd.")]),
                 "fr": csv_body("fr", [("1234567-8", "Inactif", "First Ltd."),
                                       ("1234567-8", "Inactif", "Second Ltd.")])}
        with self.assertRaisesRegex(ValueError, "Registry number or bilingual status conflict"):
            fc.register(pages.__getitem__, pair, set(), {}, "inactiveCbca")

    def test_register_records_a_blank_publisher_status(self):
        pair = {"en": {"url": "en"}, "fr": {"url": "fr"}}
        pages = {"en": csv_body("en", [("1234567-8", "", "Example Ltd.")]),
                 "fr": csv_body("fr", [("1234567-8", "", "Example Ltd.")])}
        facts = fc.register(pages.__getitem__, pair, set(), {}, "inactiveCbca")
        self.assertEqual(facts["publisherFieldGaps"],
                         [{"corporationNumber": "1234567-8", "field": "status", "languages": ["en", "fr"]}])
        self.assertEqual(facts["statuses"]["en"], {"": 1})

    def test_number_normalises_printed_identity(self):
        self.assertEqual(fc.number("0012345-6"), "123456")
        self.assertEqual(fc.number("1234567-8"), "12345678")
        self.assertEqual(fc.number("15083222"), "15083222")
        for printed in ("12-3", "123456789-0", "0000000-0", ""):
            with self.assertRaisesRegex(ValueError, "Invalid official corporation number"):
                fc.number(printed)


if __name__ == "__main__":
    unittest.main()
