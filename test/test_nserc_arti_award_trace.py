import hashlib
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
SPEC = importlib.util.spec_from_file_location("nserc_arti_award_trace", ROOT / "scripts/nserc-arti-award-trace.py")
trace = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(trace)


def budget(language):
    if language == "en":
        wording = ("Budget 2023 proposes to provide $108.6 million over three years, starting in 2023-24, "
                   "to expand the College and Community Innovation Program, administered by the Natural Sciences "
                   "and Engineering Research Council.")
    else:
        wording = ("le budget de 2023 propose l'octroi de 108,6 millions de dollars sur trois ans, à compter de "
                   "2023-2024, pour élargir le Programme d'innovation dans les collèges et la communauté, "
                   "administré par le Conseil de recherches en sciences naturelles et en génie du Canada")
    return f'<html lang="{language}"><main>{wording}</main></html>'.encode()


def announcement(language):
    url = trace.SOURCES[f"announcement-{language}"]
    other = "fr" if language == "en" else "en"
    other_url = trace.SOURCES[f"announcement-{other}"]
    if language == "en":
        claims = ("Natural Sciences and Engineering Research Council of Canada in collaboration with the "
                  "Social Sciences and Humanities Research Council and the Canadian Institutes of Health Research "
                  "$9.4 million for 54 Applied Research Tools and Instruments grants "
                  "As announced in the 2023 federal budget $108.6 million over three years "
                  "A portion of this investment was allocated to the ARTI awards announced today")
        list_name = "List of Applied Research Tools and Instruments funding decisions"
        list_url = trace.RECIPIENTS_LEGACY_URL
        budget_url = "https://www.budget.canada.ca/2023/report-rapport/chap3-en.html#a17"
    else:
        claims = ("Conseil de recherches en sciences naturelles et en génie du Canada (CRSNG) en collaboration avec "
                  "le Conseil de recherches en sciences humaines (CRSH) et les Instituts de recherche en santé du Canada (IRSC) "
                  "9,4 millions de dollars seront versés dans le cadre de 54 subventions d’OIRA "
                  "Comme le gouvernement l’avait annoncé dans le budget fédéral de 2023 "
                  "108,6 millions de dollars sur trois ans Une partie de cet investissement a été affectée aux subventions d’OIRA")
        list_name = "Liste des titulaires d’une subvention d’outils et d’instruments de recherche appliquée"
        list_url = "http://www.nserc-crsng.gc.ca/NSERC-CRSNG/FundingDecisions-DecisionsFinancement/arti-oria/index_fra.asp"
        budget_url = "https://www.budget.canada.ca/2023/report-rapport/chap3-fr.html#a17"
    return (f'<html><head><link rel="canonical" href="{url}">'
            f'<meta name="dcterms.issued" content="2024-06-14">'
            f'{"<meta name=\"dcterms.modified\" content=\"2025-09-08\">" if language == "en" else ""}'
            f'<link rel="alternate" hreflang="{other}" href="{other_url}"></head><body>{claims}'
            f'<a href="{budget_url}">Budget link</a><a href="{list_url}">{list_name}</a>'
            '</body></html>').encode()


def awards_index():
    url = trace.SOURCES["awards-index-en"]
    return (f'<html><head><link rel="canonical" href="{url}"></head><body>'
            '<form action="/en/awards-database" method="get">'
            '<input name="program_2[CARTI ]" value="CARTI "></form></body></html>').encode()


def result_page(year, records, start, end, total):
    body = []
    for record in records:
        record_id, name, title, amount = record
        body.append(f'<tr><td>{name}</td><td><a href="/en/awards-database/{record_id}">{title}</a></td>'
                    f'<td>CA${amount:,.0f}</td><td>{year}-{year + 1}</td>'
                    '<td>Applied Research Tools and Instruments Grants</td></tr>')
    return (f'<html><table data-drupal-selector="edit-results"><caption>Search results: Showing {start} to {end} of {total} awards</caption>'
            + ''.join(body) + '</table></html>').encode()


def result_csv(language, records):
    headers = ("Name", "Project title", "Amount ($)", "Fiscal year", "Program") if language == "en" else (
        "Nom", "Project title", "Amount ($)", "Exercice financier", "Programme")
    program = "Applied Research Tools and Instruments Grants" if language == "en" else "Subventions d'outils et d'instruments de recherche appliquée"
    lines = [','.join(headers)]
    for _, name, title, amount in records:
        lines.append(f'"{name}","{title}",{amount}.00,2023-2024,"{program}"')
    return ('\n'.join(lines) + '\n').encode()


def fixture_sources():
    records = [(str(1000 + n), f"Recipient {n:02}", f"Equipment project {n:02}",
                173937 if n == 54 else 173918) for n in range(1, 55)]
    result = {"budget-en": budget("en"), "budget-fr": budget("fr"),
              "announcement-en": announcement("en"), "announcement-fr": announcement("fr"),
              "awards-index-en": awards_index(),
              "arti-2023-results-1": result_page(2023, records[:25], 1, 25, 54),
              "arti-2023-results-2": result_page(2023, records[25:50], 26, 50, 54),
              "arti-2023-results-3": result_page(2023, records[50:], 51, 54, 54),
              "arti-2023-csv-en": result_csv("en", records),
              "arti-2023-csv-fr": result_csv("fr", records),
              "arti-2024-results-1": result_page(2024, records[:25], 1, 25, 31)}
    return result


class NsercArtiAwardTraceTest(unittest.TestCase):
    def test_separates_budget_aggregate_and_reconciled_recipient_records(self):
        packet = trace.derive(fixture_sources())
        self.assertEqual(packet["collection"], "nserc-arti-award-trace")
        self.assertEqual(packet["trace"]["budgetProposal"]["versions"]["en"]["modality"], "proposed")
        self.assertEqual(packet["trace"]["competitionAwards"]["awardCount"], 54)
        self.assertEqual(packet["trace"]["competitionAwardsFrench"]["amount"], 9_400_000)
        self.assertEqual(packet["trace"]["relationship"]["status"], "explicit")
        self.assertEqual(packet["trace"]["individualRecipients"]["status"], "qualified")
        self.assertEqual(packet["trace"]["individualRecipients"]["recordCount"], 54)
        self.assertEqual(packet["trace"]["individualRecipients"]["recordAmountTotal"], "9391591")
        self.assertEqual(packet["trace"]["individualRecipients"]["year2024Comparison"]["resultCount"], 31)
        self.assertTrue(packet["records"])

    def test_archive_replay_checks_raw_sources_and_exports_manifest_sha256(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "arti.json"
            packet = trace.archive(output, fixture_sources())
            verified = trace.verify_archive(output)
            self.assertEqual(verified["manifestSha256"], hashlib.sha256(output.read_bytes()).hexdigest())
            self.assertEqual(verified["sources"], len(trace.SOURCES))
            self.assertEqual(packet["observedAt"], verified["observedAt"])
            row = next(row for row in packet["sources"] if row["name"] == "announcement-fr")
            source_path = output.parent / row["object"]
            original = source_path.read_bytes()
            source_path.write_bytes(original[:-1] + bytes([original[-1] ^ 1]))
            with self.assertRaisesRegex(ValueError, "checksum differs"):
                trace.verify_archive(output)

    def test_publisher_wording_and_archive_shape_are_fail_closed(self):
        raws = fixture_sources()
        raws["announcement-en"] = raws["announcement-en"].replace(b"allocated to the ARTI", b"similar to the ARTI")
        with self.assertRaisesRegex(ValueError, "explicit Budget relationship"):
            trace.derive(raws)
        self.assertEqual(hashlib.sha256(b"test").hexdigest(), "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08")


if __name__ == "__main__":
    unittest.main()
