"""Exercise bounded archival and replay of Lobbying open data."""

import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
import zipfile


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "lobbying-disclosures.py"
SPEC = importlib.util.spec_from_file_location("lobbying_disclosures", SCRIPT)
lobby = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(lobby)


def zipped(files):
    target = io.BytesIO()
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, content in files.items():
            archive.writestr(name, content)
    return target.getvalue()


def sources_fixture():
    sources = {}
    xlsx = zipped({"[Content_Types].xml": b"<Types/>", "xl/workbook.xml": b"<workbook/>",
                   "xl/_rels/workbook.xml.rels": b"<Relationships/>"})
    for name, config in lobby.DATASETS.items():
        resource_rows = [
            {"id": config["zipId"], "name": config["title"], "format": "CSV", "url": config["zip"]},
            {"id": config["dictionaryId"], "name": "Data Dictionary for " + config["title"],
             "format": "XLS", "url": config["dictionary"]},
        ]
        sources[lobby.CATALOGUES[name]] = json.dumps({"success": True, "result": {
            "id": config["id"], "title": config["title"], "metadata_modified": "2026-11-23T11:11:19.797770",
            "organization": {"title": lobby.EXPECTED_ORGANIZATION}, "resources": resource_rows,
        }}).encode()
        sources[config["zip"]] = zipped({
            f"{name}_primary.csv": b"ID,Name\n1,Example\n2,Second\n",
            f"{name}_secondary.csv": b"ID,Value\n1,Thing\n",
        })
        sources[config["dictionary"]] = xlsx
    return sources


class LobbyingDisclosuresTest(unittest.TestCase):
    def test_archives_complete_bundles_dictionaries_and_replays_without_network(self):
        sources = sources_fixture()
        with tempfile.TemporaryDirectory() as directory:
            manifest = Path(directory) / "latest.json"
            packet = lobby.archive_inventory(manifest, None, lobby.collect, sources.__getitem__)
            proof = lobby.verify_archive(manifest)
            self.assertTrue(packet["coverage"]["complete"])
            self.assertEqual(len(packet["records"]), 2)
            self.assertEqual(proof["sourcesVerified"], 6)
            self.assertEqual(proof["manifestSha256"], __import__("hashlib").sha256(manifest.read_bytes()).hexdigest())
            self.assertEqual([row["csvRows"] for row in packet["coverage"]["datasets"].values()], [3, 3])

    def test_bad_csv_does_not_replace_existing_manifest(self):
        sources = sources_fixture()
        with tempfile.TemporaryDirectory() as directory:
            manifest = Path(directory) / "latest.json"
            lobby.archive_inventory(manifest, None, lobby.collect, sources.__getitem__)
            previous = manifest.read_bytes()
            url = lobby.DATASETS["registrations"]["zip"]
            sources[url] = zipped({"broken.csv": b"ID,Name\n1\n"})
            with self.assertRaisesRegex(ValueError, "Malformed or overlong Lobbying CSV"):
                lobby.archive_inventory(manifest, None, lobby.collect, sources.__getitem__)
            self.assertEqual(manifest.read_bytes(), previous)

    def test_rejects_untrusted_source_url(self):
        with self.assertRaisesRegex(ValueError, "Unrecognized Lobbying"):
            lobby.source_policy("https://example.net/snapshot.zip")

    def test_rejects_changed_resource_identity_even_when_label_and_url_match(self):
        name = "communications"
        packet = json.loads(sources_fixture()[lobby.CATALOGUES[name]])
        packet["result"]["resources"][0]["id"] = "different"
        with self.assertRaisesRegex(ValueError, "does not corroborate Lobbying communications"):
            lobby.catalogue_receipt(name, json.dumps(packet).encode())


if __name__ == "__main__":
    unittest.main()
