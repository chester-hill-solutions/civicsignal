"""Test deterministic, bounded archiving of the English IAAC registry cohort."""

from html import escape
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "iaac-assessment-registry.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("iaac_assessment_registry", SCRIPT)
registry = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(registry)


def index_page(language):
    articles = []
    for index in range(registry.PAGE_SIZE):
        project_id = str(50_000 + index)
        modified_day = 20 + (index % 9)
        modified = f"2026-11-{modified_day:02d}"
        title = f"Registry project {project_id}"
        if language == "fr":
            title = f"Projet du registre {project_id}"
            labels = ("Type d'évaluation :", "Statut :", "Numéro de référence :", "Dernière modification :")
            assessment_type, status = "Projet situé sur le territoire domanial", "En cours"
        else:
            labels = ("Assessment Type:", "Status:", "Reference Number:", "Last Modified:")
            assessment_type, status = "Project on federal lands", "In progress"
        articles.append(
            f'<article><a class="resultJobItem" href="https://{registry.HOST}/050/evaluations/proj/{project_id}">'
            f'<h3><span class="noctitle">{escape(title)}</span></h3><ul>'
            f'<li><strong>{labels[0]} </strong>{assessment_type}</li>'
            f'<li><strong>{labels[1]} </strong>{status}</li>'
            f'<li><strong>{labels[2]} </strong>{project_id}</li>'
            f'<li><strong>{labels[3]} </strong>{modified}</li>'
            f'<li class="business">Short project description.</li></ul></a></article>')
    total = "130407" if language == "en" else "130413"
    return (f'<html lang="{language}"><span id="projects-found">{total}</span><div id="project_details_div">'
            + "".join(articles) + "</div></html>").encode()


def detail_page(project_id, language, *, title=None, canonical_id=None):
    title = title or (f"Registry project {project_id}" if language == "en"
                      else f"Projet du registre {project_id}")
    canonical_id = canonical_id or project_id
    status = "In progress" if language == "en" else "En cours"
    assessment_type = "Project on federal lands" if language == "en" else "Projet situé sur le territoire domanial"
    start_date = "2026-11-01 12:00:00 AM" if language == "en" else "2026-11-01 00:00:00"
    doc_title = ("New project: Public comments invited from November 1, 2026 to November 30, 2026" if language == "en"
                 else "Nouveau projet évalué – Le public est invité à s'exprimer du 1 novembre 2026 au 30 novembre 2026")
    return f'''<html lang="{language}"><head>
<link rel="canonical" href="https://{registry.HOST}/050/evaluations/proj/{canonical_id}">
<meta name="Project ID" content="{project_id}"><meta name="Project Name" content="{title}">
<meta name="Assessment Type" content="{assessment_type}">
<meta name="Assessment Start Date" content="{start_date}">
<meta name="Modified Date" content="2026-11-28"><meta name="Project Type" content="Testing">
<meta name="Status" content="{status}">
</head><body><h1 id="page-title-header-one">{title}</h1>
<div id="latestUpdates">November 1, 2026 - Public comments invited until November 30, 2026.</div>
<table id="keyDocumentsTable"><tbody>
<tr><td>1</td><td><a href="/050/evaluations/document/170001">{escape(doc_title)}</a></td><td>-</td><td>November 1, 2026</td></tr>
</tbody></table></body></html>'''.encode()


def sources_fixture(*, bad_detail=False):
    en_page, fr_page = index_page("en"), index_page("fr")
    rows, _ = registry.index_entries(en_page, "en")
    selected = registry.select_cohort(rows)
    sources = {registry.EN_INDEX: en_page, registry.FR_INDEX: fr_page}
    for entry in selected:
        body = detail_page(entry["projectId"], "en")
        if bad_detail and entry is selected[0]:
            body = body.replace(b"Project Name", b"Wrong Name")
        sources[f"https://{registry.HOST}/050/evaluations/proj/{entry['projectId']}?culture=en-CA"] = body
        sources[f"https://{registry.FRENCH_HOST}/050/evaluations/proj/{entry['projectId']}?culture=fr-CA"] = detail_page(
            entry["projectId"], "fr")
    return sources


def detail_entry(project_id, title):
    return {"projectId": project_id, "title": title, "status": "In progress"}


def detail_source(project_id):
    return f"https://{registry.HOST}/050/evaluations/proj/{project_id}?culture=en-CA"


class IaacAssessmentRegistryTest(unittest.TestCase):
    def test_curl_transport_validates_french_redirect_chain_and_keeps_private_jar(self):
        with tempfile.TemporaryDirectory() as directory:
            jar = Path(directory) / "session" / "cookies.txt"
            fetch = registry.make_fetcher(jar)
            destinations = [
                f"https://{registry.HOST}/050/evaluations/exploration?culture=fr-CA",
                f"https://{registry.HOST}/050/evaluations/exploration?culture=fr-CA",
            ]
            calls = []

            def run(command, **_kwargs):
                calls.append(command)
                body_path = Path(command[command.index("--output") + 1])
                if len(calls) <= 2:
                    body_path.write_bytes(b"")
                    output = f"{'301' if len(calls) == 1 else '302'}|text/html||0"
                    output = output.replace("|text/html||0", f"|text/html|{destinations[len(calls) - 1]}|0")
                else:
                    body_path.write_bytes(b"<html lang='fr'>ok</html>")
                    output = "200|text/html; charset=utf-8||25"
                return SimpleNamespace(returncode=0, stdout=output.encode(), stderr=b"")

            with patch.object(registry.subprocess, "run", side_effect=run):
                self.assertEqual(fetch(registry.FR_INDEX), b"<html lang='fr'>ok</html>")
            self.assertEqual(len(calls), 3)
            self.assertTrue(all("--location" not in call and "-L" not in call for call in calls))
            self.assertTrue(all("--user-agent" not in call and "-A" not in call for call in calls))
            self.assertEqual(jar.stat().st_mode & 0o777, 0o600)

    def test_curl_transport_rejects_unapproved_redirect_with_original_url(self):
        with tempfile.TemporaryDirectory() as directory:
            fetch = registry.make_fetcher(Path(directory) / "cookies.txt")

            def run(command, **_kwargs):
                Path(command[command.index("--output") + 1]).write_bytes(b"")
                return SimpleNamespace(returncode=0, stdout=(
                    "302|text/html|https://example.net/050/evaluations/exploration?culture=fr-CA|0"
                ).encode(), stderr=b"")

            with patch.object(registry.subprocess, "run", side_effect=run):
                with self.assertRaisesRegex(OSError, registry.FR_INDEX.replace("?", r"\?")):
                    fetch(registry.FR_INDEX)

    def test_archives_bilingual_cohort_with_offline_replay(self):
        sources = sources_fixture()
        with tempfile.TemporaryDirectory() as directory:
            manifest = Path(directory) / "latest.json"
            packet = registry.archive_inventory(manifest, None, registry.collect, sources.__getitem__)
            proof = registry.verify_archive(manifest)
            coverage = packet["coverage"]
            self.assertTrue(coverage["complete"])
            self.assertEqual(coverage["indexEntries"], {"en": 50, "fr": 50})
            self.assertEqual(coverage["detailPagesVerifiedByLanguage"], {"en": registry.DETAIL_LIMIT,
                                                                          "fr": registry.DETAIL_LIMIT})
            self.assertEqual(coverage["participationReferences"], registry.DETAIL_LIMIT * 2)
            self.assertEqual(len(packet["records"]), registry.DETAIL_LIMIT)
            self.assertEqual(coverage["pendingPublisherGaps"], [])
            self.assertEqual(packet["records"][0]["editions"]["fr"]["sourceLanguage"], "fr")
            self.assertNotEqual(packet["records"][0]["editions"]["fr"]["projectName"],
                                packet["records"][0]["editions"]["en"]["projectName"])
            self.assertEqual(packet["records"][0]["editions"]["en"]["participationReferences"][0]["publisherUrl"],
                             f"https://{registry.HOST}/050/evaluations/document/170001")
            self.assertEqual(proof["sourcesVerified"], registry.DETAIL_LIMIT * 2 + 2)

    def test_invalid_detail_does_not_replace_previous_manifest(self):
        sources = sources_fixture()
        with tempfile.TemporaryDirectory() as directory:
            manifest = Path(directory) / "latest.json"
            registry.archive_inventory(manifest, None, registry.collect, sources.__getitem__)
            previous = manifest.read_bytes()
            bad = sources_fixture(bad_detail=True)
            with self.assertRaisesRegex(ValueError, "conflicts with index"):
                registry.archive_inventory(manifest, None, registry.collect, bad.__getitem__)
            self.assertEqual(manifest.read_bytes(), previous)

    def test_detail_accepts_index_question_mark_substitution_for_non_ascii_title(self):
        index_title = "?aq?am Northeast Cluster Clean Drinking Water Project"
        detail_title = "ʔaq̓am Northeast Cluster Clean Drinking Water Project"
        record = registry.detail_record(detail_page("90876", "en", title=detail_title),
                                        detail_entry("90876", index_title), "en", detail_source("90876"))
        self.assertEqual(record["projectName"], detail_title)

    def test_detail_accepts_title_differing_only_by_repeated_whitespace(self):
        record = registry.detail_record(detail_page("90938", "en", title="Projet du registre 90938"),
                                        detail_entry("90938", "Projet  du registre   90938"),
                                        "en", detail_source("90938"))
        self.assertEqual(record["projectName"], "Projet du registre 90938")

    def test_detail_accepts_identical_non_ascii_title(self):
        title = "Nouveau bâtiment d'hébergement d'instruction de catégorie 2 à la 19e Escadre"
        record = registry.detail_record(detail_page("90942", "en", title=title),
                                        detail_entry("90942", title), "en", detail_source("90942"))
        self.assertEqual(record["projectName"], title)

    def test_detail_rejects_genuinely_different_title(self):
        with self.assertRaisesRegex(ValueError, "conflicts with index identity: 90876"):
            registry.detail_record(detail_page("90876", "en", title="Something Else Northeast Cluster"),
                                   detail_entry("90876", "?aq?am Northeast Cluster Clean Drinking Water Project"),
                                   "en", detail_source("90876"))

    def test_detail_rejects_title_with_non_ascii_dropped_instead_of_substituted(self):
        with self.assertRaisesRegex(ValueError, "conflicts with index identity: 90876"):
            registry.detail_record(detail_page("90876", "en", title="aqam Northeast Cluster Clean Drinking Water Project"),
                                   detail_entry("90876", "?aq?am Northeast Cluster Clean Drinking Water Project"),
                                   "en", detail_source("90876"))

    def test_detail_rejects_project_id_mismatch(self):
        with self.assertRaisesRegex(ValueError, "conflicts with index identity: 90876"):
            registry.detail_record(detail_page("90877", "en", title="Registry project 90876", canonical_id="90876"),
                                   detail_entry("90876", "Registry project 90876"), "en", detail_source("90876"))

    def test_detail_rejects_canonical_url_mismatch(self):
        with self.assertRaisesRegex(ValueError, "conflicts with index identity: 90876"):
            registry.detail_record(detail_page("90876", "en", title="Registry project 90876", canonical_id="90877"),
                                   detail_entry("90876", "Registry project 90876"), "en", detail_source("90876"))

    def test_corrupted_retained_detail_fails_offline_replay(self):
        sources = sources_fixture()
        with tempfile.TemporaryDirectory() as directory:
            manifest = Path(directory) / "latest.json"
            packet = registry.archive_inventory(manifest, None, registry.collect, sources.__getitem__)
            receipt = packet["sources"][2]
            stored = manifest.parent / "sources" / "objects" / receipt["sha256"][:2] / receipt["sha256"]
            stored.write_bytes(stored.read_bytes() + b"corruption")
            with self.assertRaisesRegex(ValueError, "size|hash"):
                registry.verify_archive(manifest)


if __name__ == "__main__":
    unittest.main()
