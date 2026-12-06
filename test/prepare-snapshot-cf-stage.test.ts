import { describe, expect, it } from 'vitest';
import { publication } from '../scripts/prepare-snapshot-cf-stage';
import { QUALIFICATION_REFERENCE } from '../services/snapshot/qualification-reference-data';

describe('prepare-snapshot-cf-stage publication pins', () => {
  it('single-sources env pins and receipt identity revision from QUALIFICATION_REFERENCE', async () => {
    const prepared = await publication('2035-01-02T03:04:00.000Z');
    const env = prepared.env as Record<string, { type: string; value?: string }>;
    expect(env.SNAPSHOT_PINNED_COMMIT).toEqual({ type: 'text', value: QUALIFICATION_REFERENCE.revision.commit });
    expect(env.SNAPSHOT_PINNED_DATE).toEqual({ type: 'text', value: QUALIFICATION_REFERENCE.revision.date });
    expect(prepared.receipt.qualification.identity.revision).toEqual(QUALIFICATION_REFERENCE.revision);
  });
});
