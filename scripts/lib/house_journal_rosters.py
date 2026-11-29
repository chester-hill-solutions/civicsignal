"""Recover House vote positions from the numbered roll calls in official Journals."""

from collections import Counter
import gzip
from hashlib import sha256
import json
import re
import unicodedata

from lib.html_tree import cls, tree


class HouseJournalRosters:
    def __init__(self, archive, session):
        raw = archive.read_bytes()
        packet = json.loads(raw)
        if (packet.get("collection"), packet.get("session"), packet.get("sourceCompression")) != (
                "house-journals", session, "gzip"):
            raise ValueError("Select a compressed House Journal archive for the roll-call session")
        self.sha256 = sha256(raw).hexdigest()
        self.objects = archive.parent / "sources" / "objects"
        self.sources = {row["url"]: row["sha256"] for row in packet["sources"]}
        self.passages = {}
        for record in packet["records"]:
            for passage in record["details"]["passages"]:
                if len(passage["links"]) != 1:
                    continue
                link = passage["links"][0]
                label = re.fullmatch(r"Recorded vote ([1-9][0-9]*)", link["label"])
                if label:
                    identity = (label[1], record["language"])
                    if identity in self.passages:
                        raise ValueError(f"Multiple House Journal citations for {identity}")
                    self.passages[identity] = (record, passage, link)

    def _read_members(self, key, vote):
        language = vote["language"]
        record, passage, link = self.passages[key, language]
        if link["url"] != vote["url"]:
            raise ValueError(f"House Journal detail URL does not match division {key} ({language})")
        citation = passage["url"]
        document, separator, anchor = citation.partition("#DOC--")
        if not separator or not re.fullmatch(r"[0-9]+", anchor) or document != record["url"]:
            raise ValueError(f"House Journal division {key} lacks an exact source anchor")
        digest = self.sources[document]
        if not re.fullmatch(r"[0-9a-f]{64}", digest):
            raise ValueError(f"House Journal division {key} has an invalid source hash")
        source = (self.objects / digest[:2] / digest).read_bytes()
        if sha256(source).hexdigest() != digest:
            raise ValueError(f"House Journal division {key} source hash mismatch")
        raw = gzip.decompress(source).decode("utf-8-sig")
        nodes = tree(raw).findall(lambda node: cls(node, "DivisionNumber") and
                                   re.search(rf"\bDivision\s+No\.?\s*{key}\b", node.text(), re.I))
        if len(nodes) != 1 or nodes[0].parent.parent.attrs.get("id", "").strip() != "TABLE" + anchor:
            raise ValueError(f"House Journal division {key} does not match its archived source anchor")
        table = nodes[0].parent.parent
        sections = {}
        for cell in table.findall(lambda node: node.tag == "td" and cls(node, "DivisionType")):
            heading = cell.find(lambda node: node.tag == "p" and cls(node, "DivisionType"))
            marker = re.match(r"\w+", heading.text()) if heading else None
            position = {"YEAS": "yea", "NAYS": "nay", "PAIRED": "paired"}.get(marker[0].upper() if marker else "")
            if not position or position in sections:
                raise ValueError(f"Invalid House Journal position heading for division {key} ({language})")
            names = [node.text() for node in cell.findall(lambda node: node.tag == "span" and cls(node, "DivisionItem"))]
            if len(names) == 1 and re.fullmatch(r"Nil\s*[-–—]+\s*Aucun", names[0], re.I):
                names = []
            if not all(names):
                raise ValueError(f"Empty House Journal name in division {key} ({language})")
            sections[position] = names
        members = [{"name": name, "position": position, "paired": position == "paired", "memberId": None,
                    "affiliation": None, "constituency": None, "province": None, "url": None}
                   for position, names in sections.items() for name in names]
        tally = Counter(member["position"] for member in members)
        header = table.find(lambda node: cls(node, "DivisionHeader"))
        printed = re.search(r"(?:YEAS|POUR)\s*:\s*(\d+),\s*(?:NAYS|CONTRE)\s*:\s*(\d+)", header.text()) if header else None
        if not printed or (tally["yea"], tally["nay"]) != (int(printed[1]), int(printed[2])) or not members:
            raise ValueError(f"House Journal names do not account for the printed tally in division {key} ({language})")
        expected = vote["details"]
        if any(expected[field] is not None and expected[field] != tally[position]
               for field, position in (("yeas", "yea"), ("nays", "nay"), ("paired", "paired"))):
            raise ValueError(f"House Journal names do not account for the catalogue tally in division {key} ({language})")
        if language == "en":
            summary = f"Journal roll call. Yeas: {tally['yea']}, nays: {tally['nay']}, paired: {tally['paired']}."
        else:
            summary = f"Scrutin consigné aux Journaux. Pour : {tally['yea']}, contre : {tally['nay']}, pairés : {tally['paired']}."
        return {"key": key, "language": language, "title": vote["title"], "summary": summary, "date": vote["date"],
                "url": citation, "details": {"kind": "house-roll-call", "members": members}}

    def recover(self, key, votes):
        records = [self._read_members(key, votes[language]) for language in ("en", "fr")]
        signatures = [Counter((unicodedata.normalize("NFKC", member["name"]).casefold(), member["position"])
                              for member in record["details"]["members"]) for record in records]
        if signatures[0] != signatures[1]:
            raise ValueError(f"House Journal division {key} has different named positions across languages")
        return records
