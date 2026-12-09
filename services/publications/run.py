"""Acquire and replay public federal publication collections in private Cloudflare archives."""
import argparse
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
import json
from pathlib import Path
from subprocess import TimeoutExpired
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "weekly-archive"))
from runtime import Archive, command, serve  # noqa: E402

WORKSPACE = Path("/publication-intake")
MANIFEST = "latest.json"
REGISTRY = json.loads(Path(__file__).with_name("collections.json").read_text())
COLLECTIONS = REGISTRY["collections"]
DEFAULTS = REGISTRY["defaults"]
COLLECTORS = {name: (entry["script"], entry["period"]) for name, entry in COLLECTIONS.items()}
COMPLETE_FLAG_COLLECTIONS = {name for name, entry in COLLECTIONS.items() if entry["complete"]}
LANGUAGES = ("en", "fr")


def identity(request):
    collection = request["collection"]
    if collection not in COLLECTORS:
        raise ValueError("Unknown publication collection")
    return f"publication-{collection}-{request['scheduledTime']}", f"weekly/publication-{collection}"


def record_count(collection, manifest):
    if collection == "statcan-wds-catalogue":
        return len(manifest["records"])
    if collection == "federal-open-data-catalogue":
        return len(manifest["recordsByPackageId"])
    if collection == "federal-corporations":
        return int(manifest["coverage"]["pairedCorporations"])
    if collection == "health-surveillance-exports":
        return int(manifest["coverage"]["weeklyRecords"])
    if collection == "species-at-risk-listings":
        return len(manifest["scheduleEntries"])
    if collection == "federal-public-inquiries":
        return sum(len(rows) for rows in manifest["register"].values())
    if collection == "federal-workforce-statistics":
        return sum(int(count) for count in manifest["coverage"]["recordsByLanguage"].values())
    if collection == "tfwp-employer-compliance":
        return int(manifest["coverage"]["sourceRows"])
    if collection == "osfi-financial-publications":
        directory_rows = sum(
            int(entry["rowCount"])
            for scope in manifest["directory"].values()
            for entry in scope.values()
        )
        scoped_report_rows = sum(int(report["scopedRows"]) for report in manifest["returns"])
        return directory_rows + scoped_report_rows
    if collection == "elections-canada-results":
        return len(manifest["districts"])
    if collection in ("elections-canada-byelections", "elections-canada-byelections-detailed"):
        if collection == "elections-canada-byelections-detailed":
            return int(manifest["coverage"]["detailedCsvFiles"])
        return sum(len(event["districts"]) for event in manifest["events"])
    if collection == "fcac-commissioner-decisions":
        return len(manifest["publications"])
    if collection == "procurement-ombud-reports":
        return len(manifest["publications"])
    if collection == "nrc-publication-metadata":
        return len(manifest["records"])
    if collection == "house-board-publications":
        return len(manifest["meetings"])
    if collection == "field-crop-outlook":
        return len(manifest["reports"])
    if collection == "pmprb-proceedings":
        return sum(int(manifest["coverage"]["languages"][language]["decisionIndexHeadings"])
                   for language in LANGUAGES)
    if collection == "federal-web-archive":
        return int(manifest["coverage"]["exactUrlLookups"])
    records = manifest.get("records")
    if records:
        return len(records)
    coverage = manifest["coverage"]
    if collection == "open-government-action-plan":
        return int(coverage["indicatorsPerLanguage"])
    if collection == "insolvency-decisions":
        return sum(int(coverage["languages"][language]["decisionIndexRows"]) for language in LANGUAGES)
    if collection == "transfer-payment-program-terms":
        return sum(int(coverage[key][language])
                   for key in ("planEditionsByLanguage", "termsEditionsByLanguage", "estimatesEditionsByLanguage")
                   for language in LANGUAGES)
    if collection == "crown-corporation-reports":
        return int(coverage["reportEditionsPerLanguage"])
    if collection == "cib-investment-disclosures":
        return int(coverage["pairedProjectProfiles"])
    if collection == "federal-allotments":
        return sum(int(coverage["languages"]["en"][field]) for field in (
            "frozenVoteRows", "centralVoteRows", "yearEndPortfolioAmountRows"))
    if collection == "health-canada-notices-of-compliance":
        return int(coverage["weeklyNotices"])
    if collection == "special-warrants":
        return len(manifest["records"])
    if collection == "canada-treaty-register":
        return int(coverage["registerDetailRecordsPerLanguage"]) + int(coverage["historicalIndexPdfsVerified"])
    if collection == "transportation-safety-sources":
        return sum(int(coverage[field]) for field in (
            "aviationMonthlyMetadataPerLanguage", "railReportOriginals", "gazetteRegulationOriginals"))
    return 0


def verify(path, collection):
    script, _ = COLLECTORS[collection]
    raw = path.read_bytes()
    manifest = json.loads(raw)
    checksum = sha256(raw).hexdigest()
    if (manifest["collection"] != collection or not manifest["sources"]
            or datetime.fromisoformat(manifest["observedAt"]).utcoffset() is None):
        raise ValueError("Invalid publication manifest")
    count = record_count(collection, manifest)
    if count == 0 and not (collection == "orders-in-council" and manifest["coverage"]["verifiedNoResults"]):
        raise ValueError("Publication manifest is empty without verified publisher evidence")
    options = tuple(COLLECTIONS[collection].get("verifyArgs", ()))
    receipt = json.loads(command("python3", "-B", f"scripts/{script}", "--verify-archive", str(path), *options,
                                 timeout=DEFAULTS["verifyTimeoutSeconds"]))
    if receipt["collection"] != collection or receipt["manifestSha256"] != checksum:
        raise ValueError("Publication replay verified a different manifest")
    return manifest, {"observedAt": manifest["observedAt"], "manifestSha256": checksum,
                      "records": count, "sources": len(manifest["sources"]),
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


def statcan_release_day(scheduled_time):
    day = datetime.fromtimestamp(scheduled_time / 1_000, timezone.utc).date()
    return day - timedelta(days=(day.weekday() - 4) % 7)


def validate_candidate(collection, manifest, previous):
    _, period = COLLECTORS[collection]
    coverage = manifest["coverage"]
    if collection in COMPLETE_FLAG_COLLECTIONS and coverage["complete"] is not True:
        raise ValueError(f"{collection} has incomplete publisher evidence: {coverage}")
    if collection == "house-board-publications" and any(
        coverage.get("meetingOriginalsByLanguage", {}).values()
    ):
        raise ValueError("House Board publications hosted scope is index/policy-only; meeting originals are not allowed")
    if collection == "cbsa-d-memoranda" and (
        coverage["pairedIds"] <= 0 or not all(language in coverage["byLanguage"] for language in LANGUAGES)
    ):
        raise ValueError(f"CBSA D-memoranda requires paired English and French editions: {coverage}")
    if collection == "open-government-action-plan" and coverage["indicatorsPerLanguage"] <= 0:
        raise ValueError(f"Open Government Action Plan requires at least one indicator per language: {coverage}")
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


STATION_FIELDS = ("name", "jurisdiction", "statusEn", "statusFr", "realTime")


def hydrometric_changes(previous, manifest):
    """Record what changed in the station projection against the prior retained run."""
    if not previous or previous.get("schemaVersion") != manifest.get("schemaVersion"):
        return {"count": 0, "truncated": False, "changes": []}
    before = {record["stationNumber"]: record for record in previous.get("records", [])}
    after = {record["stationNumber"]: record for record in manifest.get("records", [])}
    changes = [
        {"stationNumber": key, "change": "added", "to": after[key]["statusEn"]}
        for key in sorted(after.keys() - before.keys())
    ] + [
        {"stationNumber": key, "change": "removed", "from": before[key]["statusEn"]}
        for key in sorted(before.keys() - after.keys())
    ]
    for key in sorted(before.keys() & after.keys()):
        for field in STATION_FIELDS:
            if before[key].get(field) != after[key].get(field):
                changes.append({"stationNumber": key, "change": field,
                                "from": before[key].get(field), "to": after[key].get(field)})
    return {"count": len(changes), "truncated": len(changes) > 500, "changes": changes[:500]}


def refresh(request):
    collection = request["collection"]
    _, prefix = identity(request)
    storage = Archive(f"http://archive.{collection}.internal/", WORKSPACE, prefix)
    report = {"collection": collection, "scheduledTime": request["scheduledTime"],
              "inputState": request.get("inputState"), "phase": "restore"}
    try:
        if request.get("inputState"):
            storage.restore(request["inputState"])
        path = WORKSPACE / "archive" / MANIFEST
        previous = verify(path, collection)[0] if path.exists() else None
        report["phase"] = "acquire"
        script, _ = COLLECTORS[collection]
        options = tuple(COLLECTIONS[collection].get("args", ()))
        if collection == "orders-in-council":
            options = orders_search_options(request["scheduledTime"], previous)
        if collection == "parliament-business-status":
            options = ("--chamber", "senate")
        if collection == "fiscal-monitor":
            options = ("--year", str(datetime.fromtimestamp(request["scheduledTime"] / 1_000, timezone.utc).year))
        if collection == "elections-canada-byelections-detailed":
            options = ("--detailed",)
        if collection == "nrc-publication-metadata":
            scheduled_day = datetime.fromtimestamp(request["scheduledTime"] / 1_000, timezone.utc).date()
            options = ("--from-day", (scheduled_day - timedelta(days=7)).isoformat(),
                       "--through-day", (scheduled_day - timedelta(days=1)).isoformat())
        if collection == "field-crop-outlook":
            options = ("--year", str(datetime.fromtimestamp(request["scheduledTime"] / 1_000, timezone.utc).year))
        if collection == "statcan-wds-catalogue":
            options = ("--release-day", statcan_release_day(request["scheduledTime"]).isoformat())
        timeout = COLLECTIONS[collection].get("acquireTimeoutSeconds", DEFAULTS["acquireTimeoutSeconds"])
        try:
            command("python3", "-B", f"scripts/{script}", "--output", str(path), *options, timeout=timeout)
        except TimeoutExpired as error:
            if collection != "federal-hydrometric-data":
                raise
            captured = error.stderr or b""
            if isinstance(captured, bytes):
                captured = captured.decode("utf-8", errors="replace")
            active_requests = [line for line in captured.splitlines() if line.startswith("[hydrometric] GET ")]
            detail = active_requests[-1] if active_requests else ""
            suffix = f": {detail}" if detail else ""
            raise RuntimeError(f"{script} timed out after {timeout}s{suffix}") from error
        report["phase"] = "verify"
        manifest, verified = verify(path, collection)
        if collection == "federal-hydrometric-data":
            verified["verification"] = {**verified["verification"],
                                        "stationChanges": hydrometric_changes(previous, manifest)}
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
