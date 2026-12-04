import { describe, expect, it } from 'vitest';
import { inventoryFreshness, stagingFreshness } from '../services/home/app/admin-freshness';
import { adminPreviewOverview } from '../src/admin/preview';
import inventory from '../src/routes/pipeline-inventory.json';
import { collections } from '../services/publications/collections.json';

const [cihr, consultations, healthCanada, production] = adminPreviewOverview.pipelines;

describe('staging archive freshness', () => {
  it('evaluates the same daily cadence configured for both monitored publication collections', () => {
    expect(collections['cihr-funding-opportunities'].batches).toEqual(['30 14 * * *']);
    expect(collections['health-canada-notices-of-compliance'].batches).toEqual(['30 14 * * *']);
  });

  it('keeps retained archival freshness independent of both success and schedule proof', () => {
    expect(stagingFreshness(cihr, '2026-12-03T15:30:00.000Z')).toEqual({
      status: 'stale', expectedAt: '2026-12-03T14:30:00.000Z',
    });
    expect(stagingFreshness({ ...healthCanada, schedule: { ...healthCanada.schedule, state: 'unknown' } }, '2026-12-03T15:31:00.000Z'))
      .toEqual({ status: 'current', expectedAt: '2026-12-03T14:30:00.000Z' });
  });

  it('requires the preceding daily archive until the latest UTC grace window expires', () => {
    expect(stagingFreshness(healthCanada, '2026-12-04T15:29:59.000Z')).toEqual({
      status: 'current', expectedAt: '2026-12-03T14:30:00.000Z',
    });
    expect(stagingFreshness(healthCanada, '2026-12-04T15:30:00.000Z')).toEqual({
      status: 'stale', expectedAt: '2026-12-04T14:30:00.000Z',
    });
  });

  it('does not claim freshness when there is no adequate evidence or rule', () => {
    expect(stagingFreshness(consultations, '2026-12-03T16:00:00.000Z')).toMatchObject({ status: 'unknown', expectedAt: null });
    expect(stagingFreshness(production, '2026-12-03T16:00:00.000Z')).toMatchObject({ status: 'unknown', expectedAt: null });
    expect(stagingFreshness({ ...cihr, lastVerifiedArchive: null }, '2026-12-03T16:00:00.000Z')).toMatchObject({ status: 'unknown' });
    expect(stagingFreshness(healthCanada, '2026-12-02T17:00:00.000Z')).toMatchObject({ status: 'unknown' });
  });
});

describe('registry freshness coverage', () => {
  const live = { ...adminPreviewOverview, mode: 'live' as const, pipelines: [cihr, healthCanada] };

  it('counts each registered family once and keeps REG-16 partial even when its notices are current', () => {
    const families = [...inventory.pipelines, inventory.pipelines[0]];
    const counts = inventoryFreshness(families, live, 'current');
    expect(counts).toEqual({ current: 1, stale: 1, partialOrUnknown: 1, unmonitored: 110 });
    expect(Object.values(counts ?? {}).reduce((left, right) => left + right, 0)).toBe(inventory.total);
  });

  it('counts unverified supported checks separately from unmonitored families and excludes recorded preview data', () => {
    expect(inventoryFreshness(inventory.pipelines, { ...live, pipelines: [] }, 'unknown')).toEqual({
      current: 0, stale: 0, partialOrUnknown: 3, unmonitored: 110,
    });
    expect(inventoryFreshness(inventory.pipelines, adminPreviewOverview, 'current')).toBeNull();
  });
});
