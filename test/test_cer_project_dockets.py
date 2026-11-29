"""Tests bounded CER project index/detail and participation archives with exact replay."""
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "cer-project-dockets.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("cer_project_dockets", SCRIPT)
cer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(cer)


def fixtures():
    pages = {}
    for lang in ("en", "fr"):
        index = (f'<html lang="{lang}"><main><h1 id="wb-cont">{"Applications and projects" if lang == "en" else "Demandes et projets"}</h1>'
                 f'<details><summary><h3>{"Applications" if lang == "en" else "Demandes"}</h3></summary><ul>'
                 f'<li><a href="{("/en/applications-hearings/view-applications-projects/sample/" if lang == "en" else "/fr/demandes-audiences/voir-demandes-projets/exemple/")}">{"Sample Project RH-001-2025" if lang == "en" else "Projet exemple RH-001-2025"}</a></li>'
                 f'</ul></details><a href="/REGDOCS/Search/RecentDecisions/?p=4">REGDOCS - Recent Decisions</a></main></html>').encode()
        pages[cer.INDEXES[lang]] = index
        project_url = cer.ORIGIN + ("/en/applications-hearings/view-applications-projects/sample/" if lang == "en" else "/fr/demandes-audiences/voir-demandes-projets/exemple/")
        pages[project_url] = (f'<html lang="{lang}"><main><h1 id="wb-cont">Sample Project</h1><p>Hearing RH-001-2025 filed in dossier 1234567.</p>'
                              '<a href="https://apps.cer-rec.gc.ca/REGDOCS/Item/View/1234567">Proceeding RH-001-2025</a></main></html>').encode()
        pfp_title = "Participant Funding Program" if lang == "en" else "Programme d'aide financière aux participants"
        pfp_headers = "Funding Opportunity" if lang == "en" else "Possibilité d’aide financière"
        pages[cer.PARTICIPATION[lang]] = (f'<html lang="{lang}"><h1 id="wb-cont">{pfp_title}</h1><table><tr><th>{pfp_headers}</th><th>Deadline</th></tr>'
            '<tr><td>Example Project</td><td>2026-12-01</td></tr></table></html>').encode()
    pages[cer.REGDOCS_RECENT] = b'<html lang="en"><h1>Recent Decisions</h1><a href="https://apps.cer-rec.gc.ca/REGDOCS/Item/View/7654321">Decision item</a></html>'
    return pages


class CERProjectDocketsTest(unittest.TestCase):
    def test_bilingual_indexes_details_participation_and_replay(self):
        pages = fixtures()
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "latest.json"
            packet = cer.archive_inventory(output, None, cer.collect, pages.__getitem__)
            self.assertTrue(packet["coverage"]["complete"])
            detail = next(r for r in packet["records"] if r.get("recordType") == "project-detail-original")
            self.assertIn("RH-001-2025", detail["hearingReferences"])
            self.assertIn("1234567", detail["regdocsReferences"][0]["nativeIdentifiers"])
            self.assertEqual(packet["coverage"]["participationSources"]["fr"]["displayedOpportunities"], 1)
            self.assertEqual(cer.verify_archive(output)["sourcesVerified"], 7)

    def test_live_regdocs_http_gap_is_explicit_and_replays(self):
        pages = fixtures(); pages.pop(cer.REGDOCS_RECENT)
        def acquire(url):
            if url == cer.REGDOCS_RECENT: raise cer.SourceHTTPError(url, 502)
            return pages[url]
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "latest.json"
            packet = cer.archive_inventory(output, None, cer.collect, acquire)
            self.assertEqual(packet["coverage"]["regdocsRecentDecisions"]["httpStatus"], 502)
            self.assertTrue(cer.verify_archive(output)["coverage"]["complete"])


if __name__ == "__main__": unittest.main()
