#!/usr/bin/env python3
"""Reconcile published Estimates schedules with the 2026 appropriation Acts."""

import argparse
from collections import Counter
from datetime import datetime, timezone
from hashlib import sha256
from importlib import import_module
import json
from pathlib import Path
import re
import unicodedata

from lib.html_tree import cls, tree
from lib.parliament_intake import archive_inventory, replay_inventory

acts = import_module("federal-appropriation-acts")
COLLECTION = "federal-appropriation-votes"
FAMILIES = {"2025-26:supplementary:C": {5: "supplementary"}, "2026-27:main:main": {6: "interim", 13: "remainder"},
            "2026-27:supplementary:A": {14: "supplementary"}, "2026-27:supplementary:B": {}}
LANGUAGES = ("en", "fr")
MAX_BYTES = 8 * 1024**2
VOTE = re.compile(r"L?\d+[a-z]?", re.I)
PROPOSED = {"en": "Proposed Schedule", "fr": "proposée au projet de loi de crédits"}
ESTIMATES_TERMS = {"en": ("Main Estimates", "Supplementary Estimates", "less the total of the interim appropriations"),
                   "fr": ("budget principal des dépenses", "budget supplémentaire des dépenses", "moins le total des crédits provisoires")}


def label(value):
    return unicodedata.normalize("NFKC", value).casefold().replace("’", "'").replace("ʼ", "'")


def amount(text):
    if not re.fullmatch(r"(?:\d+|\d{1,3}(?:[ ,]\d{3})+)", text):
        raise ValueError(f"Unexpected published whole-dollar appropriation amount: {text}")
    return int(text.replace(",", "").replace(" ", ""))


def document(body, language, tag):
    root = tree(body.decode("utf-8-sig"))
    html = root.find(lambda node: node.tag == "html")
    scope = root.find(lambda node: node.tag == "main" if tag == "main" else node.attrs.get("id") == tag)
    if not html or html.attrs.get("lang", "").split("-", 1)[0] != language or not scope:
        raise ValueError(f"Appropriation document lacks its published {language} region")
    return scope


def insert(rows, organization, vote, authorized, citation, row, *, schedule, listed=None):
    key = (label(organization), vote.casefold())
    if key in rows or not organization:
        raise ValueError(f"Missing or duplicate published organization and vote: {key}")
    rows[key] = {"organization": organization, "vote": vote, "amountCad": authorized, "citationUrl": citation,
                 "tableRow": row, "schedule": schedule, **({"listedMainAmountCad": listed} if listed is not None else {})}


def proposed_votes(body, language, citation):
    root = document(body, language, "main")
    result = {}
    table_count = 0
    for table in root.findall(lambda node: node.tag == "table"):
        caption = table.find(lambda node: node.tag == "caption")
        if caption is None or PROPOSED[language].casefold() not in caption.text().casefold():
            continue
        table_count += 1
        anchor = table.attrs.get("id")
        if not anchor or not re.fullmatch(r"tbl\d+", anchor):
            raise ValueError("Proposed Estimates schedule has no published table coordinate")
        schedule = re.search(r"(?:schedule|annexe)\s+([12])\b", caption.text(), re.I)
        if not schedule:
            raise ValueError("Proposed Estimates schedule has no printed number")
        rows = table.findall(lambda node: node.tag == "tr")
        total = 0
        organization = ""
        for index, row in enumerate(rows, 1):
            cells = [node.text() for node in row.children if node.tag in ("th", "td")]
            if len(cells) == 1 and row.children[0].attrs.get("colspan") == "3":
                organization = cells[0]
            elif len(cells) == 3 and VOTE.fullmatch(cells[0]):
                value = amount(cells[2])
                insert(result, organization, cells[0], value, f"{citation}#{anchor}", index, schedule=schedule[1])
                total += value
        published_total = [node.text() for node in rows[-1].children if node.tag in ("th", "td")]
        if len(published_total) != 2 or label(published_total[0]) != "total" or amount(published_total[1]) != total:
            raise ValueError(f"Proposed Estimates schedule total does not reconcile: {citation}#{anchor}")
    if table_count != 2 or not result:
        raise ValueError(f"Missing proposed Estimates schedules: {citation}")
    return result


def enacted_votes(body, language, citation, role, source, estimates_key):
    root = document(body, language, "docCont")
    section = root.find(lambda node: cls(node, "Section") and re.match(r"^2\s", node.text()))
    title = root.find(lambda node: cls(node, "Title-of-Act"))
    expected = source["title"]
    if not section or not title or title.text() != expected:
        raise ValueError(f"Appropriation Act title or section 2 is missing: {citation}")
    wording = section.text()
    marker = r"\$(\d[\d,]*)\b" if language == "en" else r"\b(\d[\d ]*)\s*\$"
    match = re.search(marker, wording)
    if not match:
        raise ValueError(f"Appropriation Act has no section 2 total: {citation}")
    total = amount(match[1].strip())
    fiscal, _, edition = estimates_key.split(":")
    closing_year = int(fiscal[:4]) + 1
    fiscal_close = f"March 31, {closing_year}" if language == "en" else f"31 mars {closing_year}"
    if fiscal_close not in wording:
        raise ValueError(f"Appropriation Act refers to another fiscal year: {citation}")
    main_term, supplementary_term, interim_deduction = ESTIMATES_TERMS[language]
    if role == "supplementary" and f"{supplementary_term} ({edition})" not in wording:
        raise ValueError(f"Appropriation Act refers to another supplementary edition: {citation}")

    section_amount = None
    if role in ("interim", "remainder"):
        siblings = section.parent.children
        provisions = siblings[siblings.index(section) + 1]
        if not cls(provisions, "ProvisionList") or main_term not in provisions.text():
            raise ValueError(f"Appropriation Act has no section 2 Main Estimates provisions: {citation}")
    if role == "interim":
        fraction = "three twelfths" if language == "en" else "trois douzièmes"
        base = provisions.find(lambda item: cls(item, "Paragraph") and re.match(r"^\(?a\)", item.text()) and fraction in item.text())
        base_amount = re.search(marker, base.text()) if base else None
        if base_amount is None:
            raise ValueError(f"Interim supply has no section 2(a) base fraction: {citation}")
        section_amount = amount(base_amount[1].strip())
    if role == "remainder":
        parts = [re.search(marker, part.text()) for part in provisions.children
                 if interim_deduction in part.text()]
        if len(parts) != 2 or any(value is None for value in parts) or sum(amount(value[1].strip()) for value in parts) != total:
            raise ValueError(f"Balance of Main does not reconcile both section 2 interim deductions: {citation}")
    result = {}
    for schedule in root.findall(lambda node: cls(node, "Schedule")):
        heading = schedule.find(lambda node: cls(node, "scheduleLabel"))
        anchor = heading.attrs.get("id") if heading else None
        schedule_number = re.search(r"\b([12](?:\.[1-9])?)\b", heading.text()) if heading else None
        if not anchor or not schedule_number:
            raise ValueError(f"Appropriation schedule has no source coordinate: {citation}")
        for table in schedule.findall(lambda node: node.tag == "table"):
            organization = ""
            for index, row in enumerate(table.findall(lambda node: node.tag == "tr"), 1):
                cells = [node for node in row.children if node.tag in ("td", "th")]
                if len(cells) != 4:
                    continue
                names = cells[1].find(lambda node: cls(node, "BilingualItemFirst"))
                if names:
                    organization = names.text()
                vote = cells[0].text()
                if VOTE.fullmatch(vote):
                    first = amount(cells[2].text())
                    value = amount(cells[3].text()) if role == "interim" else first
                    insert(result, organization, vote, value, f"{citation}#{anchor}", index, schedule=schedule_number[1],
                           listed=first if role == "interim" else None)
    scheduled_total = sum(row["amountCad"] for row in result.values() if role != "interim" or row["schedule"] != "2")
    reported_total = scheduled_total + (section_amount or 0)
    if not result or (role != "remainder" and reported_total != total):
        raise ValueError(f"Enacted vote rows do not reconcile with section 2: {citation}")
    return {"rows": result, "section2AmountCad": total,
            **({"section2aBaseAmountCad": section_amount} if section_amount is not None else {})}


def prepare(justice_path, estimates_paths):
    justice, era = acts.pinned_manifest(justice_path, "justice-annual-statutes")
    if justice["year"] != 2026:
        raise ValueError("Select the archived 2026 Justice catalogue")
    acts_by_chapter = {row["chapter"]: row for row in justice["records"]}
    scoped_chapters = {chapter for chapters in FAMILIES.values() for chapter in chapters}
    for language in LANGUAGES:
        catalogue_chapters = {number for number, record in acts_by_chapter.items()
                              if re.fullmatch(acts.TITLE[language], record["editions"][language]["title"], re.I)}
        if catalogue_chapters != scoped_chapters:
            raise ValueError(f"Justice's {language} appropriation catalogue has changed. Reconcile the new chapters before publishing.")
    assets = {}
    estimates = {}
    for path in estimates_paths:
        packet, digest = acts.pinned_manifest(path, "treasury-estimates")
        for row in packet["records"]:
            if row["key"] not in FAMILIES:
                continue
            if row["key"] in estimates:
                raise ValueError("Duplicate Estimates archive for a scoped publication")
            estimates[row["key"]] = {"editions": {}, "archiveSha256": digest}
            for lang, edition in row["editions"].items():
                html = edition["html"]
                if html["status"] != "verified":
                    raise ValueError(f"No verified Estimates edition: {row['key']} {lang}")
                assets[html["url"]] = (path, html["sha256"])
                estimates[row["key"]]["editions"][lang] = {"url": html["url"], "sha256": html["sha256"]}
    if estimates.keys() != FAMILIES.keys():
        raise ValueError("Missing Treasury Board publication for a scoped vote reconciliation")
    plan = {}
    for key, chapters in FAMILIES.items():
        laws = {}
        for chapter, role in chapters.items():
            record = acts_by_chapter[chapter]
            editions = {}
            for language, edition in record["editions"].items():
                doc = edition["document"]
                if doc["status"] != "verified":
                    raise ValueError(f"No verified enacted text: 2026:{chapter} {language}")
                assets[doc["url"]] = (justice_path, doc["sha256"])
                editions[language] = {"url": doc["url"], "sha256": doc["sha256"], "title": edition["title"]}
            laws[role] = {"id": f"SC-2026-c{chapter}", "billNumber": record["billNumber"], "editions": editions, "archiveSha256": era}
        plan[key] = {"estimates": estimates[key], "acts": laws}
    return plan, assets


def matching_rows(proposed, enacted, mode):
    if mode == "main":
        interim, remainder = (enacted[role]["rows"] for role in ("interim", "remainder"))
        main_total = sum(row["amountCad"] for row in proposed.values())
        gross = sum(row["amountCad"] for row in remainder.values())
        if main_total != sum(report["section2AmountCad"] for report in enacted.values()) or gross != main_total:
            raise ValueError("Main Estimates gross schedules and interim and remaining statutory totals disagree")
        projected_keys = set(proposed) | set(interim) | set(remainder)
    else:
        supplement = enacted["supplementary"]["rows"]
        projected_keys = set(proposed) | set(supplement)
    records = []
    for key in sorted(projected_keys):
        estimate = proposed.get(key)
        if mode == "main":
            interim_vote, remainder_vote = interim.get(key), remainder.get(key)
            rows = {"interim": interim_vote, "remainder": remainder_vote}
            lined_up = (estimate is not None and remainder_vote is not None
                        and remainder_vote["amountCad"] == estimate["amountCad"]
                        and remainder_vote["schedule"] == estimate["schedule"]
                        and (interim_vote is None or (interim_vote["listedMainAmountCad"] == estimate["amountCad"]
                                                     and interim_vote["amountCad"] <= estimate["amountCad"])))
        else:
            enacted_vote = supplement.get(key)
            rows = {"supplementary": enacted_vote}
            lined_up = (estimate is not None and enacted_vote is not None
                        and estimate["amountCad"] == enacted_vote["amountCad"]
                        and estimate["schedule"] == enacted_vote["schedule"])
        record = {"status": "verified" if lined_up else "unresolved-vote-relationship", "proposed": estimate, "enacted": rows}
        if mode == "main" and lined_up:
            record["interimAuthority"] = "printed-interim-schedule" if interim_vote else "section-2-a-base-fraction"
            record["remainderAmountBasis"] = "gross-printed-schedule-section-2-subtracts-interim"
        records.append(record)
    return records


def collect(plan, acquire):
    def read(source):
        data = acquire(source["url"])
        if sha256(data).hexdigest() != source["sha256"]:
            raise ValueError(f"Scoped vote source hash differs: {source['url']}")
        return data

    evidence = {}
    for key, group in plan.items():
        by_language = {}
        for language in LANGUAGES:
            source = group["estimates"]["editions"][language]
            proposed = proposed_votes(read(source), language, source["url"])
            enacted = {}
            for role, law in group["acts"].items():
                edition = law["editions"][language]
                enacted[role] = enacted_votes(read(edition), language, edition["url"], role, edition, key)
            if enacted:
                rows = matching_rows(proposed, enacted, "main" if "interim" in enacted else "supplementary")
            else:
                rows = [{"status": "proposed-with-no-act-in-pinned-inventory", "proposed": row} for row in proposed.values()]
            by_language[language] = {"proposedVotes": len(proposed), "proposedTotalCad": sum(r["amountCad"] for r in proposed.values()),
                                      "enactedVotes": {role: len(proof["rows"]) for role, proof in enacted.items()},
                                      "enactedAmounts": {role: {k: v for k, v in proof.items() if k != "rows"}
                                                         for role, proof in enacted.items()},
                                      "statusCounts": dict(Counter(row["status"] for row in rows)), "votes": rows}
        for field in ("proposedVotes", "proposedTotalCad", "enactedVotes", "enactedAmounts", "statusCounts"):
            if by_language["en"][field] != by_language["fr"][field]:
                raise ValueError(f"Bilingual Estimates {field} differs: {key}")
        if "unresolved-vote-relationship" in by_language["en"]["statusCounts"]:
            raise ValueError(f"Published vote rows have unresolved relationships: {key}")
        evidence[key] = by_language
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "coverage": {"estimatesPublications": len(evidence),
                         "publicationsWithEnactedVotes": sum(bool(group["acts"]) for group in plan.values()),
                         "byPublication": {key: {lang: report[lang]["statusCounts"] for lang in LANGUAGES}
                                           for key, report in evidence.items()}},
            "inputs": plan, "publications": evidence}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--justice-archive", type=Path)
    parser.add_argument("--estimates-archive", type=Path, action="append", default=[])
    args = parser.parse_args()
    if args.verify_archive:
        plan = json.loads(args.verify_archive.read_bytes())["inputs"]
        result = replay_inventory(args.verify_archive, COLLECTION, lambda _, read: collect(plan, read), lambda _: MAX_BYTES)
    else:
        if not args.justice_archive or not args.estimates_archive:
            parser.error("--output requires the Justice and Estimates archive manifests")
        plan, assets = prepare(args.justice_archive, args.estimates_archive)
        def acquire(url):
            path, digest = assets[url]
            return acts.original(path, digest, MAX_BYTES)
        packet = archive_inventory(args.output, None, lambda _, read: collect(plan, read), acquire)
        result = {"collection": COLLECTION, "sourcesArchived": len(packet["sources"])}
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
