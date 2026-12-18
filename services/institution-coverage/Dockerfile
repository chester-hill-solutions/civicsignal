FROM oven/bun:1.3.5 AS bun
FROM node:24.22.3-bookworm-slim AS node
FROM python:3.12-slim@sha256:a0f57064cbdcd6285fa45f51237ab0b35ea8ebaed06a1f5973e89e19dfb86704 AS dependencies

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock tsconfig*.json vitest.config.ts ./
COPY vendor/ ./vendor/
COPY services/hansard/retain-runtime-packages.py /tmp/retain-runtime-packages.py
RUN bun install --frozen-lockfile && python3 /tmp/retain-runtime-packages.py

FROM python:3.12-slim@sha256:a0f57064cbdcd6285fa45f51237ab0b35ea8ebaed06a1f5973e89e19dfb86704 AS poppler

# Published PDF receipts require exact passage replay with the original extractor version.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl xz-utils g++ cmake ninja-build pkg-config \
      libfontconfig1-dev libfreetype-dev libjpeg-dev libopenjp2-7-dev liblcms2-dev libpng-dev zlib1g-dev \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /build
RUN curl -fSL --retry 3 https://poppler.freedesktop.org/poppler-26.01.0.tar.xz -o poppler.tar.xz \
 && echo '1cb944a4b88847f5fb6551683bc799db59f04990f5d8be07aba2acbf38601089  poppler.tar.xz' | sha256sum -c - \
 && tar -xf poppler.tar.xz \
 && cmake -S poppler-26.01.0 -B out -G Ninja -DCMAKE_BUILD_TYPE=Release '-DCMAKE_CXX_FLAGS_RELEASE=-O1 -DNDEBUG' \
      -DBUILD_SHARED_LIBS=OFF -DENABLE_BOOST=OFF -DENABLE_CPP=OFF -DENABLE_GLIB=OFF \
      -DENABLE_QT5=OFF -DENABLE_QT6=OFF -DENABLE_LIBCURL=OFF -DENABLE_LIBTIFF=OFF \
      -DENABLE_NSS3=OFF -DENABLE_GPGME=OFF \
 && cmake --build out --target pdftotext --parallel 4 \
 && strip out/utils/pdftotext

FROM python:3.12-slim@sha256:a0f57064cbdcd6285fa45f51237ab0b35ea8ebaed06a1f5973e89e19dfb86704 AS publisher-https

RUN apt-get update \
 && apt-get install -y --no-install-recommends gcc libc6-dev libcurl4-openssl-dev \
 && rm -rf /var/lib/apt/lists/*
COPY services/institution-coverage/container/publisher_https.c /tmp/
RUN gcc -std=c11 -O2 -Wall -Wextra -Werror /tmp/publisher_https.c -o /usr/local/bin/civicsignal-publisher-https -lcurl

FROM python:3.12-slim@sha256:a0f57064cbdcd6285fa45f51237ab0b35ea8ebaed06a1f5973e89e19dfb86704

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl libfontconfig1 libfreetype6 \
      libjpeg62-turbo libopenjp2-7 liblcms2-2 libpng16-16t64 libstdc++6 zlib1g \
 && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=poppler /build/out/utils/pdftotext /usr/local/bin/pdftotext
COPY --from=publisher-https /usr/local/bin/civicsignal-publisher-https /usr/local/bin/civicsignal-publisher-https

WORKDIR /app
COPY --from=dependencies /app/ /app/
COPY scripts/ ./scripts/
COPY src/ ./src/
COPY test/ ./test/
COPY migrations/ ./migrations/
COPY preview/ ./preview/
COPY docs/evidence/ ./docs/evidence/
COPY services/daily-checks/*.ts ./services/daily-checks/
COPY services/house/archive.ts services/house/publish.ts ./services/house/
# test/endpoints.test.ts imports the workspace statute lookup used by the serving checks.
COPY services/home/app/api-docs-content.ts services/home/app/env.server.ts services/home/app/workspace-api.server.ts services/home/app/workspace-statute.server.ts services/home/app/gates.server.ts services/home/app/gates.ts ./services/home/app/
COPY services/funding/esdc-collector/html_tree.py ./services/funding/esdc-collector/html_tree.py
COPY services/institution-coverage/container/ ./services/institution-coverage/container/

# The COPY set above is hand-listed: fail here, naming the path, when an import
# reachable from the serving-check entrypoint is not actually in the image.
RUN bun services/institution-coverage/container/check-imports.ts --root /app --entry test/endpoints.test.ts

# Keep the publisher's missing intermediate out of the system CA bundle.
RUN cat /etc/ssl/certs/ca-certificates.crt scripts/lib/entrust-ov-tls-issuing-rsa-ca-2.pem \
      > /usr/local/share/civicsignal-publisher-ca.pem \
 && pdftotext -v \
 && python3 -B scripts/federal-institution-coverage.py --help >/dev/null

EXPOSE 8080
CMD ["python3", "-B", "/app/services/institution-coverage/container/run.py"]
