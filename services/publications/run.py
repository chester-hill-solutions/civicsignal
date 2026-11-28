"""Acquire and replay public federal publication collections in private Cloudflare archives."""
import argparse
from datetime import date, datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
from subprocess import TimeoutExpired
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "weekly-archive"))
from runtime import Archive, command, serve  # noqa: E402

WORKSPACE = Path("/publication-intake")
MANIFEST = "latest.json"
COLLECTORS = {
    "justice-annual-statutes": ("justice-annual-statutes.py", "year"),
    "charter-statements": ("justice-charter-statements.py", "session"),
    "pbo-publications": ("pbo-publications.py", "fiscalYear"),
    "oag-reports": ("oag-reports.py", "latestYear"),
    "finance-fiscal-releases": ("finance-fiscal-releases.py", None),
    "library-hillnotes": ("library-hillnotes.py", None),
    "orders-in-council": ("orders-in-council.py", None),
    "treasury-estimates": ("treasury-estimates.py", "fiscalYear"),
    "public-accounts": ("public-accounts.py", None),
    "statcan-daily": ("statcan-daily.py", None),
    "justice-public-statutes-table": ("justice-public-statutes-table.py", None),
}
LANGUAGES = ("en", "fr")


def identity(request):
    collection = request["collection"]
    if collection not in COLLECTORS:
        raise ValueError("Unknown publication collection")
    return f"publication-{collection}-{request['scheduledTime']}", f"weekly/publication-{collection}"


def verify(path, collection):
    script, _ = COLLECTORS[collection]
    raw = path.read_bytes()
    manifest = json.loads(raw)
    checksum = sha256(raw).hexdigest()
    if (manifest["collection"] != collection or not manifest["sources"]
            or datetime.fromisoformat(manifest["observedAt"]).utcoffset() is None):
        raise ValueError("Invalid publication manifest")
    if not manifest["records"] and not (collection == "orders-in-council" and manifest["coverage"]["verifiedNoResults"]):
        raise ValueError("Publication manifest is empty without verified publisher evidence")
    receipt = json.loads(command("python3", "-B", f"scripts/{script}", "--verify-archive", str(path), timeout=200))
    if receipt["collection"] != collection or receipt["manifestSha256"] != checksum:
        raise ValueError("Publication replay verified a different manifest")
    return manifest, {"observedAt": manifest["observedAt"], "manifestSha256": checksum,
                      "records": len(manifest["records"]), "sources": len(manifest["sources"]),
                      "verification": receipt}


def preserve_orders_in_council(manifest, previous):
    scope = manifest["dateScope"]
    if scope["toDate"] < previous["dateScope"]["toDate"]:
        raise ValueError("The Orders in Council search cutoff moved backwards")
    candidates = {record["key"]: record["editions"] for record in manifest["records"]}
    missing = []
    for record in previous["records"]:
        for language, prior in record["editions"].items():
            if not scope["fromDate"] <= prior["dateMade"] <= scope["toDate"]:
                continue
            current = candidates.get(record["key"], {}).get(language)
            if (current is None or current["dateMade"] != prior["dateMade"]
                    or (prior["attachment"]["status"] == "archived" and current["attachment"]["status"] != "archived")):
                missing.append(f"{record['key']} ({language})")
    if missing:
        raise ValueError(f"Orders in Council evidence declined within the overlapping window: {', '.join(missing[:12])}")


def orders_search_options(scheduled_time, previous):
    cutoff = datetime.fromtimestamp(scheduled_time / 1_000, timezone.utc).date()
    days = 14
    if previous:
        prior_cutoff = date.fromisoformat(previous["dateScope"]["toDate"])
        elapsed = (cutoff - prior_cutoff).days
        if elapsed < 0:
            raise ValueError("The Orders in Council search cutoff moved backwards")
        days = max(days, elapsed + 7)
        if days > 21:
            raise ValueError(f"Orders in Council needs a dated catch-up after {prior_cutoff} to preserve search overlap")
    return "--as-of", cutoff.isoformat(), "--days", str(days)


def validate_candidate(collection, manifest, previous):
    _, period = COLLECTORS[collection]
    coverage = manifest["coverage"]
    if collection == "justice-annual-statutes" and not coverage["complete"]:
        raise ValueError(f"The annual statutes collection has coverage gaps: {coverage}")
    if collection == "charter-statements" and coverage["bilingualVerifiedBills"] != coverage["listedBills"]:
        raise ValueError(f"Justice Canada Charter Statements has edition gaps: {coverage}")
    if collection == "oag-reports" and not all(coverage[language]["archived"] for language in LANGUAGES):
        raise ValueError("The Auditor General did not return a verified report in both languages")
    if collection == "pbo-publications" and not coverage["documents"].get("archived"):
        raise ValueError("The PBO did not return any verified primary documents")
    if collection == "finance-fiscal-releases" and not coverage["complete"]:
        raise ValueError(f"Finance Canada fiscal release has coverage gaps: {coverage}")
    if collection == "treasury-estimates" and not coverage["complete"]:
        raise ValueError(f"Treasury Board Estimates has coverage gaps: {coverage}")
    if collection == "statcan-daily" and not coverage["complete"]:
        raise ValueError(f"Statistics Canada release has coverage gaps: {coverage}")
    if collection == "justice-public-statutes-table" and (
        not coverage["bilingualRevisionAligned"] or not all(coverage[language]["pdfArchived"] for language in LANGUAGES)
    ):
        raise ValueError(f"Justice Laws Table of Public Statutes has edition gaps: {coverage}")
    if collection == "public-accounts" and any(
        coverage[language]["volumesListed"] != 3 or coverage[language]["volumeHtmlArchived"] != 3
        for language in LANGUAGES
    ):
        raise ValueError(f"Public Accounts is missing a verified volume edition: {coverage}")
    if collection == "library-hillnotes" and any(
        not coverage[language]["catalogueComplete"] or coverage[language]["archived"] != coverage[language]["feedItems"]
        for language in LANGUAGES
    ):
        raise ValueError(f"HillNotes has incomplete catalogue or feed coverage: {coverage}")
    if previous is None:
        return
    prior_coverage = previous["coverage"]
    if collection == "orders-in-council":
        preserve_orders_in_council(manifest, previous)
    if collection == "statcan-daily" and coverage["latestReleaseDate"] < prior_coverage["latestReleaseDate"]:
        raise ValueError("Statistics Canada returned an older release feed")
    if collection == "justice-public-statutes-table":
        current = manifest["editions"]["en"]["revision"]
        prior = previous["editions"]["en"]["revision"]
        if ((current["statuteYear"], current["statuteChapter"]) < (prior["statuteYear"], prior["statuteChapter"])
                or (current["gazettePartTwoVolume"], current["gazettePartTwoIssue"])
                < (prior["gazettePartTwoVolume"], prior["gazettePartTwoIssue"])):
            raise ValueError("Justice Laws returned an older Table of Public Statutes revision")
    if collection == "public-accounts":
        year, prior_year = manifest["release"]["year"], previous["release"]["year"]
        if year < prior_year:
            raise ValueError("Public Accounts returned an older publication")
        if year == prior_year and any(
            coverage[language][field] < prior_coverage[language][field]
            for language in LANGUAGES for field in ("volumePdfsArchived", "supplementIndexesArchived")
        ):
            raise ValueError("Public Accounts volume or supplement coverage declined")
    if collection == "finance-fiscal-releases":
        for family, facts in coverage["families"].items():
            prior = prior_coverage["families"][family]
            if facts["latestReleaseDate"] < prior["latestReleaseDate"] or facts["listedReleases"] < prior["listedReleases"]:
                raise ValueError(f"Finance Canada {family} coverage declined")
    if collection == "library-hillnotes" and any(
        coverage[language]["latestPublishedAt"] < prior_coverage[language]["latestPublishedAt"]
        or coverage[language]["catalogueItems"] < prior_coverage[language]["catalogueItems"]
        for language in LANGUAGES
    ):
        raise ValueError("HillNotes catalogue coverage declined")
    if period is None:
        return
    if manifest[period] < previous[period]:
        raise ValueError("The publisher returned an older collection period")
    if manifest[period] == previous[period] and len(manifest["records"]) < len(previous["records"]):
        raise ValueError("The publisher returned fewer records in the same collection period")
    if manifest[period] != previous[period]:
        return
    if collection == "oag-reports" and any(
        coverage[language]["archived"] < prior_coverage[language]["archived"] for language in LANGUAGES
    ):
        raise ValueError(f"Auditor General report coverage declined: {coverage}")
    if collection == "pbo-publications" and coverage["documents"]["archived"] < prior_coverage["documents"]["archived"]:
        raise ValueError(f"PBO primary document coverage declined: {coverage}")
    if collection == "treasury-estimates" and coverage["verifiedOrganizationCsv"] < prior_coverage["verifiedOrganizationCsv"]:
        raise ValueError(f"Treasury Board Estimates organization CSV coverage declined: {coverage}")


def refresh(request):
    collection = request["collection"]
    _, prefix = identity(request)
    storage = Archive(f"http://archive.{collection}.internal/", WORKSPACE, prefix)
    report = {"collection": collection, "scheduledTime": request["scheduledTime"],
              "inputState": request["inputState"], "phase": "restore"}
    try:
        storage.restore(request["inputState"])
        path = WORKSPACE / "archive" / MANIFEST
        previous = verify(path, collection)[0] if path.exists() else None
        report["phase"] = "acquire"
        script, _ = COLLECTORS[collection]
        options = orders_search_options(request["scheduledTime"], previous) if collection == "orders-in-council" else ()
        command("python3", "-B", f"scripts/{script}", "--output", str(path), *options, timeout=540)
        report["phase"] = "verify"
        manifest, verified = verify(path, collection)
        report.update(verified)
        validate_candidate(collection, manifest, previous)
        report["phase"] = "archive"
        state = storage.snapshot()
    except (OSError, RuntimeError, ValueError, AttributeError, KeyError, TypeError, TimeoutExpired) as error:
        reason = f"{report['phase']}: {error}"[-2600:]
        report.update(complete=False, reason=reason)
        return {"status": "failed", "reason": reason, "report": storage.document("reports", report)}
    report.update(complete=True, phase="complete", workspace=state)
    return {"state": state, "report": storage.document("reports", report)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify-archive", type=Path)
    parser.add_argument("--collection", choices=COLLECTORS)
    args = parser.parse_args()
    if args.verify_archive is not None and args.collection:
        manifest, report = verify(args.verify_archive, args.collection)
        validate_candidate(args.collection, manifest, None)
        print(json.dumps(report))
    elif args.verify_archive is not None or args.collection:
        parser.error("--verify-archive and --collection must be supplied together")
    else:
        serve(refresh, identity)
