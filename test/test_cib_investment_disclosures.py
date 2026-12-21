"""Checks the CIB map script is discovered from the publisher page rather than pinned."""
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("cib_investment_disclosures", SCRIPTS / "cib-investment-disclosures.py")
cib = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(cib)

CURRENT = "/dist/scripts/main.js?id=09c6b491ae9c5136ca3681e7f2a4d2fa"
PREVIOUS = "/dist/scripts/main.js?id=79217103f97e6f19b39c1201fbf7cb35"


def page(source):
    return cib.tree(f'<html lang="en"><body><script src="{source}"></script></body></html>')


class ProjectScriptTest(unittest.TestCase):
    def test_discovers_the_single_bilingual_publisher_script(self):
        url = "https://cib-bic.ca" + CURRENT
        self.assertEqual(cib.project_script({"en": page(CURRENT), "fr": page(CURRENT)}), url)
        self.assertEqual(cib.byte_limit(url), 1_000_000)

    def test_refuses_a_missing_or_diverging_script(self):
        with self.assertRaisesRegex(ValueError, "does not cite one publisher script"):
            cib.project_script({"en": page(""), "fr": page("")})
        with self.assertRaisesRegex(ValueError, "different publisher scripts"):
            cib.project_script({"en": page(CURRENT), "fr": page(PREVIOUS)})

    def test_byte_limit_refuses_an_unregistered_script_url(self):
        with self.assertRaises(ValueError):
            cib.byte_limit("https://cib-bic.ca/dist/scripts/main.js?id=not-a-hash")


class ReplayOrderTest(unittest.TestCase):
    """The map script URL is read from the page, so sources replay by URL, not position."""

    bodies = {"https://example.test/b": b"B", "https://example.test/a": b"A"}

    def test_archive_with_a_page_derived_order_still_replays(self):
        stamp = "2026-12-21T00:00:00+00:00"

        def archived(_scope, get):
            return {"collection": "example", "observedAt": stamp,
                    "value": (get("https://example.test/b") + get("https://example.test/a")).decode()}

        def requested(_scope, get):
            first, second = get("https://example.test/a"), get("https://example.test/b")
            return {"collection": "example", "observedAt": stamp, "value": (second + first).decode()}

        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            cib.archive_inventory(output, None, archived, self.bodies.__getitem__)
            with self.assertRaisesRegex(ValueError, "out-of-order"):
                cib.replay_inventory(output, "example", requested, lambda _: 10)
            verified = cib.replay_inventory(output, "example", requested, lambda _: 10, ordered=False)
            self.assertEqual(verified["sourcesVerified"], 2)

    def test_unarchived_source_is_still_refused(self):
        stamp = "2026-12-21T00:00:00+00:00"

        def archived(_scope, get):
            return {"collection": "example", "observedAt": stamp, "value": get("https://example.test/a").decode()}

        def requested(_scope, get):
            return {"collection": "example", "observedAt": stamp, "value": get("https://example.test/b").decode()}

        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            cib.archive_inventory(output, None, archived, self.bodies.__getitem__)
            with self.assertRaisesRegex(ValueError, "Missing source receipt"):
                cib.replay_inventory(output, "example", requested, lambda _: 10, ordered=False)


if __name__ == "__main__":
    unittest.main()
