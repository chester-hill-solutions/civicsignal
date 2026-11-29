import importlib.util
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("gazette_regulatory_lifecycle", SCRIPTS / "gazette-regulatory-lifecycle.py")
lifecycle = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(lifecycle)


def html(language, title, content, issued=None):
    meta = f'<meta name="dcterms.issued" content="{issued}">' if issued else ''
    return (f'<html lang="{language}"><head>{meta}</head><main><h1>{title}</h1>{content}</main></html>').encode()


class GazetteLifecycleTests(unittest.TestCase):
    def test_regular_inventory_selects_its_edition_when_an_extra_shares_the_date(self):
        day = "2025-05-21"
        issue = lifecycle.issue_url(2, day, "en")
        contents = (f'<table><tr><td data-order="{day}"></td><td>Extra</td><td>n/a</td>'
                    '<td>SI/2025-61</td><td><a href="extra.html">Extra</a></td><td></td></tr>'
                    f'<tr><td data-order="{day}"></td><td>Regular edition</td><td>SOR/2025-125</td>'
                    f'<td>n/a</td><td><a href="{issue}">Regular</a></td><td></td></tr></table>')
        self.assertEqual(lifecycle.index_expected_ids(html("en", "Calendar", contents), "2025", day, "en"),
                         {("2025", 125)})

    def test_printed_erratum_header_resolves_missing_table_marker(self):
        printed = b"""Published annually beginning on January 1, 2025.
Vol. 159, No. 8 Canada Gazette Part II OTTAWA, Wednesday, April 9, 2025
Vol. 159, no 8 Gazette du Canada Partie II OTTAWA, LE mercredi 9 avril 2025
\fErratum
SOR/2025-55
Erratum
DORS/2025-55
TABLE OF CONTENTS SOR: Statutory Instruments (Regulations)
SOR/2025-55 27/02/25 3013 e
SOR/2025-109 18/03/25 2751
DORS/2025-55 27/02/25 3013
DORS/2025-109 18/03/25 2751
"""
        with patch.object(lifecycle.subprocess, "run") as extract:
            extract.return_value.returncode = 0
            extract.return_value.stdout = printed
            inventory = lifecycle.issue_pdf_inventory(b"%PDF-", "2025-04-09", 159, 8)
        self.assertEqual(inventory, {("2025", 55): "erratum", ("2025", 109): "registration"})

    def test_french_only_correction_retains_the_english_availability_notice(self):
        day = "2024-01-03"
        en = lifecycle.issue_url(2, day, "en")
        fr = lifecycle.issue_url(2, day, "fr")
        sources = {
            en: html("en", "Index", ""),
            fr: html("fr", "Index", '<a href="erratum-errata-fra.html">Erratum</a>'),
            en.replace("index-", "erratum-errata-"): html(
                "en", "SOR/2023-240: Erratum", "<p>Note: This erratum is published in French only.</p>"),
            fr.replace("index-", "erratum-errata-"): html(
                "fr", "Règlement : Erratum", "<p>ErratumDORS/2023-240</p>"),
        }
        corrections, coverage = lifecycle.named_errata(day, sources.__getitem__)
        self.assertEqual([(row["id"], row["language"]) for row in corrections], [("SOR/2023-240", "fr")])
        self.assertEqual([(row["id"], row["language"], row["status"]) for row in coverage],
                         [("SOR/2023-240", "en", "publisher-declared-french-only")])

    def test_requires_a_matching_proposal_date_and_title_in_both_languages(self):
        day = "2026-06-03"
        draft = "2026-02-28"
        files = {}
        for lang, code in lifecycle.CODES.items():
            en = lang == "en"
            title = "Ontario Drains Regulations" if en else "Règlement sur les drains de l’Ontario"
            registration = "SOR/2026-88" if en else "DORS/2026-88"
            label = "Registration" if en else "Enregistrement"
            date_label = "May 25, 2026" if en else "25 mai 2026"
            proposal_label = "February 28, 2026" if en else "28 février 2026"
            volume = "Canada Gazette, Part II, Volume 160, Number 11" if en else "La Gazette du Canada, Partie II, volume 160, numéro 11"
            proposal_volume = "Canada Gazette, Part I, Volume 160, Number 9" if en else "La Gazette du Canada, Partie I, volume 160, numéro 9"
            annual = f'{lifecycle.ORIGIN}/rp-pr/p2/2026/index-{code}.html'
            issue_url = lifecycle.issue_url(2, day, lang)
            article = f'{lifecycle.ORIGIN}/rp-pr/p2/2026/{day}/html/sor-dors88-{code}.html'
            prior_index = lifecycle.issue_url(1, draft, lang)
            prior_article = f'{lifecycle.ORIGIN}/rp-pr/p1/2026/{draft}/html/reg1-{code}.html'
            regular = "Regular edition" if en else "Édition régulière"
            cited = ("The proposed Regulations were published in the Canada Gazette, Part I, on February 28, 2026."
                     if en else "Le projet a fait l’objet d’une publication préalable dans la Partie I de la Gazette du Canada le 28 février 2026.")
            files[annual] = html(lang, volume, f'<table><tr><td data-order="{day}"></td><td>{regular}</td>'
                                 f'<td>{registration}</td><td></td><td><a href="{issue_url}">Issue</a></td><td></td></tr></table>')
            files[issue_url] = html(lang, volume + ": Index", f'<ul><li><a href="sor-dors88-fra.html">{title}</a> {registration}</li></ul>')
            files[article] = html(lang, f'{title}: {registration}',
                                  f'<p>{label}</p><p>{registration} {date_label}</p><p>{cited}</p>', issued=day)
            files[prior_index] = html(lang, proposal_volume + ": Index",
                                      f'<p>{proposal_label}</p><a href="./reg1-{code}.html">{title}</a>')
            files[prior_article] = html(lang, f'{proposal_volume}: {title}', '<p>Draft</p>')

        output = lifecycle.collect(day, files.__getitem__)
        record = output['records'][0]
        self.assertEqual(record['proposalStatus'], 'verified-bilingual-proposal')
        self.assertEqual(record['editions']['fr']['registeredAt'], '2026-05-25')
        self.assertTrue(record['editions']['en']['indexedArticleUrl'].endswith('-fra.html'))
        self.assertTrue(record['editions']['en']['citationUrl'].endswith('-eng.html'))

        french_final = record['editions']['fr']['citationUrl']
        original_french = files[french_final]
        files[french_final] = original_french.replace("publication préalable".encode(), b"consultation publique")
        self.assertEqual(lifecycle.collect(day, files.__getitem__, version=4)['records'][0]['proposalStatus'],
                         'unresolved-part-one-reference')
        recovered = lifecycle.collect(day, files.__getitem__, version=5)['records'][0]
        self.assertEqual(recovered['proposalResolution']['basis'], 'cited-date-with-paired-proposal-titles')
        self.assertEqual(recovered['proposalEditions'], record['proposalEditions'])
        french_index = lifecycle.issue_url(1, draft, 'fr')
        original_index = files[french_index]
        files[french_index] = original_index.replace("drains de l’Ontario".encode(), "canaux de l’Ontario".encode())
        self.assertEqual(lifecycle.collect(day, files.__getitem__, version=5)['records'][0]['proposalStatus'],
                         'unresolved-part-one-reference')

        english_final = record['editions']['en']['citationUrl']
        original_english = files[english_final]
        english_proposal = record['proposalEditions']['en']['citationUrl']
        french_proposal = record['proposalEditions']['fr']['citationUrl']
        original_proposal = files[french_proposal]
        files[french_proposal] = original_proposal.replace("drains de l’Ontario".encode(), "canaux de l’Ontario".encode())
        files[english_final] = original_english.replace(b"Canada Gazette, Part I",
            f'<a href="{english_proposal}">Canada Gazette, Part I</a>'.encode())
        files[french_final] = original_french.replace(b"Partie I de la Gazette du Canada",
            f'<a href="{french_proposal}">Partie I de la Gazette du Canada</a>'.encode())
        renamed = lifecycle.collect(day, files.__getitem__, version=5)['records'][0]
        self.assertEqual(renamed['proposalResolution']['basis'], 'both-final-editions-cite-proposal-article')
        self.assertIn('canaux', renamed['proposalEditions']['fr']['title'])

        files[french_index] = original_index
        files[french_proposal] = original_proposal
        files[english_final] = original_english
        files[french_final] = original_french

        with TemporaryDirectory() as sandbox:
            path = Path(sandbox) / 'latest.json'
            lifecycle.archive_issue(path, day, files.__getitem__, version=5)
            receipt = lifecycle.replay_issue(path)
            self.assertEqual(receipt['sourcesVerified'], len(files))
            last_verified = path.read_bytes()
            files[french_index] = b'Nous ne pouvons trouver cette page Web (erreur 404)'
            with self.assertRaisesRegex(ValueError, 'refresh lost a previously verified proposal'):
                lifecycle.archive_issue(path, day, files.__getitem__, version=5)
            self.assertEqual(path.read_bytes(), last_verified)
            files[french_index] = original_index
            files[lifecycle.issue_url(2, day, 'fr')] = b'<html lang="fr"><main><h1>Broken</h1></main></html>'
            with self.assertRaisesRegex(ValueError, 'Unrecognized Part II issue heading'):
                lifecycle.archive_issue(path, day, files.__getitem__, version=5)
            self.assertEqual(path.read_bytes(), last_verified)

    def test_unrelated_date_without_positive_prepublishing_language_does_not_link(self):
        evidence = ["An unrelated discussion of the Canada Gazette, Part I, ran on February 28, 2026.",
                    "An exemption from prepublication in the Canada Gazette, Part I, was sought on March 2, 2026.",
                    "The Regulations were never prepublished in the Canada Gazette, Part I, on February 28, 2026."]
        self.assertEqual(lifecycle.proposal_references(evidence, 'en'), {})
        url = "https://gazette.gc.ca/rp-pr/p1/2026/2026-02-28/html/sor-dors88-eng.html"
        with self.assertRaisesRegex(ValueError, 'Unregistered Gazette lifecycle URL'):
            lifecycle.byte_limit(url)

    def test_new_wording_preserves_the_legacy_replay_rules(self):
        samples = {
            "en": "The proposed amendments to the By-law were published in the Canada Gazette, Part I, on October 11, 2025.",
            "fr": "Les modifications proposées ont été publiées dans la Partie I de la Gazette du Canada le 11 octobre 2025.",
        }
        for language, wording in samples.items():
            with self.subTest(language=language):
                self.assertEqual(lifecycle.proposal_references([wording], language, version=1), {})
                self.assertEqual(lifecycle.proposal_references([wording], language), {"2025-10-11": wording})

    def test_preserves_original_registration_year_and_keeps_erratum_separate(self):
        day = "2026-01-14"
        bodies = {}
        for lang, code in lifecycle.CODES.items():
            en = lang == "en"
            marker = "SOR" if en else "DORS"
            volume = ("Canada Gazette, Part II, Volume 160, Number 1" if en else
                      "La Gazette du Canada, Partie II, volume 160, numéro 1")
            regular = "Regular edition" if en else "Édition régulière"
            registered = "Registration" if en else "Enregistrement"
            stamp = "December 20, 2025" if en else "20 décembre 2025"
            annual = f"{lifecycle.ORIGIN}/rp-pr/p2/2026/index-{code}.html"
            issue = lifecycle.issue_url(2, day, lang)
            original = issue.replace("index-", "sor-dors289-")
            bodies[annual] = html(lang, volume, f'<table><tr><td data-order="{day}"></td><td>{regular}</td>'
                                  f'<td>{marker}/2025-289</td><td></td><td><a href="{issue}">Issue</a></td><td></td></tr></table>')
            correction = '<li><a href="sor-dors285-eng.html">Act</a> SOR/2025-285 erratum</li>' if en else ''
            bodies[issue] = html(lang, volume + ": Index",
                                 f'<ul><li><a href="{original}">Order</a> {marker}/2025-289</li>{correction}</ul>')
            bodies[original] = html(lang, f'Order: {marker}/2025-289',
                                    f'<p>{registered} {marker}/2025-289 {stamp}</p>', issued="2026-01-13")
            if en:
                erratum = issue.replace("index-", "sor-dors285-")
                bodies[erratum] = html(lang, "Act: SOR/2025-285", "<p>Erratum SOR/2025-285</p>")

        report = lifecycle.collect(day, bodies.__getitem__)
        self.assertEqual(len(report["records"]), 1)
        record = report["records"][0]
        self.assertEqual(record["id"], "SOR/2025-289")
        self.assertEqual(record["editions"]["en"]["registeredAt"], "2025-12-20")
        self.assertEqual(record["editions"]["en"]["articleIssueDateDiscrepancy"],
                         {"indexedIssueDate": day, "articleMetadataDate": "2026-01-13"})
        self.assertEqual([(item["id"], item["language"], item["event"]) for item in report["corrections"]],
                         [("SOR/2025-285", "en", "erratum")])

    def test_statutory_instrument_republication_retains_both_editions_under_one_identity(self):
        extra, regular = "2026-06-08", "2026-06-17"
        bodies = {}
        for language, code in lifecycle.CODES.items():
            en = language == "en"
            reference = "SI/2026-29" if en else "TR/2026-29"
            mark_extra, mark_regular = ("Extra", "Regular edition") if en else ("Édition spéciale", "Édition régulière")
            extra_url = f"{lifecycle.ORIGIN}/rp-pr/p2/2026/{extra}-x1/html/si-tr29-{code}.html"
            index = lifecycle.issue_url(2, regular, language)
            regular_url = index.replace("index-", "si-tr29-")
            annual = f"{lifecycle.ORIGIN}/rp-pr/p2/2026/index-{code}.html"
            rows = "".join(f'<tr><td data-order="{day}"></td><td>{kind}</td><td></td><td>{reference}</td>'
                           f'<td><a href="{url}">Issue</a></td><td></td></tr>'
                           for day, kind, url in ((extra, mark_extra, extra_url), (regular, mark_regular, index)))
            bodies[annual] = html(language, "Catalogue", "<table>" + rows + "</table>")
            bodies[index] = html(language, "Issue: Index", f'<ul><li><a href="{regular_url}">Title</a> {reference}</li></ul>')
            header = f"Registration {reference} June 8, 2026" if en else f"Enregistrement {reference} Le 8 juin 2026"
            repeat = "(Published as an Extra on June 8, 2026)" if en else "(Publié en édition spéciale le 8 juin 2026)"
            bodies[extra_url] = html(language, "Title", f"<p>{header}</p>", issued=extra)
            bodies[regular_url] = html(language, "Title", f"<p>{header}</p><p>{repeat}</p>", issued=regular)
        report = lifecycle.collect_statutory("2026", bodies.__getitem__)
        self.assertEqual(report["coverage"]["distinctInstruments"], 1)
        self.assertEqual(report["coverage"]["publicationsPerLanguage"], 2)
        self.assertEqual([entry["issueKind"] for entry in report["records"][0]["publications"]], ["extra", "regular"])
        french_regular = lifecycle.issue_url(2, regular, "fr").replace("index-", "si-tr29-")
        bodies[french_regular] = html("fr", "Title", "<p>Enregistrement TR/2026-29 Le 8 juin 2026</p>", issued=regular)
        with self.assertRaisesRegex(ValueError, "bilingual identity disagrees"):
            lifecycle.collect_statutory("2026", bodies.__getitem__)
