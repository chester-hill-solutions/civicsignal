import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"scripts"))
SPEC=importlib.util.spec_from_file_location("cnsc_proceedings",ROOT/"scripts"/"cnsc-commission-proceedings.py")
MODULE=importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(MODULE)

def index(lang):
    if lang=="en":
        return b'''<!DOCTYPE html><html lang="en"><head><title>Commission documents</title></head><body><main><h1>Commission documents</h1><div><details open><summary>2026</summary><p><strong>November 27, 2026</strong></p><ul><li><a href="https://api.cnsc-ccsn.gc.ca/dms/digital-medias/CMD26-H103-CR-ROD-EN.pdf/object">Record of Decision - Bruce Power Ref. 2026-H-103</a></li></ul><p><strong>November 4, 2026</strong></p><ul><li><a href="https://api.cnsc-ccsn.gc.ca/dms/digital-medias/CMD27-H1-CR-NTC-REV2-ENG.pdf/object">Revised Notice of Public Hearing and Participant Funding - Ref. 2027-H-01</a></li></ul></details></div></main></body></html>'''
    return '''<!DOCTYPE html><html lang="fr"><head><title>Documents de la Commission</title></head><body><main><h1>Documents de la Commission</h1><div><details open><summary>2026</summary><p><strong>27 novembre 2026</strong></p><ul><li><a href="https://api.cnsc-ccsn.gc.ca/dms/digital-medias/CMD26-H103-CR-ROD-FRA.pdf/object">Record de décision - Bruce Power Réf. 2026-H-103</a></li></ul><p><strong>4 novembre 2026</strong></p><ul><li><a href="https://api.cnsc-ccsn.gc.ca/dms/digital-medias/CMD27-H1-CR-NTC-REV2-FRA.pdf/object">Avis d’audience publique et de financement des participants - Réf. 2027-H-01</a></li></ul></details></div></main></body></html>'''.encode()

class CnscProceedingsTest(unittest.TestCase):
    def test_pairs_native_file_ids_and_keeps_notice_dates_and_intervention_signals(self):
        en,total=MODULE.parse_index(index("en"),"en",MODULE.INDEXES["en"],2026)
        fr,_=MODULE.parse_index(index("fr"),"fr",MODULE.INDEXES["fr"],2026)
        self.assertEqual(total,2)
        self.assertEqual(en[0]["publishedAt"],"2026-11-27")
        self.assertEqual(fr[1]["publishedAt"],"2026-11-04")
        self.assertEqual(en[1]["documentKind"],"participant-funding-notice")
        self.assertEqual(en[1]["hearingId"],"2027-H-01")

    def test_archive_has_nonempty_records_and_separate_scope_gaps(self):
        pages={MODULE.INDEXES["en"]:index("en"),MODULE.INDEXES["fr"]:index("fr")}
        for name in ("CMD26-H103-CR-ROD-EN.pdf","CMD26-H103-CR-ROD-FRA.pdf","CMD27-H1-CR-NTC-REV2-ENG.pdf","CMD27-H1-CR-NTC-REV2-FRA.pdf"):
            pages[f"https://api.cnsc-ccsn.gc.ca/dms/digital-medias/{name}/object"]=b"%PDF-1.7 test fixture"
        with tempfile.TemporaryDirectory() as td:
            out=Path(td)/"snapshot.json"
            MODULE.archive_inventory(out,"2026-11-28T21:00:00Z",MODULE.collect,lambda u:pages[u])
            checked=MODULE.verify_archive(out)
            self.assertEqual(checked["collection"],MODULE.COLLECTION)
            self.assertEqual(checked["sourcesVerified"],6)
            packet=json.loads(out.read_text())
            self.assertGreater(len(packet["records"]),0)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["participantFundingNotices"],1)
            self.assertEqual(packet["coverage"]["sampledOriginalPdfs"],4)
            self.assertTrue(packet["coverage"]["scopeGaps"])
            pair=next(r for r in packet["records"] if "CMD27-H1" in r["nativeDocumentId"])
            self.assertEqual(set(pair["editions"]),{"en","fr"})

    def test_rejects_missing_current_year_or_untrusted_document_link(self):
        bad=index("en").replace(b"2026</summary>",b"2025</summary>")
        with self.assertRaisesRegex(ValueError,"current-year 2026 panel"):
            MODULE.parse_index(bad,"en",MODULE.INDEXES["en"],2026)
        with self.assertRaisesRegex(ValueError,"Invalid CNSC document link"):
            MODULE.file_id("https://evil.example/dms/digital-medias/x.pdf/object")

if __name__=="__main__": unittest.main()
