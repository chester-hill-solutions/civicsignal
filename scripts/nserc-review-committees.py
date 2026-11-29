#!/usr/bin/env python3
"""Archive NSERC's published 2024 ARTI committee roster and current guidance."""

import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

from lib.html_tree import tree, cls
from lib.parliament_intake import archive_inventory


COLLECTION = "nserc-review-committees"
SCOPE = "arti-2024-roster-current-program-authority"
COMPETITION_YEAR = 2024
ORIGIN = "https://nserc-crsng.canada.ca"
GUIDES = {
    "en": ORIGIN + "/en/funding-opportunity/applied-research-tools-and-instruments-grants",
    "fr": ORIGIN + "/fr/possibilite-de-financement/subventions-doutils-et-dinstruments-de-recherche-appliquee",
}
ROSTER_EN = ORIGIN + "/en/funding/review-committee/2024-college-and-community-innovation-applied-research-tools-and"
# The French path contains a legacy-looking 2023 slug; its publisher fields declare the 2024 ARTI roster.
ROSTER_FR = ORIGIN + "/fr/financement/comite-evaluation/2023-programme-dinnovation-dans-les-colleges-et-la-communaute"
REVIEWERS = {
    "en": ORIGIN + "/en/funding/colleges/reviewers",
    "fr": ORIGIN + "/fr/financement/colleges/evaluatrices-et-evaluateurs",
}
MAX_PAGE_BYTES = 6 * 1024 * 1024
MAX_MANIFEST_BYTES = 8 * 1024 * 1024
PROGRAM_EN = "Applied Research Tools and Instruments grants"
PROGRAM_FR = "Subventions d’outils et d’instruments de recherche appliquée"
ROSTER_TITLE = "College and Community Innovation – Applied Research Tools and Instruments grants"
REVIEW_BODY_EN = "The Lab to Market and College and Community Innovation Programs (LTMCCIP) Steering Committee makes funding decisions"
REVIEW_BODY_FR = "Le Comité directeur des subventions Du laboratoire au marché et du Programme d’innovation dans les collèges et la communauté prend ses décisions"
EOI_LABELS = {"en": "expression of interest form", "fr": "formulaire de déclaration d’intérêt"}


class SourceUnavailable(ValueError):
    """An official NSERC source could not be acquired."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def source_identity(url):
    for family, mapping in (("guide", GUIDES), ("reviewers", REVIEWERS)):
        for language, canonical in mapping.items():
            if url == canonical:
                return family, language
    if url == ROSTER_EN:
        return "roster", "en"
    if url == ROSTER_FR:
        return "roster", "fr"
    raise ValueError(f"Unexpected NSERC review-committee source: {url}")


def fetch(url):
    source_identity(url)
    try:
        with build_opener(NoRedirect()).open(Request(url, headers={
                "Accept": "text/html", "User-Agent": "CivicSignal NSERC committee intake/1.0"}), timeout=30) as response:
            body = response.read(MAX_PAGE_BYTES + 1)
            if response.status != 200 or response.geturl() != url or response.headers.get_content_type() != "text/html":
                raise SourceUnavailable(f"Unexpected NSERC committee response: {url}")
    except HTTPError as error:
        raise SourceUnavailable(f"NSERC committee source returned HTTP {error.code}: {url}") from error
    except (OSError, URLError) as error:
        raise SourceUnavailable(f"NSERC committee source failed: {url}: {error}") from error
    if not 0 < len(body) <= MAX_PAGE_BYTES or not body.rstrip().lower().endswith(b"</html>"):
        raise SourceUnavailable(f"Incomplete or oversized NSERC committee page: {url}")
    return body


def _page(body, url, language):
    if not 0 < len(body) <= MAX_PAGE_BYTES or not body.rstrip().lower().endswith(b"</html>"):
        raise ValueError(f"Incomplete or oversized NSERC committee page: {url}")
    root = tree(body.decode("utf-8-sig"))
    html = root.find(lambda n: n.tag == "html")
    main = root.find(lambda n: n.tag == "main")
    canonical = root.find(lambda n: n.tag == "link" and n.attrs.get("rel") == "canonical")
    if not html or html.attrs.get("lang", "").split("-", 1)[0] != language or not main:
        raise ValueError(f"NSERC committee page has wrong language or no main content: {url}")
    if not canonical or canonical.attrs.get("href") != url:
        raise ValueError(f"NSERC committee page canonical URL differs: {url}")
    alternates = {n.attrs.get("hreflang"): n.attrs.get("href") for n in root.findall(
        lambda n: n.tag == "link" and n.attrs.get("rel") == "alternate" and n.attrs.get("hreflang") in ("en", "fr"))}
    modified = root.find(lambda n: n.tag == "meta" and n.attrs.get("name") == "dcterms.modified")
    modified_date = modified.attrs.get("content") if modified else None
    if not modified_date or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", modified_date):
        raise ValueError(f"NSERC committee page has no valid publisher modification date: {url}")
    return root, main, alternates, modified_date


def _field_value(root, field_name):
    label = root.find(lambda n: n.tag == "div" and cls(n, "field__label") and n.text().casefold() == field_name.casefold())
    if not label or not label.parent:
        return None
    value = label.parent.find(lambda n: n is not label and cls(n, "field__item"))
    return value.text() if value else None


def _program_link(root, base):
    for node in root.findall(lambda n: n.tag == "a" and n.attrs.get("href")):
        if node.text().casefold() == base.casefold():
            href = node.attrs["href"]
            return href if href.startswith("http") else ORIGIN + href
    return None


def _extract_members(main, language):
    members = []
    role_classes = {"en": {"Member": "member", "Staff": "staff"},
                    "fr": {"Membre": "member", "Membre du personnel": "staff"}}[language]
    card_classes = ("Member", "Staff") if language == "en" else ("Membre",)
    for card in main.findall(lambda n: n.tag == "div" and any(cls(n, role) for role in card_classes)):
        paragraph = card.find(lambda n: n.tag == "p")
        name = card.find(lambda n: n.tag == "b")
        role = card.find(lambda n: n.tag == "span" and cls(n, "label"))
        if not paragraph or not name or not role:
            raise ValueError("NSERC committee roster contains a malformed person card")
        # Remove the role label from the affiliation while preserving names with shared tokens.
        raw = paragraph.text()
        affiliation = raw.replace(name.text(), "", 1).replace(role.text(), "", 1).strip(" \n,;—–")
        normalized_role = role_classes.get(role.text())
        if not affiliation or not normalized_role:
            raise ValueError("NSERC committee roster has an unsupported role or empty affiliation")
        members.append({"name": name.text(), "affiliation": affiliation, "role": normalized_role})
    if not members:
        raise ValueError("NSERC committee roster contains no named members")
    return members


def _guide(body, url, language):
    _, main, alternates, modified_date = _page(body, url, language)
    expected_name = PROGRAM_EN if language == "en" else PROGRAM_FR
    text = main.text()
    if expected_name.casefold() not in text.casefold():
        raise ValueError(f"NSERC ARTI program guide identity mismatch: {url}")
    authority_text = REVIEW_BODY_EN if language == "en" else REVIEW_BODY_FR
    if authority_text.casefold() not in text.casefold():
        raise ValueError(f"NSERC ARTI program guide lacks decision-authority statement: {url}")
    program_url = _program_link(main, expected_name)
    apply = main.find(lambda n: n.tag in ("div", "section") and cls(n, "field--name-field-apply-inst"))
    convergence = next((n.attrs.get("href") for n in apply.findall(lambda n: n.tag in ("a", "gcds-link") and n.attrs.get("href"))
                        if "convergence" in n.attrs["href"].casefold()), None) if apply else None
    return {"language": language, "url": url, "title": expected_name,
            "publisherModifiedDate": modified_date, "authorityStatementPresent": True, "reviewCommitteeProgramUrl": program_url,
            "applicationChannel": convergence, "alternateLanguages": alternates}


def _roster(body, url, expected_year, language):
    root, main, alternates, modified_date = _page(body, url, language)
    title = root.find(lambda n: n.tag == "span" and cls(n, "field--name-title"))
    year_label = "Competition year" if language == "en" else "Année de l’appel d’offres compétitif"
    year = _field_value(main, year_label)
    expected_title = ROSTER_TITLE if language == "en" else "Programme d’innovation dans les collèges et la communauté – Subventions d’outils et d’instruments de recherche appliquée"
    program_name = PROGRAM_EN if language == "en" else PROGRAM_FR
    if not title or title.text() != expected_title or year != str(expected_year):
        raise ValueError(f"NSERC roster is not the declared {expected_year} ARTI competition: {url}")
    related = _program_link(main, program_name)
    records = _extract_members(main, language)
    expected_program_url = GUIDES[language]
    if related != expected_program_url:
        raise ValueError(f"NSERC roster program link is not the {language} ARTI guide: {url}")
    committee_label = "Committee ID" if language == "en" else "Identification du comité"
    program_type_label = "Program type" if language == "en" else "Type de programme"
    return {"language": language, "competitionYear": expected_year, "title": title.text(), "programName": program_name,
            "programType": _field_value(main, program_type_label), "committeeId": _field_value(main, committee_label),
            "programUrl": related, "publisherModifiedDate": modified_date,
            "alternates": alternates, "members": records}


def _reviewers(body, url, language):
    _, main, alternates, modified_date = _page(body, url, language)
    text = main.text().casefold()
    if "peer review" not in text and "comités d’évaluation" not in text:
        raise ValueError(f"NSERC reviewer overview identity mismatch: {url}")
    wanted = EOI_LABELS[language]
    form = next((n for n in main.findall(lambda n: n.tag in ("a", "gcds-link") and n.attrs.get("href"))
                 if wanted in n.text().casefold()), None)
    if not form:
        raise ValueError(f"NSERC reviewer overview has no official expression-of-interest link: {url}")
    href = form.attrs["href"]
    if href.startswith("/"):
        href = ORIGIN + href
    elif not href.startswith("http"):
        raise ValueError(f"NSERC expression-of-interest link is not an absolute or site-relative URL: {url}")
    return {"language": language, "url": url, "publisherModifiedDate": modified_date, "participationChannel": href,
            "channelLabel": form.text(), "alternates": alternates}


def collect(year, acquire):
    if year != COMPETITION_YEAR:
        raise ValueError("Only the explicitly published 2024 ARTI committee roster is currently supported")
    bodies = {url: acquire(url) for url in (*GUIDES.values(), ROSTER_EN, ROSTER_FR, *REVIEWERS.values())}
    guide_rows = [_guide(bodies[url], url, language) for language, url in GUIDES.items()]
    rosters = {language: _roster(bodies[url], url, year, language) for language, url in (("en", ROSTER_EN), ("fr", ROSTER_FR))}
    reviewer_rows = [_reviewers(bodies[url], url, language) for language, url in REVIEWERS.items()]
    if guide_rows[0]["alternateLanguages"].get("fr") != GUIDES["fr"] or guide_rows[1]["alternateLanguages"].get("en") != GUIDES["en"]:
        raise ValueError("NSERC ARTI guide language alternatives do not pair canonically")
    if rosters["en"]["alternates"].get("fr") != ROSTER_FR or rosters["fr"]["alternates"].get("en") != ROSTER_EN:
        raise ValueError("NSERC roster language alternatives do not pair canonically")
    en_people = {(person["name"].replace("\u202f", " "), person["role"]) for person in rosters["en"]["members"]}
    fr_people = {(person["name"].replace("\u202f", " "), person["role"]) for person in rosters["fr"]["members"]}
    if en_people != fr_people:
        raise ValueError("NSERC bilingual roster names or member/staff roles do not align")
    if reviewer_rows[0]["alternates"].get("fr") != REVIEWERS["fr"] or reviewer_rows[1]["alternates"].get("en") != REVIEWERS["en"]:
        raise ValueError("NSERC reviewer overview language alternatives do not pair canonically")
    records = []
    for language, url in (("en", ROSTER_EN), ("fr", ROSTER_FR)):
        roster = rosters[language]
        records.extend({"id": f"arti:{year}:committee:{language}:{index:02d}", "type": "committee-person",
                        "competitionYear": year, **person,
                        "citation": {"title": roster["title"], "url": url}}
                       for index, person in enumerate(roster["members"], 1))
    roster_records = rosters
    guide_citations = [{"title": row["title"], "url": row["url"], "language": row["language"],
                        "publisherModifiedDate": row["publisherModifiedDate"]} for row in guide_rows]
    records.extend([
        {"id": f"arti:{year}:roster", "type": "committee-roster", "competitionYear": year,
         "editions": roster_records, "bilingualPairing": {"paired": True, "samePeopleAndRoles": True,
                                                            "affiliationsMayBeLanguageSpecific": True},
         "citation": [{"title": rosters["en"]["title"], "url": ROSTER_EN},
                      {"title": rosters["fr"]["title"], "url": ROSTER_FR}]},
        {"id": "arti:current:decision-authority", "type": "program-decision-authority",
         "program": {"en": guide_rows[0]["title"], "fr": guide_rows[1]["title"]},
         "authorityContext": "current-guide-at-observation; not attributed to the 2024 competition",
         "reviewStage": {"body": "multidisciplinary review committee", "function": "assesses application merit and assigns scores"},
         "finalDecisionStage": {"body": "Lab to Market and College and Community Innovation Programs (LTMCCIP) Steering Committee",
                                "function": "makes funding decisions based on merit assessment, available budget, and other strategic considerations"},
         "citations": guide_citations},
        {"id": "cci:reviewer-participation", "type": "reviewer-participation-channel",
         "channels": [{"language": row["language"], "url": row["participationChannel"], "label": row["channelLabel"],
                       "source": row["url"]} for row in reviewer_rows],
         "citation": [{"title": "Reviewers", "url": REVIEWERS["en"]},
                      {"title": "Membres des comités d’évaluation", "url": REVIEWERS["fr"]}]}
    ])
    return {"schemaVersion": 1, "collection": COLLECTION, "scope": SCOPE,
            "competitionYear": year, "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "programGuides": guide_rows, "reviewerOverviews": reviewer_rows,
            "rosterLanguageCoverage": {"en": ROSTER_EN, "fr": ROSTER_FR},
            "coverage": {"complete": True, "declaredCompetitionYear": year,
                         "rosterLanguages": ["en", "fr"], "programGuideLanguages": ["en", "fr"],
                         "reviewerOverviewLanguages": ["en", "fr"],
                         "bilingualRosterPaired": True, "records": len(records)},
            "records": records}


def verify_archive(path):
    path = Path(path)
    if not path.is_file() or path.is_symlink() or not 0 < path.stat().st_size <= MAX_MANIFEST_BYTES:
        raise ValueError("Invalid NSERC review-committee manifest")
    data = path.read_bytes()
    packet = json.loads(data)
    if packet.get("collection") != COLLECTION or packet.get("scope") != SCOPE or packet.get("competitionYear") != COMPETITION_YEAR:
        raise ValueError("Unsupported NSERC review-committee archive scope")
    observed = datetime.fromisoformat(packet["observedAt"].replace("Z", "+00:00"))
    if observed.utcoffset() is None:
        raise ValueError("NSERC archive observation timestamp must have a timezone")
    root = path.parent / "sources"
    inventory = root / "inventories" / COLLECTION / (sha256(data).hexdigest() + ".json")
    if inventory.is_symlink() or not inventory.is_file() or inventory.read_bytes() != data:
        raise ValueError("NSERC manifest differs from its archived inventory")
    sources = {row["url"]: row for row in packet["sources"]}
    if len(sources) != len(packet["sources"]):
        raise ValueError("Duplicate NSERC archived source URL")

    def replay(url):
        source_identity(url)
        row = sources.pop(url, None)
        if row is None:
            raise SourceUnavailable(f"No NSERC publisher response was archived: {url}")
        digest, count = row["sha256"], row["bytes"]
        if not re.fullmatch(r"[a-f0-9]{64}", digest) or type(count) is not int or not 0 < count <= MAX_PAGE_BYTES:
            raise ValueError(f"Invalid NSERC source reference: {url}")
        blob = root / "objects" / digest[:2] / digest
        if blob.is_symlink() or not blob.is_file() or blob.stat().st_size != count:
            raise ValueError(f"Missing or invalid NSERC archived source: {url}")
        original = blob.read_bytes()
        if sha256(original).hexdigest() != digest:
            raise ValueError(f"NSERC archived source hash differs: {url}")
        return original

    verified = collect(COMPETITION_YEAR, replay)
    verified["observedAt"] = packet["observedAt"]
    if sources or verified != {key: value for key, value in packet.items() if key != "sources"}:
        raise ValueError("NSERC manifest does not reproduce from publisher originals")
    return packet


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--output", type=Path, help="Acquire the declared NSERC ARTI roster and authority pages")
    modes.add_argument("--verify-archive", type=Path, help="Replay an archived set of official publisher bytes")
    parser.add_argument("--competition-year", type=int, choices=[COMPETITION_YEAR], default=COMPETITION_YEAR,
                        help="Declared roster year (currently the published 2024 roster)")
    args = parser.parse_args()
    path = args.output or args.verify_archive
    try:
        result = archive_inventory(path, args.competition_year, collect, fetch) if args.output else verify_archive(path)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))
    print(json.dumps({"collection": COLLECTION, "scope": result["scope"], "observedAt": result["observedAt"],
                      "coverage": result["coverage"], "records": len(result["records"]),
                      "sources": len(result["sources"]), "manifestSha256": sha256(path.read_bytes()).hexdigest()},
                     ensure_ascii=False))


if __name__ == "__main__":
    main()
