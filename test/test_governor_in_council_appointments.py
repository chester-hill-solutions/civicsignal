"""Tests the bounded bilingual appointments archive and deterministic source replay."""
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest

from services.publications.run import validate_candidate

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "governor-in-council-appointments.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("gov_appointments", SCRIPT)
gov = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(gov)


def fixtures():
    pages = {}
    for lang in ("en", "fr"):
        index = gov.INDEXES[lang]
        label = "Canadian Energy Regulator" if lang == "en" else "Régie canadienne de l'énergie"
        pages[index] = (f'<html lang="{lang}"><body><div class="content"><a href="profil.php?OrgID=CER&amp;lang={lang}">{label}</a>'
                        f'<a href="profil.php?OrgID=ABC&amp;lang={lang}">Other</a></div></body></html>').encode()
        url = f"{gov.ORIGINS[lang]}/profil.php?OrgID=CER&lang={lang}&wbdisable=true"
        h = ["Name", "Type", "Tenure", "Current appointment date(YYYY-MM-DD)", "Current Expiry date(YYYY-MM-DD)", "Original appointment date(YYYY-MM-DD)", "Future appointment date(YYYY-MM-DD)"] if lang == "en" else ["Nom", "Type", "Condition", "Date de nomination actuelle(AAAA-MM-JJ)", "Date d'expiration actuelle(AAAA-MM-JJ)", "Date de nomination d'origine(AAAA-MM-JJ)", "Date de nomination future(AAAA-MM-JJ)"]
        minister = "Responsible Minister(s)" if lang == "en" else "Ministre(s) responsables"
        instrument = "Enabling Instrument(s)" if lang == "en" else "Instrument(s) habilitant(s)"
        vacancy = "2 Vacant Positions" if lang == "en" else "2 postes vacants"
        pages[url] = (f'<html lang="{lang}"><body><h2>{minister}</h2><div>Minister of Energy</div>'
                      f'<h2>{instrument}</h2><div>Energy Regulator Act</div><table><caption>Director</caption>'
                      f'<tr>{"".join("<th>"+x+"</th>" for x in h)}</tr>'
                      f'<tr><td>Jane Doe</td><td>Member</td><td>Full-time</td><td>2024-01-01</td><td>2028-01-01</td><td>2024-01-01</td><td></td></tr>'
                      f'<tr><td colspan="7">{vacancy}</td></tr></table></body></html>').encode()
    return pages


class GovernorAppointmentsTest(unittest.TestCase):
    def test_index_profiles_and_replay(self):
        pages = fixtures()
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "latest.json"
            packet = gov.archive_inventory(output, None, gov.collect, pages.__getitem__)
            self.assertEqual(packet["coverage"]["indexOrganizations"], {"en": 2, "fr": 2})
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["profileCoverage"]["en"]["appointments"], 1)
            profile = next(row for row in packet["records"] if row.get("recordType") == "profile")
            self.assertEqual(profile["displayedVacancies"], [{"office": "Director", "publisherText": "2 Vacant Positions"}])
            self.assertEqual(gov.verify_archive(output)["sourcesVerified"], 4)

    def test_rejects_untrusted_profile_links(self):
        with self.assertRaises(ValueError): gov.org_id("https://evil.example/profil.php?OrgID=CER&lang=en", "en")
        with self.assertRaises(ValueError): gov.policy("https://federal-organizations.canada.ca/profil.php?OrgID=CER&lang=en")

    def test_legacy_indexes_replay_but_cannot_publish_as_current(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "latest.json"
            packet = gov.archive_inventory(
                output, None, lambda session, acquire: gov.collect(session, acquire, legacy=True),
                fixtures().__getitem__,
            )
            self.assertEqual(packet["schemaVersion"], 1)
            self.assertEqual(gov.verify_archive(output)["sourcesVerified"], 4)
            with self.assertRaisesRegex(ValueError, "requires verified CER profiles"):
                validate_candidate(gov.COLLECTION, packet, None)

if __name__ == "__main__": unittest.main()
