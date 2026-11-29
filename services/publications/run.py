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
    "parliament-business-status": ("parliament-business-status.py", None),
    "house-business-status": ("house-business-status.py", None),
    "nserc-review-committees": ("nserc-review-committees.py", None),
    "nserc-arti-award-trace": ("nserc-arti-award-trace.py", None),
    "lobbying-disclosures": ("lobbying-disclosures.py", None),
    "gazette-consultation-comments": ("gazette-consultation-comments.py", None),
    "finance-draft-legislation": ("finance-draft-legislation.py", None),
    "canadabuys-tender-notices": ("canadabuys-tender-notices.py", None),
    "iaac-assessment-registry": ("iaac-assessment-registry.py", None),
    "crtc-proceedings": ("crtc-proceedings.py", None),
    "federal-announcements": ("federal-announcements.py", None),
    "consultation-submissions": ("consultation-submissions.py", None),
    "cihr-funding-opportunities": ("cihr-funding-opportunities.py", None),
    "copyright-board-cases": ("copyright-board-cases.py", None),
    "governor-in-council-appointments": ("governor-in-council-appointments.py", None),
    "gc-infobase-spending": ("gc-infobase-spending.py", None),
    "federal-cabinet": ("federal-cabinet.py", None),
    "accessibility-standards-reviews": ("accessibility-standards-reviews.py", None),
    "parliamentarian-directories": ("parliamentarian-directories.py", None),
    "sshrc-funding-opportunities": ("sshrc-funding-opportunities.py", None),
    "public-ethics-declarations": ("public-ethics-declarations.py", None),
    "intergovernmental-conferences": ("intergovernmental-conferences.py", None),
    "first-ministers-publications": ("first-ministers-publications.py", None),
    "cra-tax-technical-publications": ("cra-tax-technical-publications.py", None),
    "cer-project-dockets": ("cer-project-dockets.py", None),
    "justice-point-in-time": ("justice-point-in-time.py", None),
    "cnsc-commission-proceedings": ("cnsc-commission-proceedings.py", None),
    "competition-bureau-proceedings": ("competition-bureau-proceedings.py", None),
    "federal-court-judgments": ("federal-court-judgments.py", None),
    "transport-trade-proceedings": ("transport-trade-proceedings.py", None),
    "federal-tax-expenditures": ("federal-tax-expenditures.py", "reportYear"),
    "health-canada-recalls": ("health-canada-recalls.py", None),
    "fiscal-monitor": ("fiscal-monitor.py", "publicationYear"),
}
LANGUAGES = ("en", "fr")
COMPLETE_FLAG_COLLECTIONS = {
    "house-business-status",
    "lobbying-disclosures", "gazette-consultation-comments", "finance-draft-legislation", "canadabuys-tender-notices",
    "iaac-assessment-registry", "crtc-proceedings",
    "federal-announcements", "consultation-submissions",
    "cihr-funding-opportunities", "copyright-board-cases", "governor-in-council-appointments", "gc-infobase-spending",
    "federal-cabinet", "accessibility-standards-reviews",
    "parliamentarian-directories", "sshrc-funding-opportunities",
    "public-ethics-declarations", "intergovernmental-conferences", "first-ministers-publications",
    "cra-tax-technical-publications",
    "cer-project-dockets", "justice-point-in-time",
    "cnsc-commission-proceedings",
    "competition-bureau-proceedings", "federal-court-judgments",
    "transport-trade-proceedings", "federal-tax-expenditures", "health-canada-recalls", "fiscal-monitor",
}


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
    if collection in COMPLETE_FLAG_COLLECTIONS and coverage["complete"] is not True:
        raise ValueError(f"{collection} has incomplete publisher evidence: {coverage}")
    if collection == "governor-in-council-appointments" and manifest["schemaVersion"] != 2:
        raise ValueError("The appointments publication requires verified CER profiles in both languages")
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
    if collection == "parliament-business-status" and set(manifest["editions"]) != {"senate.en", "senate.fr"}:
        raise ValueError("The staging business-status collector requires both Senate editions")
    if collection == "nserc-review-committees" and not coverage["bilingualRosterPaired"]:
        raise ValueError("The staging NSERC roster requires verified English and French editions")
    if collection == "nserc-arti-award-trace" and (
        not coverage["explicitBudgetToCompetitionLink"] or coverage["recipientAwardCount"] != 54
    ):
        raise ValueError("The staging NSERC award trace requires the explicit Budget link and 54 reconciled award IDs")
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
    if collection == "health-canada-recalls" and any(
        coverage["editions"][language]["records"] < prior_coverage["editions"][language]["records"]
        or coverage["editions"][language]["latestUpdated"] < prior_coverage["editions"][language]["latestUpdated"]
        for language in LANGUAGES
    ):
        raise ValueError("Health Canada recall coverage or latest update date declined")
    if collection == "house-business-status":
        if manifest["publishedDate"] < previous["publishedDate"]:
            raise ValueError("The publisher returned an older House Status of Business PDF")
        if manifest["publishedDate"] == previous["publishedDate"] and (
            coverage["sourcePages"] < prior_coverage["sourcePages"] or any(
                coverage[language]["billHeadings"] < prior_coverage[language]["billHeadings"] for language in LANGUAGES
            )
        ):
            raise ValueError("The same dated House Status of Business PDF lost verified coverage")
    if (collection == "transport-trade-proceedings" and prior_coverage.get("ctaRecords") is not None
            and coverage["ctaRecords"] is None):
        raise ValueError("The transport archive lost previously verified CTA acquisition")
    if collection == "orders-in-council":
        preserve_orders_in_council(manifest, previous)
    if collection == "lobbying-disclosures":
        catalogues = {entry["dataset"]: entry["metadataModified"] for entry in manifest["catalogues"]}
        if any(catalogues[entry["dataset"]] < entry["metadataModified"] for entry in previous["catalogues"]):
            raise ValueError("The lobbying publisher catalogue revision moved backwards")
        if any(coverage["datasets"][dataset]["csvFiles"] < facts["csvFiles"]
               for dataset, facts in prior_coverage["datasets"].items()):
            raise ValueError("A lobbying publisher bundle contains fewer CSV files")
    if collection == "finance-draft-legislation":
        for language, prior in prior_coverage["indexes"].items():
            current = coverage["indexes"][language]
            if (current["catalogueRecords"] < prior["catalogueRecords"]
                    or int(current["selectionOrderCutoff"]) < int(prior["selectionOrderCutoff"])):
                raise ValueError(f"The Finance Canada draft-legislation catalogue declined: {language}")
    if collection == "crtc-proceedings":
        if any(datetime.fromisoformat(manifest["feeds"][language]["updatedAt"]) < datetime.fromisoformat(facts["updatedAt"])
               for language, facts in previous["feeds"].items()):
            raise ValueError("The CRTC returned an older publication feed")
        current_publications = {record["key"]: record["editions"] for record in manifest["records"]
                                if record["kind"] == "publication"}
        for record in previous["records"]:
            current = current_publications.get(record["key"])
            if current is None:
                continue
            for language, edition in record["editions"].items():
                if edition["originalStatus"] == "archived" and current.get(language, {}).get("originalStatus") != "archived":
                    raise ValueError(f"The CRTC refresh lost a verified original: {record['key']} {language}")
    if collection == "federal-announcements":
        for feed, prior in previous["feeds"].items():
            current = manifest["feeds"][feed]
            if datetime.fromisoformat(current["updatedAt"]) < datetime.fromisoformat(prior["updatedAt"]):
                raise ValueError(f"Canada.ca returned an older federal announcements feed: {feed}")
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
    if collection == "federal-tax-expenditures" and any(
        coverage["rowsByLanguage"][language] < prior_coverage["rowsByLanguage"][language] for language in LANGUAGES
    ):
        raise ValueError("Finance Canada tax expenditure rows declined in a language edition")
    if collection == "fiscal-monitor":
        current = {record["id"]: record for record in manifest["records"]}
        for prior in previous["records"]:
            release = current.get(prior["id"])
            if release is None or (prior["dataBundle"] is not None and release["dataBundle"] is None):
                raise ValueError("Fiscal Monitor release or previously verified data bundle is missing")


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
        options = ()
        if collection == "orders-in-council":
            options = orders_search_options(request["scheduledTime"], previous)
        if collection == "parliament-business-status":
            options = ("--chamber", "senate")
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
