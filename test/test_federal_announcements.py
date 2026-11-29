"""Test bounded Canada.ca bilingual announcement archives and exact replay."""
import importlib.util
from pathlib import Path
import tempfile
import sys
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "federal-announcements.py"
sys.path.insert(0, str(SCRIPT.parent))
SPEC = importlib.util.spec_from_file_location("federal_announcements", SCRIPT)
ann = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(ann)

def fixtures():
    pages={}
    for key,url in ann.FEEDS.items():
        lang=key.rsplit("-",1)[1]; org=key.rsplit("-",1)[0]
        title={"en":f"{org.title()} announcement","fr":f"Annonce {org}"}[lang]
        original=f"https://www.canada.ca/{lang}/{org}/news/2026/11/28/sample.html"
        issuer=ann.ORGS[org][1 if lang=="en" else 2]
        pages[url]=(f'<feed xmlns="http://www.w3.org/2005/Atom"><title>{issuer}</title><updated>2026-11-28T10:00:00Z</updated><entry><id>urn:{org}:1:{lang}</id><title>{title}</title><published>2026-11-28T09:00:00Z</published><link rel="alternate" href="{original}"/><category term="News Release"/></entry></feed>').encode()
        pages[original]=b"<html><head></head><body><h1>Sample</h1></body></html>"
    return pages

class FederalAnnouncementsTest(unittest.TestCase):
    def test_feed_and_original_archive_replay(self):
        pages=fixtures()
        with tempfile.TemporaryDirectory() as tmp:
            output=Path(tmp)/"latest.json"
            packet=ann.archive_inventory(output,None,ann.collect,pages.__getitem__)
            self.assertEqual(packet["coverage"]["feedEntries"],{key:1 for key in ann.FEEDS})
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["sampledOriginals"],6)
            self.assertEqual(ann.verify_archive(output)["collection"],ann.COLLECTION)

    def test_timezone_and_official_link_are_required(self):
        pages=fixtures(); key=next(iter(ann.FEEDS)); url=ann.FEEDS[key]; body=pages[url].replace(b"2026-11-28T09:00:00Z",b"2026-11-28T09:00:00")
        with self.assertRaises(ValueError): ann.feed_rows(body,key)
        with self.assertRaises(ValueError): ann.policy("https://evil.example/news.html")

    def test_inaccessible_sample_is_recorded_and_replays_as_gap(self):
        pages=fixtures(); bad=next(k for k in pages if k.endswith("sample.html"))
        def acquire(url):
            if url==bad: raise OSError("HTTP 403")
            return pages[url]
        with tempfile.TemporaryDirectory() as tmp:
            output=Path(tmp)/"latest.json"; packet=ann.archive_inventory(output,None,ann.collect,acquire)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["sampledOriginalGaps"],1)
            self.assertEqual(ann.verify_archive(output)["coverage"],packet["coverage"])

if __name__=="__main__": unittest.main()
