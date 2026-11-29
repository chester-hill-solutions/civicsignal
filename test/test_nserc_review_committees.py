"""Validate NSERC's bilingual ARTI roster and checksum-pinned publisher replay."""

import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("nserc_review_committees", SCRIPTS / "nserc-review-committees.py")
nserc = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(nserc)


def page(url, language, content, alternates):
    alternate_links = "".join(f'<link rel="alternate" hreflang="{lang}" href="{target}">' for lang, target in alternates.items())
    return (f'<html lang="{language}"><head><link rel="canonical" href="{url}">{alternate_links}'
            '<meta name="dcterms.modified" content="2026-05-19"></head>'
            f'<body><main>{content}</main></body></html>').encode()


def guide(language):
    url = nserc.GUIDES[language]
    alternates = {"en": nserc.GUIDES["en"], "fr": nserc.GUIDES["fr"]}
    title = nserc.PROGRAM_EN if language == "en" else nserc.PROGRAM_FR
    authority = nserc.REVIEW_BODY_EN if language == "en" else nserc.REVIEW_BODY_FR
    if language == "en":
        apply = '<div class="field--name-field-apply-inst"><gcds-link href="https://www.convergence.gc.ca/">Convergence Portal</gcds-link></div>'
    else:
        apply = '<div class="field--name-field-apply-inst"><gcds-link href="https://www.convergence.gc.ca/">Portail Convergence</gcds-link></div>'
    return page(url, language, f'<span class="field--name-title">{title}</span><section>{title}<p>{authority}</p>{apply}</section>', alternates)


def roster(language):
    url = nserc.ROSTER_EN if language == "en" else nserc.ROSTER_FR
    title = nserc.ROSTER_TITLE if language == "en" else "Programme d’innovation dans les collèges et la communauté – Subventions d’outils et d’instruments de recherche appliquée"
    year_label = "Competition year" if language == "en" else "Année de l’appel d’offres compétitif"
    committee_label = "Committee ID" if language == "en" else "Identification du comité"
    type_label = "Program type" if language == "en" else "Type de programme"
    program = nserc.PROGRAM_EN if language == "en" else nserc.PROGRAM_FR
    en_role, staff_role = ("Member", "Staff") if language == "en" else ("Membre", "Membre du personnel")
    affiliation_a = "North Sample College" if language == "en" else "Collège North Sample"
    affiliation_b = "Natural Sciences and Engineering Research Council of Canada" if language == "en" else "Conseil de recherches en sciences naturelles et en génie du Canada"
    member_class = "Member" if language == "en" else "Membre"
    staff_class = "Staff" if language == "en" else "Membre du personnel"
    alternate = {"en": nserc.ROSTER_EN, "fr": nserc.ROSTER_FR}
    content = (f'<span class="field--name-title">{title}</span>'
               f'<div><div class="field__label">{type_label}</div><div class="field__item">Partnerships</div></div>'
               f'<div><div class="field__label">{committee_label}</div><div class="field__item">0</div></div>'
               f'<div><div class="field__label">{year_label}</div><div class="field__item">2024</div></div>'
               f'<a href="{nserc.GUIDES[language]}">{program}</a>'
               f'<div class="{member_class}"><p><b>Alex Researcher</b><span class="label">{en_role}</span><br>{affiliation_a}</p></div>'
               f'<div class="{staff_class}"><p><b>Sam Program</b><span class="label">{staff_role}</span><br>{affiliation_b}</p></div>')
    return page(url, language, content, alternate)


def reviewers(language):
    url = nserc.REVIEWERS[language]
    alternates = {"en": nserc.REVIEWERS["en"], "fr": nserc.REVIEWERS["fr"]}
    label = "Expression of interest form" if language == "en" else "Formulaire de déclaration d’intérêt"
    intro = "Peer review committee members" if language == "en" else "Membres des comités d’évaluation par les pairs"
    return page(url, language, f'<h1>{intro}</h1><p><gcds-link href="https://example.test/eoi">{label}</gcds-link></p>', alternates)


def fixture():
    return {nserc.GUIDES["en"]: guide("en"), nserc.GUIDES["fr"]: guide("fr"),
            nserc.ROSTER_EN: roster("en"), nserc.ROSTER_FR: roster("fr"),
            nserc.REVIEWERS["en"]: reviewers("en"), nserc.REVIEWERS["fr"]: reviewers("fr")}


class NsercReviewCommitteeTests(unittest.TestCase):
    def test_archives_bilingual_2024_roster_current_authority_and_participation_channel(self):
        sources = fixture()
        with tempfile.TemporaryDirectory() as tmp:
            manifest = Path(tmp) / "latest.json"
            packet = nserc.archive_inventory(manifest, 2024, nserc.collect, sources.__getitem__)
            self.assertEqual(len(packet["sources"]), 6)
            self.assertEqual(packet["coverage"]["rosterLanguages"], ["en", "fr"])
            people = [record for record in packet["records"] if record["type"] == "committee-person"]
            self.assertEqual(len(people), 4)
            self.assertEqual({p["role"] for p in people}, {"member", "staff"})
            self.assertEqual({p["competitionYear"] for p in people}, {2024})
            self.assertIn("North Sample College", [p["affiliation"] for p in people])
            authority = next(r for r in packet["records"] if r["type"] == "program-decision-authority")
            self.assertIn("current-guide-at-observation", authority["authorityContext"])
            self.assertIn("Steering Committee", authority["finalDecisionStage"]["body"])
            self.assertEqual([c["publisherModifiedDate"] for c in authority["citations"]], ["2026-05-19", "2026-05-19"])
            channel = next(r for r in packet["records"] if r["type"] == "reviewer-participation-channel")
            self.assertEqual({c["url"] for c in channel["channels"]}, {"https://example.test/eoi"})
            self.assertEqual(nserc.verify_archive(manifest), packet)

            source = next(row for row in packet["sources"] if row["url"] == nserc.ROSTER_EN)
            blob = manifest.parent / "sources" / "objects" / source["sha256"][:2] / source["sha256"]
            blob.write_bytes(blob.read_bytes().replace(b"Alex Researcher", b"Aley Researcher"))
            with self.assertRaisesRegex(ValueError, "source hash differs"):
                nserc.verify_archive(manifest)

    def test_rejects_wrong_declared_year_and_unpaired_language_pages(self):
        with self.assertRaisesRegex(ValueError, "Only the explicitly published 2024"):
            nserc.collect(2025, lambda _url: b"")
        sources = fixture()
        sources[nserc.ROSTER_FR] = sources[nserc.ROSTER_FR].replace(b"href=\"" + nserc.ROSTER_EN.encode() + b"\"", b'href="https://example.test/wrong"')
        with self.assertRaisesRegex(ValueError, "language alternatives do not pair canonically"):
            nserc.collect(2024, sources.__getitem__)

    def test_rejects_wrong_roster_competition_year(self):
        sources = fixture()
        sources[nserc.ROSTER_EN] = sources[nserc.ROSTER_EN].replace(b">2024</div>", b">2023</div>", 1)
        with self.assertRaisesRegex(ValueError, "not the declared 2024"):
            nserc.collect(2024, sources.__getitem__)


if __name__ == "__main__":
    unittest.main()
