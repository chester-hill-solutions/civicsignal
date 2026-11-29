import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"scripts"))
SPEC=importlib.util.spec_from_file_location("cihr_funding",ROOT/"scripts"/"cihr-funding-opportunities.py")
MODULE=importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(MODULE)

class CihrFundingTest(unittest.TestCase):
    def fixtures(self):
        return {
            MODULE.CIHR["en"]: b'<!DOCTYPE html><html><details id="details-panel1"></details><details id="details-panel2"><a href="54865.html">Notice A</a><!-- <a href="99999.html">bad</a> --></details></html>',
            MODULE.CIHR["fr"]: b'<!DOCTYPE html><html><details id="details-panel1"></details><details id="details-panel2"><a href="54865.html">Apercu A</a></details></html>',
            MODULE.RN["en"]: self.program_index("Launched A"),
            MODULE.RN["fr"]: self.program_index("Lance A"),
            "https://cihr-irsc.gc.ca/e/54865.html": b'<html><p>Application deadline: June 2027</p><a href="https://www.researchnet-recherchenet.ca/rnr16/vwOpprtntyDtls.do?prog=4563">Apply</a></html>',
            "https://cihr-irsc.gc.ca/f/54865.html": b'<html>2027-01-02 <a href="https://www.researchnet-recherchenet.ca/rnr16/vwOpprtntyDtls.do?prog=4563">Postuler</a></html>',
        }

    def program_index(self, label):
        return (f'<!DOCTYPE html><html><table><tr><td><a href="vwOpprtntyDtls.do?prog=4563">{label}</a></td>'
                '<td>N/A</td><td>2027-02-02</td></tr><tr><td><a href="vwOpprtntyDtls.do?prog=7777">Live B</a></td>'
                '<td>N/A</td><td>2027-03-01</td></tr></table></html>').encode()

    def test_collects_bilingual_pair_and_current_unmatched_programs(self):
        pages=self.fixtures(); packet=MODULE.collect(None,lambda u:pages[u])
        pair=next(r for r in packet["records"] if r.get("noticeId")=="54865")
        self.assertEqual(pair["programId"],"4563")
        self.assertEqual(set(pair["languages"]),{"en","fr"})
        self.assertEqual(pair["languages"]["en"]["noticeDateStatements"],["Application deadline: June 2027"])
        self.assertEqual(pair["availability"],"published-notice")
        launched=next(r for r in packet["records"] if r["id"]=="cihr-program-4563")
        self.assertEqual(launched["languages"]["en"]["applicationDeadlineText"],"2027-02-02")
        self.assertTrue(any(r["programId"]=="7777" and r["availability"]=="launched" for r in packet["records"]))
        self.assertNotIn("99999",json.dumps(packet))
        self.assertTrue(packet["coverage"]["complete"])

    def test_deterministic_archive_and_independent_replay(self):
        pages=self.fixtures()
        with tempfile.TemporaryDirectory() as td:
            out=Path(td)/"archive.json"
            MODULE.archive_inventory(out,None,MODULE.collect,lambda u:pages[u])
            verified=MODULE.verify_archive(out)
            self.assertEqual(verified["collection"],MODULE.COLLECTION)
            self.assertEqual(verified["sourcesVerified"],6)
            packet=json.loads(out.read_text())
            self.assertTrue(packet["coverage"]["complete"])

    def test_researchnet_ids_must_be_native_and_explicit(self):
        rows=MODULE.parse_rn(b'<html><table><tr><td><a href="/rnr16/vwOpprtntyDtls.do?prog=4563">Opportunity</a></td><td>N/A</td><td>2027-02-02</td></tr><tr><td><a href="https://evil.example/?prog=9">bad</a></td><td>N/A</td><td>2027-01-01</td></tr></table></html>',"en",MODULE.RN["en"])
        self.assertEqual(set(rows),{"4563"})

if __name__=="__main__": unittest.main()
