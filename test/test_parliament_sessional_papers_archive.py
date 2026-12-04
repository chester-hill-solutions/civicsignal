"""Keep the weekly base publication eligible when derived Parliament metadata fails."""

from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "services" / "parliament" / "run.py"
SPEC = importlib.util.spec_from_file_location("parliament_sessional_archive", SCRIPT)
parliament = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(parliament)


class SessionalPaperArchiveTest(unittest.TestCase):
    def test_failed_derivation_preserves_verified_metadata_and_keeps_base_eligible(self):
        with tempfile.TemporaryDirectory() as temporary:
            workspace = Path(temporary)
            archive = workspace / "archive"
            chamber = {"papers": 0, "bilingualObservations": 0, "unpairedObservations": 0,
                       "verifiedJournalEditions": {"en": 1, "fr": 1},
                       "latestVerifiedJournalDate": {"en": "2026-11-27", "fr": "2026-11-27"},
                       "journalGaps": [], "citationGaps": [], "journalDateMismatches": []}
            body = json.dumps({"collection": "sessional-papers", "coverageKind": "journal-tabling-metadata",
                               "session": "45-1", "records": [], "inputs": {key: {} for key in parliament.CHAMBERS},
                               "coverage": {key: chamber for key in parliament.CHAMBERS}}).encode()
            previous = parliament.sessional_paper_publication(body)
            manifest = archive / previous["manifest"]
            latest = archive / "sessional-papers/latest.json"
            previous_bytes = json.dumps(previous, sort_keys=True).encode()
            parliament.atomic_write(manifest, body)
            parliament.atomic_write(latest, previous_bytes)

            with (
                patch.object(parliament, "WORKSPACE", workspace),
                patch.object(parliament, "Archive") as archive_transport,
                patch.object(parliament, "acquire"),
                patch.object(parliament, "verify_archive", return_value=({key: {} for key in range(7)}, 2)),
                patch.object(parliament, "check_serving", return_value=2),
                patch.object(parliament, "bill_details", return_value={"status": "verified"}),
                patch.object(parliament, "command", side_effect=ValueError("invalid retained Journal edition")),
            ):
                result = parliament.refresh({"inputState": {"key": "seed"}, "scheduledTime": 1795739820000})
            self.assertEqual(latest.read_bytes(), previous_bytes)
            self.assertEqual(manifest.read_bytes(), body)
            self.assertEqual(result["state"], archive_transport.return_value.snapshot.return_value)
            report = archive_transport.return_value.document.call_args.args[1]
            self.assertEqual(report["verifiedCollections"], 7)
            self.assertEqual(report["billDetails"], {"status": "verified"})
            self.assertEqual(report["sessionalPapers"]["lastVerified"], previous)
            self.assertEqual(report["sessionalPapers"]["status"], "degraded")
            self.assertIn("invalid retained Journal edition", report["sessionalPapers"]["reason"])

    def test_occurrence_readback_reports_degraded_library_with_verified_last_good(self):
        script = SCRIPT.parents[2] / "scripts" / "verify-parliament-occurrence.py"
        spec = importlib.util.spec_from_file_location("parliament_occurrence", script)
        verifier = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(verifier)

        scheduled_time = 1796475600000
        instance = f"parliament-{scheduled_time}"
        receipt_key = f"weekly/parliament/runs/{instance}.json"
        packet, objects = library_sessional_packet()
        inventory = json.dumps(packet, sort_keys=True).encode()
        last_good = parliament.library_sessional_paper_publication(inventory)
        sessions = {"status": "unchanged", "complete": True, "publication": {}}
        senate = {"status": "unchanged", "complete": True, "publication": {"records": 1}}
        report = {"scheduledTime": scheduled_time, "complete": True, "collections": {"journals": {}},
                  "sourceObjectsVerified": 1, "verifiedCollections": 1, "sessionalPapers": sessions,
                  "senateResponses": {**senate, "status": "verified"},
                  "houseSpeakerRulings": {"complete": False, "status": "degraded"},
                  "librarySessionalPapers": {"complete": False, "status": "degraded", "lastVerified": last_good}}
        workflow = {"status": "complete", "trigger": {"source": "binding"}, "versionId": "fixture",
                    "end": "2026-12-05T13:01:00Z", "params": {"scheduledTime": scheduled_time}}
        archive_objects = {}

        def pin(directory, payload):
            body = json.dumps(payload).encode()
            checksum = sha256(body).hexdigest()
            key = f"weekly/parliament/{directory}/{checksum}.json"
            archive_objects[key] = body
            return {"key": key, "sha256": checksum, "bytes": len(body)}

        archive_objects[receipt_key] = json.dumps({
            "instanceId": instance, "receiptKey": receipt_key, "scheduledTime": scheduled_time, "status": "complete",
            "report": pin("reports", report), "state": pin("manifests", {}),
        }).encode()

        def cf(*args):
            if args[:3] == ("workflows", "instances", "get"):
                self.assertEqual(args[3], instance)
                return json.dumps(workflow).encode()
            return archive_objects[args[3]]

        def restore(root, *_args, **_kwargs):
            retain_library_archive(Path(root) / "archive", inventory, objects)

        loaded_parliament = SimpleNamespace(util=SimpleNamespace(
            spec_from_file_location=lambda *_: SimpleNamespace(loader=SimpleNamespace(exec_module=lambda _: None)),
            module_from_spec=lambda _: parliament,
        ))
        with (
            patch.object(verifier, "importlib", loaded_parliament),
            patch.object(verifier, "cf", side_effect=cf),
            patch.object(verifier, "restore", side_effect=restore),
            patch.object(parliament, "verify_archive", return_value=(report["collections"], 1)),
            patch.object(parliament, "sessional_papers", return_value=sessions),
            patch.object(parliament, "senate_responses", return_value=senate),
            patch.object(parliament, "replay_library_sessional_papers", side_effect=replay_library_receipt),
        ):
            result = verifier.verify_occurrence(scheduled_time, "binding")

        self.assertEqual(result["status"], "complete")
        self.assertEqual(result["senateResponses"], {"status": "verified", "publication": senate["publication"]})
        self.assertEqual(result["librarySessionalPapers"], {"status": "degraded", "publication": last_good})


def senate_response_packet(*, latest_date="2026-11-27"):
    return {
        "schemaVersion": 1,
        "collection": "senate-written-question-responses",
        "session": "45-1",
        "source": {"collection": "senate-journals", "observedAt": "2026-11-30T15:00:00Z",
                   "sha256": "a" * 64},
        "coverage": {"scope": "response tabling entries in archived Senate Journals",
                     "latestJournalDate": {"en": latest_date, "fr": latest_date},
                     "questionNumbers": 2, "pairedTablings": 1,
                     "responseEditions": {"en": 2, "fr": 1}},
        "records": [
            {"questionNumber": 17, "editions": {"en": [{}], "fr": [{}]}},
            {"questionNumber": 18, "editions": {"en": [{}]}},
        ],
    }


class SenateResponseArchiveTest(unittest.TestCase):
    def derive_as(self, packet):
        body = json.dumps(packet, sort_keys=True).encode()

        def write_candidate(*args, **kwargs):
            output = Path(args[args.index("--output") + 1])
            output.write_bytes(body)

        replay = {"senate_written_question_responses":
                  lambda path, expected_session: packet}
        return body, write_candidate, replay

    def test_verified_derivation_publishes_expected_pointer(self):
        with tempfile.TemporaryDirectory() as temporary:
            workspace = Path(temporary)
            packet = senate_response_packet()
            body, command, replay = self.derive_as(packet)
            with (patch.object(parliament, "command", side_effect=command) as run_command,
                  patch.object(parliament.runpy, "run_path", return_value=replay)):
                result = parliament.senate_responses(workspace / "archive")

            expected = parliament.senate_response_publication(body)
            self.assertEqual(result, {"scope": parliament.SENATE_RESPONSES_SCOPE, "complete": True,
                                      "status": "verified", "publication": expected})
            self.assertEqual((workspace / "archive" / expected["manifest"]).read_bytes(), body)
            self.assertEqual(json.loads((workspace / "archive" / "senate-responses" / "latest.json").read_bytes()),
                             expected)
            args = run_command.call_args.args
            self.assertIn("--senate-responses", args)
            self.assertEqual(args[args.index("--session") + 1], parliament.SESSION)

    def test_unchanged_replay_is_accepted(self):
        with tempfile.TemporaryDirectory() as temporary:
            workspace = Path(temporary)
            packet = senate_response_packet()
            body, command, replay = self.derive_as(packet)
            with (patch.object(parliament, "command", side_effect=command),
                  patch.object(parliament.runpy, "run_path", return_value=replay)):
                first = parliament.senate_responses(workspace / "archive")
                latest_path = workspace / "archive" / "senate-responses" / "latest.json"
                latest_before = latest_path.read_bytes()
                second = parliament.senate_responses(workspace / "archive")

            self.assertEqual(first["status"], "verified")
            self.assertEqual(second, {"scope": parliament.SENATE_RESPONSES_SCOPE, "complete": True,
                                      "status": "unchanged", "publication": first["publication"]})
            self.assertEqual(latest_path.read_bytes(), latest_before)
            self.assertEqual((workspace / "archive" / first["publication"]["manifest"]).read_bytes(), body)

    def test_failed_derivation_preserves_previous_and_reports_degraded_with_base(self):
        with tempfile.TemporaryDirectory() as temporary:
            workspace = Path(temporary)
            archive = workspace / "archive"
            packet = senate_response_packet()
            body = json.dumps(packet, sort_keys=True).encode()
            previous = parliament.senate_response_publication(body)
            manifest = archive / previous["manifest"]
            latest = archive / "senate-responses" / "latest.json"
            latest_bytes = json.dumps(previous, sort_keys=True).encode()
            parliament.atomic_write(manifest, body)
            parliament.atomic_write(latest, latest_bytes)

            with (
                patch.object(parliament, "WORKSPACE", workspace),
                patch.object(parliament, "Archive") as archive_transport,
                patch.object(parliament, "acquire"),
                patch.object(parliament, "verify_archive", return_value=({key: {} for key in range(7)}, 2)),
                patch.object(parliament, "check_serving", return_value=2),
                patch.object(parliament, "bill_details", return_value={"status": "verified"}),
                patch.object(parliament, "command", side_effect=ValueError("invalid retained Journal edition")),
            ):
                result = parliament.refresh({"inputState": {"key": "seed"}, "scheduledTime": 1795739820000})

            self.assertEqual(latest.read_bytes(), latest_bytes)
            self.assertEqual(manifest.read_bytes(), body)
            self.assertEqual(result["state"], archive_transport.return_value.snapshot.return_value)
            report = archive_transport.return_value.document.call_args.args[1]
            self.assertEqual(report["verifiedCollections"], 7)
            self.assertEqual(report["billDetails"], {"status": "verified"})
            self.assertEqual(report["senateResponses"]["lastVerified"], previous)
            self.assertEqual(report["senateResponses"]["status"], "degraded")
            self.assertIn("invalid retained Journal edition", report["senateResponses"]["reason"])


LIBRARY_NUMBERS = tuple(f"8560-451-1411-0{index}" for index in range(1, 5))


def library_sessional_packet(*, observed_at="2026-11-29T00:57:00+00:00", revision="a"):
    """Build the fixed four-paper inventory with 28 receipts and 24 unique objects."""
    languages = ("en", "fr")
    papers = {}
    sources = []
    objects = {}

    def source(url, content):
        digest = sha256(content).hexdigest()
        sources.append({"url": url, "sha256": digest, "bytes": len(content)})
        objects[digest] = content

    for language in languages:
        source(f"https://parl-gc.primo.exlibrisgroup.com/search?lang={language}",
               f"catalogue-{language}-{revision}".encode())
        source(f"https://na01.alma.exlibrisgroup.com/view/delivery/01CALP_INST/{language}.json",
               f"manifest-{language}-{revision}".encode())
    for index in range(1, 5):
        for language in languages:
            source(f"https://www.ourcommons.ca/{language}/house/{index}",
                   f"house-{index}-{language}-{revision}".encode())
            source(f"https://sencanada.ca/{language}/senate/{index}",
                   f"senate-{index}-{language}-{revision}".encode())
    for index, number in enumerate(LIBRARY_NUMBERS, 1):
        content = f"pdf-{number}-{revision}".encode()
        digest = sha256(content).hexdigest()
        objects[digest] = content
        for language in languages:
            url = f"https://na01.alma.exlibrisgroup.com/view/delivery/01CALP_INST/rep/{index}/{language}"
            sources.append({"url": url, "sha256": digest, "bytes": len(content)})
        papers[number] = {
            "houseTablings": {
                language: {"sitting": str(170 + index), "date": "2026-11-25",
                           "journalUrl": f"https://www.ourcommons.ca/{language}/house/{index}",
                           "citationScope": "edition", "journalSourceSha256": "0" * 64,
                           "description": "Report to Parliament 87.3031",
                           "documentLinkStatus": "citation-only", "documentLinks": []}
                for language in languages},
            "originalByCatalogueLanguage": {
                language: {"fileId": str(5000 + index),
                           "url": f"https://na01.alma.exlibrisgroup.com/view/delivery/01CALP_INST/rep/{index}/{language}",
                           "sha256": digest, "bytes": len(content), "pages": 14}
                for language in languages},
            "documentLanguages": ["en", "fr"],
        }
    packet = {
        "schemaVersion": 1,
        "collection": "library-sessional-papers",
        "observedAt": observed_at,
        "session": "45-1",
        "series": "8560-451-1411",
        "papers": papers,
        "libraryRecords": {
            language: {"recordId": f"9968533780261{index}", "title": "Report to Parliament",
                       "catalogueUrl": f"https://parl-gc.primo.exlibrisgroup.com/search?lang={language}",
                       "manifestUrl": f"https://na01.alma.exlibrisgroup.com/view/delivery/01CALP_INST/{language}.json",
                       "representationId": "12188127460002616"}
            for index, language in enumerate(languages)},
        "relatedSenateTablings": {
            language: {f"1/45-{1000 + index}": {"sitting": str(70 + index), "date": "2026-11-26"}
                       for index in range(1, 5)}
            for language in languages},
        "coverage": {
            "complete": True,
            "scope": "Four identified 45-1 IRCC House sessional papers and related Senate citations",
            "publicOriginals": 4,
            "originalsByDocumentLanguage": {"en": 4, "fr": 4},
            "houseTablingsByLanguage": {"en": 4, "fr": 4},
            "senateTablingsByLanguage": {"en": 4, "fr": 4},
            "senateOriginalIdentityVerified": False,
        },
        "sources": sources,
    }
    return packet, objects


def write_library_candidate(body, objects):
    def run(*args, **kwargs):
        output = Path(args[args.index("--output") + 1])
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(body)
        for digest, content in objects.items():
            target = output.parent / "sources" / "objects" / digest[:2] / digest
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)
        inventory = (output.parent / "sources" / "inventories" / "library-sessional-papers"
                     / f"{sha256(body).hexdigest()}.json")
        inventory.parent.mkdir(parents=True, exist_ok=True)
        inventory.write_bytes(body)
    return run


def replay_library_receipt(manifest):
    raw = Path(manifest).read_bytes()
    packet = json.loads(raw)
    return {"collection": packet["collection"], "manifestSha256": sha256(raw).hexdigest(),
            "coverage": packet["coverage"], "sourcesVerified": len(packet["sources"])}


def retain_library_archive(archive, body, objects):
    target = archive / "library-sessional-papers"
    parliament.atomic_write(target / "latest.json", body)
    parliament.atomic_write(target / "sources" / "inventories" / "library-sessional-papers"
                            / f"{sha256(body).hexdigest()}.json", body)
    for digest, content in objects.items():
        parliament.atomic_write(target / "sources" / "objects" / digest[:2] / digest, content)
    return target


class LibrarySessionalPaperArchiveTest(unittest.TestCase):
    def test_replay_only_verifier_uses_retained_manifest_without_network(self):
        with tempfile.TemporaryDirectory() as temporary:
            archive = Path(temporary) / "archive"
            packet, objects = library_sessional_packet()
            body = json.dumps(packet, sort_keys=True).encode()
            retain_library_archive(archive, body, objects)
            receipt = replay_library_receipt(archive / "library-sessional-papers" / "latest.json")
            collector = {"COLLECTION": "library-sessional-papers", "collect": lambda *args: None,
                         "byte_limit": lambda url: 5_000_000,
                         "replay_inventory": lambda *args: receipt}
            with patch.object(parliament.runpy, "run_path", return_value=collector) as run_path:
                result = parliament.verify_library_sessional_papers(archive)

            self.assertEqual(result, {"scope": parliament.LIBRARY_SESSIONAL_PAPERS_SCOPE, "complete": True,
                                      "status": "verified",
                                      "publication": parliament.library_sessional_paper_publication(body)})
            run_path.assert_called_once_with(str(parliament.LIBRARY_SESSIONAL_PAPERS_SCRIPT))

    def test_verified_acquisition_publishes_manifest_objects_and_inventory(self):
        with tempfile.TemporaryDirectory() as temporary:
            archive = Path(temporary) / "archive"
            archive.mkdir()
            packet, objects = library_sessional_packet()
            body = json.dumps(packet, sort_keys=True).encode()
            with (patch.object(parliament, "command",
                               side_effect=write_library_candidate(body, objects)) as run_command,
                  patch.object(parliament, "replay_library_sessional_papers",
                               side_effect=replay_library_receipt)):
                result = parliament.library_sessional_papers(archive)

            expected = parliament.library_sessional_paper_publication(body)
            self.assertEqual(result, {"scope": parliament.LIBRARY_SESSIONAL_PAPERS_SCOPE, "complete": True,
                                      "status": "verified", "publication": expected})
            self.assertEqual((expected["sourceReceipts"], expected["sourceObjects"]), (28, 24))
            target = archive / "library-sessional-papers"
            self.assertEqual((target / "latest.json").read_bytes(), body)
            inventory = target / "sources" / "inventories" / "library-sessional-papers" / f"{expected['manifestSha256']}.json"
            self.assertEqual(inventory.read_bytes(), body)
            for digest in objects:
                self.assertEqual((target / "sources" / "objects" / digest[:2] / digest).read_bytes(), objects[digest])
            args = run_command.call_args.args
            self.assertIn(str(parliament.LIBRARY_SESSIONAL_PAPERS_SCRIPT), args)
            self.assertIn("--output", args)

    def test_unchanged_replay_keeps_prior_verified_publication(self):
        with tempfile.TemporaryDirectory() as temporary:
            archive = Path(temporary) / "archive"
            archive.mkdir()
            packet, objects = library_sessional_packet()
            first_body = json.dumps(packet, sort_keys=True).encode()
            later, _ = library_sessional_packet(observed_at="2026-12-05T00:57:00+00:00")
            second_body = json.dumps(later, sort_keys=True).encode()
            self.assertNotEqual(first_body, second_body)
            with patch.object(parliament, "replay_library_sessional_papers",
                              side_effect=replay_library_receipt):
                with patch.object(parliament, "command", side_effect=write_library_candidate(first_body, objects)):
                    first = parliament.library_sessional_papers(archive)
                latest = archive / "library-sessional-papers" / "latest.json"
                retained = latest.read_bytes()
                with patch.object(parliament, "command", side_effect=write_library_candidate(second_body, objects)):
                    second = parliament.library_sessional_papers(archive)

            self.assertEqual(first["status"], "verified")
            self.assertEqual(second, {"scope": parliament.LIBRARY_SESSIONAL_PAPERS_SCOPE, "complete": True,
                                      "status": "unchanged", "publication": first["publication"]})
            self.assertEqual(latest.read_bytes(), retained)

    def test_failed_replay_preserves_prior_verified_archive(self):
        with tempfile.TemporaryDirectory() as temporary:
            archive = Path(temporary) / "archive"
            packet, objects = library_sessional_packet()
            body = json.dumps(packet, sort_keys=True).encode()
            target = retain_library_archive(archive, body, objects)
            latest = target / "latest.json"
            previous = parliament.library_sessional_paper_publication(body)
            candidate, candidate_objects = library_sessional_packet(revision="b")
            candidate_body = json.dumps(candidate, sort_keys=True).encode()
            with (patch.object(parliament, "command",
                               side_effect=write_library_candidate(candidate_body, candidate_objects)),
                  patch.object(parliament, "replay_library_sessional_papers",
                               side_effect=ValueError("replayed PDF bytes differ"))):
                result = parliament.library_sessional_papers(archive)

            self.assertEqual(result["status"], "degraded")
            self.assertEqual(result["lastVerified"], previous)
            self.assertIn("replayed PDF bytes differ", result["reason"])
            self.assertEqual(latest.read_bytes(), body)

    def test_failed_acquisition_keeps_base_publication_complete(self):
        with tempfile.TemporaryDirectory() as temporary:
            workspace = Path(temporary)
            archive = workspace / "archive"
            packet, objects = library_sessional_packet()
            body = json.dumps(packet, sort_keys=True).encode()
            target = retain_library_archive(archive, body, objects)
            latest = target / "latest.json"
            previous = parliament.library_sessional_paper_publication(body)

            with (
                patch.object(parliament, "WORKSPACE", workspace),
                patch.object(parliament, "Archive") as archive_transport,
                patch.object(parliament, "acquire"),
                patch.object(parliament, "verify_archive", return_value=({key: {} for key in range(7)}, 2)),
                patch.object(parliament, "check_serving", return_value=2),
                patch.object(parliament, "bill_details", return_value={"status": "verified"}),
                patch.object(parliament, "command", side_effect=ValueError("Library source unavailable")),
            ):
                result = parliament.refresh({"inputState": {"key": "seed"}, "scheduledTime": 1795739820000})

            self.assertEqual(latest.read_bytes(), body)
            self.assertEqual(result["state"], archive_transport.return_value.snapshot.return_value)
            report = archive_transport.return_value.document.call_args.args[1]
            self.assertIs(report["complete"], True)
            self.assertEqual(report["verifiedCollections"], 7)
            self.assertEqual(report["billDetails"], {"status": "verified"})
            self.assertEqual(report["librarySessionalPapers"]["lastVerified"], previous)
            self.assertEqual(report["librarySessionalPapers"]["status"], "degraded")
            self.assertIn("Library source unavailable", report["librarySessionalPapers"]["reason"])


if __name__ == "__main__":
    unittest.main()
