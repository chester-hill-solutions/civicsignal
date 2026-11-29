import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"scripts"))
SPEC=importlib.util.spec_from_file_location("accessibility_standards",ROOT/"scripts"/"accessibility-standards-reviews.py")
MODULE=importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(MODULE)

class AccessibilityStandardsTest(unittest.TestCase):
    def fixtures(self):
        return {
            MODULE.WORK: b'''<!DOCTYPE html><html><main><h1>Standards work program</h1><table><tr><th>Title</th><th>Project type</th><th>Current stage code</th><th>Commencement</th><th>Review start</th><th>Review end</th><th>Publication target</th></tr><tr><th>CAN-ASC-6.2 - Accessible AI</th><td>New Standard</td><td>60.60</td><td>2025-01-01</td><td>2025-02-01</td><td>2025-03-01</td><td>2025-12-01</td></tr><tr><th>CAN-ASC-2.1 - Outdoor Spaces</th><td>New Standard</td><td>50.99</td><td>2025-01-01</td><td>2025-02-01</td><td>2025-03-01</td><td>2027</td></tr></table></main></html>''',
            MODULE.INDEXES["en"]: b'<html><main><h1>Standards under public review</h1><p>There are currently no standards under public review.</p></main></html>',
            MODULE.INDEXES["fr"]: "<html><main><h1>Normes en cours</h1><p>Il n’y a actuellement aucune norme en cours d'examen public.</p></main></html>".encode(),
        }

    def test_work_program_retained_when_bilingual_review_indexes_explicitly_empty(self):
        pages=self.fixtures(); packet=MODULE.collect(None,lambda u:pages[u])
        self.assertEqual(len(packet["records"]),2)
        self.assertEqual(packet["reviewIndexes"]["en"]["recordCount"],0)
        self.assertEqual(packet["reviewIndexes"]["fr"]["recordCount"],0)
        self.assertTrue(packet["reviewIndexes"]["en"]["explicitZero"])
        self.assertTrue(packet["reviewIndexes"]["fr"]["explicitZero"])
        self.assertEqual(packet["publishedStandards"][0]["title"],"CAN-ASC-6.2 - Accessible AI")
        self.assertTrue(packet["coverage"]["complete"])

    def test_blank_review_page_is_not_treated_as_zero(self):
        with self.assertRaisesRegex(ValueError,"no explicit zero-review statement"):
            MODULE.parse_review(b"<html><main><h1>Reviews</h1></main></html>","en",MODULE.INDEXES["en"])

    def test_archive_replay(self):
        pages=self.fixtures()
        with tempfile.TemporaryDirectory() as td:
            output=Path(td)/"snapshot.json"
            MODULE.archive_inventory(output,None,MODULE.collect,lambda u:pages[u])
            verified=MODULE.verify_archive(output)
            self.assertEqual(verified["collection"],MODULE.COLLECTION)
            self.assertEqual(verified["sourcesVerified"],3)
            self.assertEqual(json.loads(output.read_text())["coverage"]["publicReviews"],{"en":0,"fr":0})

if __name__=="__main__": unittest.main()
