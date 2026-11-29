"""Exercise tabling-event metadata derivation with retained bilingual Journal receipts."""

from hashlib import sha256
import importlib.util
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "parliament-sessional-papers.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("parliament_sessional_papers", SCRIPT)
papers = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(papers)


def journal(chamber, language, sitting, day, passages, *, status="published"):
    if chamber == "house":
        desk = f"house/sitting-{sitting}/journals" if language == "en" else f"chambre/seance-{sitting}/journaux"
        url = f"https://www.ourcommons.ca/DocumentViewer/{language}/45-1/{desk}"
    else:
        suffix = "e" if language == "en" else "f"
        url = f"https://sencanada.ca/{language}/content/sen/chamber/451/journals/{int(sitting):03d}jr_{day}-{suffix}"
    snippets = [{"text": text, "url": citation if citation is not None else url, "links": links}
                for text, citation, links in passages]
    return {"key": sitting, "language": language, "date": day, "url": url,
            "details": {"kind": f"{chamber}-journal", "status": status, "passages": snippets}}


def source_bytes(url):
    return f"Frozen original for {url}".encode()


def inventory(root, chamber, rows, *, missing_url=None):
    def collect(session, fetch):
        for row in rows:
            if row["details"]["status"] == "published" and row["url"] != missing_url:
                fetch(row["url"])
        return {"collection": f"{chamber}-journals", "session": session,
                "observedAt": "2026-11-25T10:00:00Z", "records": rows}

    path = root / f"{chamber}-journals.json"
    intake = importlib.import_module("lib.parliament_intake")
    intake.archive_inventory(path, "45-1", collect, source_bytes)
    return path


def senate_fixture():
    return [
        journal("senate", "en", "105", "2026-11-24", [
            ("A guide was tabled (Sessional Paper No. 1/45-77S) and reads as follows:", None, []),
            ("Report pursuant to the Auditor General Act.—Sessional Paper No. 1/45-1680.", None, []),
        ]),
        journal("senate", "fr", "105", "2026-11-24", [
            ("Un guide est déposé (document parlementaire no 1/45-77S) et se lit comme suit :", None, []),
            ("Rapport prévu par la Loi sur le vérificateur général.—Document parlementaire no 1/45-1680.", None, []),
        ]),
    ]


class SessionalPapersTest(unittest.TestCase):
    def test_written_question_responses_keep_separate_papers_and_skip_oral_replies(self):
        en = [(f"Response to Question No. 10.—Sessional Paper No. 1/45-{number}S.", None, []) for number in (235, 236)]
        fr = [(f"Réponse à la question no 10.—Document parlementaire no 1/45-{number}S.", None, []) for number in (235, 236)]
        en.append(("Response to the oral question in the Senate.—Sessional Paper No. 1/45-237S.", None, []))
        rows = [journal("senate", "en", "17", "2025-09-23", en), journal("senate", "fr", "17", "2025-09-23", fr)]
        with TemporaryDirectory() as directory:
            source = inventory(Path(directory), "senate", rows)
            packet = papers.senate_written_question_responses(source, "45-1")
            self.assertEqual(packet, papers.senate_written_question_responses(source, "45-1"))
        self.assertEqual([record["sessionalPaperNumber"] for record in packet["records"]], ["1/45-235S", "1/45-236S"])
        self.assertEqual(packet["coverage"]["responseEditions"], {"en": 2, "fr": 2})
        self.assertEqual(packet["coverage"]["verifiedJournalSources"], 2)

    def test_derives_paper_number_and_bilingual_source_provenance(self):
        house = []
        for language in papers.LANGUAGES:
            path = "house/sitting-124/journals" if language == "en" else "chambre/seance-124/journaux"
            citation = f"https://www.ourcommons.ca/DocumentViewer/{language}/45-1/{path}#DOC--14127270"
            old_marker = "Sessional Paper No." if language == "en" else "document parlementaire no"
            published_marker = "Sessional Paper No. " if language == "en" else "Document parlementaire no"
            passage = f"Government response to a report ({old_marker} 8510-451-67). — {published_marker}8512-451-67."
            links = [
                {"label": "Prior report 8510-451-67", "url": f"https://www.ourcommons.ca/webresource/{language}/document/1411"},
                {"label": "Filed response 8512-451-67", "url": f"https://www.ourcommons.ca/webresource/{language}/document/1412"},
                {"label": "Invalid 8512-451-67", "url": "https://example.invalid/attachment"},
            ]
            house.append(journal("house", language, "124", "2026-05-28", [
                (passage, citation, links), (f"Monthly report. — {published_marker}8560-451-1412-01.", None, []),
            ]))
        with TemporaryDirectory() as directory:
            root = Path(directory)
            inputs = inventory(root, "house", house), inventory(root, "senate", senate_fixture())
            packet = papers.discover(*inputs, expected_session="45-1")
            self.assertEqual(packet, papers.discover(*inputs))
        rows = {row["key"]: row for row in packet["records"]}
        self.assertEqual(set(rows), {"house:45-1:8512-451-67", "house:45-1:8560-451-1412-01",
                                     "senate:45-1:1/45-77S", "senate:45-1:1/45-1680"})
        response = rows["house:45-1:8512-451-67"]["observations"][0]
        self.assertEqual((response["date"], response["status"]), ("2026-05-28", "bilingual"))
        for language, source in zip(papers.LANGUAGES, house, strict=True):
            evidence = response["editions"][language][0]
            self.assertTrue(evidence["journalUrl"].endswith("#DOC--14127270"))
            self.assertEqual(evidence["journalSourceSha256"], sha256(source_bytes(source["url"])).hexdigest())
            self.assertEqual(evidence["citationScope"], "passage")
            self.assertEqual(evidence["documentLinkStatus"], "linked-in-journal")
            self.assertEqual([link["url"].rsplit("/", 1)[-1] for link in evidence["documentLinks"]], ["1412"])
        unlinked = rows["senate:45-1:1/45-77S"]["observations"][0]["editions"]["en"][0]
        self.assertEqual((unlinked["citationScope"], unlinked["documentLinkStatus"], unlinked["documentLinks"]),
                         ("edition", "citation-only", []))
        self.assertEqual(packet["coverage"]["house"]["bilingualObservations"], 2)
        self.assertEqual(packet["coverage"]["senate"]["bilingualObservations"], 2)

    def test_preserves_unavailable_source_date_and_citation_gaps(self):
        en_passages = [("First. — Sessional Paper No. 8560-451-100.", None, []),
                       ("Bad citation. — Sessional Paper No. 8560-451-101.", "https://example.invalid/journals", [])]
        fr_passages = [("Premier. — Document parlementaire no 8560-451-100.", None, [])]
        house = [
            journal("house", "en", "125", "2026-05-29", en_passages),
            journal("house", "fr", "125", "2026-05-30", fr_passages),
            journal("house", "en", "126", "2026-06-01", [], status="unavailable"),
            journal("house", "fr", "126", "2026-06-01", fr_passages),
        ]
        with TemporaryDirectory() as directory:
            root = Path(directory)
            inputs = inventory(root, "house", house, missing_url=house[-1]["url"]), inventory(root, "senate", senate_fixture())
            packet = papers.discover(*inputs)
        coverage = packet["coverage"]["house"]
        self.assertEqual(coverage["journalDateMismatches"], [{"sitting": "125", "dates": ["2026-05-29", "2026-05-30"]}])
        self.assertEqual([gap["reason"] for gap in coverage["journalGaps"]],
                         ["publisher-edition-unavailable", "unverified-journal-source"])
        self.assertEqual([gap["paperNumber"] for gap in coverage["citationGaps"]], ["8560-451-101"])
        self.assertEqual((coverage["papers"], coverage["bilingualObservations"], coverage["unpairedObservations"]), (1, 0, 2))

    def test_rejects_a_modified_or_wrong_session_input(self):
        house = [journal("house", "en", "124", "2026-05-28",
                         [("Report. — Sessional Paper No. 8512-451-67.", None, [])])]
        with TemporaryDirectory() as directory:
            root = Path(directory)
            inputs = inventory(root, "house", house), inventory(root, "senate", senate_fixture())
            with self.assertRaisesRegex(ValueError, "same expected session"):
                papers.discover(*inputs, expected_session="44-1")
            inputs[0].write_bytes(inputs[0].read_bytes() + b"\n")
            with self.assertRaisesRegex(ValueError, "differs from its retained receipt"):
                papers.discover(*inputs)


if __name__ == "__main__":
    unittest.main()
