#!/usr/bin/env python3
"""Reconcile the official 45-1 C-5 amendment records and source editions."""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree
from lib.http_retry import retry_http
from lib.parliament_intake import archive_inventory, replay_inventory
from lib.parliament_pdf import pdf_text

COLLECTION = "c5-amendments"
HOUSE = "https://www.ourcommons.ca"
NOTICE = f"{HOUSE}/Content/House/451/NoticeOrder/020/ordpaper020.PDF"
SOURCES = {
    lang: {
        "report": f"{HOUSE}/documentviewer/{lang}/45-1/TRAN/" + ("report-1" if lang == "en" else "rapport-1"),
        "minutes": f"{HOUSE}/documentviewer/{lang}/45-1/TRAN/" + ("meeting-3/minutes" if lang == "en" else "reunion-3/proces-verbal"),
        "house": f"{HOUSE}/documentviewer/{lang}/45-1/" + ("house/sitting-20/journals" if lang == "en" else "chambre/seance-20/journaux"),
        "senate": f"https://sencanada.ca/{lang}/content/sen/chamber/451/journals/016jr_2025-06-26-{lang[0]}",
    } for lang in ("en", "fr")
}
# The 2026-11-28 capture used the unlocalized French report and House routes; the
# publisher has since moved both. Keep the old route set so that archive replays.
LEGACY_SOURCES = {
    lang: {
        "report": f"{HOUSE}/documentviewer/{lang}/45-1/TRAN/report-1",
        "minutes": SOURCES[lang]["minutes"],
        "house": f"{HOUSE}/documentviewer/{lang}/45-1/house/sitting-20/journals",
        "senate": SOURCES[lang]["senate"],
    } for lang in ("en", "fr")
}
SOURCE_SETS = (SOURCES, LEGACY_SOURCES)
# Report ordinals and official Minutes anchors reconciled in the C-5 source trace.
MINUTES_ANCHORS = (
    (13110005, 13109677), (13109688, 13110059), (13109697, 13109698), (13109703, 13110068),
    (13109715, 13109716), (13109726, 13110072), (13109761, 13109763), (13109776, 13109779),
    (13109786, 13110073), (13109795, 13110074), (13109817, 13109819), (13109832, 13110091),
    (13109835, 13110075), (13109840, 13110076), (13109845, 13110077), (13109809, 13109816),
    (13109862, 13110078), (13109869, 13110080), (13109874, 13110081), (13109877, 13110082),
    (13109880, 13110083), (13109889, 13110084), (13109898, 13110085),
)
HTML_LIMIT = 2 * 1024**2
PDF_LIMIT = 4 * 1024**2
CAPTURE_NAMES = {NOTICE: "house-notice-20.pdf"}
for candidate in SOURCE_SETS:
    for language, sources in candidate.items():
        labels = {"report": "TRAN-report-1", "minutes": "TRAN-minutes-3",
                  "house": "house-journals-20", "senate": "senate-journals-16"}
        CAPTURE_NAMES.update({url: f"{labels[kind]}-{language}.html" for kind, url in sources.items()})


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def byte_limit(url):
    if url == NOTICE:
        return PDF_LIMIT
    if any(url in edition.values() for candidate in SOURCE_SETS for edition in candidate.values()):
        return HTML_LIMIT
    raise ValueError(f"Unregistered C-5 source: {url}")


def fetch(url):
    limit = byte_limit(url)
    media = "application/pdf" if url == NOTICE else "text/html"

    def read():
        request = Request(url, headers={"Accept": media, "User-Agent": "civicsignal.ca research crawler (info@civicsignal.ca)"})
        with build_opener(NoRedirect()).open(request, timeout=30) as reply:
            body = reply.read(limit + 1)
            if reply.status != 200 or reply.headers.get_content_type() != media or not 0 < len(body) <= limit:
                raise ValueError(f"Unexpected C-5 edition response: {url}")
        return body

    return retry_http(url, read)


def archived_routes(urls):
    """Select the publisher route set whose exact URLs the archive retained."""
    for candidate in SOURCE_SETS:
        if urls == {NOTICE, *(url for edition in candidate.values() for url in edition.values())}:
            return candidate
    raise ValueError("Archive does not match a supported C-5 publisher route set")


def load_capture(directory, url):
    limit = byte_limit(url)
    path = directory / CAPTURE_NAMES[url]
    if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= limit:
        raise ValueError(f"Invalid C-5 capture for {url}")
    return path.read_bytes()


def pdf_notices(body, lang):
    offset = 0 if lang == "en" else 306
    text = pdf_text(body, pages=(27, 31), crop=(offset, 306, 792), timeout=30)
    pattern = re.compile(r"^\s*Motion No\.? ([1-9][0-9]*)\s+—\s+([^—\n]+)\s+—\s+", re.I | re.M)
    texts, result_pages = [], {}
    for physical, page in enumerate(text.split("\f")[:-1], 27):
        for match in pattern.finditer(page):
            result_pages[int(match[1])] = physical
        content = re.sub(r"^(?:Friday, June 20, 2025|Le vendredi 20 juin 2025).*\n", "", page, flags=re.M)
        texts.append(content)
    combined = "\n".join(texts)
    matches = list(pattern.finditer(combined))
    ids = [int(item[1]) for item in matches]
    if ids != list(range(1, 27)) or set(result_pages) != set(ids):
        raise ValueError(f"Notice Paper did not reproduce 26 numbered C-5 notices in {lang}")
    records = {}
    for at, match in enumerate(matches):
        end = matches[at + 1].start() if at + 1 < len(matches) else len(combined)
        text = " ".join(combined[match.end():end].split())
        prefix = r"(?:That Bill C-5|Que le projet de loi C-5)"
        sections = re.split(r" — (?=" + prefix + ")", text, maxsplit=1)
        if len(sections) != 2:
            raise ValueError(f"Notice {match[1]} lacks a C-5 motion in {lang}")
        holder, wording = sections
        note_marker = r"(?:Pursuant to Standing Order 76\.1\(2\), notice also received from:|Conformément à l['’]article 76\.1\(2\) du Règlement, avis aussi reçu de\s*:)"
        parts = re.split(note_marker, wording, maxsplit=1)
        ident = int(match[1])
        records[ident] = {"noticeHolder": holder, "noticeDateAsPublished": match[2].strip(), "amendmentText": parts[0].strip(),
                          "additionalNoticesAsPublished": parts[1].strip() if len(parts) > 1 else None,
                          "physicalPage": result_pages[ident], "citationUrl": f"{NOTICE}#page={result_pages[ident]}"}
    return records


def committee_editions(report_body, minutes_body, lang, sources=SOURCES):
    report = tree(report_body.decode("utf-8-sig"))
    minutes = tree(minutes_body.decode("utf-8-sig"))
    root = report.find(lambda node: node.tag == "div" and node.attrs.get("class") == "report-body")
    lead = re.compile(r"^(?:That Bill C-5,|Que le projet de loi C-5,)")
    first = root.find(lambda node: node.tag == "p" and lead.match(node.text())) if root else None
    if first is None:
        raise ValueError(f"C-5 committee report lacks its amendments in {lang}")
    paras = [item.text() for item in first.parent.children if item.tag == "p" and item.text() not in ("Schedule", "Annexe")]
    starts = [i for i, text in enumerate(paras) if lead.match(text)]
    if len(starts) != len(MINUTES_ANCHORS):
        raise ValueError(f"C-5 committee report amendment denominator changed in {lang}")
    anchors = {node.attrs["id"]: node.text() for node in minutes.findall(lambda node: node.attrs.get("id", "").startswith("A_"))}
    def compact(text):
        return "".join(re.findall(r"\w+", text.casefold()))

    result = []
    for ordinal, (move, decision) in enumerate(MINUTES_ANCHORS, 1):
        span = paras[starts[ordinal - 1]: starts[ordinal] if ordinal < len(starts) else len(paras)]
        motion = anchors[f"A_{move}"]
        outcome = anchors[f"A_{decision}"]
        name = (re.search(r"amendment of (.+?)(?:, as amended,)? and it was agreed to", outcome) if lang == "en"
                else re.search(r"amendement (?:modifié )?de (.+?) est mis aux voix et adopté", outcome))
        if not name or name[1] not in motion or "C-5" not in motion:
            raise ValueError(f"Motion and disposition differ at committee amendment {ordinal}/{lang}")
        amended = "as amended" in outcome if lang == "en" else "amendement modifié" in outcome
        # For amended motions the report is the adopted text, and the original motion remains a separate citation.
        if not amended and compact(" ".join(span)) not in compact(motion):
            raise ValueError(f"Report and Minutes text differs at committee amendment {ordinal}/{lang}")
        deemed = re.search(r"deemed (?:to have been )?moved|réputé (?:avoir été )?proposé", motion)
        result.append({"mover": name[1].strip(), "motionBasis": "deemed-moved" if deemed else "moved",
                       "disposition": "agreed-as-amended" if amended else "agreed", "reportText": span,
                       "reportCitationUrl": sources[lang]["report"], "motionCitationUrl": sources[lang]["minutes"] + f"#A_{move}",
                       "decisionCitationUrl": sources[lang]["minutes"] + f"#A_{decision}"})
    return result


def house_journal(body, lang, sources=SOURCES):
    moved = (r"\bmoved Motion No\. (\d+)," if lang == "en" else r"\bpropose la motion no (\d+),")
    direct = (r"^The question was put on Motion No\. (\d+) and it was (agreed to|negatived) on the following division:"
              if lang == "en" else r"^La motion no (\d+), mise aux voix, est (agréée|rejetée) par le vote suivant")
    grouped = (r"^Accordingly, Motions? Nos?\. (\d+)(?: to (\d+))? (?:was|were) also (agreed to|negatived) on the same division"
               if lang == "en" else r"^En conséquence, (?:la motion no|les motions nos) (\d+)(?: à (\d+))? (?:est|sont) aussi (agréée?s?|rejetée?s?) par le même vote")
    moves, decisions, tallies = {}, {}, {}
    pending, last_vote = None, None
    doc = tree(body.decode("utf-8-sig"))
    for node in doc.findall(lambda item: item.tag == "p" or (
            item.tag == "td" and item.attrs.get("class") in ("DivisionNumber", "DivisionHeader"))):
        text = node.text()
        if (match := re.search(moved, text)) and "C-5" in text:
            ident = int(match[1])
            sponsors = node.findall(lambda item: item.tag == "a" and item.attrs.get("class") == "parldata-widget-popup")
            if ident in moves or not sponsors:
                raise ValueError(f"Missing or duplicate mover for C-5 motion {ident}/{lang}")
            moves[ident] = {"mover": sponsors[0].text(), "movementAsPublished": text}
        elif moves and (match := re.match(direct, text)) and int(match[1]) in moves:
            pending = int(match[1]), match[2]
        elif node.attrs.get("class") == "DivisionNumber":
            last_vote = None
            if pending:
                votes = re.search(r"Division No\. (\d+) -- Vote no (\d+)", text)
                if not votes or votes[1] != votes[2]:
                    raise ValueError("The bilingual names of the House division do not identify one vote")
                last_vote = int(votes[1])
                decisions[pending[0]] = (pending[1], last_vote, "recorded")
                pending = None
        elif last_vote and node.attrs.get("class") == "DivisionHeader":
            counts = re.fullmatch(r"(?:YEAS|POUR)\s*:\s*(\d+),\s*(?:NAYS|CONTRE)\s*:\s*(\d+)", text)
            if counts:
                tallies[last_vote] = {"yeas": int(counts[1]), "nays": int(counts[2])}
        elif last_vote and (match := re.match(grouped, text)):
            for ident in range(int(match[1]), int(match[2] or match[1]) + 1):
                if ident in moves:
                    decisions[ident] = (match[3], last_vote, "applied")
        if moves and "C-5" in text and re.search(r"third time and passed|lu une troisième fois et adopté", text, re.I):
            break
    if not moves or moves.keys() != decisions.keys():
        raise ValueError(f"Incomplete House mover and division crosswalk in {lang}: {sorted(set(moves) ^ set(decisions))}")
    return {ident: {**move, "disposition": "agreed" if decisions[ident][0].startswith(("agreed", "agré")) else "negatived",
                    "division": decisions[ident][1], "divisionBasis": decisions[ident][2],
                    "tally": tallies[decisions[ident][1]], "citationUrl": sources[lang]["house"]}
            for ident, move in moves.items()}


def senate_journal(body, lang, sources=SOURCES):
    root = tree(body.decode("utf-8-sig")).find(lambda item: item.attrs.get("id") == "content-viewer-document")
    if root is None:
        raise ValueError(f"Missing Senate journal body in {lang}")
    texts = [node.text() for node in root.children]
    start = next(at for at, text in enumerate(texts) if re.match(r"(?:Third reading of Bill C-5|Troisième lecture du projet de loi C-5)\b", text))
    end = next(at for at, text in enumerate(texts[start + 1:], start + 1) if re.match(r"(?:Third reading of Bill C-6|Troisième lecture du projet de loi C-6)\b", text))
    mover = (r"^In amendment, the Honourable Senator (.+?) moved, seconded by the Honourable Senator (.+?)[,:]" if lang == "en"
             else r"^En amendement, l[’']honorable sénat(?:eur|rice) (.+?) propose, appuyé[e]? par l[’']honorable sénat(?:eur|rice) (.+?)[,:]")
    resumed = (r"^And on the motion in amendment of the Honourable Senator (.+?)," if lang == "en"
               else r"^Et sur la motion d[’']amendement de l[’']honorable sénat(?:eur|rice) (.+?),")
    rejected = (r"^The question being put on the motion in amendment, it was negatived" if lang == "en"
                else r"^La motion d[’']amendement, mise aux voix, est rejetée")
    current, records = None, {}
    stops = ("After debate,", "The Senate", "Après débat,", "Le Sénat")
    for at in range(start, end):
        text = texts[at]
        if match := re.match(mover, text):
            current = match[1]
            boundary = next(i for i in range(at + 1, end) if texts[i].startswith(stops))
            amendment = [wording for wording in texts[at + 1:boundary] if wording]
            if not amendment or "C-5" not in amendment[0]:
                raise ValueError(f"Missing the published Senate motion text for {current}/{lang}")
            records[current] = {"mover": current, "secondedBy": match[2], "amendmentText": amendment,
                                "citationUrl": sources[lang]["senate"]}
        elif match := re.match(resumed, text):
            current = match[1]
        elif current and re.match(rejected, text):
            published_tally = None
            if "following vote" in text or "vote suivant" in text:
                tallies = [int(match[1]) for row in texts[at + 1:at + 10] if (match := re.search(r"—\s*(\d+)$", row))]
                if len(tallies) != 3:
                    raise ValueError(f"Incomplete Senate roll call for {current}/{lang}")
                published_tally = dict(zip(("yeas", "nays", "abstentions"), tallies))
            records[current].update({"disposition": "negatived", "divisionBasis": "recorded" if published_tally else "on-division",
                                     "tally": published_tally})
            current = None
    if not records or any("disposition" not in item for item in records.values()):
        raise ValueError(f"Incomplete Senate motions and votes for C-5 in {lang}")
    return records


def collect(acquisition, acquire, *, sources=SOURCES):
    notice = acquire(NOTICE)
    data = {}
    for lang, urls in sources.items():
        bodies = {key: acquire(url) for key, url in urls.items()}
        data[lang] = {"notices": pdf_notices(notice, lang), "house": house_journal(bodies["house"], lang, sources),
                      "committee": committee_editions(bodies["report"], bodies["minutes"], lang, sources),
                      "senate": senate_journal(bodies["senate"], lang, sources)}
    en, fr = data["en"], data["fr"]
    for stage in ("house", "senate"):
        for edition in (en, fr):
            if len(edition[stage]) != (14 if stage == "house" else 4):
                raise ValueError(f"Incomplete official {stage} C-5 amendment inventory")
        if en[stage].keys() != fr[stage].keys() or any(
                any(en[stage][key].get(field) != fr[stage][key].get(field)
                    for field in ("disposition", "division", "divisionBasis", "tally")) for key in en[stage]):
            raise ValueError(f"The bilingual {stage} journals disagree on C-5 dispositions")
    if any(any(left[key] != right[key] for key in ("mover", "motionBasis", "disposition"))
           for left, right in zip(en["committee"], fr["committee"])):
        raise ValueError("The bilingual committee Minutes disagree on C-5 amendments")
    prefix = "45-1/C-5"
    records = []
    for ident in sorted(en["notices"]):
        records.append({"id": f"{prefix}/house-report/{ident}", "stage": "house-report",
                        "editions": {lang: {"notice": data[lang]["notices"][ident], "journal": data[lang]["house"].get(ident)} for lang in SOURCES}})
    for index, _ in enumerate(en["committee"], 1):
        records.append({"id": f"{prefix}/TRAN/report-1/{index}", "stage": "committee",
                        "editions": {lang: data[lang]["committee"][index - 1] for lang in SOURCES}})
    for ordinal, senator in enumerate(en["senate"], 1):
        records.append({"id": f"{prefix}/senate-third/{ordinal}", "stage": "senate-third",
                        "editions": {lang: data[lang]["senate"][senator] for lang in SOURCES}})
    return {"collection": COLLECTION, "schemaVersion": 1, "observedAt": datetime.now(timezone.utc).isoformat(),
            "acquisition": acquisition,
            "parliament": "45-1", "bill": "C-5", "records": records,
            "coverage": {"complete": True, "committeeReportedPerLanguage": len(en["committee"]),
                         "houseNoticesPerLanguage": len(en["notices"]), "houseMovedPerLanguage": len(en["house"]),
                         "houseAgreedPerLanguage": sum(x["disposition"] == "agreed" for x in en["house"].values()),
                         "senateMovedPerLanguage": len(en["senate"]),
                         "senateRecordedDivisionsPerLanguage": sum(x["tally"] is not None for x in en["senate"].values())}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--source-dir", type=Path, help="Rearchive the named original publisher captures")
    args = parser.parse_args()
    if args.source_dir is not None and args.output is None:
        parser.error("--source-dir requires --output")
    if args.output:
        if args.source_dir is None:
            packet = archive_inventory(args.output, "publisher", collect, fetch)
        else:
            packet = archive_inventory(args.output, "prior-publisher-capture", collect,
                                       lambda url: load_capture(args.source_dir, url))
        print(json.dumps(packet["coverage"]))
    else:
        manifest = json.loads(args.verify_archive.read_bytes())
        acquisition = manifest["acquisition"]
        if acquisition not in ("publisher", "prior-publisher-capture"):
            raise ValueError("Unknown C-5 archive acquisition mode")
        routes = archived_routes({row["url"] for row in manifest["sources"]})
        check = replay_inventory(args.verify_archive, COLLECTION,
                                 lambda _, read: collect(acquisition, read, sources=routes), byte_limit)
        print(json.dumps(check))


if __name__ == "__main__":
    main()
