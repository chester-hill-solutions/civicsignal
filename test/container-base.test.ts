import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (relative: string) => readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8');
const base = read('docker/container-base/Dockerfile');

const PYTHON = 'python:3.12-slim@sha256:a0f57064cbdcd6285fa45f51237ab0b35ea8ebaed06a1f5973e89e19dfb86704';
const BUN = 'oven/bun:1.3.5';
const NODE = 'node:24.22.3-bookworm-slim';

/** Services whose final image already carries bun+node+retained deps: the
 *  base-image cohort. Everyone else is excluded for a named reason below. */
const COHORT_A = [
  'services/gazette/Dockerfile',
  'services/hansard/Dockerfile',
  'services/parliament/Dockerfile',
  'services/committee-replay/Dockerfile',
  'services/consultation-notices/Dockerfile',
  'services/written-questions/Dockerfile',
];

describe('container base image', () => {
  it('pins the same Python, Bun and Node as every duplicated layer', () => {
    expect(base).toContain(`FROM ${BUN} AS bun`);
    expect(base).toContain(`FROM ${NODE} AS node`);
    expect(base.match(new RegExp(PYTHON.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'gu'))).toHaveLength(2);
    for (const dockerfile of COHORT_A) {
      const text = read(dockerfile);
      expect(text, dockerfile).toContain(PYTHON);
      expect(text, dockerfile).toContain(BUN);
      expect(text, dockerfile).toContain(NODE);
      expect(text, dockerfile).toContain('retain-runtime-packages.py');
    }
  });

  it('carries the union apt set and the retained frozen install', () => {
    expect(base).toContain('apt-get install -y --no-install-recommends ca-certificates curl poppler-utils');
    expect(base).toContain('bun install --frozen-lockfile && python3 /tmp/retain-runtime-packages.py');
    expect(base).toContain('COPY --from=dependencies /app/ /app/');
    expect(base).toContain('ENV TZ=America/Toronto');
  });

  it('keeps the excluded services excluded for their named reasons', () => {
    // Custom Poppler-from-source build and compiled publisher-https helper.
    expect(read('services/institution-coverage/Dockerfile')).toContain('poppler-26.01.0.tar.xz');
    // Production-only install, no retention pass: a different pruning contract.
    expect(read('services/statutes-export/Dockerfile')).toContain('bun install --frozen-lockfile --production');
    expect(read('services/statutes-export/Dockerfile')).not.toContain('retain-runtime-packages.py');
    // LiteRT model fetched at build time; single-purpose image.
    expect(read('services/encoder/Dockerfile')).toContain('litert-lm');
    // Alpine reference adapters, not Cloudflare container authority.
    expect(read('services/api/Dockerfile')).toContain('oven/bun:1.3-alpine');
    expect(read('services/pipeline/Dockerfile')).toContain('oven/bun:1.3-alpine');
  });

  it('records that no service consumes the base yet (migration is staged)', () => {
    for (const dockerfile of COHORT_A) {
      expect(read(dockerfile), dockerfile).not.toContain('civicsignal-base');
    }
  });
});