from importlib import import_module
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
links = import_module("canadabuys-procurement-links")


def notice(reference, amendment="001", *, issuer_fr="Organisme"):
    return {"referenceNumber": reference, "amendmentNumber": amendment, "solicitationNumber": "WS123",
            "issuingOrganizationEn": "Organization", "issuingOrganizationFr": issuer_fr}


class CanadaBuysProcurementLinksTests(unittest.TestCase):
    def test_matches_exact_issuer_and_keeps_contract_amendments_separate(self):
        tenders = [notice("T-123"), notice("T-123"), notice("T-456", "002"), notice("T-789", issuer_fr="Autre")]
        awards = [
            {**notice("A-123"), "contractNumber": "CW789"},
            {**notice("A-456", issuer_fr="Tiers"), "contractNumber": "CW789"},
        ]
        history = [
            {**notice("H-123", "000"), "contractNumber": "CW789", "publishedRecordCount": "3"},
            {**notice("H-123", "001"), "contractNumber": "CW789", "publishedRecordCount": "3"},
        ]
        award_rows, history_rows, coverage = links.link_relationships(tenders, awards, history)
        self.assertEqual(award_rows[0]["tender"], {"status": "matched", "noticeAndAmendmentIds": [
            {"referenceNumber": "T-123", "amendmentNumber": "001"},
            {"referenceNumber": "T-456", "amendmentNumber": "002"},
        ]})
        self.assertEqual(award_rows[0]["contractHistory"], {"status": "matched", "historyNoticeAndAmendmentIds": [
            {"referenceNumber": "H-123", "amendmentNumber": "000"},
            {"referenceNumber": "H-123", "amendmentNumber": "001"},
        ]})
        self.assertEqual(award_rows[1]["tender"], {"status": "issuer-disagrees"})
        self.assertEqual(award_rows[1]["contractHistory"], {"status": "solicitation-or-issuer-disagrees"})
        self.assertEqual(len(history_rows), 2)
        self.assertEqual(coverage["contractVersionCountDifferences"][0]["rowsInExport"], 2)
        self.assertEqual(coverage["contractVersionCountDifferences"][0]["publishedCounts"], ["3"])

    def test_identical_publisher_placeholders_cannot_form_a_relationship(self):
        tender = {**notice("T-123"), "solicitationNumber": "N/A"}
        award = {**notice("A-123"), "solicitationNumber": "N/A", "contractNumber": "CW789"}
        history = {**notice("H-123"), "solicitationNumber": "N/A", "contractNumber": "CW789",
                   "publishedRecordCount": "1"}
        awards, _, _ = links.link_relationships([tender], [award], [history])
        self.assertEqual(awards[0]["solicitationNumber"], "N/A")
        self.assertEqual(awards[0]["tender"]["status"], "missing-solicitation-or-issuer")
        self.assertEqual(awards[0]["contractHistory"]["status"], "missing-contract-solicitation-or-issuer")

    def test_outstanding_version_differences_exclude_agreeing_contracts(self):
        row = {**notice("H-123", "001"), "contractNumber": "CW789", "publishedRecordCount": "3",
               "titleEn": "Contract", "titleFr": "Contrat", "statusEn": "Active", "statusFr": "Actif"}
        older = {**row, "amendmentNumber": "000"}
        catalogue = json.dumps({"result": {"resources": [{"id": links.HISTORY_RESOURCE_ID, "url": links.HISTORY_URL,
                                                         "format": "CSV"}]}})
        with patch.object(links, "contract_rows", return_value=[older, row]):
            _, _, agreeing = links.consolidated_history(lambda url: b"stub", catalogue, "2026-2027", [], [], [older, row])
        self.assertEqual(agreeing["fiscalVersionReconciliation"],
                         {"same-versions": 1, "outstandingVersionDifferences": 0})
        with patch.object(links, "contract_rows", return_value=[row]):
            _, _, absent = links.consolidated_history(lambda url: b"stub", catalogue, "2026-2027", [], [], [older, row])
        self.assertEqual(absent["fiscalVersionReconciliation"],
                         {"fiscal-versions-absent": 1, "outstandingVersionDifferences": 1})

    def test_consolidated_history_resolves_only_the_additional_verified_versions(self):
        row = {**notice("H-123", "001"), "contractNumber": "CW789", "publishedRecordCount": "2",
               "titleEn": "Contract", "titleFr": "Contrat", "statusEn": "Active", "statusFr": "Actif"}
        older = {**row, "amendmentNumber": "000"}
        award = {**notice("A-123"), "contractNumber": "CW789", "contractHistory": {"status": "fiscal"}}
        catalogue = json.dumps({"result": {"resources": [{"id": links.HISTORY_RESOURCE_ID, "url": links.HISTORY_URL,
                                                             "format": "CSV"}]}})
        with patch.object(links, "contract_rows", return_value=[older, row]):
            _, _, coverage = links.consolidated_history(lambda url: b"stub", catalogue, "2026-2027", [], [award], [row])
        self.assertEqual(coverage["fiscalVersionReconciliation"], {"resolved": 1, "outstandingVersionDifferences": 0})
        self.assertEqual(coverage["fiscalVersionDifferences"][0]["addedNoticeAndAmendmentIds"],
                         [{"referenceNumber": "H-123", "amendmentNumber": "000"}])
        self.assertEqual(award["contractHistory"], {"status": "fiscal"})
        self.assertEqual(award["consolidatedContractHistory"]["status"], "matched")
