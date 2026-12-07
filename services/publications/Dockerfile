FROM python:3.12-slim@sha256:a0f57064cbdcd6285fa45f51237ab0b35ea8ebaed06a1f5973e89e19dfb86704
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl poppler-utils \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir /publication-intake && chown 65534:65534 /publication-intake
WORKDIR /app
# BEGIN GENERATED COLLECTOR COPIES
COPY scripts/justice-annual-statutes.py scripts/justice-charter-statements.py scripts/pbo-publications.py ./scripts/
COPY scripts/oag-reports.py scripts/finance-fiscal-releases.py scripts/library-hillnotes.py ./scripts/
COPY scripts/orders-in-council.py scripts/treasury-estimates.py scripts/public-accounts.py ./scripts/
COPY scripts/statcan-daily.py scripts/justice-public-statutes-table.py scripts/parliament-business-status.py ./scripts/
COPY scripts/house-business-status.py scripts/nserc-review-committees.py scripts/nserc-arti-award-trace.py ./scripts/
COPY scripts/lobbying-disclosures.py scripts/gazette-consultation-comments.py scripts/finance-draft-legislation.py ./scripts/
COPY scripts/canadabuys-tender-notices.py scripts/iaac-assessment-registry.py scripts/crtc-proceedings.py ./scripts/
COPY scripts/federal-announcements.py scripts/consultation-submissions.py scripts/cihr-funding-opportunities.py ./scripts/
COPY scripts/copyright-board-cases.py scripts/governor-in-council-appointments.py scripts/gc-infobase-spending.py ./scripts/
COPY scripts/federal-cabinet.py scripts/accessibility-standards-reviews.py scripts/parliamentarian-directories.py ./scripts/
COPY scripts/sshrc-funding-opportunities.py scripts/public-ethics-declarations.py scripts/intergovernmental-conferences.py ./scripts/
COPY scripts/first-ministers-publications.py scripts/cra-tax-technical-publications.py scripts/cer-project-dockets.py ./scripts/
COPY scripts/justice-point-in-time.py scripts/cnsc-commission-proceedings.py scripts/competition-bureau-proceedings.py ./scripts/
COPY scripts/federal-court-judgments.py scripts/transport-trade-proceedings.py scripts/federal-tax-expenditures.py ./scripts/
COPY scripts/health-canada-recalls.py scripts/fiscal-monitor.py scripts/cbsa-d-memoranda.py ./scripts/
COPY scripts/open-government-action-plan.py scripts/insolvency-decisions.py scripts/transfer-payment-program-terms.py ./scripts/
COPY scripts/crown-corporation-reports.py scripts/cib-investment-disclosures.py scripts/federal-allotments.py ./scripts/
COPY scripts/health-canada-notices-of-compliance.py scripts/species-at-risk-listings.py scripts/federal-public-inquiries.py ./scripts/
COPY scripts/federal-workforce-statistics.py scripts/tfwp-employer-compliance.py scripts/osfi-financial-publications.py ./scripts/
COPY scripts/elections-canada-results.py scripts/elections-canada-byelections.py scripts/fcac-commissioner-decisions.py ./scripts/
COPY scripts/pmprb-proceedings.py scripts/federal-web-archive.py scripts/procurement-ombud-reports.py ./scripts/
COPY scripts/nrc-publication-metadata.py scripts/house-board-publications.py scripts/field-crop-outlook.py ./scripts/
COPY scripts/statcan-wds-catalogue.py scripts/special-warrants.py scripts/canada-treaty-register.py ./scripts/
COPY scripts/transportation-safety-sources.py scripts/federal-hydrometric-data.py scripts/federal-corporations.py ./scripts/
COPY scripts/federal-open-data-catalogue.py scripts/health-surveillance-exports.py scripts/parliament-bills.py ./scripts/
COPY scripts/chronic-ccdss.py ./scripts/
# END GENERATED COLLECTOR COPIES
# Runtime-loaded by a registry collector (not a batch member itself).
COPY scripts/c5-amendments.py ./scripts/
COPY scripts/lib/html_tree.py scripts/lib/parliament_intake.py scripts/lib/entrust-ov-tls-issuing-rsa-ca-2.pem ./scripts/lib/
# Runtime-loaded data, not an import: the pinned intermediate for the ResearchNet chain.
COPY scripts/lib/publisher-ca/ ./scripts/lib/publisher-ca/
COPY scripts/lib/http_retry.py ./scripts/lib/
COPY scripts/lib/parliament_pdf.py ./scripts/lib/
COPY scripts/lib/geospatial_receipt.py ./scripts/lib/
COPY scripts/lib/committee_submissions.py ./scripts/lib/
COPY scripts/lib/wq_catalog.py ./scripts/lib/
COPY services/funding/esdc-collector/html_tree.py ./services/funding/esdc-collector/
COPY services/weekly-archive/runtime.py ./services/weekly-archive/
COPY services/institution-coverage/container/snapshot.py ./services/institution-coverage/container/
COPY services/publications/run.py services/publications/collections.json ./services/publications/
# BEGIN GENERATED COLLECTOR CHECKS
RUN python3 -B scripts/justice-annual-statutes.py --help >/dev/null \
    && python3 -B scripts/justice-charter-statements.py --help >/dev/null \
    && python3 -B scripts/pbo-publications.py --help >/dev/null \
    && python3 -B scripts/oag-reports.py --help >/dev/null \
    && python3 -B scripts/finance-fiscal-releases.py --help >/dev/null \
    && python3 -B scripts/library-hillnotes.py --help >/dev/null \
    && python3 -B scripts/orders-in-council.py --help >/dev/null \
    && python3 -B scripts/treasury-estimates.py --help >/dev/null \
    && python3 -B scripts/public-accounts.py --help >/dev/null \
    && python3 -B scripts/statcan-daily.py --help >/dev/null \
    && python3 -B scripts/justice-public-statutes-table.py --help >/dev/null \
    && python3 -B scripts/parliament-business-status.py --help >/dev/null \
    && python3 -B scripts/house-business-status.py --help >/dev/null \
    && python3 -B scripts/nserc-review-committees.py --help >/dev/null \
    && python3 -B scripts/nserc-arti-award-trace.py --help >/dev/null \
    && python3 -B scripts/lobbying-disclosures.py --help >/dev/null \
    && python3 -B scripts/gazette-consultation-comments.py --help >/dev/null \
    && python3 -B scripts/finance-draft-legislation.py --help >/dev/null \
    && python3 -B scripts/canadabuys-tender-notices.py --help >/dev/null \
    && python3 -B scripts/iaac-assessment-registry.py --help >/dev/null \
    && python3 -B scripts/crtc-proceedings.py --help >/dev/null \
    && python3 -B scripts/federal-announcements.py --help >/dev/null \
    && python3 -B scripts/consultation-submissions.py --help >/dev/null \
    && python3 -B scripts/cihr-funding-opportunities.py --help >/dev/null \
    && python3 -B scripts/copyright-board-cases.py --help >/dev/null \
    && python3 -B scripts/governor-in-council-appointments.py --help >/dev/null \
    && python3 -B scripts/gc-infobase-spending.py --help >/dev/null \
    && python3 -B scripts/federal-cabinet.py --help >/dev/null \
    && python3 -B scripts/accessibility-standards-reviews.py --help >/dev/null \
    && python3 -B scripts/parliamentarian-directories.py --help >/dev/null \
    && python3 -B scripts/sshrc-funding-opportunities.py --help >/dev/null \
    && python3 -B scripts/public-ethics-declarations.py --help >/dev/null \
    && python3 -B scripts/intergovernmental-conferences.py --help >/dev/null \
    && python3 -B scripts/first-ministers-publications.py --help >/dev/null \
    && python3 -B scripts/cra-tax-technical-publications.py --help >/dev/null \
    && python3 -B scripts/cer-project-dockets.py --help >/dev/null \
    && python3 -B scripts/justice-point-in-time.py --help >/dev/null \
    && python3 -B scripts/cnsc-commission-proceedings.py --help >/dev/null \
    && python3 -B scripts/competition-bureau-proceedings.py --help >/dev/null \
    && python3 -B scripts/federal-court-judgments.py --help >/dev/null \
    && python3 -B scripts/transport-trade-proceedings.py --help >/dev/null \
    && python3 -B scripts/federal-tax-expenditures.py --help >/dev/null \
    && python3 -B scripts/health-canada-recalls.py --help >/dev/null \
    && python3 -B scripts/fiscal-monitor.py --help >/dev/null \
    && python3 -B scripts/cbsa-d-memoranda.py --help >/dev/null \
    && python3 -B scripts/open-government-action-plan.py --help >/dev/null \
    && python3 -B scripts/insolvency-decisions.py --help >/dev/null \
    && python3 -B scripts/transfer-payment-program-terms.py --help >/dev/null \
    && python3 -B scripts/crown-corporation-reports.py --help >/dev/null \
    && python3 -B scripts/cib-investment-disclosures.py --help >/dev/null \
    && python3 -B scripts/federal-allotments.py --help >/dev/null \
    && python3 -B scripts/health-canada-notices-of-compliance.py --help >/dev/null \
    && python3 -B scripts/species-at-risk-listings.py --help >/dev/null \
    && python3 -B scripts/federal-public-inquiries.py --help >/dev/null \
    && python3 -B scripts/federal-workforce-statistics.py --help >/dev/null \
    && python3 -B scripts/tfwp-employer-compliance.py --help >/dev/null \
    && python3 -B scripts/osfi-financial-publications.py --help >/dev/null \
    && python3 -B scripts/elections-canada-results.py --help >/dev/null \
    && python3 -B scripts/elections-canada-byelections.py --help >/dev/null \
    && python3 -B scripts/fcac-commissioner-decisions.py --help >/dev/null \
    && python3 -B scripts/pmprb-proceedings.py --help >/dev/null \
    && python3 -B scripts/federal-web-archive.py --help >/dev/null \
    && python3 -B scripts/procurement-ombud-reports.py --help >/dev/null \
    && python3 -B scripts/nrc-publication-metadata.py --help >/dev/null \
    && python3 -B scripts/house-board-publications.py --help >/dev/null \
    && python3 -B scripts/field-crop-outlook.py --help >/dev/null \
    && python3 -B scripts/statcan-wds-catalogue.py --help >/dev/null \
    && python3 -B scripts/special-warrants.py --help >/dev/null \
    && python3 -B scripts/canada-treaty-register.py --help >/dev/null \
    && python3 -B scripts/transportation-safety-sources.py --help >/dev/null \
    && python3 -B scripts/federal-hydrometric-data.py --help >/dev/null \
    && python3 -B scripts/federal-corporations.py --help >/dev/null \
    && python3 -B scripts/federal-open-data-catalogue.py --help >/dev/null \
    && python3 -B scripts/health-surveillance-exports.py --help >/dev/null \
    && python3 -B scripts/parliament-bills.py --help >/dev/null \
    && python3 -B scripts/chronic-ccdss.py --help >/dev/null \
    && python3 -B services/publications/run.py --help >/dev/null
# END GENERATED COLLECTOR CHECKS

# The pinned intermediate is data read at acquisition time, so --help cannot
# catch its absence. Fail the build instead of the run if it is missing or changed.
RUN test -f scripts/lib/publisher-ca/EntrustOVTLSIssuingRSACA2.crt \
    && python3 -c "from hashlib import sha256; from pathlib import Path; p = Path('scripts/lib/publisher-ca/EntrustOVTLSIssuingRSACA2.crt'); assert p.is_file(), p; assert sha256(p.read_bytes()).hexdigest() == 'f4c06e249e484bb5916da3914674bee41ce139595954f68700bead86fba51822', 'pinned publisher intermediate changed'"

USER 65534:65534
EXPOSE 8080
CMD ["python3", "-B", "/app/services/publications/run.py"]
