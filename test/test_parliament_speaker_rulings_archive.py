"""Keep the House Speaker catalogue and its retained citation originals verified."""

from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import ANY, call, patch


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "services" / "parliament" / "run.py"
SPEC = importlib.util.spec_from_file_location("parliament_speaker_archive", SCRIPT)
parliament = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(parliament)

CITATIONS = {"citedEditions": 2, "originalsVerified": 2, "sittingsVerified": 1}


def edition(language, published, identity=10, publication=123):
    heading = ("45th Parliament, 1st Session" if language == "en" else
               "45<sup>e </sup>législature, 1<sup>re </sup>session")
    return f"""<div><h2>{heading}</h2><div class="panel-group">
      <div class="ruling-entry">
        <a class="ruling-link" href="https://www.ourcommons.ca/DocumentViewer/{language}/{publication}#Int-{identity}">Title</a>
        <span class="ruling-date">{published}</span>
      </div>
    </div></div>""".encode()


def pages_for(identity=10, publication=123):
    return {
        "https://www.ourcommons.ca/speaker/en/rulings": edition("en", "June 1, 2026", identity, publication),
        "https://www.noscommunes.ca/speaker/fr/decisions": edition(
            "fr", "1<sup>er</sup> juin 2026", identity, publication),
    }


def citation_controls(target, identity=10, publication=123, sitting=7):
    """Retain one publisher original per language for the fixture catalogue."""
    controls = target / "citation-controls"
    controls.mkdir(parents=True, exist_ok=True)
    sources = []
    for language in ("en", "fr"):
        body = f'<html><body><div id="Int-{identity}"></div></body></html>'.encode()
        digest = sha256(body).hexdigest()
        (controls / f"{digest}.html").write_bytes(body)
        sources.append({
            "language": language,
            "publisherPublicationId": str(publication),
            "originalUrl": f"https://www.ourcommons.ca/DocumentViewer/{language}/{publication}",
            "resolvedUrl": f"https://www.ourcommons.ca/documentviewer/{language}/45-1/house/sitting-{sitting}/hansard",
            "sha256": digest,
            "bytes": len(body),
        })
    ledger = {"observedAt": "2026-11-29T01:47:45+00:00", "sources": sources}
    (controls / "full-citation-coverage.json").write_text(json.dumps(ledger))
    return controls


def write_candidate(pages):
    collector = parliament.runpy.run_path(str(parliament.HOUSE_SPEAKER_RULINGS_SCRIPT))

    def run(*args, **kwargs):
        output = Path(args[args.index("--output") + 1])
        collector["archive_inventory"](output, None, collector["collect"], pages.__getitem__)

    return run


class HouseSpeakerRulingsPublicationTest(unittest.TestCase):
    def packet(self, **overrides):
        record = {"speechInterventionId": "10", "publisherPublicationId": "123",
                  "date": "2026-06-01", "title": "Title",
                  "citationUrl": "https://www.ourcommons.ca/DocumentViewer/en/123#Int-10"}
        french = {**record, "citationUrl": "https://www.ourcommons.ca/DocumentViewer/fr/123#Int-10"}
        packet = {
            "schemaVersion": 1,
            "collection": "house-speaker-rulings",
            "session": "45-1",
            "observedAt": "2026-11-29T01:44:51+00:00",
            "editions": {"en": {"10": record}, "fr": {"10": french}},
            "coverage": {"complete": True, "scope": "Publisher 45-1 catalogue and cited intervention IDs",
                         "rulingsByLanguage": {"en": 1, "fr": 1},
                         "firstRuling": "2026-06-01", "lastRuling": "2026-06-01"},
            "sources": [],
        }
        packet.update(overrides)
        return packet

    def test_publication_validation_includes_citation_replay_counts(self):
        body = json.dumps(self.packet()).encode()
        publication = parliament.house_speaker_rulings_publication(body, CITATIONS)
        self.assertEqual(publication, {
            "manifest": "house-speaker-rulings/latest.json",
            "manifestSha256": sha256(body).hexdigest(),
            "rulingsByLanguage": {"en": 1, "fr": 1},
            "firstRuling": "2026-06-01",
            "lastRuling": "2026-06-01",
            **CITATIONS,
        })
        with self.assertRaisesRegex(ValueError, "does not cover"):
            parliament.house_speaker_rulings_publication(
                body, {**CITATIONS, "citedEditions": 1})
        with self.assertRaisesRegex(ValueError, "editions or coverage disagree"):
            parliament.house_speaker_rulings_publication(
                json.dumps(self.packet(coverage={"complete": True, "rulingsByLanguage": {"en": 2, "fr": 1},
                                                 "firstRuling": "2026-06-01",
                                                 "lastRuling": "2026-06-01"})).encode(), CITATIONS)


class HouseSpeakerRulingsArchiveTest(unittest.TestCase):
    def test_unchanged_replay_keeps_prior_verified_publication(self):
        with tempfile.TemporaryDirectory() as temporary:
            archive = Path(temporary) / "archive"
            target = archive / parliament.HOUSE_SPEAKER_RULINGS_ROOT
            target.mkdir(parents=True)
            citation_controls(target)
            pages = pages_for()
            with patch.object(parliament, "command", side_effect=write_candidate(pages)):
                first = parliament.house_speaker_rulings(archive)
                latest = target / "latest.json"
                retained = latest.read_bytes()
                second = parliament.house_speaker_rulings(archive)

            self.assertEqual(first["status"], "verified")
            self.assertEqual(first["publication"]["citedEditions"], 2)
            self.assertEqual(first["publication"]["originalsVerified"], 2)
            self.assertEqual(first["publication"]["sittingsVerified"], 1)
            self.assertEqual(second, {"scope": parliament.HOUSE_SPEAKER_RULINGS_SCOPE, "complete": True,
                                      "status": "unchanged", "publication": first["publication"]})
            self.assertEqual(latest.read_bytes(), retained)
            self.assertEqual(parliament.verify_house_speaker_rulings(archive)["publication"],
                             first["publication"])

    def test_new_citation_fails_closed_and_preserves_last_good_publication(self):
        with tempfile.TemporaryDirectory() as temporary:
            archive = Path(temporary) / "archive"
            target = archive / parliament.HOUSE_SPEAKER_RULINGS_ROOT
            target.mkdir(parents=True)
            citation_controls(target)
            with patch.object(parliament, "command", side_effect=write_candidate(pages_for())):
                first = parliament.house_speaker_rulings(archive)
            latest = target / "latest.json"
            retained = latest.read_bytes()

            with patch.object(parliament, "command", side_effect=write_candidate(pages_for(identity=11))):
                degraded = parliament.house_speaker_rulings(archive)

            self.assertEqual(degraded["status"], "degraded")
            self.assertIs(degraded["complete"], False)
            self.assertEqual(degraded["lastVerified"], first["publication"])
            self.assertIn("citation", degraded["reason"])
            self.assertEqual(latest.read_bytes(), retained)
            self.assertEqual(json.loads((target / "publication.json").read_bytes()),
                             first["publication"])

    def test_failed_acquisition_preserves_prior_publication(self):
        with tempfile.TemporaryDirectory() as temporary:
            archive = Path(temporary) / "archive"
            target = archive / parliament.HOUSE_SPEAKER_RULINGS_ROOT
            target.mkdir(parents=True)
            citation_controls(target)
            with patch.object(parliament, "command", side_effect=write_candidate(pages_for())):
                first = parliament.house_speaker_rulings(archive)
            latest = target / "latest.json"
            retained = latest.read_bytes()
            with patch.object(parliament, "command", side_effect=RuntimeError("publisher HTTP 503")):
                degraded = parliament.house_speaker_rulings(archive)
            self.assertEqual(degraded["status"], "degraded")
            self.assertEqual(degraded["lastVerified"], first["publication"])
            self.assertIn("publisher HTTP 503", degraded["reason"])
            self.assertEqual(latest.read_bytes(), retained)

    def test_new_citation_degrades_house_phase_while_base_report_remains_complete(self):
        with tempfile.TemporaryDirectory() as temporary:
            workspace = Path(temporary)
            archive = workspace / "archive"
            target = archive / parliament.HOUSE_SPEAKER_RULINGS_ROOT
            target.mkdir(parents=True)
            citation_controls(target)
            with patch.object(parliament, "command", side_effect=write_candidate(pages_for())):
                first = parliament.house_speaker_rulings(archive)
            latest = target / "latest.json"
            retained = latest.read_bytes()
            with (
                patch.object(parliament, "WORKSPACE", workspace),
                patch.object(parliament, "Archive") as transport,
                patch.object(parliament, "acquire"),
                patch.object(parliament, "verify_archive", return_value=({"bills": {}}, 1)),
                patch.object(parliament, "check_serving", return_value=2),
                patch.object(parliament, "bill_details", return_value={"status": "verified"}),
                patch.object(parliament, "sessional_papers", return_value={"status": "verified"}),
                patch.object(parliament, "senate_responses", return_value={"status": "verified"}),
                patch.object(parliament, "library_sessional_papers", return_value={"status": "verified"}),
                patch.object(parliament, "command",
                             side_effect=write_candidate(pages_for(identity=11))),
            ):
                parliament.refresh({"inputState": {"key": "seed"}, "scheduledTime": 1795739820000})
            report = transport.return_value.document.call_args.args[1]
            self.assertIs(report["complete"], True)
            self.assertEqual(report["houseSpeakerRulings"]["status"], "degraded")
            self.assertEqual(report["houseSpeakerRulings"]["lastVerified"], first["publication"])
            self.assertEqual(latest.read_bytes(), retained)


class ControlsRestoreTest(unittest.TestCase):
    def refresh_with(self, workspace):
        with (
            patch.object(parliament, "WORKSPACE", workspace),
            patch.object(parliament, "Archive") as transport,
            patch.object(parliament, "acquire"),
            patch.object(parliament, "verify_archive", return_value=({"bills": {}}, 1)),
            patch.object(parliament, "check_serving", return_value=2),
            patch.object(parliament, "bill_details", return_value={"status": "verified"}),
            patch.object(parliament, "sessional_papers", return_value={"status": "verified"}),
            patch.object(parliament, "senate_responses", return_value={"status": "verified"}),
            patch.object(parliament, "library_sessional_papers", return_value={"status": "verified"}),
            patch.object(parliament, "house_speaker_rulings",
                         return_value={"status": "degraded", "lastVerified": None}),
        ):
            result = parliament.refresh({"inputState": {"key": "seed"}, "scheduledTime": 1795739820000})
        return transport, result

    def test_missing_citation_ledger_restores_only_the_controls_seed(self):
        with tempfile.TemporaryDirectory() as temporary:
            transport, result = self.refresh_with(Path(temporary))
            self.assertEqual(transport.return_value.restore.call_args_list, [
                call({"key": "seed"}),
                call(parliament.HOUSE_SPEAKER_RULINGS_SEED,
                     allowed=(parliament.HOUSE_SPEAKER_RULINGS_SEED_ROOT,)),
            ])
            self.assertEqual(result["state"], transport.return_value.snapshot.return_value)
            report = transport.return_value.document.call_args.args[1]
            self.assertIs(report["complete"], True)
            self.assertEqual(report["houseSpeakerRulings"],
                             {"status": "degraded", "lastVerified": None})

    def test_retained_citation_ledger_does_not_restore_the_seed(self):
        with tempfile.TemporaryDirectory() as temporary:
            workspace = Path(temporary)
            ledger = workspace / "archive" / parliament.HOUSE_SPEAKER_RULINGS_LEDGER
            ledger.parent.mkdir(parents=True)
            ledger.write_text("{}")
            transport, _ = self.refresh_with(workspace)
            self.assertEqual(transport.return_value.restore.call_args_list, [call({"key": "seed"})])


class ArchiveRestoreCompatibilityTest(unittest.TestCase):
    def test_allowed_defaults_to_the_whole_archive_and_can_be_narrowed(self):
        sys.path.insert(0, str(ROOT / "services" / "weekly-archive"))
        import runtime

        body = runtime.canonical({"schemaVersion": 1})
        state = {"key": "weekly/parliament/manifests/test.json",
                 "sha256": runtime.digest(body), "bytes": len(body)}
        with tempfile.TemporaryDirectory() as temporary:
            archive = runtime.Archive("http://archive.invalid/", Path(temporary), "weekly/parliament")
            with (patch.object(runtime, "restore") as restore,
                  patch.object(archive, "read", return_value=body)):
                archive.restore(state)
                archive.restore(state, allowed=("archive/house-speaker-rulings/citation-controls",))
                self.assertEqual([entry.kwargs for entry in restore.call_args_list], [
                    {"allowed": ("archive",), "prefix": "weekly/parliament"},
                    {"allowed": ("archive/house-speaker-rulings/citation-controls",),
                     "prefix": "weekly/parliament"},
                ])


class ControlsBootstrapTest(unittest.TestCase):
    def test_controls_only_mode_copies_verifies_and_publishes_only_the_controls_root(self):
        spec = importlib.util.spec_from_file_location(
            "bootstrap_parliament", ROOT / "scripts" / "bootstrap-parliament.py")
        bootstrap_parliament = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(bootstrap_parliament)
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            source = base / "source"
            (source / "citation-controls").mkdir(parents=True)
            (source / "citation-controls" / "full-citation-coverage.json").write_text("{}")
            (source / "archive").mkdir()
            (source / "archive" / "latest.json").write_text("{}")
            workspace = base / "workspace"
            workspace.mkdir()
            fake = type("Rulings", (), {"verify_citations": staticmethod(
                lambda manifest, controls: bootstrap_parliament.EXPECTED_CITATIONS)})()
            fake_spec = type("Spec", (), {})()
            fake_spec.loader = type("Loader", (), {"exec_module": lambda self, module: None})()
            with (patch.object(bootstrap_parliament.importlib.util, "spec_from_file_location",
                               return_value=fake_spec),
                  patch.object(bootstrap_parliament.importlib.util, "module_from_spec", return_value=fake),
                  patch.object(bootstrap_parliament.bootstrap, "publish", return_value={"key": "seed"}) as publish):
                ref = bootstrap_parliament.publish_controls(workspace, source, lambda *args: None)
            self.assertTrue((workspace / bootstrap_parliament.CONTROLS_ROOT
                             / "full-citation-coverage.json").is_file())
            self.assertEqual(publish.call_args, call(
                workspace, 3, unittest.mock.ANY,
                roots=("archive/house-speaker-rulings/citation-controls",),
                prefix=bootstrap_parliament.PREFIX))
            self.assertEqual(ref, {"key": "seed"})


if __name__ == "__main__":
    unittest.main()