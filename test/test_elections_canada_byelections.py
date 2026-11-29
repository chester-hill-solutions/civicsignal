import importlib.util
from pathlib import Path
import sys
import unittest


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
spec = importlib.util.spec_from_file_location("elections_canada_byelections", SCRIPTS / "elections-canada-byelections.py")
byelections = importlib.util.module_from_spec(spec)
spec.loader.exec_module(byelections)


class ByElectionResults(unittest.TestCase):
    def test_publisher_heading_anchor_cannot_override_confirmed_district_number(self):
        page = b'''<html lang="en"><main id="content-main">
          <h2 id="35112">North Vancouver&ndash;Capilano (BC)</h2>
          <table class="tblResults">
            <caption>Voting Results for the electoral district of North Vancouver&ndash;Capilano (BC)</caption>
            <tr><th>Party</th><th>Candidate</th><th>Votes</th><th>Percent of Votes</th></tr>
            <tr><td>Party A</td><td>A Candidate</td><td>1,200</td><td>100%</td></tr>
            <tr><td>Total number of valid votes:</td><td></td><td>1,200</td><td></td></tr>
            <tr><td>Rejected ballots:</td><td></td><td>7</td><td></td></tr>
            <tr><td>Total number of votes:</td><td></td><td>1,207</td><td></td></tr>
          </table>
        </main></html>'''
        results = byelections.tables(page, "en", {"north vancouver-capilano": "59022"}, 1)
        self.assertEqual(set(results), {"59022"})
        result = results["59022"]
        self.assertEqual(result["publisherHeadingAnchor"], "35112")
        self.assertTrue(result["anchorDisagreesWithDistrictNumber"])
        self.assertEqual(result["totals"], {"validVotes": 1200, "rejectedBallots": 7, "ballotsCast": 1207})


if __name__ == "__main__":
    unittest.main()
