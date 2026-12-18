"""Regression tests for live CanadaBuys tender notice schema and archive replay."""

import csv
from functools import partial
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "canadabuys-tender-notices.py"
SPEC = importlib.util.spec_from_file_location("canadabuys_tender_notices", SCRIPT)
notices = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(notices)

# Captured from the official openTenderNotice CSV response, 2026-11-28.
LIVE_HEADERS = [
    "title-titre-eng", "title-titre-fra", "referenceNumber-numeroReference",
    "amendmentNumber-numeroModification", "solicitationNumber-numeroSollicitation",
    "publicationDate-datePublication", "tenderClosingDate-appelOffresDateCloture",
    "amendmentDate-dateModification", "expectedContractStartDate-dateDebutContratPrevue",
    "expectedContractEndDate-dateFinContratPrevue", "tenderStatus-appelOffresStatut-eng",
    "tenderStatus-appelOffresStatut-fra", "gsin-nibs", "gsinDescription-nibsDescription-eng",
    "gsinDescription-nibsDescription-fra", "unspsc", "unspscDescription-eng", "unspscDescription-fra",
    "procurementCategory-categorieApprovisionnement", "noticeType-avisType-eng", "noticeType-avisType-fra",
    "procurementMethod-methodeApprovisionnement-eng", "procurementMethod-methodeApprovisionnement-fra",
    "selectionCriteria-criteresSelection-eng", "selectionCriteria-criteresSelection-fra",
    "limitedTenderingReason-raisonAppelOffresLimite-eng", "limitedTenderingReason-raisonAppelOffresLimite-fra",
    "tradeAgreements-accordsCommerciaux-eng", "tradeAgreements-accordsCommerciaux-fra",
    "regionsOfOpportunity-regionAppelOffres-eng", "regionsOfOpportunity-regionAppelOffres-fra",
    "regionsOfDelivery-regionsLivraison-eng", "regionsOfDelivery-regionsLivraison-fra",
    "contractingEntityName-nomEntitContractante-eng",
    "contractingEntityAddressLine-ligneAdresseEntiteContractante-eng",
    "contractingEntityAddressCity-entiteContractanteAdresseVille-eng",
    "contractingEntityAddressProvince-entiteContractanteAdresseProvince-eng",
    "contractingEntityAddressPostalCode-entiteContractanteAdresseCodePostal",
    "contractingEntityAddressCountry-entiteContractanteAdressePays-eng",
    "contractingEntityName-nomEntitContractante-fra",
    "contractingEntityAddressLine-ligneAdresseEntiteContractante-fra",
    "contractingEntityAddressCity-entiteContractanteAdresseVille-fra",
    "contractingEntityAddressProvince-entiteContractanteAdresseProvince-fra",
    "contractingEntityAddressCountry-entiteContractanteAdressePays-fra",
    "endUserEntitiesName-nomEntitesUtilisateurFinal-eng",
    "endUserEntitiesAddress-adresseEntitesUtilisateurFinal-eng",
    "endUserEntitiesName-nomEntitesUtilisateurFinal-fra",
    "endUserEntitiesAddress-adresseEntitesUtilisateurFinal-fra",
    "contactInfoName-informationsContactNom", "contactInfoEmail-informationsContactCourriel",
    "contactInfoPhone-contactInfoTelephone", "contactInfoFax",
    "contactInfoAddressLine-contactInfoAdresseLigne-eng", "contactInfoCity-contacterInfoVille-eng",
    "contactInfoProvince-contacterInfoProvince-eng", "contactInfoPostalcode",
    "contactInfoCountry-contactInfoPays-eng", "contactInfoAddressLine-contactInfoAdresseLigne-fra",
    "contactInfoCity-contacterInfoVille-fra", "contactInfoProvince-contacterInfoProvince-fra",
    "contactInfoCountry-contactInfoPays-fra", "noticeURL-URLavis-eng", "noticeURL-URLavis-fra",
    "attachment-piecesJointes-eng", "attachment-piecesJointes-fra",
    "tenderDescription-descriptionAppelOffres-eng", "tenderDescription-descriptionAppelOffres-fra",
]


def csv_snapshot(name, rows):
    output = io.StringIO(newline="")
    writer = csv.DictWriter(output, fieldnames=LIVE_HEADERS, lineterminator="\r\n")
    writer.writeheader()
    for item in rows:
        row = {header: "" for header in LIVE_HEADERS}
        row.update(item)
        writer.writerow(row)
    return output.getvalue().encode("utf-8")


def make_row(reference, *, solicitation="RFQ-100", amendment="000"):
    return {
        "title-titre-eng": "Example tender", "title-titre-fra": "Appel d'offres exemple",
        "referenceNumber-numeroReference": reference,
        "amendmentNumber-numeroModification": amendment,
        "solicitationNumber-numeroSollicitation": solicitation,
        "publicationDate-datePublication": "2026-11-27",
        "tenderClosingDate-appelOffresDateCloture": "2026-12-07T23:59:00",
        "amendmentDate-dateModification": "",
        "tenderStatus-appelOffresStatut-eng": "Open",
        "tenderStatus-appelOffresStatut-fra": "Ouvert",
        "contractingEntityName-nomEntitContractante-eng": "Example Department",
        "contractingEntityName-nomEntitContractante-fra": "Ministère exemple",
        "noticeURL-URLavis-eng": "https://www.merx.com/public/solicitations/123/abstract?language=EN",
    }


def fixture(*, new_rows=None):
    resources = []
    for item in notices.RESOURCES.values():
        resources.append({"id": item["id"], "name": item["name"], "format": "CSV", "url": item["url"]})
    metadata = json.dumps({"success": True, "result": {
        "id": notices.PACKAGE_ID, "title": notices.PACKAGE_TITLE,
        "metadata_modified": "2026-11-28T06:11:33.299242",
        "organization": {"title": notices.PUBLISHER}, "resources": resources,
    }}).encode()
    open_rows = [make_row("CB-OPEN-1"), make_row("CB-OPEN-2", solicitation="RFQ-200")]
    return {
        notices.API_URL: metadata,
        notices.RESOURCES["new"]["url"]: csv_snapshot("new", new_rows or [make_row("CB-NEW-1")]),
        notices.RESOURCES["open"]["url"]: csv_snapshot("open", open_rows),
    }


class CanadaBuysTenderNoticesTest(unittest.TestCase):
    def test_reconciles_publisher_notice_types_and_keeps_earlier_archives_replayable(self):
        sources = fixture()
        early = {**make_row("CB-EARLY"), "noticeType-avisType-eng": "Request for Information",
                 "noticeType-avisType-fra": "Demande de renseignements"}
        untyped = {**make_row("CB-UNTYPED"), "title-titre-eng": "Request for Information"}
        sources[notices.RESOURCES["open"]["url"]] = csv_snapshot("open", [early, untyped])
        with tempfile.TemporaryDirectory() as directory:
            previous = Path(directory) / "schema1" / "latest.json"
            notices.archive_inventory(previous, None, partial(notices.collect, schema_version=1), sources.__getitem__)
            self.assertNotIn("publisherNoticeTypes", notices.verify_archive(previous)["coverage"])
            current = Path(directory) / "schema2" / "latest.json"
            packet = notices.archive_inventory(current, None, notices.collect, sources.__getitem__)
            kinds = notices.verify_archive(current)["coverage"]["publisherNoticeTypes"]["open"]
            self.assertEqual(kinds, {"requestForInformation": 1, "advanceContractAwardNotice": 0,
                                     "untyped": {"en": 1, "fr": 1}})
            by_id = {row["referenceNumber"]: row for row in packet["records"]}
            self.assertEqual(by_id["CB-EARLY"]["sourceIdentity"], "open:CB-EARLY:000")
            self.assertIsNone(by_id["CB-UNTYPED"]["noticeTypeEn"])

    def test_archives_live_schema_fields_and_replays_exact_bytes(self):
        sources = fixture()
        with tempfile.TemporaryDirectory() as directory:
            manifest = Path(directory) / "latest.json"
            packet = notices.archive_inventory(manifest, None, notices.collect, sources.__getitem__)
            result = notices.verify_archive(manifest)
            self.assertEqual(result["sourcesVerified"], 3)
            self.assertEqual(result["manifestSha256"], hashlib.sha256(manifest.read_bytes()).hexdigest())
            self.assertEqual(packet["coverage"]["newNoticeRows"], 1)
            self.assertEqual(packet["coverage"]["openNoticeRows"], 2)
            self.assertEqual(packet["records"][0]["solicitationNumber"], "RFQ-100")
            self.assertEqual(packet["records"][0]["issuingOrganizationEn"], "Example Department")
            self.assertEqual(packet["records"][0]["publishedAt"], "2026-11-27")
            self.assertEqual(packet["records"][0]["closingAt"], "2026-12-07T23:59:00")
            self.assertTrue(packet["records"][0]["publisherUrl"].startswith("https://canadabuys.canada.ca/"))
            self.assertEqual(len(packet["resources"]["open"]["columns"]), 67)

    def test_allows_zero_new_rows_when_open_snapshot_is_nonempty(self):
        sources = fixture(new_rows=[])
        # Supply header-only CSV, as occurs when the newest publication window is empty.
        sources[notices.RESOURCES["new"]["url"]] = (",".join(LIVE_HEADERS) + "\r\n").encode()
        with tempfile.TemporaryDirectory() as directory:
            packet = notices.archive_inventory(Path(directory) / "latest.json", None, notices.collect, sources.__getitem__)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(packet["coverage"]["newNoticeRows"], 0)
            self.assertEqual(packet["coverage"]["openNoticeRows"], 2)


    def test_names_the_observed_values_when_a_response_is_rejected(self):
        from types import SimpleNamespace
        from unittest import mock
        url = notices.RESOURCES["new"]["url"]
        rejected = SimpleNamespace(returncode=0, stdout=b"x" * 123, stderr=(
            f"\n200 text/html {url} 123").encode())
        with mock.patch.object(notices.subprocess, "run", return_value=rejected):
            with self.assertRaises(OSError) as raised:
                notices.fetch_url(url)
        message = str(raised.exception)
        self.assertIn("status 200", message)
        self.assertIn("content type text/html", message)
        self.assertIn("123 bytes", message)
        self.assertIn("effective URL unchanged", message)

    def test_accepts_the_publisher_octet_stream_delivery(self):
        from types import SimpleNamespace
        from unittest import mock
        url = notices.RESOURCES["new"]["url"]
        body = b'"a"\n"1"\n'
        accepted = SimpleNamespace(returncode=0, stdout=body, stderr=(
            f"\n200 application/octet-stream {url} {len(body)}").encode())
        with mock.patch.object(notices.subprocess, "run", return_value=accepted):
            self.assertEqual(notices.fetch_url(url), body)

    def test_corrupted_retained_source_fails_replay(self):
        sources = fixture()
        with tempfile.TemporaryDirectory() as directory:
            manifest = Path(directory) / "latest.json"
            packet = notices.archive_inventory(manifest, None, notices.collect, sources.__getitem__)
            receipt = packet["sources"][1]
            stored = manifest.parent / "sources" / "objects" / receipt["sha256"][:2] / receipt["sha256"]
            stored.write_bytes(stored.read_bytes() + b"corruption")
            with self.assertRaisesRegex(ValueError, "size|hash"):
                notices.verify_archive(manifest)


if __name__ == "__main__":
    unittest.main()
