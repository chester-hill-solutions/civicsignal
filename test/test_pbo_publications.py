"""Verify the PBO publication intake contract and archived replay."""

from functools import partial
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "pbo-publications.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("pbo_publications", SCRIPT)
pbo = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(pbo)

EN_PDF = pbo.DISTRIBUTION + "a" * 64
FR_PDF = pbo.DISTRIBUTION + "b" * 64
PDF = b"%PDF-1.7\nqualified fixture\n%%EOF\n"


def page(rows, number, count=2):
    return json.dumps({"data": rows, "meta": {
        "current_page": number, "last_page": 2, "per_page": 1, "total": count, "from": number, "to": number,
    }}).encode()


def publication(publication_id, label, kind, *, artifact=None):
    slug = publication_id + "--" + label
    return {
        "id": publication_id, "internal_id": publication_id, "type": kind, "slug": slug,
        "title_en": label, "title_fr": f"Version française de {label}",
        "release_date": "2026-10-02T10:00:00.000000Z", "last_revised_date": None,
        "is_published": "2026-10-01T16:48:20.000000Z",
        "permalinks": {language: {"website": f"{pbo.SITE}/{language}/publications/{slug}"} for language in pbo.LANGUAGES},
        "bills": [{"parliament": 45, "session": 1, "bill_num": "C-15", "legisid": "45_1_C-15"}],
        "artifacts": {"main": artifact or {}},
    }


def fixture():
    docs = {}
    for lang, url in pbo.INDEXES.items():
        docs[url] = (f'<html lang="{lang}" data-apiroot="{pbo.API}">'
                     f'<cms-publications rest-api-prefix="{pbo.API}"></cms-publications></html>').encode()
    costing = publication("ES-2627-001-S", "Budget-costing", "ES",
                          artifact={"en": {"public": EN_PDF}, "fr": {"public": FR_PDF}})
    report = publication("ADM-2627-002", "Administrative-report", "ADM", artifact={
        "fr": {"public": "https://example.invalid/unverified.pdf"},
    })
    report["title_fr"] = None
    docs[pbo.catalogue_url(2026, 1)] = page([costing], 1)
    docs[pbo.catalogue_url(2026, 2)] = page([report], 2)
    docs[EN_PDF] = PDF
    return docs


class PboPublicationsTest(unittest.TestCase):
    def test_archives_inventory_reconciles_bilingual_metadata_and_tracks_publisher_gaps(self):
        docs = fixture()

        def fetch(url):
            if url == FR_PDF:
                raise pbo.ArtifactGap("publisher-http", 404)
            return docs[url]

        with TemporaryDirectory() as directory:
            output = Path(directory) / "pbo-publications.json"
            collect = partial(pbo.collect, scope="2026-27")
            result = pbo.archive_inventory(output, None, collect, fetch)
            summary = pbo.verify_archive(output)
            self.assertEqual(summary["sources"], 5)
            self.assertEqual(summary["records"], 2)
            self.assertEqual(summary["bilingualRecords"], 1)
            self.assertEqual(summary["series"], {"administrative-report": 1, "cost-estimate": 1})
            self.assertEqual(summary["documents"], {"archived": 1, "not-listed": 1, "unavailable": 1, "unverified-url": 1})
            rows = {row["key"]: row for row in result["records"]}
            costing = rows["ES-2627-001-S"]
            self.assertEqual(costing["bills"], [{"session": "45-1", "billNumber": "C-15"}])
            self.assertEqual(costing["editions"]["en"]["document"], {
                "status": "archived", "url": EN_PDF, "sha256": sha256(PDF).hexdigest(), "bytes": len(PDF),
            })
            self.assertEqual(costing["editions"]["fr"]["document"], {
                "status": "unavailable", "url": FR_PDF, "reason": "publisher-http", "httpStatus": 404,
            })
            self.assertEqual(rows["ADM-2627-002"]["editions"]["fr"]["status"], "edition-gap")
            good = output.read_bytes()
            docs[pbo.catalogue_url(2026, 1)] = b"{}"
            with self.assertRaises(KeyError):
                pbo.archive_inventory(output, None, collect, fetch)
            self.assertEqual(output.read_bytes(), good)
            digest = sha256(PDF).hexdigest()
            (output.parent / "sources" / "objects" / digest[:2] / digest).write_bytes(b"x" * len(PDF))
            with self.assertRaisesRegex(ValueError, "archived hash"):
                pbo.verify_archive(output)

    def test_rejects_changed_pagination_and_conflicting_identity(self):
        docs = fixture()
        second_url = pbo.catalogue_url(2026, 2)
        broken = json.loads(docs[second_url])
        broken["meta"]["total"] = 3
        docs[second_url] = json.dumps(broken).encode()
        with self.assertRaisesRegex(ValueError, "pagination"):
            pbo.collect(None, docs.__getitem__, scope="2026-27")
        docs = fixture()
        row = publication("RP-2627-002-S", "Report", "RP")
        row["permalinks"]["fr"]["website"] = f"{pbo.SITE}/en/publications/{row['slug']}"
        docs[second_url] = page([row], 2)
        with self.assertRaisesRegex(ValueError, "permalink disagrees"):
            pbo.collect(None, docs.__getitem__, scope="2026-27")

    def test_rejects_mismatched_index_and_fiscal_label(self):
        docs = fixture()
        wrong = pbo.INDEXES["fr"]
        docs[wrong] = docs[wrong].replace(b'lang="fr"', b'lang="en"')
        with self.assertRaisesRegex(ValueError, "official fr PBO index"):
            pbo.collect(None, docs.__getitem__, scope="2026-27")
        with self.assertRaisesRegex(ValueError, "April–March"):
            pbo.collect(None, docs.__getitem__, scope="2026-28")


if __name__ == "__main__":
    unittest.main()
