import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { publication, readStagedBundle, SNAPSHOT_STAGE_REQUIRED_SECRETS } from '../scripts/prepare-snapshot-cf-stage';
import { QUALIFICATION_REFERENCE } from '../services/snapshot/qualification-reference-data';

describe('prepare-snapshot-cf-stage publication pins', () => {
  it('single-sources env pins and receipt identity revision from QUALIFICATION_REFERENCE', async () => {
    const prepared = await publication('2035-01-02T03:04:00.000Z');
    const env = prepared.env as Record<string, { type: string; value?: string }>;
    expect(env.SNAPSHOT_PINNED_COMMIT).toEqual({ type: 'text', value: QUALIFICATION_REFERENCE.revision.commit });
    expect(env.SNAPSHOT_PINNED_DATE).toEqual({ type: 'text', value: QUALIFICATION_REFERENCE.revision.date });
    expect(prepared.receipt.qualification.identity.revision).toEqual(QUALIFICATION_REFERENCE.revision);
  });

  it('declares GITHUB_TOKEN as a required secret by name only, never as a plain-text var', async () => {
    const prepared = await publication('2035-01-02T03:04:00.000Z');
    expect(SNAPSHOT_STAGE_REQUIRED_SECRETS).toEqual(['GITHUB_TOKEN']);
    expect(prepared.receipt.requiredSecrets).toEqual(['GITHUB_TOKEN']);
    const env = prepared.env as Record<string, { type: string; value?: string }>;
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(Object.values(env).some(binding => binding.type === 'text' && binding.value === 'GITHUB_TOKEN')).toBe(false);
  });

  it('refuses an operator bundle that is not the reviewed staging module', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'staged-bundle-pin-'));
    try {
      const path = join(directory, 'candidate.mjs');
      await writeFile(path, '// not the staging module\n', { mode: 0o600 });
      await expect(readStagedBundle(path)).rejects.toThrow();
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });
});
