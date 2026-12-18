"""Tests for bilingual consultation metadata and merger review archive replay."""
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "competition-bureau-proceedings.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("competition_bureau_proceedings", SCRIPT)
cb = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(cb)


CONSULTATION_COPY = {
    "en": {
        "heading": "Open and closed consultations",
        "openHeading": "Open consultations",
        "closedHeading": "Closed consultations",
        "emptyOpen": "There are no open consultations at this time.",
    },
    "fr": {
        "heading": "Consultations ouvertes et fermées",
        "openHeading": "Consultations ouvertes",
        "closedHeading": "Consultations terminées",
        "emptyOpen": "Il n'y a pas de consultations ouvertes présentement.",
    },
}


def consultation_detail(title, opened, closed, links=""):
    return (f"<li><details open='open'><summary>{title}<br/><span>{opened}</span><br/>"
            f"<span>{closed}</span></summary>{links}</details></li>")


def consultation_page(language, open_details="", closed_details="", open_statement=True):
    copy = CONSULTATION_COPY[language]
    url = cb.CONSULTATIONS[language]
    statement = f"<p>{copy['emptyOpen']}</p>" if open_statement else ""
    return f"""<html><head><link rel='canonical' href='{url}'></head><body>
    <h1 id='wb-cont'>{copy['heading']}</h1><div class='mrgn-lft-md'>
    <h2>{copy['openHeading']}</h2>{statement}
    <div class='mwspagination section'><ul class='lst-spcd list-unstyled'>{open_details}</ul></div>
    <div class='mwspagination section'><h2>{copy['closedHeading']}</h2></div>
    <div class='mwsaccordion-html section'><section id='details-elements'>
    <ul class='lst-spcd list-unstyled'>{closed_details}</ul></section></div>
    </div></body></html>""".encode()


def fixtures():
    pages = {}
    pages[cb.CONSULTATIONS["en"]] = consultation_page("en", closed_details=(
        consultation_detail("Updated merger guidelines consultation", "Date opened: November 13, 2025", "Date closed: February 11, 2026",
                            "<a href='/en/how-we-foster-competition/consultations/proposed-merger-enforcement-guidelines'>Proposed Merger Enforcement Guidelines</a>"
                            "<a href='/en/how-we-foster-competition/consultations/written-responses-merger-guidelines'>Written responses to consultation</a>"
                            "<a href='https://consultations.canada.ca/competition/form'>Feedback form</a>")
        + consultation_detail("Cartel guidelines", "Date opened: July 15, 2026", "Closing date: September 13, 2026",
                              "<a href='/en/how-we-foster-competition/consultations/cartel-enforcement-guidelines'>Draft cartel guidelines</a>")))
    pages[cb.CONSULTATIONS["fr"]] = consultation_page("fr", closed_details=(
        consultation_detail("Consultation sur les lignes directrices sur les fusions", "Date d'ouverture : Le 13 novembre 2025", "Date de fermeture : Le 11 février 2026",
                            "<a href='/fr/comment-nous-favorisons-concurrence/consultations/lignes-directrices-fusions-proposees'>Lignes directrices proposées sur les fusions</a>"
                            "<a href='/fr/comment-nous-favorisons-concurrence/consultations/reponses-ecrites-fusions'>Réponses écrites à la consultation</a>"
                            "<a href='https://consultations.canada.ca/competition/form'>Formulaire de rétroaction</a>")
        + consultation_detail("Lignes directrices sur les cartels", "Date d'ouverture : Le 15 juillet 2026", "Date de fermeture : Le 13 septembre 2026",
                              "<a href='/fr/comment-nous-favorisons-concurrence/consultations/lignes-directrices-cartels'>Ébauche des lignes directrices sur les cartels</a>")))
    en, fr = cb.MERGER_REVIEWS["en"], cb.MERGER_REVIEWS["fr"]
    pages[en] = f"""<!-- LAST UPDATE: 2026-11-18 @ 21:34 EST -->
    <html><head><link rel='canonical' href='{en}'><title>Report of merger reviews</title></head><body><a href='archived-report-merger-reviews'>Archived - Report of merger reviews</a>
    <table><caption>Weekly merger reviews concluded</caption><thead><tr>
    <th>Parties to the Transaction</th><th>Opened Date</th><th>Concluded Date</th><th>Industry (NAICS)</th><th>Outcome</th>
    </tr></thead><tbody><tr id='20261116-REPORT-1'><td>Example Buyer Inc / Example Target Ltd</td><td>2026-11-16</td><td>Ongoing</td><td>4161</td><td>Ongoing</td></tr>
    <tr id='20260810-REPORT-2'><td>Buyer Ltd / Target Inc</td><td>2026-08-10</td><td>2026-09-21</td><td>5415</td><td>NAL</td></tr></tbody></table></body></html>""".encode()
    pages[fr] = f"""<!-- LAST UPDATE: 2026-11-18 @ 21:34 EST -->
    <html><head><link rel='canonical' href='{fr}'><title>Rapport sur les examens des fusions</title></head><body><a href='archive-rapport-examens-fusions'>Archivé – Rapport sur les examens des fusions</a>
    <table><caption>Examens de fusions en cours et terminés</caption><thead><tr>
    <th>Parties à la transaction</th><th>Date de début</th><th>Date de conclusion</th><th>Industrie (SCIAN)</th><th>Résultat</th>
    </tr></thead><tbody><tr id='20261116-REPORT-1'><td>Example Buyer Inc / Example Target Ltd</td><td>2026-11-16</td><td>en cours</td><td>4161</td><td>en cours</td><td>3118989</td></tr>
    <tr id='20260810-REPORT-2'><td>Buyer Ltd / Target Inc</td><td>2026-08-10</td><td>2026-09-21</td><td>5415</td><td>LNI</td></tr></tbody></table></body></html>""".encode()
    return pages


class CompetitionBureauProceedingsTest(unittest.TestCase):
    def test_bilingual_intake_deadlines_links_and_merger_archive_replay(self):
        pages = fixtures()
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "latest.json"
            packet = cb.archive_inventory(output, None, cb.collect, pages.__getitem__)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["consultationsByLanguage"], {"en": 2, "fr": 2})
            self.assertEqual(packet["coverage"]["bilingualConsultationRecords"], 2)
            self.assertEqual(packet["coverage"]["bilingualMergerRecords"], 2)
            self.assertEqual(packet["mergerReviewIndexes"]["en"]["historicalArchiveLinks"][0]["titleAsPublished"], "Archived - Report of merger reviews")
            consult = next(row for row in packet["records"] if row["recordType"] == "consultation")
            self.assertEqual(consult["editions"]["en"]["datesAsPublished"][0]["date"], "2025-11-13")
            kinds = {link["linkKind"] for link in consult["editions"]["en"]["participationAndReadingLinks"]}
            self.assertEqual(kinds, {"draft", "outcome", "participation"})
            ongoing = next(row for row in packet["records"] if row["recordType"] == "merger-review"
                           and row["editions"]["en"]["openedDateAsPublished"] == "2026-11-16")
            self.assertEqual(ongoing["recordId"], "merger-review-publisher-20261116-REPORT-1")
            self.assertEqual(ongoing["editions"]["en"]["publisherRowIdAsPublished"], "20261116-REPORT-1")
            self.assertEqual(ongoing["editions"]["en"]["concludedDateAsPublished"], "Ongoing")
            self.assertEqual(ongoing["editions"]["fr"]["unlabeledTrailingValuesAsPublished"], ["3118989"])
            self.assertEqual(cb.verify_archive(output)["sourcesVerified"], 4)

    def test_empty_open_section_with_published_statement_is_accepted(self):
        for language in ("en", "fr"):
            with self.subTest(language=language):
                raw = consultation_page(language, closed_details=consultation_detail(
                    "Cartel guidelines", "Date opened: July 15, 2026", "Closing date: September 13, 2026"))
                metadata, rows = cb.consultation_index(raw, language, cb.CONSULTATIONS[language])
                self.assertEqual([row["statusSection"] for row in rows], ["closed-consultations"])
                self.assertEqual(metadata["openConsultationStatementAsPublished"], CONSULTATION_COPY[language]["emptyOpen"])

    def test_open_and_closed_sections_are_labelled_separately(self):
        raw = consultation_page(
            "en",
            open_details=consultation_detail("Filing fees consultation", "Date opened: December 3, 2026", "Closing date: January 15, 2027"),
            closed_details=consultation_detail("Cartel guidelines", "Date opened: July 15, 2026", "Closing date: September 13, 2026"),
            open_statement=False)
        metadata, rows = cb.consultation_index(raw, "en", cb.CONSULTATIONS["en"])
        self.assertEqual([row["statusSection"] for row in rows], ["open-consultations", "closed-consultations"])
        self.assertEqual([row["sourceOrdinal"] for row in rows], [1, 2])
        self.assertIsNone(metadata["openConsultationStatementAsPublished"])

    def test_empty_section_without_published_statement_is_rejected(self):
        raw = consultation_page("en", closed_details=consultation_detail(
            "Cartel guidelines", "Date opened: July 15, 2026", "Closing date: September 13, 2026"), open_statement=False)
        with self.assertRaisesRegex(ValueError, "no longer reports an empty open-consultation section"):
            cb.consultation_index(raw, "en", cb.CONSULTATIONS["en"])

    def test_allowlist_and_empty_sources_are_rejected(self):
        with self.assertRaises(ValueError):
            cb.policy("https://evil.example/report")
        with self.assertRaises(ValueError):
            cb.consultation_index(b"<html></html>", "en", cb.CONSULTATIONS["en"])
        with self.assertRaises(ValueError):
            cb.merger_index(b"<html></html>", "en", cb.MERGER_REVIEWS["en"])


if __name__ == "__main__":
    unittest.main()
