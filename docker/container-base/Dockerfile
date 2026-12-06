# Shared container base for the Python/Bun collector services.
#
# Build from the repository root (the same context every service uses):
#   docker build -f docker/container-base/Dockerfile -t civicsignal-base:python3.12 .
#
# This consolidates the layers duplicated across services/gazette,
# services/hansard, services/parliament, services/committee-replay,
# services/consultation-notices, services/written-questions and
# services/publications: the pinned Python 3.12 image, the Bun 1.3.5 and
# Node 24.22.3 binaries, the frozen-lockfile install with runtime-package
# retention, and the union apt set (ca-certificates, curl, poppler-utils).
# Services do not consume this image yet; see docs/container-base-image.md
# for the cohort migration plan and per-service risk notes.
FROM oven/bun:1.3.5 AS bun
FROM node:24.22.3-bookworm-slim AS node
FROM python:3.12-slim@sha256:a0f57064cbdcd6285fa45f51237ab0b35ea8ebaed06a1f5973e89e19dfb86704 AS dependencies

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock tsconfig*.json vitest.config.ts ./
COPY vendor/ ./vendor/
COPY services/hansard/retain-runtime-packages.py /tmp/retain-runtime-packages.py
RUN bun install --frozen-lockfile && python3 /tmp/retain-runtime-packages.py

FROM python:3.12-slim@sha256:a0f57064cbdcd6285fa45f51237ab0b35ea8ebaed06a1f5973e89e19dfb86704
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl poppler-utils \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=dependencies /app/ /app/

ENV TZ=America/Toronto