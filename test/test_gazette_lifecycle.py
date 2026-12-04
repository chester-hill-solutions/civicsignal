from datetime import date, timedelta
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

SERVICE = Path(__file__).resolve().parents[1] / "services" / "gazette" / "lifecycle.py"
SPEC = importlib.util.spec_from_file_location("gazette_lifecycle", SERVICE)
lifecycle = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(lifecycle)
collector = lifecycle.lifecycle


def html(language, title, content, issued=None):
    meta = f'<meta name="dcterms.issued" content="{issued}">' if issued else ''
    return f'<html lang="{language}"><head>{meta}</head><main><h1>{title}</h1>{content}</main></html>'.encode()


def local(day, language):
    value = date.fromisoformat(day)
    if language == "en":
        return f"{collector.MONTHS['en'][value.month - 1]} {value.day}, {value.year}"
    return f"{value.day} {collector.MONTHS['fr'][value.month - 1]} {value.year}"


def annual_index(language, rows):
    annual = f"{collector.ORIGIN}/rp-pr/p2/2026/index-{collector.CODES[language]}.html"
    body = "".join(f'<tr><td data-order="{day}"></td><td>{label}</td><td>{registration}</td>'
                   f'<td>{statutory}</td><td><a href="{collector.issue_url(2, day, language)}">Issue</a></td>'
                   '<td></td></tr>' for day, label, registration, statutory in rows)
    return annual, html(language, "Catalogue", "<table>" + body + "</table>")


def fixture(*issues):
    """Build one bilingual year fixture. Each issue is (day, number, statutory, proposal_day)."""
    files = {}
    for language, code in collector.CODES.items():
        english = language == "en"
        rows = []
        for day, number, statutory, proposal_day in issues:
            registration = f"{'SOR' if english else 'DORS'}/2026-{number}"
            label = "Regular edition" if english else "Édition régulière"
            statutory_id = "" if statutory is None else (
                f"SI/2026-{statutory}" if english else f"TR/2026-{statutory}")
            rows.append((day, label, registration, statutory_id or "n/a"))

            title = f"Test Regulations {number}"
            volume = (f"Canada Gazette, Part II, Volume 160, Number {number}" if english else
                      f"La Gazette du Canada, Partie II, volume 160, numéro {number}")
            index = collector.issue_url(2, day, language)
            article = index.replace("index-", f"sor-dors{number}-")
            files[index] = html(language, volume + ": Index",
                                f'<ul><li><a href="sor-dors{number}-{code}.html">{title}</a> {registration}</li></ul>')
            label_text = "Registration" if english else "Enregistrement"
            registered = local((date.fromisoformat(day) - timedelta(days=7)).isoformat(), language)
            body = f"<p>{label_text}</p><p>{registration} {registered}</p>"
            if proposal_day:
                cited = (f"The proposed Regulations were published in the Canada Gazette, Part I, "
                         f"on {local(proposal_day, 'en')}." if english else
                         "Le projet a fait l’objet d’une publication préalable dans la Partie I "
                         f"de la Gazette du Canada le {local(proposal_day, 'fr')}.")
                body += f"<p>{cited}</p>"
            files[article] = html(language, f"{title}: {registration}", body, issued=day)
            if proposal_day:
                prior_index = collector.issue_url(1, proposal_day, language)
                prior_article = (f"{collector.ORIGIN}/rp-pr/p1/{proposal_day[:4]}/{proposal_day}/"
                                 f"html/reg1-{code}.html")
                proposal_volume = ("Canada Gazette, Part I, Volume 160, Number 9" if english else
                                   "La Gazette du Canada, Partie I, volume 160, numéro 9")
                files[prior_index] = html(language, proposal_volume + ": Index",
                                          f'<p>{local(proposal_day, language)}</p>'
                                          f'<a href="./reg1-{code}.html">{title}</a>')
                files[prior_article] = html(language, f"{proposal_volume}: {title}", "<p>Draft</p>")
        annual, body = annual_index(language, rows)
        files[annual] = body
    return files


class GazetteLifecycleCadenceTests(unittest.TestCase):
    def test_checkpoint_replays_and_a_second_run_is_idempotent(self):
        day = "2026-12-02"
        files = fixture((day, 245, 74, None))
        with TemporaryDirectory() as sandbox:
            root = Path(sandbox) / "lifecycle"
            report = lifecycle.run(root, since="2026-11-19", through=day, fetch=files.__getitem__, version=4)
            self.assertTrue(report["coverage"]["complete"])
            self.assertEqual([issue["issueDate"] for issue in report["issues"]], [day])
            self.assertEqual([record["id"] for record in report["records"]], ["SOR/2026-245"])
            self.assertEqual(report["records"][0]["titles"]["fr"], "Test Regulations 245")
            self.assertEqual(report["issues"][0]["statutoryInstruments"]["declared"],
                             {"en": ["SI/2026-74"], "fr": ["TR/2026-74"]})
            self.assertFalse(report["issues"][0]["statutoryInstruments"]["verified"])
            checkpoint = json.loads((root / "checkpoint.json").read_bytes())
            self.assertEqual(checkpoint["lastVerifiedIssue"], day)
            self.assertEqual(checkpoint["issuesVerified"], 1)
            manifest = (root / day / "latest.json").read_bytes()
            self.assertEqual(checkpoint["lastVerifiedManifestSha256"], sha256(manifest).hexdigest())

            requested = []
            archived = set(files) - {url for url in files if "/p2/2026/index-" in url}

            def offline(url):
                requested.append(url)
                self.assertNotIn(url, archived)
                return files[url]

            repeated = lifecycle.run(root, through=day, fetch=offline, version=4)
            self.assertEqual(repeated["window"]["newIssues"], [])
            self.assertEqual(repeated["checkpoint"]["lastVerifiedIssue"], day)
            self.assertEqual(repeated["records"], report["records"])
            self.assertEqual((root / day / "latest.json").read_bytes(), manifest)
            self.assertEqual(requested, [])
            self.assertEqual(json.loads((root / "checkpoint.json").read_bytes()), checkpoint)

            manifest_path = root / day / "latest.json"
            manifest_path.write_bytes(manifest.replace(b"Test Regulations 245", b"Tampered 245"))
            with self.assertRaisesRegex(ValueError, "checkpoint manifest hash differs"):
                lifecycle.run(root, through=day, fetch=offline, version=4)

    def test_bounded_window_advances_one_issue_at_a_time(self):
        first, second = "2026-11-25", "2026-12-02"
        files = fixture((first, 240, None, None), (second, 245, None, None))
        with TemporaryDirectory() as sandbox:
            root = Path(sandbox) / "lifecycle"
            report = lifecycle.run(root, since="2026-11-18", through=second, fetch=files.__getitem__,
                                   version=4, max_issues=1)
            self.assertEqual([issue["issueDate"] for issue in report["issues"]], [first])
            self.assertEqual(report["window"]["remainingInWindow"], 1)
            self.assertEqual(report["checkpoint"]["issuesVerified"], 1)
            report = lifecycle.run(root, through=second, fetch=files.__getitem__, version=4, max_issues=1)
            self.assertEqual([issue["issueDate"] for issue in report["issues"]], [first, second])
            self.assertEqual(report["window"]["newIssues"], [second])
            self.assertEqual(report["checkpoint"]["issuesVerified"], 2)
            self.assertEqual([record["id"] for record in report["records"]],
                             ["SOR/2026-240", "SOR/2026-245"])

    def test_report_links_a_verified_proposal_to_both_language_editions(self):
        day, draft = "2026-12-02", "2026-02-28"
        files = fixture((day, 245, None, draft))
        with TemporaryDirectory() as sandbox:
            root = Path(sandbox) / "lifecycle"
            report = lifecycle.run(root, since="2026-11-19", through=day, fetch=files.__getitem__, version=5)
            record = report["records"][0]
            self.assertEqual(record["proposalStatus"], "verified-bilingual-proposal")
            self.assertEqual(record["proposal"]["issueDate"], draft)
            self.assertEqual(record["proposal"]["basis"], "cited-date")
            self.assertEqual(set(record["proposal"]["citationUrl"]), {"en", "fr"})
            self.assertEqual(record["proposal"]["titles"]["en"], "Test Regulations 245")
            self.assertTrue(record["proposal"]["citationUrl"]["fr"].endswith("reg1-fra.html"))
            self.assertEqual(report["coverage"]["byLanguage"]["en"]["verifiedProposals"], 1)
            self.assertEqual(report["coverage"]["byLanguage"]["fr"]["verifiedProposals"], 1)

    def test_reconciliation_refuses_a_proposal_pair_on_different_part_one_dates(self):
        edition = {"title": "Test",
                   "citationUrl": "https://gazette.gc.ca/rp-pr/p2/2026/2026-12-02/html/sor-dors245-eng.html",
                   "registeredAt": "2026-12-01", "impactAnalysisHeading": None, "commencementClauses": [],
                   "prepublicationReferences": {}}
        row = {"id": "SOR/2026-245", "publishedAt": "2026-12-02",
               "editions": {"en": edition, "fr": {**edition, "citationUrl": edition["citationUrl"].replace("eng", "fra")}},
               "proposalStatus": "verified-bilingual-proposal",
               "proposalEditions": {
                   "en": {"title": "Test", "citationUrl": "https://gazette.gc.ca/rp-pr/p1/2026/2026-02-28/html/reg1-eng.html"},
                   "fr": {"title": "Test", "citationUrl": "https://gazette.gc.ca/rp-pr/p1/2026/2026-03-01/html/reg1-fra.html"}}}
        with self.assertRaisesRegex(ValueError, "different Part I dates"):
            lifecycle.lifecycle_record(row)

    def test_calendar_must_agree_across_languages(self):
        english = fixture(("2026-12-02", 245, None, None))[
            "https://gazette.gc.ca/rp-pr/p2/2026/index-eng.html"]
        french = fixture(("2026-11-25", 240, None, None))[
            "https://gazette.gc.ca/rp-pr/p2/2026/index-fra.html"]

        def fetch(url):
            return english if url.endswith("index-eng.html") else french

        with self.assertRaisesRegex(ValueError, "calendar disagrees"):
            lifecycle.discover(fetch, "2026-11-01", "2026-12-31")

    def test_service_phase_publishes_the_read_model_and_preserves_the_checkpoint_on_failure(self):
        run_spec = importlib.util.spec_from_file_location(
            "gazette_run", Path(__file__).resolve().parents[1] / "services" / "gazette" / "run.py")
        service = importlib.util.module_from_spec(run_spec)
        run_spec.loader.exec_module(service)
        day = "2026-12-02"
        files = fixture((day, 245, 74, None))
        published = []

        class Storage:
            def document(self, folder, data):
                body = (json.dumps(data, sort_keys=True, indent=2) + "\n").encode()
                reference = {"key": f"weekly/gazette/{folder}/{sha256(body).hexdigest()}.json",
                             "sha256": sha256(body).hexdigest(), "bytes": len(body)}
                published.append(reference)
                return reference

        def offline_command(*args, **options):
            if "--root" in args:
                at = args.index("--root")
                return json.dumps(lifecycle.run(args[at + 1], since=args[at + 3], through=args[at + 5],
                                                max_issues=int(args[at + 7]), version=4))
            if "--verify-archive" in args:
                return json.dumps(lifecycle.verify_issue(Path(args[args.index("--verify-archive") + 1]).parents[1],
                                                         day)["receipt"] | {"collection": collector.COLLECTION})
            raise AssertionError(args)

        with TemporaryDirectory() as sandbox:
            archive = Path(sandbox)
            lifecycle.run(archive / "lifecycle", since="2026-11-19", through=day, fetch=files.__getitem__, version=4)
            checkpoint = (archive / "lifecycle" / "checkpoint.json").read_bytes()
            with patch.object(service, "command", offline_command):
                outcome = service.lifecycle_phase(archive, Storage(), day)
            self.assertTrue(outcome["complete"])
            self.assertEqual(outcome["status"], "unchanged")
            self.assertEqual(outcome["checkpoint"]["lastVerifiedIssue"], day)
            self.assertEqual(published[0]["key"], f"weekly/gazette/reports/{published[0]['sha256']}.json")
            self.assertEqual(json.loads((archive / "lifecycle" / "checkpoint.json").read_bytes()),
                             json.loads(checkpoint))
            with patch.object(service, "command", side_effect=RuntimeError("publisher timeout")):
                failed = service.lifecycle_phase(archive, Storage(), "2026-12-09")
            self.assertFalse(failed["complete"])
            self.assertEqual(failed["status"], "degraded")
            self.assertEqual(failed["lastVerified"]["lastVerifiedIssue"], day)
            self.assertEqual((archive / "lifecycle" / "checkpoint.json").read_bytes(), checkpoint)

    def test_empty_statutory_cell_on_an_annual_index_declares_nothing(self):
        day = "2026-12-02"
        for language in ("en", "fr"):
            label = "Regular edition" if language == "en" else "Édition régulière"
            prefix = collector.STATUTORY_PREFIX[language]
            registration = "SOR/2026-245" if language == "en" else "DORS/2026-245"
            _, body = annual_index(language, [(day, label, registration, f"{prefix}/2026-")])
            self.assertEqual(lifecycle.declared_statutory(body, "2026", day, language), [])

    def test_cold_start_requires_an_explicit_lower_bound(self):
        with TemporaryDirectory() as sandbox:
            with self.assertRaisesRegex(ValueError, "since is required"):
                lifecycle.run(Path(sandbox) / "lifecycle", through="2026-12-02", fetch=lambda url: b"")


if __name__ == "__main__":
    unittest.main()
