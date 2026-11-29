import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("consultation_outcomes", ROOT / "scripts/consultation-outcomes.py")
outcomes = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(outcomes)


class OutcomeIntakeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "archive"
        self.root.mkdir()
        self.catalogue = self.root / "catalogue.sqlite"
        self.store = self.root / "data/corpus/consultations/outcome-index.sqlite"
        self.objects = self.root / "data/corpus/consultations/outcome-objects"
        self.catalogue.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.catalogue)
        db.executescript("""CREATE TABLE consultations_catalogues(source,observed_at,revision);
        CREATE TABLE consultations_records(id,state_at_observation,observed_at,removed_at,facts_json);
        INSERT INTO consultations_catalogues VALUES('canada','2026-11-25T12:00:00Z','rev-a');""")
        self.urls = {
            "en": "https://www.canada.ca/en/department/reports/what-we-heard.html",
            "fr": "https://www.canada.ca/fr/ministere/rapports/ce-que-nous-avons-entendu.html",
        }
        self._record(db, "dept_C-1", {
            "en": {"published": self.urls["en"], "url": self.urls["en"], "kind": "official"},
            "fr": {"published": self.urls["fr"], "url": self.urls["fr"], "kind": "official"},
        })
        self._record(db, "dept_C-2", {
            "en": {"published": "https://www.canada.ca/en/services/reports.html",
                   "url": "https://www.canada.ca/en/services/reports.html", "kind": "official"},
            "fr": None,
        })
        db.commit()
        db.close()

    def _record(self, db, cid, reports):
        editions = {}
        for language in ("en", "fr"):
            report = reports[language]
            editions[language] = {"reportUrl": report}
        facts = {"editions": editions}
        db.execute("INSERT INTO consultations_records VALUES(?,?,?,?,?)",
                   (cid, "closed", "2026-11-25T12:00:00Z", None, json.dumps(facts)))

    def test_archives_explicit_bilingual_reports_and_keeps_non_outcomes_as_gaps(self):
        bodies = {
            "en": b"<html lang='en'><head><title>What We Heard</title></head><body><h1>What We Heard</h1><p>Responses received.</p></body></html>",
            "fr": "<html lang='fr'><head><title>Rapport Ce que nous avons entendu</title></head><body><h1>Rapport Ce que nous avons entendu</h1><p>Réponses reçues.</p></body></html>".encode(),
        }
        calls = []

        def fetcher(url):
            calls.append(url)
            if "services/reports.html" in url:
                return b"<html lang='en'><h1>Reports and services</h1></html>", "text/html", url, 200
            language = "fr" if "/fr/" in url else "en"
            return bodies[language], "text/html", url, 200

        result = outcomes.refresh(self.catalogue, self.store, self.objects, fetcher=fetcher,
                                  archive_root=self.root, observed_at="2026-11-25T12:00:00Z")
        self.assertEqual(result["catalogueRevision"], "rev-a")
        self.assertEqual(result["verifiedOriginals"], 2)
        self.assertEqual(len(calls), 3)
        self.assertEqual({gap["consultationId"] + "/" + gap["language"] for gap in result["gaps"]},
                         {"dept_C-2/en", "dept_C-2/fr"})
        self.assertEqual({gap["status"] for gap in result["gaps"]}, {"fetch-error", "missing-report-url"})
        db = sqlite3.connect(self.store)
        rows = db.execute("SELECT consultation_id,language,status,source_url,body_sha256,object_path FROM outcomes ORDER BY 1,2").fetchall()
        db.close()
        verified = [row for row in rows if row[2] == "verified"]
        self.assertEqual({(row[0], row[1]) for row in verified}, {("dept_C-1", "en"), ("dept_C-1", "fr")})
        self.assertEqual({row[3] for row in verified}, set(self.urls.values()))
        for cid, language, _, _, digest, object_path in verified:
            self.assertRegex(digest, r"^[a-f0-9]{64}$")
            self.assertTrue((self.root / object_path).is_file(), (cid, language))

    def test_replay_reuses_verified_local_objects_without_refetching(self):
        body = b"<html><head><title>What We Heard</title></head><body><h1>What We Heard</h1></body></html>"
        fetches = []

        def fetcher(url):
            fetches.append(url)
            if "services/reports.html" in url:
                return b"<html lang='en'><h1>Reports and services</h1></html>", "text/html", url, 200
            language = "fr" if "/fr/" in url else "en"
            if language == "fr":
                return b"<html lang='fr'><h1>Rapport Ce que nous avons entendu</h1></html>", "text/html", url, 200
            return b"<html lang='en'>" + body[6:], "text/html", url, 200

        outcomes.refresh(self.catalogue, self.store, self.objects, fetcher=fetcher,
                         archive_root=self.root, observed_at="2026-11-25T12:00:00Z")
        self.assertEqual(len(fetches), 3)
        gap_fetches = []

        def gap_only(url):
            gap_fetches.append(url)
            return b"<html><h1>Reports and services</h1></html>", "text/html", url, 200

        replay = outcomes.refresh(self.catalogue, self.store, self.objects, fetcher=gap_only,
                                  archive_root=self.root, observed_at="2026-11-25T12:00:00Z")
        self.assertEqual(replay["counts"]["verified-reused"], 2)
        self.assertEqual(gap_fetches, ["https://www.canada.ca/en/services/reports.html"])

    def test_identifies_publisher_title_variants_and_rejects_report_navigation(self):
        for language, title in (
            ("en", "What We Heard: Public consultation"),
            ("en", "Public consultation – What We Heard Report"),
            ("fr", "Ce que nous avons entendu : Consultation publique"),
            ("fr", "Rapport « Ce que nous avons entendu » — Consultation publique"),
            ("fr", "Rapport sur ce que nous avons entendu : Consultation publique"),
        ):
            with self.subTest(title=title):
                body = f'<html lang="{language}"><h1>{title}</h1></html>'.encode()
                outcomes.validate_report(body, "text/html", language)
        with self.assertRaisesRegex(ValueError, "lacks the publisher"):
            outcomes.validate_report(b'<html lang="en"><h1>Where to find What We Heard reports</h1></html>',
                                     "text/html", "en")

    def test_scoped_replay_returns_only_the_selected_ids_from_a_shared_store(self):
        body = b"<html lang='en'><title>What We Heard</title><h1>What We Heard</h1></html>"

        def fetcher(url):
            if "/fr/" in url:
                return b"<html lang='fr'><title>Rapport Ce que nous avons entendu</title><h1>Rapport Ce que nous avons entendu</h1></html>", "text/html", url, 200
            if "services/reports.html" in url:
                return b"<html lang='en'><title>Reports and services</title><h1>Reports and services</h1></html>", "text/html", url, 200
            return body, "text/html", url, 200

        first = outcomes.refresh(self.catalogue, self.store, self.objects, fetcher=fetcher,
                                 archive_root=self.root, observed_at="2026-11-25T12:00:00Z",
                                 consultation_ids={"dept_C-1"})
        self.assertEqual(first["editions"], 2)
        second = outcomes.refresh(self.catalogue, self.store, self.objects, fetcher=fetcher,
                                  archive_root=self.root, observed_at="2026-11-25T12:00:00Z",
                                  consultation_ids={"dept_C-2"})
        self.assertEqual(second["editions"], 2)
        self.assertEqual(second["selectedConsultationIds"], ["dept_C-2"])
        self.assertEqual({gap["consultationId"] for gap in second["gaps"]}, {"dept_C-2"})

    def test_replaces_a_corrupt_existing_object_after_a_verified_refetch(self):
        body = b"<html lang='en'><title>What We Heard</title><h1>What We Heard</h1></html>"

        def fetcher(url):
            if "/fr/" in url:
                return b"<html lang='fr'><title>Rapport Ce que nous avons entendu</title><h1>Rapport Ce que nous avons entendu</h1></html>", "text/html", url, 200
            return body, "text/html", url, 200

        outcomes.refresh(self.catalogue, self.store, self.objects, fetcher=fetcher,
                         archive_root=self.root, observed_at="2026-11-25T12:00:00Z",
                         consultation_ids={"dept_C-1"})
        db = sqlite3.connect(self.store)
        object_path = db.execute("SELECT object_path FROM outcomes WHERE consultation_id='dept_C-1' AND language='en'").fetchone()[0]
        db.close()
        (self.root / object_path).write_bytes(b"damaged gzip")
        result = outcomes.refresh(self.catalogue, self.store, self.objects, fetcher=fetcher,
                                  archive_root=self.root, observed_at="2026-11-25T12:00:00Z",
                                  consultation_ids={"dept_C-1"})
        self.assertEqual(result["verifiedOriginals"], 2)
        db = sqlite3.connect(self.store)
        rows = db.execute("SELECT * FROM outcomes WHERE consultation_id='dept_C-1'").fetchall()
        db.close()
        self.assertEqual(len(rows), 2)

    def test_selected_report_emits_archived_bilingual_participants_and_use_citations_on_replay(self):
        bodies = {
            "en": b"""<html lang='en'><h1>What We Heard Report</h1>
              <h2 id='toc-2'>Overview of consultations</h2>
              <p>A total of 4 stakeholder communications were received, of which 3 were submissions.</p>
              <ul><li>2 originated from 2 organizations</li><li>1 was submitted by an individual</li></ul>
              <h3>Next steps</h3><p>Feedback will be considered in the next bill.</p>
              <h2 id='toc-4'>Conclusion</h2><p>Submissions were shared with departments.</p>
              <h2 id='toc-5'>Appendix: participating organizations</h2>
              <ul><li>First Association</li><li>Second Society</li></ul></html>""",
            "fr": """<html lang='fr'><h1>Rapport Ce que nous avons entendu</h1>
              <h2 id='toc-2'>Aperçu des consultations</h2>
              <p>Au total, 4 communications ont été reçues, dont 3 observations.</p>
              <ul><li>2 provenaient de 2 organisations</li><li>1 provenait d’un particulier</li></ul>
              <h3>Prochaines étapes</h3><p>Les commentaires seront pris en compte dans le prochain projet de loi.</p>
              <h2 id='toc-4'>Conclusion</h2><p>Les observations ont été transmises aux ministères.</p>
              <h2 id='toc-5'>Annexe : organisations participantes</h2>
              <ul><li>Première association</li><li>Deuxième société</li></ul></html>""".encode(),
        }
        calls = []

        def fetcher(url):
            calls.append(url)
            language = "fr" if "/fr/" in url else "en"
            return bodies[language], "text/html", url, 200

        first = outcomes.refresh(self.catalogue, self.store, self.objects, fetcher=fetcher,
                                 archive_root=self.root, observed_at="2026-11-25T12:00:00Z",
                                 consultation_ids={"dept_C-1"})
        self.assertEqual(first["verifiedOriginals"], 2)
        self.assertEqual(len(calls), 2)
        editions = first["consultationEvidence"][0]["editions"]
        by_language = {edition["participatingOrganizations"]["language"]: edition for edition in editions}
        en = by_language["en"]
        fr = by_language["fr"]
        self.assertEqual(en["participatingOrganizations"]["names"], ["First Association", "Second Society"])
        self.assertEqual(fr["participatingOrganizations"]["names"], ["Première association", "Deuxième société"])
        self.assertEqual(en["participatingOrganizations"]["sourceHeading"], "Appendix: participating organizations")
        self.assertEqual(en["participatingOrganizations"]["selection"], "list items 1-2")
        self.assertTrue(en["participatingOrganizations"]["citation"].endswith("#toc-5"))
        self.assertEqual(en["publishedInputEvidence"][0]["selection"], "paragraph 1")
        self.assertIn("4 stakeholder communications", en["publishedInputEvidence"][0]["text"])
        self.assertEqual(en["publishedUseEvidence"][0]["sourceHeading"], "Next steps")
        self.assertIn("next bill", en["publishedUseEvidence"][0]["text"])
        self.assertIsNone(en["publishedSubmissionReference"])

        def no_fetch(url):
            self.fail("verified archive replay unexpectedly fetched " + url)

        replay = outcomes.refresh(self.catalogue, self.store, self.objects, fetcher=no_fetch,
                                  archive_root=self.root, observed_at="2026-11-25T12:00:00Z",
                                  consultation_ids={"dept_C-1"})
        self.assertEqual(replay["counts"]["verified-reused"], 2)
        self.assertEqual(replay["consultationEvidence"], first["consultationEvidence"])

    def test_generic_appendix_is_not_participant_evidence(self):
        body = b"<h2 id='toc-5'>Appendix: proposed measures</h2><ul><li>New measures</li></ul>"
        self.assertIsNone(outcomes.published_evidence(body, "en", self.urls["en"]))

    def test_rejects_a_report_url_without_exact_outcome_heading(self):
        with self.assertRaisesRegex(ValueError, "language"):
            outcomes.validate_report(b"<html lang='fr'><h1>What We Heard</h1></html>", "text/html", "en")
        with self.assertRaisesRegex(ValueError, "report title"):
            outcomes.validate_report(b"<html lang='en'><h1>Consultation information</h1></html>", "text/html", "en")
        with self.assertRaisesRegex(ValueError, "report title"):
            outcomes.validate_report(b"<html lang='en'><h2>What We Heard</h2><h1>Consultation information</h1></html>", "text/html", "en")


if __name__ == "__main__":
    unittest.main()
