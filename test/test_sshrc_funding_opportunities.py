import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"scripts"))
SPEC=importlib.util.spec_from_file_location("sshrc_funding",ROOT/"scripts"/"sshrc-funding-opportunities.py")
MODULE=importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(MODULE)

DEADLINES=["2027-02-01T20:00:00","2027-05-03T20:00:00","2027-08-03T20:00:00","2027-11-01T20:00:00"]

def page(url,lang,title,body=""):
    return (f'<html lang="{lang}"><head><link rel="canonical" href="{url}"></head><body><h1>{title}</h1>{body}</body></html>').encode()

class SshrcFundingTest(unittest.TestCase):
    def fixtures(self):
        index={
            "en":page(MODULE.INDEXES["en"],"en","Social sciences and humanities research funding opportunities",'<script type="module" src="/_Scripts/searchTool.js?v=test"></script>'),
            "fr":page(MODULE.INDEXES["fr"],"fr","Occasions de financement du CRSH",'<script type="module" src="/_Scripts/searchTool.js?v=test"></script>'),
        }
        detail={
            "en":page(MODULE.DETAIL["en"],"en","Connection Grants",'<h2>Competitions</h2>'+''.join(f'<span data-deadline="{d}" data-link="2027"></span>' for d in DEADLINES)),
            "fr":page(MODULE.DETAIL["fr"],"fr","Subventions Connexion",'<h2>Concours</h2>'+''.join(f'<span data-deadline="{d}" data-link="2027"></span>' for d in DEADLINES)),
        }
        # The competition pages are validated against the data module's exact
        # published deadline fields and the publisher's hidden current deadline.
        dates="".join(f'<li><span data-deadline="{d}" data-link="2027"></span></li>' for d in DEADLINES)
        comp={
            "en":page("https://sshrc-crsh.canada.ca/en/funding/opportunities/connection-grants/2027/competition.aspx","en","Connection Grants: 2027 Competitions",f'<span id="Content_Content_thisDeadline" class="wb-inv">{DEADLINES[-1]}</span>{dates}'),
            "fr":page("https://sshrc-crsh.canada.ca/fr/financement/occasions/subventions-connexion/2027/concours.aspx","fr","Subventions Connexion – Concours de 2027",f'<span id="Content_Content_thisDeadline" class="wb-inv">{DEADLINES[-1]}</span>{dates}'),
        }
        module='''export default { opportunities: [{ title:{en:"Connection Grants",fr:"Subventions Connexion"}, link:{en:"/en/funding/opportunities/connection-grants.aspx",fr:"/fr/financement/occasions/subventions-connexion.aspx"}, type:{en:"Grant",fr:"Subvention"}, amount:{min:10000,max:50000}, duration:{en:"1 year",fr:"1 an"}, competitions:[
          {year:2027,title:{en:"February 2027 Competition",fr:"Concours de février 2027"},deadline:"2027-02-01T20:00:00",link:{en:"/en/funding/opportunities/connection-grants/2027/competition.aspx",fr:"/fr/financement/occasions/subventions-connexion/2027/concours.aspx"}},
          {year:2027,title:{en:"May 2027 Competition",fr:"Concours de mai 2027"},deadline:"2027-05-03T20:00:00",link:{en:"/en/funding/opportunities/connection-grants/2027/competition.aspx",fr:"/fr/financement/occasions/subventions-connexion/2027/concours.aspx"}},
          {year:2027,title:{en:"August 2027 Competition",fr:"Concours d’août 2027"},deadline:"2027-08-03T20:00:00",link:{en:"/en/funding/opportunities/connection-grants/2027/competition.aspx",fr:"/fr/financement/occasions/subventions-connexion/2027/concours.aspx"}},
          {year:2027,title:{en:"November 2027 Competition",fr:"Concours de novembre 2027"},deadline:"2027-11-01T20:00:00",link:{en:"/en/funding/opportunities/connection-grants/2027/competition.aspx",fr:"/fr/financement/occasions/subventions-connexion/2027/concours.aspx"}}
        ]}] };'''.encode()
        return {MODULE.INDEXES["en"]:index["en"],MODULE.INDEXES["fr"]:index["fr"],MODULE.STATUS_SCRIPT:b'import("/documents/json/funding/opportunities/opportunities.js?t=" ).then(()=>createTextNode(" Competition open"))',MODULE.DATA:module,**{MODULE.DETAIL[k]:v for k,v in detail.items()},**{k:v for k,v in zip(["https://sshrc-crsh.canada.ca/en/funding/opportunities/connection-grants/2027/competition.aspx","https://sshrc-crsh.canada.ca/fr/financement/occasions/subventions-connexion/2027/concours.aspx"],comp.values())}}

    def test_collects_bilingual_official_series_and_published_dates(self):
        pages=self.fixtures(); packet=MODULE.collect("2026-11-28T21:00:00Z",lambda u:pages[u]); record=packet["records"][0]
        self.assertEqual(record["id"],"sshrc-connection-grants")
        self.assertEqual([c["deadline"] for c in record["competitions"]],DEADLINES)
        self.assertEqual([c["status"] for c in record["competitions"]],["open","upcoming","upcoming","upcoming"])
        self.assertEqual(packet["coverage"]["bilingualDetails"],2)
        self.assertTrue(packet["coverage"]["complete"])

    def test_rejects_noncanonical_and_deadline_mismatch(self):
        good=page("https://sshrc-crsh.canada.ca/en/funding/opportunities/connection-grants/2027/competition.aspx","en","Connection Grants: 2027 Competitions",f'<span id="Content_Content_thisDeadline">{DEADLINES[-1]}</span>'+''.join(f'<span data-deadline="{d}"></span>' for d in DEADLINES))
        self.assertEqual(MODULE.parse_competition(good,"https://sshrc-crsh.canada.ca/en/funding/opportunities/connection-grants/2027/competition.aspx","en",DEADLINES)["currentDeadline"],DEADLINES[-1])
        bad_detail=MODULE.tree(self.fixtures()[MODULE.DETAIL["en"]].decode().replace(DEADLINES[1],"2027-05-04T20:00:00"))
        with self.assertRaisesRegex(ValueError,"deadline fields do not agree"):
            MODULE.detail_deadlines(bad_detail,2027,DEADLINES)

    def test_archive_verification_replays_all_publisher_bytes(self):
        pages=self.fixtures()
        with tempfile.TemporaryDirectory() as td:
            out=Path(td)/"archive.json"
            MODULE.archive_inventory(out,None,MODULE.collect,lambda u:pages[u])
            result=MODULE.verify_archive(out)
            self.assertEqual(result["collection"],MODULE.COLLECTION)
            self.assertEqual(result["sourcesVerified"],8)

if __name__=="__main__": unittest.main()
