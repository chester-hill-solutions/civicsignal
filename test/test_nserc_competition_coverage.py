from importlib import import_module
from pathlib import Path
import sys
import unittest


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
rosters = import_module("nserc-cci-review-rosters")
awards = import_module("nserc-arti-awards-inventory")


def search_html(body):
    return ('<html lang="en"><body><div class="block-nserc-connect-awards-database-search-form-block">'
            + body + '</div></body></html>').encode()


class NsercCompetitionCoverageTests(unittest.TestCase):
    def test_roster_table_replays_rowspan_and_does_not_supply_a_blank_affiliation(self):
        root, _ = awards.trace.canonical(b'''<html><main><table>
          <caption>Peer Review Committee membership</caption>
          <tr><th scope="col">Role</th><th scope="col">Name</th><th scope="col">Organization</th></tr>
          <tr><th rowspan="2">Program officers</th><td>A. Officer</td><td rowspan="2">NSERC</td></tr>
          <tr><td>B. Officer</td></tr>
          <tr><th>Members</th><td>C. Member</td><td></td></tr>
        </table></main></html>''')
        main = root.find(lambda node: node.tag == "main")
        records = rosters.roster_members(main, "en")
        self.assertEqual([(row["role"], row["affiliation"]) for row in records],
                         [("program-officer", "NSERC"), ("program-officer", "NSERC"), ("member", None)])

    def test_phantom_pagination_page_is_allowed_only_with_no_results_message(self):
        first = search_html('''<table data-drupal-selector="edit-results">
           <caption>Search results: Showing 1 to 1 of 1 award</caption>
           <tr><td>A. Reviewer</td><td><a href="/en/awards-database/31415">Project</a></td>
           <td>CA$10,000</td><td>2024-2025</td><td>Applied Research Tools and Instruments Grants</td></tr>
           </table><gcds-pagination current-page="1" total-pages="2"></gcds-pagination>''')
        scope = (2024, 2024)
        next_url = awards.query("en", "fiscal", scope, page=2)
        data = {awards.query("en", "fiscal", scope): first, next_url: search_html("No results found.")}
        replay = awards.collect_pages(data.__getitem__, "en", "fiscal", scope)
        self.assertEqual([row["id"] for row in replay["records"]], ["31415"])
        self.assertEqual(replay["pages"][-1], {"url": next_url, "publisherNoResults": True})
        data[next_url] = first
        with self.assertRaisesRegex(ValueError, "pagination is incomplete"):
            awards.collect_pages(data.__getitem__, "en", "fiscal", scope)
