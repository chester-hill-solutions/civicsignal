FROM python:3.12-slim@sha256:a0f57064cbdcd6285fa45f51237ab0b35ea8ebaed06a1f5973e89e19dfb86704
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir /publication-intake && chown 65534:65534 /publication-intake
WORKDIR /app
COPY scripts/justice-annual-statutes.py scripts/justice-charter-statements.py scripts/oag-reports.py scripts/pbo-publications.py ./scripts/
COPY scripts/finance-fiscal-releases.py scripts/library-hillnotes.py scripts/orders-in-council.py ./scripts/
COPY scripts/treasury-estimates.py scripts/public-accounts.py ./scripts/
COPY scripts/statcan-daily.py scripts/justice-public-statutes-table.py ./scripts/
COPY scripts/lib/html_tree.py scripts/lib/parliament_intake.py scripts/lib/entrust-ov-tls-issuing-rsa-ca-2.pem ./scripts/lib/
COPY services/funding/esdc-collector/html_tree.py ./services/funding/esdc-collector/
COPY services/weekly-archive/runtime.py ./services/weekly-archive/
COPY services/institution-coverage/container/snapshot.py ./services/institution-coverage/container/
COPY services/publications/run.py ./services/publications/
RUN python3 -B scripts/justice-annual-statutes.py --help >/dev/null \
    && python3 -B scripts/justice-charter-statements.py --help >/dev/null \
    && python3 -B scripts/oag-reports.py --help >/dev/null \
    && python3 -B scripts/pbo-publications.py --help >/dev/null \
    && python3 -B scripts/finance-fiscal-releases.py --help >/dev/null \
    && python3 -B scripts/library-hillnotes.py --help >/dev/null \
    && python3 -B scripts/orders-in-council.py --help >/dev/null \
    && python3 -B scripts/treasury-estimates.py --help >/dev/null \
    && python3 -B scripts/public-accounts.py --help >/dev/null \
    && python3 -B scripts/statcan-daily.py --help >/dev/null \
    && python3 -B scripts/justice-public-statutes-table.py --help >/dev/null \
    && python3 -B services/publications/run.py --help >/dev/null
USER 65534:65534
EXPOSE 8080
CMD ["python3", "-B", "/app/services/publications/run.py"]
