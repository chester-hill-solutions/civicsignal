#!/usr/bin/env python3
"""Incremental Canada Gazette Part II regulatory-lifecycle phase.

The 2022-2025 lifecycle corpus is a separate seed. This phase only acquires
regular Part II issues published after the last verified checkpoint, archives
each issue through the existing lifecycle collector's
`archive_inventory`/`replay_inventory` contract, and rewrites the Worker report
from the verified manifests. A failed run leaves the checkpoint on the last
issue that replays, so the next run resumes without re-fetching it.

    python3 -B services/gazette/lifecycle.py --root archive/lifecycle \
      --since 2026-11-19 --through 2026-12-02 --max-issues 6
"""

import argparse
import importlib.util
import json
from datetime import date, datetime, timezone
from hashlib import sha256
from pathlib import Path
import re
import sys
from urllib.parse import urljoin

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from lib.parliament_intake import atomic_write  # noqa: E402

SPEC = importlib.util.spec_from_file_location(
    "gazette_regulatory_lifecycle", SCRIPTS / "gazette-regulatory-lifecycle.py")
lifecycle = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(lifecycle)

COLLECTION = "gazette-regulatory-lifecycle-incremental"
CHECKPOINT = "checkpoint.json"
REPORT = "report.json"
MAX_ISSUES = 6
MAX_SELECTED_ISSUES = 20
MAX_REPORT_BYTES = 12 * 1024 * 1024
DAY = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")


def canonical(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode()


def day_value(value, field):
    if not isinstance(value, str) or not DAY.fullmatch(value):
        raise ValueError(f"{field} must be an ISO date.")
    return date.fromisoformat(value).isoformat()


def regular_issue_days(body, year, language):
    """Return the regular Part II issue dates the annual index actually links."""
    url = f"{lifecycle.ORIGIN}/rp-pr/p2/{year}/index-{lifecycle.CODES[language]}.html"
    root, _ = lifecycle.document(body, url, language)
    label = "regular edition" if language == "en" else "édition régulière"
    days = []
    for cell in root.findall(lambda node: node.tag == "td"
                             and re.fullmatch(rf"{year}-[0-9]{{2}}-[0-9]{{2}}", node.attrs.get("data-order", ""))):
        cells = [item for item in cell.parent.children if item.tag == "td"]
        if len(cells) != 6 or cells[1].text().casefold() != label:
            continue
        expected = lifecycle.issue_url(2, cell.attrs["data-order"], language)
        if cells[4].find(lambda node: node.tag == "a"
                         and urljoin(url, node.attrs.get("href", "")) == expected):
            days.append(cell.attrs["data-order"])
    if not days or len(set(days)) != len(days):
        raise ValueError(f"Missing or repeated Gazette regular issue dates in {language} for {year}")
    return sorted(days)


def annual_calendar(fetch, year):
    calendars = {}
    for language, code in lifecycle.CODES.items():
        url = f"{lifecycle.ORIGIN}/rp-pr/p2/{year}/index-{code}.html"
        calendars[language] = regular_issue_days(fetch(url), year, language)
    if calendars["en"] != calendars["fr"]:
        raise ValueError(f"Bilingual Gazette regular issue calendar disagrees for {year}")
    return calendars["en"]


def discover(fetch, since, through):
    """Return the regular issue dates in (since, through], oldest first."""
    days = set()
    for year in range(int(since[:4]), int(through[:4]) + 1):
        for day in annual_calendar(fetch, str(year)):
            if since < day <= through:
                days.add(day)
    return sorted(days)


def declared_statutory(body, year, day, language):
    """Read the publisher's declared SI/TR registrations from one annual index row."""
    cells = lifecycle.regular_issue_row(body, year, day, language)
    prefix = lifecycle.STATUTORY_PREFIX[language]
    # An annual index uses "<PREFIX>/<year>-" for a regular issue with no SI/TR.
    if cells[3].text() == f"{prefix}/{year}-":
        return []
    return sorted(f"{prefix}/{registered}-{number}" for registered, number
                  in lifecycle.registration_ids(cells[3].text(), year, day, prefix))


def archived_source(manifest, url):
    packet = json.loads(manifest.read_bytes())
    reference = next((item for item in packet["sources"] if item["url"] == url), None)
    if reference is None:
        raise ValueError(f"The archived lifecycle issue does not retain {url}")
    path = manifest.parent / "sources" / "objects" / reference["sha256"][:2] / reference["sha256"]
    if path.is_symlink() or not path.is_file() or path.stat().st_size != reference["bytes"]:
        raise ValueError(f"The archived lifecycle source is missing or invalid: {url}")
    body = path.read_bytes()
    if sha256(body).hexdigest() != reference["sha256"] or not 0 < len(body) <= lifecycle.byte_limit(url):
        raise ValueError(f"The archived lifecycle source differs from its receipt: {url}")
    return body


def statutory_declarations(manifest, day):
    year = day[:4]
    declared = {}
    for language, code in lifecycle.CODES.items():
        url = f"{lifecycle.ORIGIN}/rp-pr/p2/{year}/index-{code}.html"
        declared[language] = declared_statutory(archived_source(manifest, url), year, day, language)
    numbers = {language: {item.rsplit("-", 1)[1] for item in ids} for language, ids in declared.items()}
    return {"declared": declared, "complete": numbers["en"] == numbers["fr"]}


def verify_issue(root, day):
    """Replay one archived issue from its retained bytes; return None when absent."""
    manifest = Path(root) / day / "latest.json"
    if not manifest.is_file():
        return None
    data = manifest.read_bytes()
    packet = json.loads(data)
    if packet.get("collection") != lifecycle.COLLECTION or packet.get("issueDate") != day:
        raise ValueError(f"The archived lifecycle manifest belongs to another issue: {manifest}")
    receipt = lifecycle.replay_issue(manifest)
    return {"manifest": manifest, "manifestSha256": sha256(data).hexdigest(),
            "packet": packet, "receipt": receipt}


def read_checkpoint(root):
    path = Path(root) / CHECKPOINT
    if not path.is_file():
        return None
    checkpoint = json.loads(path.read_bytes())
    if (checkpoint.get("schemaVersion") != 1 or checkpoint.get("collection") != COLLECTION
            or not isinstance(checkpoint.get("lastVerifiedIssue"), str)
            or not DAY.fullmatch(checkpoint["lastVerifiedIssue"])
            or not isinstance(checkpoint.get("issuesVerified"), int)
            or checkpoint["issuesVerified"] < 1):
        raise ValueError("The lifecycle checkpoint is missing or invalid.")
    manifest = Path(root) / checkpoint["lastVerifiedIssue"] / "latest.json"
    if not manifest.is_file() or manifest.is_symlink():
        raise ValueError("The lifecycle checkpoint names a missing issue manifest.")
    if sha256(manifest.read_bytes()).hexdigest() != checkpoint.get("lastVerifiedManifestSha256"):
        raise ValueError("The lifecycle checkpoint manifest hash differs from the retained issue.")
    verify_issue(root, checkpoint["lastVerifiedIssue"])
    return checkpoint


def write_checkpoint(root, day, manifest_sha256, issues_verified, verified_proposals):
    checkpoint = {"schemaVersion": 1, "collection": COLLECTION,
                  "lastVerifiedIssue": day, "lastVerifiedManifestSha256": manifest_sha256,
                  "issuesVerified": issues_verified, "verifiedProposals": verified_proposals,
                  "updatedAt": datetime.now(timezone.utc).isoformat()}
    atomic_write(Path(root) / CHECKPOINT, canonical(checkpoint))
    return checkpoint


def proposal_link(row):
    if row.get("proposalStatus") != "verified-bilingual-proposal":
        return None
    proposals = row.get("proposalEditions") or {}
    if set(proposals) != set(lifecycle.CODES):
        raise ValueError(f"The verified lifecycle proposal is not bilingual: {row['id']}")
    days = {}
    for language, proposal in proposals.items():
        match = lifecycle.ARTICLE.fullmatch(proposal["citationUrl"])
        if not match or match[1] != "1":
            raise ValueError(f"The lifecycle proposal is not a Part I article: {proposal['citationUrl']}")
        days[language] = match[3]
    if len(set(days.values())) != 1:
        raise ValueError(f"The lifecycle proposal cites different Part I dates: {row['id']}")
    resolution = row.get("proposalResolution")
    if resolution:
        basis = resolution["basis"]
    else:
        cited = set().union(*(set(edition["prepublicationReferences"]) for edition in row["editions"].values()))
        basis = "cited-date" if days["en"] in cited else "linked-from-final-text"
    return {"issueDate": days["en"],
            "titles": {language: proposals[language]["title"] for language in lifecycle.CODES},
            "citationUrl": {language: proposals[language]["citationUrl"] for language in lifecycle.CODES},
            "basis": basis}


def lifecycle_record(row):
    editions = row["editions"]
    return {
        "id": row["id"],
        "issueDate": row["publishedAt"],
        "registeredAt": editions["en"]["registeredAt"],
        "titles": {language: editions[language]["title"] for language in lifecycle.CODES},
        "citationUrl": {language: editions[language]["citationUrl"] for language in lifecycle.CODES},
        "impactAnalysis": {language: bool(editions[language]["impactAnalysisHeading"])
                           for language in lifecycle.CODES},
        "commencementClauses": {language: len(editions[language]["commencementClauses"])
                               for language in lifecycle.CODES},
        "proposalStatus": row["proposalStatus"],
        "proposal": proposal_link(row),
    }


def issue_summary(manifest, day, packet):
    statutory = statutory_declarations(manifest, day)
    languages = packet["coverage"]["byLanguage"]
    return {"issueDate": day, "volume": packet["volume"], "issueNumber": packet["issueNumber"],
            "manifestSha256": sha256(manifest.read_bytes()).hexdigest(),
            "byLanguage": {language: {key: languages[language][key] for key in
                                     ("officialFinals", "impactStatements", "commencementClauses", "verifiedProposals")}
                           for language in lifecycle.CODES},
            "statutoryInstruments": {**statutory, "verified": False,
                                     "source": "annual-index declaration; article verification stays in the yearly statutory archive"}}


def build_report(root, checkpoint, window):
    """Rewrite the read model from every retained issue manifest, newest last."""
    issues, records = [], []
    for manifest in sorted(Path(root).glob("[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]/latest.json")):
        day = manifest.parent.name
        packet = json.loads(manifest.read_bytes())
        if packet.get("collection") != lifecycle.COLLECTION or packet.get("issueDate") != day:
            raise ValueError(f"The archived lifecycle manifest belongs to another issue: {manifest}")
        issues.append(issue_summary(manifest, day, packet))
        records.extend(lifecycle_record(row) for row in packet["records"])
    by_language = {}
    for language in lifecycle.CODES:
        by_language[language] = {field: sum(issue["byLanguage"][language][field] for issue in issues)
                                 for field in ("officialFinals", "impactStatements", "commencementClauses", "verifiedProposals")}
    statutory_complete = all(issue["statutoryInstruments"]["complete"] for issue in issues)
    declared = sum(len(issue["statutoryInstruments"]["declared"]["en"]) for issue in issues)
    report = {
        "schemaVersion": 1,
        "collection": COLLECTION,
        "scope": "Canada Gazette Part II regular issues archived after the lifecycle seed; SOR records are article-verified, SI numbers are annual-index declarations",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "window": window,
        "checkpoint": {key: checkpoint[key] for key in
                       ("lastVerifiedIssue", "lastVerifiedManifestSha256", "issuesVerified", "verifiedProposals")},
        "coverage": {"complete": statutory_complete and bool(issues),
                     "issues": len(issues),
                     "firstIssue": issues[0]["issueDate"] if issues else None,
                     "lastIssue": issues[-1]["issueDate"] if issues else None,
                     "byLanguage": by_language,
                     "statutoryInstruments": {"declared": declared, "verified": False,
                                              "complete": statutory_complete}},
        "issues": issues,
        "records": records,
    }
    if not issues:
        raise ValueError("The lifecycle archive contains no verified issue manifest.")
    return report


def run(root, *, through, since=None, fetch=lifecycle.fetch, version=5, max_issues=MAX_ISSUES):
    """Advance the lifecycle archive by at most max_issues regular Part II issues."""
    root = Path(root)
    through = day_value(through, "--through")
    since = day_value(since, "--since") if since else None
    if not 1 <= max_issues <= MAX_SELECTED_ISSUES:
        raise ValueError(f"--max-issues must be between 1 and {MAX_SELECTED_ISSUES}.")
    checkpoint = read_checkpoint(root)
    if checkpoint is None:
        if since is None:
            raise ValueError("--since is required until a verified lifecycle checkpoint exists.")
        lower, issues_verified, verified_proposals = since, 0, 0
    else:
        lower = checkpoint["lastVerifiedIssue"]
        issues_verified = checkpoint["issuesVerified"]
        verified_proposals = checkpoint["verifiedProposals"]
    if since is not None and since > lower:
        raise ValueError("--since follows the retained checkpoint; the lifecycle archive does not move backwards.")
    if through < lower:
        raise ValueError(f"--through {through} precedes the checkpoint {lower}.")
    days = discover(fetch, lower, through) if through > lower else []
    selected = days[:max_issues]
    backlog = len(days) - len(selected)
    root.mkdir(parents=True, exist_ok=True)
    for day in selected:
        verified = verify_issue(root, day)
        if verified is None:
            lifecycle.archive_issue(root / day / "latest.json", day, fetch, version=version)
            verified = verify_issue(root, day)
        if verified is None:
            raise ValueError(f"The lifecycle issue did not publish a verifiable manifest: {day}")
        issues_verified += 1
        verified_proposals += sum(row["proposalStatus"] == "verified-bilingual-proposal"
                                  for row in verified["packet"]["records"])
        checkpoint = write_checkpoint(root, day, verified["manifestSha256"], issues_verified, verified_proposals)
    if checkpoint is None:
        raise ValueError("No lifecycle checkpoint was established.")
    window = {"since": lower, "through": through,
              "newIssues": selected, "remainingInWindow": backlog, "maxIssues": max_issues}
    report = build_report(root, checkpoint, window)
    body = canonical(report)
    if len(body) > MAX_REPORT_BYTES:
        raise ValueError("The lifecycle report exceeds its bound; a paginated read model is required.")
    atomic_write(root / REPORT, body)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--root", type=Path, required=True, help="Lifecycle archive root")
    parser.add_argument("--since", type=date.fromisoformat, help="First unarchived date bound (required on a cold start)")
    parser.add_argument("--through", type=date.fromisoformat, required=True, help="Scheduled cutoff")
    parser.add_argument("--max-issues", type=int, default=MAX_ISSUES)
    parser.add_argument("--version", type=int, default=5, choices=(4, 5, 6))
    args = parser.parse_args()
    try:
        report = run(args.root, since=args.since.isoformat() if args.since else None,
                     through=args.through.isoformat(), version=args.version, max_issues=args.max_issues)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))
    print(json.dumps({key: report[key] for key in ("window", "checkpoint", "coverage")}))


if __name__ == "__main__":
    main()
