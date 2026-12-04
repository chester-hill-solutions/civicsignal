import { describe, expect, it } from 'vitest';
import { inventoryEvidence, inventoryFreshness, stagingFreshness } from '../services/home/app/admin-freshness';
import type { AdminDailyRefresh } from '../src/admin/daily-refresh';
import { adminPreviewOverview } from '../src/admin/preview';
import { monitoredStagingPublications } from '../src/admin/publication-monitoring';
import inventory from '../src/routes/pipeline-inventory.json';
import { collections } from '../services/publications/collections.json';

const [cihr, consultations, healthCanada, production] = adminPreviewOverview.pipelines;

describe('staging archive freshness', () => {
  it('evaluates the same daily cadence configured for the monitored publication collections', () => {
    expect(collections['cihr-funding-opportunities'].batches).toEqual(['30 14 * * *']);
    expect(collections['health-canada-notices-of-compliance'].batches).toEqual(['30 14 * * *']);
    expect(collections['canadabuys-tender-notices'].batches).toEqual(['30 14 * * *']);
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

  it('retains the weekly archive through the next Sunday grace window', () => {
    const row = { ...healthCanada, id: 'LAW-04', lastVerifiedArchive: {
      occurredAt: '2026-11-29T17:00:00Z', observedAt: null, instanceId: null, version: null, recordCount: null, sourceCount: null,
    } };
    expect(stagingFreshness(row, '2026-12-06T17:59:59Z')).toEqual({
      status: 'current', expectedAt: '2026-11-29T17:00:00.000Z',
    });
    expect(stagingFreshness(row, '2026-12-06T18:00:00Z')).toEqual({
      status: 'stale', expectedAt: '2026-12-06T17:00:00.000Z',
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
  const live = { ...adminPreviewOverview, mode: 'live' as const, checkedAt: '2026-12-03T16:16:00Z',
    pipelines: [cihr, healthCanada, { ...healthCanada, id: 'FIN-13' }] };
  const occurredAt = '2026-12-03T15:15:26.000Z';
  const houseLastGood = '2026-12-01T15:16:05.000Z';
  const serving = { lastRunAt: '2026-12-01T00:47:45.069Z', freshness: { status: 'current' as const } };
  const daily: Extract<AdminDailyRefresh, { state: 'available' }> = {
    state: 'available', occurredAt, instanceId: 'daily-refresh-1796310926000', status: 'degraded', verification: null,
    sources: [
      { source: 'consultations', observedAt: occurredAt, status: 'published', retained: false },
      { source: 'outcomes', observedAt: occurredAt, status: 'degraded', editions: 50, retained: false },
      { source: 'nserc', observedAt: occurredAt, status: 'published', retained: false },
      { source: 'esdc', observedAt: occurredAt, status: 'published', retained: false },
      { source: 'house', observedAt: houseLastGood, status: 'failed', publisherStatus: 403, retained: true },
    ],
  };

  it('counts each family once and keeps fresh notices and funding within their verified scopes', () => {
    const families = [...inventory.pipelines, inventory.pipelines[0]];
    const evidence = inventoryEvidence(live, serving, daily);
    const counts = inventoryFreshness(families, evidence);
    expect(counts).toEqual({ current: 2, stale: 2, partial: 4, unknown: 8, unmonitored: 97 });
    expect(Object.values(counts).reduce((left, right) => left + right, 0)).toBe(inventory.total);
    expect(evidence['FIN-06']).toMatchObject({ status: 'partial', checks: [{ scope: 'nserc' }, { scope: 'esdc' }] });
    expect(evidence['FIN-13']).toMatchObject({ status: 'partial', checks: [{ scope: 'canadabuys-tender-notices', status: 'current' }] });
    expect(evidence['PAR-13']).toMatchObject({ status: 'stale', partial: true,
      checks: [{ scope: 'house', outcome: 'failed', attemptedAt: occurredAt, verifiedAt: houseLastGood, retained: true, publisherStatus: 403 }] });
  });

  it('shows named, bounded archive evidence for the newly checked families', () => {
    const evidence = inventoryEvidence({ ...live, pipelines: [...live.pipelines, { ...healthCanada, id: 'REG-17' }] }, serving, daily);
    expect(evidence['REG-17']).toMatchObject({ status: 'partial', checks: [{
      scope: 'health-canada-recalls', status: 'current', label: { en: expect.any(String), fr: expect.any(String) },
    }] });
    expect(evidence['DAT-01']).toMatchObject({ status: 'unknown', partial: true, checks: [{ scope: 'statcan-daily', verifiedAt: null }] });
    expect(evidence['PAR-01']).toBeUndefined();
    expect(new Set(monitoredStagingPublications.map(row => row.id)).size).toBe(monitoredStagingPublications.length);
    expect(monitoredStagingPublications.every(row => inventory.pipelines.some(family => family.id === row.id))).toBe(true);
  });

  it('applies a grace window to archived dates without treating an older report as a missed run', () => {
    const beforeGrace = { ...live, checkedAt: '2026-12-04T16:14:59Z' };
    const afterGrace = { ...live, checkedAt: '2026-12-04T16:15:00Z' };
    expect(inventoryEvidence(beforeGrace, serving, daily)['REG-01']?.status).toBe('current');
    expect(inventoryEvidence(afterGrace, serving, daily)['REG-01']).toMatchObject({ status: 'stale', checks: [{ outcome: 'published' }] });
  });

  it('preserves a previous verified date while an unreadable outcome check remains Unknown', () => {
    const sources = daily.sources.map(row => row.source === 'outcomes' ? { ...row,
      status: 'unknown' as const, observedAt: null, lastVerifiedAt: houseLastGood } : row);
    expect(inventoryEvidence(live, serving, { ...daily, sources })['REG-05']).toMatchObject({
      status: 'unknown', checks: [{ verifiedAt: houseLastGood, outcome: 'unknown' }],
    });
  });

  it('counts unverified supported checks separately from unmonitored families and excludes recorded preview data', () => {
    const unavailable = inventoryEvidence({ ...live, pipelines: [] }, null, { state: 'unavailable' });
    expect(inventoryFreshness(inventory.pipelines, unavailable)).toEqual({
      current: 0, stale: 0, partial: 0, unknown: 16, unmonitored: 97,
    });
    expect(unavailable['PAR-13']).toMatchObject({ status: 'unknown', checks: [{ outcome: 'unknown', verifiedAt: null }] });
    expect(inventoryEvidence(adminPreviewOverview, serving, daily)).toEqual({});
  });
});
