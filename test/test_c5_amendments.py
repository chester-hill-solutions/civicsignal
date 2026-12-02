import importlib.util
from pathlib import Path
import sys
import unittest


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("c5_amendments", SCRIPTS / "c5-amendments.py")
c5 = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(c5)


class PublisherRouteTests(unittest.TestCase):
    def test_localized_french_routes_are_current_and_the_capture_set_replays(self):
        self.assertTrue(c5.SOURCES["fr"]["report"].endswith("/TRAN/rapport-1"))
        self.assertTrue(c5.SOURCES["fr"]["house"].endswith("/chambre/seance-20/journaux"))
        self.assertTrue(c5.LEGACY_SOURCES["fr"]["report"].endswith("/TRAN/report-1"))
        for candidate in c5.SOURCE_SETS:
            urls = {c5.NOTICE} | {url for edition in candidate.values() for url in edition.values()}
            self.assertIs(c5.archived_routes(urls), candidate)
        with self.assertRaisesRegex(ValueError, "route set"):
            c5.archived_routes({c5.NOTICE})


class AmendmentJournalTests(unittest.TestCase):
    def test_grouped_house_motion_uses_the_preceding_division(self):
        document = b'''<html><body>
            <p><a class="parldata-widget-popup">Member</a>, moved Motion No. 9, on Bill C-5.</p>
            <p><a class="parldata-widget-popup">Member</a>, moved Motion No. 16, on Bill C-5.</p>
            <p><a class="parldata-widget-popup">Member</a>, moved Motion No. 11, on Bill C-5.</p>
            <p>The question was put on Motion No. 9 and it was agreed to on the following division:</p>
            <td class="DivisionNumber">(Division No. 27 -- Vote no 27)</td>
            <td class="DivisionHeader">YEAS: 307, NAYS: 30</td>
            <p>Accordingly, Motion No. 16 was also agreed to on the same division.</p>
            <p>The question was put on Motion No. 11 and it was negatived on the following division:</p>
            <td class="DivisionNumber">(Division No. 28 -- Vote no 28)</td>
            <td class="DivisionHeader">YEAS: 30, NAYS: 307</td>
            </body></html>'''
        motions = c5.house_journal(document, "en")
        self.assertEqual(motions[16]["division"], 27)
        self.assertEqual(motions[16]["divisionBasis"], "applied")
        self.assertEqual(motions[16]["tally"], {"yeas": 307, "nays": 30})
        self.assertEqual(motions[11]["division"], 28)

    def test_senate_roll_call_after_resumption_belongs_to_pending_amendment(self):
        document = '''<div id="content-viewer-document">
            <p>Third reading of Bill C-5</p>
            <p>In amendment, the Honourable Senator Woo moved, seconded by the Honourable Senator Simons:</p>
            <p>That Bill C-5 be amended.</p>
            <p>After debate,</p>
            <p>The question being put on the motion in amendment, it was negatived, on division.</p>
            <p>In amendment, the Honourable Senator McPhedran moved, seconded by the Honourable Senator Karetak-Lindell:</p>
            <p>That Bill C-5 be amended.</p>
            <p>After debate,</p>
            <h3>Another item</h3>
            <h3>Bills – Third Reading</h3>
            <p>And on the motion in amendment of the Honourable Senator McPhedran, seconded by the Honourable Senator Karetak-Lindell:</p>
            <p>The question being put on the motion in amendment, it was negatived on the following vote:</p>
            <p>YEAS</p><p>The Honourable Senators</p><p>Names—6</p>
            <p>NAYS</p><p>The Honourable Senators</p><p>Names—67</p>
            <p>ABSTENTIONS</p><p>The Honourable Senators</p><p>Names—7</p>
            <p>Third reading of Bill C-6</p>
            </div>'''.encode()
        motions = c5.senate_journal(document, "en")
        self.assertIsNone(motions["Woo"]["tally"])
        self.assertEqual(motions["McPhedran"]["tally"], {"yeas": 6, "nays": 67, "abstentions": 7})
