"""Check bilingual LEGISinfo bill sources and publication identities."""

from functools import partial
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "parliament-bill-details.py"
SPEC = importlib.util.spec_from_file_location("parliament_bill_details", SCRIPT)
details = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(details)


def fixture():
    stage = {"ParliamentNumber": 45, "SessionNumber": 1, "ChamberOrganizationId": 1, "BillStageId": 60049,
             "BillStageNameEn": "Committee", "BillStageNameFr": "Comité", "State": 4, "StateAsOfDate": "2025-06-19",
             "Committee": {"CommitteeAcronym": "TRAN"}, "SignificantEvents": [
                 {"EventTypeId": 60124, "EventDateTime": "2025-06-19T00:00:00", "EventNameEn": "Report with amendments",
                  "EventNameFr": "Rapport avec amendements", "IsCompletionOfBillStage": True, "IsDefeatedEvent": False,
                  "CommitteeReportNumber": 1, "CommitteeReportId": 302}], "EndOfStageEvent": None}
    export = {"Id": 503, "NumberCode": "C-5", "ParliamentNumber": 45, "SessionNumber": 1,
              "LongTitleEn": "Bill title", "LongTitleFr": "Titre", "StatusNameEn": "Report stage", "StatusNameFr": "Étape du rapport",
              "Publications": [{"PublicationId": 101, "PublicationTypeId": 80701, "PublicationTypeNameEn": "First Reading",
                                "PublicationTypeNameFr": "Première lecture"},
                               {"PublicationId": 102, "PublicationTypeId": 80702, "PublicationTypeNameEn": "As amended by committee",
                                "PublicationTypeNameFr": "Tel que modifié par le comité"}],
              "BillStages": {"HouseBillStages": [stage], "SenateBillStages": [], "RoyalAssent": [], "InterChamberMessages": []},
              "HouseVoteDetails": [{"DivisionNumber": 23, "DivisionSubjectEn": "Bill C-5 (report stage amendment) (Motion 1)",
                                    "DivisionSubjectFr": "Projet de loi C-5 (amendement à l’étape du rapport) (Motion 1)",
                                    "DecisionResultNameEn": "Negatived", "DecisionResultNameFr": "Rejetée",
                                    "DecisionDateTime": "2025-06-20T10:00:00"}]}
    sources = {}
    for language, (_, viewer_type, host, report) in details.LANGUAGES.items():
        bill_url = details.detail_url(details.SESSION, "C-5", language)
        first, second = ("first-reading", "second-reading") if language == "en" else ("premiere-lecture", "deuxieme-lecture")
        prefix = f"/documentviewer/{language}/45-1/{viewer_type}/C-5/"
        sources[bill_url + "/json"] = json.dumps([{**export, "LongTitle": "Bill title" if language == "en" else "Titre"}]).encode()
        sources[bill_url] = (
            f'<html lang="{language}"><a class="publication" href="{prefix}{second}">Text</a>'
            f'<a class="vote-number" href="//{host}/Members/{language}/votes/45/1/23">Vote</a>'
            f'<a href="//{host}/DocumentViewer/{language}/45-1/TRAN/{report}-1">Report</a></html>').encode()
        for slug, pub in ((first, 101), (second, 102)):
            sources[details.ORIGIN + prefix + slug] = (
                f'<html lang="{language}"><head><meta name="Language" content="{language}">'
                f'<meta name="DocumentId" content="{pub}"><meta name="DocumentTitle" content="C-5">'
                '<meta name="Parliament" content="45"><meta name="Session" content="1"></head>'
                f'<a role="tab" href="{prefix}{first}">First</a><a role="tab" href="{prefix}{second}">Second</a></html>').encode()
    return sources


class BillDetailsTest(unittest.TestCase):
    def test_reconciles_publisher_ids_and_replays_the_source_archive(self):
        sources = fixture()
        collect = partial(details.collect, bills=["C-5"])
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "bills.json"
            packet = details.archive_inventory(output, details.SESSION, collect, sources.__getitem__)
            row, = packet["records"]
            self.assertEqual([pub["publicationId"] for pub in row["publications"]], [101, 102])
            self.assertEqual(row["currentPublicationId"], 102)
            self.assertEqual(row["stageEventCount"], 1)
            self.assertEqual([item["kind"] for item in row["amendmentEvidence"]],
                             ["house-report-stage-amendment-vote", "house-committee-report-with-amendments"])
            self.assertTrue(row["amendmentEvidence"][1]["urls"]["fr"].endswith("/TRAN/rapport-1"))
            retained = {}
            for source in packet["sources"]:
                checksum = source["sha256"]
                body = (output.parent / "sources" / "objects" / checksum[:2] / checksum).read_bytes()
                self.assertEqual((sha256(body).hexdigest(), len(body)), (checksum, source["bytes"]))
                retained[source["url"]] = body
            self.assertEqual(retained, sources)
            self.assertEqual(collect(details.SESSION, retained.__getitem__)["records"], packet["records"])

    def test_conflicting_viewer_ids_leave_last_verified_packet_untouched(self):
        sources = fixture()
        collect = partial(details.collect, bills=["C-5"])
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "bills.json"
            details.archive_inventory(output, details.SESSION, collect, sources.__getitem__)
            previous = output.read_bytes()
            french = details.ORIGIN + "/documentviewer/fr/45-1/projet-loi/C-5/premiere-lecture"
            sources[french] = sources[french].replace(b'content="101"', b'content="102"')
            with self.assertRaisesRegex(ValueError, "publication|version identities"):
                details.archive_inventory(output, details.SESSION, collect, sources.__getitem__)
            self.assertEqual(output.read_bytes(), previous)

    def test_vote_citation_must_be_explicit_on_both_pages(self):
        sources = fixture()
        french = details.detail_url(details.SESSION, "C-5", "fr")
        sources[french] = sources[french].replace(b"votes/45/1/23", b"votes/45/1/99")
        with self.assertRaisesRegex(ValueError, "omits a cited amendment report or vote link"):
            details.collect(details.SESSION, sources.__getitem__, bills=["C-5"])

    def test_unreached_placeholders_have_no_chamber_id_and_cannot_carry_activity(self):
        sources = fixture()
        export_url = details.detail_url(details.SESSION, "C-5", "en") + "/json"
        packet = json.loads(sources[export_url])
        placeholder = {
            "BillStageId": 60032, "BillStageNameEn": "Report stage", "BillStageNameFr": "Étape du rapport",
            "ChamberOrganizationId": 0, "ParliamentNumber": 0, "SessionNumber": 0,
            "State": 1, "StateNameEn": "Not reached", "StateNameFr": "Non atteinte", "StateAsOfDate": None,
            "StageEventCount": 0, "SignificantEvents": [], "EndOfStageEvent": None, "Sittings": [], "Committee": None,
        }
        packet[0]["BillStages"]["HouseBillStages"].append(placeholder)
        parsed, _, _ = details.parse_export(json.dumps(packet), details.SESSION, "C-5")
        self.assertIsNone(parsed["stages"][1]["chamberId"])
        self.assertEqual(parsed["stages"][1]["group"], "house")
        self.assertEqual(parsed["stages"][1]["stageId"], 60032)
        placeholder["Sittings"] = [{"Number": "9"}]
        with self.assertRaisesRegex(ValueError, "outside an unreached placeholder"):
            details.parse_export(json.dumps(packet), details.SESSION, "C-5")
        placeholder["Sittings"] = []
        packet[0]["Publications"][0]["PublicationId"] = 0
        with self.assertRaisesRegex(ValueError, "Invalid LEGISinfo numeric identifier: 0"):
            details.parse_export(json.dumps(packet), details.SESSION, "C-5")

    def test_empty_publications_require_an_explicit_matched_bilingual_publisher_marker(self):
        sources = fixture()
        for language in details.LANGUAGES:
            url = details.detail_url(details.SESSION, "C-5", language)
            packet = json.loads(sources[url + "/json"])
            packet[0]["Publications"] = []
            sources[url + "/json"] = json.dumps(packet).encode()
            heading = ('<h1><span class="bill-number">C-5</span> '
                       '<span class="parl-session-number">45</span><span class="parl-session-number">1</span></h1>')
            marker = f'<div class="no-publication">{details.NO_PUBLICATION[language]}</div>'
            sources[url] = sources[url].replace(b'<a class="publication"', b'<a class="inactive"')
            sources[url] = sources[url].replace(b'</html>', (heading + marker + '</html>').encode())
        row = details.collect(details.SESSION, sources.__getitem__, bills=["C-5"])["records"][0]
        self.assertEqual(row["publications"], [])
        self.assertIsNone(row["currentPublicationId"])
        self.assertEqual(row["publicationStatus"], details.NO_PUBLICATION_STATUS)
        french = details.detail_url(details.SESSION, "C-5", "fr")
        sources[french] = sources[french].replace(b'no-publication', b'generic-error')
        with self.assertRaisesRegex(ValueError, "does not confirm the empty publisher publications list"):
            details.collect(details.SESSION, sources.__getitem__, bills=["C-5"])


if __name__ == "__main__":
    unittest.main()
