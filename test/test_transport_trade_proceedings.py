import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"scripts"))
SPEC=importlib.util.spec_from_file_location("transport_trade",ROOT/"scripts"/"transport-trade-proceedings.py")
MODULE=importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(MODULE)

def html(url,lang,title,content):
    return f'<html lang="{lang}"><head><link rel="canonical" href="{url}"/><meta name="dcterms.modified" content="2026-11-26"/><title>{title}</title></head><body><h1>{title}</h1>{content}</body></html>'.encode()

class TransportTradeTest(unittest.TestCase):
    def fixtures(self):
        active={
            "en":html(MODULE.CITT_ACTIVE["en"],"en","Active dumping and subsidizing cases",'<h2>Final injury inquiries</h2><table><caption>NQ-2026-003—Certain Cables</caption><tr><th>Document</th><th>Date issued or updated</th></tr><tr><th><a href="https://www.citt-tcce.gc.ca/en/questionnaires#nq-2026-003">Questionnaires</a></th><td>November 27, 2026</td></tr><tr><th><a href="https://decisions.citt-tcce.gc.ca/citt-tcce/a/en/item/521616/index.do">Findings</a></th><td>November 26, 2026</td></tr></table>'),
            "fr":html(MODULE.CITT_ACTIVE["fr"],"fr","Affaires de dumping et subventionnement en cours",'<h2>Enquêtes définitives de dommage</h2><table><caption>NQ-2026-003—Certains câbles</caption><tr><th>Document</th><th>Date issued</th></tr><tr><th><a href="https://www.citt-tcce.gc.ca/fr/questionnaires#nq-2026-003">Questionnaires</a></th><td>27 novembre 2026</td></tr><tr><th><a href="https://decisions.citt-tcce.gc.ca/citt-tcce/a/fr/item/521616/index.do">Conclusions</a></th><td>26 novembre 2026</td></tr></table>'),
        }
        unpublished={
            "en":html(MODULE.CITT_UNPUBLISHED["en"],"en","List of Tribunal decisions not yet published",'<h2>Procurement inquiries</h2><table><tr><th>Case number</th><th>Complainant</th><th>Document type and language</th></tr><tr><th><a href="https://decisions.citt-tcce.gc.ca/citt-tcce/p/en/item/521600/index.do">PR-2026-001</a></th><td>Example Supplier</td><td>Decision and reasons (English)</td></tr></table>'),
            "fr":html(MODULE.CITT_UNPUBLISHED["fr"],"fr","Liste de décisions du Tribunal pas encore publiées",'<h2>Enquêtes sur les marchés publics</h2><table><tr><th>Numéro de dossier</th><th>Complainant</th><th>Description</th></tr><tr><th><a href="https://decisions.citt-tcce.gc.ca/citt-tcce/p/fr/item/521600/index.do">PR-2026-001</a></th><td>Exemple fournisseur</td><td>Décision et motifs (français)</td></tr></table>'),
        }
        direct={
            "https://decisions.citt-tcce.gc.ca/citt-tcce/a/en/item/521616/index.do":html("https://decisions.citt-tcce.gc.ca/citt-tcce/a/en/item/521616/index.do","en","Certain Unarmoured Building Cables - CITT","<p>Published findings</p>"),
            "https://decisions.citt-tcce.gc.ca/citt-tcce/a/fr/item/521616/index.do":html("https://decisions.citt-tcce.gc.ca/citt-tcce/a/fr/item/521616/index.do","fr","Certains câbles - TCCE","<p>Conclusions publiées</p>"),
        }
        pages={**{u:active[k] for k,u in MODULE.CITT_ACTIVE.items()},**{u:unpublished[k] for k,u in MODULE.CITT_UNPUBLISHED.items()},**direct}
        return pages

    def test_citt_parser_preserves_case_dates_and_participation_links(self):
        pages=self.fixtures()
        rows,_=MODULE.active_citt(pages[MODULE.CITT_ACTIVE["en"]],MODULE.CITT_ACTIVE["en"],"en")
        self.assertEqual(rows[0]["docketId"],"NQ-2026-003")
        self.assertEqual(rows[0]["timeline"][1]["dateText"],"November 26, 2026")
        self.assertEqual(rows[0]["participationLinks"][0]["url"],"https://www.citt-tcce.gc.ca/en/questionnaires#nq-2026-003")
        docs,_=MODULE.unpublished_citt(pages[MODULE.CITT_UNPUBLISHED["fr"]],MODULE.CITT_UNPUBLISHED["fr"],"fr",2026)
        self.assertEqual(docs[0]["docketId"],"PR-2026-001")
        self.assertEqual(docs[0]["sourceStatus"],"issued-not-yet-published")

    def test_archive_replay_preserves_citt_records_and_cta_transport_gaps(self):
        pages=self.fixtures()
        def acquire(url):
            if url==MODULE.CTA_CASES or url in MODULE.CTA.values(): raise OSError("connection reset by peer")
            return pages[url]
        with tempfile.TemporaryDirectory() as td:
            out=Path(td)/"snapshot.json"
            MODULE.archive_inventory(out,None,MODULE.collect,acquire)
            checked=MODULE.verify_archive(out)
            packet=json.loads(out.read_text())
            self.assertEqual(checked["sourcesVerified"],6)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertFalse(packet["coverage"]["familyComplete"])
            self.assertEqual(len(packet["coverage"]["sourceGaps"]),1)
            self.assertGreater(packet["coverage"]["records"],0)
            self.assertEqual(packet["coverage"]["cittOriginalRecordsArchived"],2)
            docket=next(x for x in packet["records"] if x["docketId"]=="NQ-2026-003")
            self.assertIn("active-case-index",docket["status"])
            unpublished=next(x for x in packet["records"] if x["docketId"]=="PR-2026-001")
            self.assertIn("issued-not-yet-published",unpublished["status"])

    def test_rejects_canonical_and_untrusted_docket_links(self):
        bad=html(MODULE.CITT_ACTIVE["en"].replace("www.","bad."),"en","Active dumping and subsidizing cases",'<h1>Wrong</h1>')
        with self.assertRaisesRegex(ValueError,"canonical or language mismatch"):
            MODULE.active_citt(bad,MODULE.CITT_ACTIVE["en"],"en")
        with self.assertRaisesRegex(ValueError,"Unexpected CTA/CITT source URL"):
            MODULE.policy("https://evil.example/citt-tcce/a/en/item/521616/index.do")

    def test_cta_api_retains_public_bilingual_case_fields_only(self):
        payload=[{"caseId":54780,"caseNumber":"23-4563","pleadingsStartDateString":"2026-11-01","pleadingsCloseDateString":None,"targetDateString":"2026-12-01","adjudicationStatusEn":"Pleadings are open. Estimated close date is 2026-12-01","adjudicationStatusFr":"Les actes sont ouverts. La date prévue est 2026-12-01","legislativeReferenceEn":"Section 116 - CTA","legislativeReferenceFr":"article 116 - LTC","detailsEn":"Level of service","detailsFr":"Niveau de service","applicantName":"Private Person","respondentName":"Carrier","disabilities":"omit"}]
        rows=MODULE.cta_cases(json.dumps(json.dumps(payload)).encode())
        self.assertEqual(rows[0]["caseNumber"],"23-4563")
        self.assertEqual(rows[0]["targetDateKind"],"estimated")
        self.assertNotIn("applicantName",rows[0])
        self.assertNotIn("respondentName",rows[0])
        self.assertNotIn("disabilities",rows[0])
        self.assertNotIn("details",rows[0])

    def test_cta_api_is_archived_and_replayed_when_available(self):
        pages=self.fixtures()
        payload=json.dumps([{"caseId":54780,"caseNumber":"23-4563","pleadingsStartDateString":"2026-11-01","pleadingsCloseDateString":None,"targetDateString":"2026-12-01","adjudicationStatusEn":"Pleadings are open. Estimated close date is 2026-12-01","adjudicationStatusFr":"Les actes sont ouverts. La date prévue est 2026-12-01","legislativeReferenceEn":"Section 116 - CTA","legislativeReferenceFr":"article 116 - LTC","detailsEn":"Level of service","detailsFr":"Niveau de service","applicantName":"Omitted","respondentName":"Omitted"}]).encode()
        pages[MODULE.CTA_CASES]=payload
        def acquire(url): return pages[url]
        with tempfile.TemporaryDirectory() as td:
            out=Path(td)/"snapshot.json"
            MODULE.archive_inventory(out,None,MODULE.collect,acquire)
            checked=MODULE.verify_archive(out)
            packet=json.loads(out.read_text())
            row=next(x for x in packet["records"] if x.get("agency")=="CTA")
            self.assertEqual(row["caseId"],"54780")
            self.assertEqual(packet["coverage"]["ctaRecords"],1)
            self.assertEqual(checked["sourcesVerified"],7)

if __name__=="__main__": unittest.main()
