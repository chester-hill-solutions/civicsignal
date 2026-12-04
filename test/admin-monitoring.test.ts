import { describe, expect, it } from 'vitest';
import { readAdminOverview, type AdminArchiveReader, type AdminObservedRun } from '../src/admin/monitoring';
import { adminPreviewOverview } from '../src/admin/preview';
import { expectedPublicationSlot, monitoredStagingPublications, publicationCadence } from '../src/admin/publication-monitoring';
import { textSha256 } from '../src/corpora/text-store';
import { readServingSnapshot } from '../services/home/app/admin-data.server';
import { countPipelinesNeedingAttention } from '../services/home/app/admin-freshness';

const now = new Date('2026-12-03T15:58:00.000Z');
const december3 = Date.parse('2026-12-03T14:30:00.000Z');
const december1 = Date.parse('2026-12-01T14:30:00.000Z');
const cihr = 'cihr-funding-opportunities';
const healthCanada = 'health-canada-notices-of-compliance';
const canadaBuys = 'canadabuys-tender-notices';
const archiveDigest = 'a'.repeat(64);
const root = (collection: string) => `weekly/publication-${collection}`;
const instance = (collection: string, epoch: number) => `publication-${collection}-${epoch}`;
const encode = (value: unknown) => Uint8Array.from(new TextEncoder().encode(JSON.stringify(value)));

it('reads the production statutes snapshot through the API binding', async () => {
  const snapshot = { revision: '855cdfc6', rowCount: 277666, asOf: '2026-11-16', lastRunAt: '2026-12-01T00:47:45.069Z' };
  const api = { async fetch(request: Request) {
    expect(request.method).toBe('GET');
    expect(new URL(request.url).pathname).toBe('/.well-known/civicsignal.json');
    expect(request.redirect).toBe('manual');
    expect(request.headers.has('Authorization')).toBe(false);
    return Response.json({ coverage: [{ corpusId: 'other' }, { corpusId: 'statutes-canada', ...snapshot }] });
  } };
  const send = async () => new Response(null, { status: 503 });
  expect(await readServingSnapshot(api, { send, now: () => now })).toEqual({
    ...snapshot, observedAt: now.toISOString(), freshness: {
      status: 'unknown', reason: 'http-refused', checkedAt: now.toISOString(), source: null,
    },
  });
  expect(await readServingSnapshot({ fetch: send }, { send })).toBeNull();
});

function fixtureArchive() {
  const objects = new Map<string, Uint8Array<ArrayBuffer>>();
  const reads: string[] = [];
  const put = (key: string, value: unknown) => objects.set(key, encode(value));
  const archive: AdminArchiveReader = {
    async get(key) {
      reads.push(key);
      const bytes = objects.get(key);
      return bytes ? { size: bytes.byteLength, async arrayBuffer() { return bytes.buffer; } } : null;
    },
  };
  return { archive, objects, reads, put };
}

async function addOccurrence(
  { put }: ReturnType<typeof fixtureArchive>, collection: string, scheduledTime: number,
  status: 'complete' | 'degraded',
  { reason, observedAt = new Date(scheduledTime + 21_000).toISOString(), records = 32, sources = 28 }:
  { reason?: string; observedAt?: string; records?: number; sources?: number } = {},
) {
  const prefix = root(collection);
  const instanceId = instance(collection, scheduledTime);
  const receiptKey = `${prefix}/runs/${instanceId}.json`;
  const workspace = { key: `${prefix}/manifests/${archiveDigest}.json`, sha256: archiveDigest, bytes: 234 };
  const pointer = { collection, scheduledTime, instanceId, receiptKey, status,
    ...(status === 'complete' ? { state: workspace } : {}) };
  const body = { collection, scheduledTime, complete: status === 'complete', ...(status === 'complete' ? {
    workspace, observedAt, records, sources,
  } : {}) };
  const bytes = encode(body);
  const reportDigest = await textSha256(bytes);
  const report = { key: `${prefix}/reports/${reportDigest}.json`, sha256: reportDigest, bytes: bytes.byteLength };
  put(report.key, body);
  put(receiptKey, { ...pointer, schemaVersion: 1, report, reason });
  put(`${prefix}/latest-attempt.json`, pointer);
  if (status === 'complete') put(`${prefix}/latest-complete.json`, pointer);
  return { pointer, report, body };
}

function observed(
  collection: string, scheduledTime: number, trigger: AdminObservedRun['trigger'] = 'binding',
): AdminObservedRun {
  return { instanceId: instance(collection, scheduledTime), scheduledTime, trigger, state: 'complete',
    finishedAt: '2026-12-03T09:31:08.455-05:00' };
}

describe('Admin publication schedules', () => {
  const dailyStatcan = 'statcan-daily';
  const sundayTable = 'justice-public-statutes-table';
  const expected = (collection: string, value: string) => expectedPublicationSlot(collection, Date.parse(value));

  it('uses The Daily’s weekday and Sunday schedules without requiring a Saturday run', () => {
    const friday = Date.parse('2026-12-04T17:45:00Z');
    const sunday = Date.parse('2026-12-06T17:00:00Z');
    expect(expected(dailyStatcan, '2026-12-05T20:00:00Z')).toBe(friday);
    expect(expected(dailyStatcan, '2026-12-06T17:59:59Z')).toBe(friday);
    expect(expected(dailyStatcan, '2026-12-06T18:00:00Z')).toBe(sunday);
    expect(expected(dailyStatcan, '2026-12-07T18:44:59Z')).toBe(sunday);
    expect(expected(dailyStatcan, '2026-12-07T18:45:00Z')).toBe(Date.parse('2026-12-07T17:45:00Z'));
    expect(publicationCadence(dailyStatcan)).toBe('Sundays at 17:00 UTC · Weekdays at 17:45 UTC');
    expect(publicationCadence(dailyStatcan, 'fr')).toBe('Le dimanche à 17 h 00 UTC · En semaine à 17 h 45 UTC');
  });

  it('uses the previous Sunday until the grace window ends and leaves unscheduled collections unknown', () => {
    expect(expected(sundayTable, '2026-12-06T17:59:59Z')).toBe(Date.parse('2026-11-29T17:00:00Z'));
    expect(expected(sundayTable, '2026-12-06T18:00:00Z')).toBe(Date.parse('2026-12-06T17:00:00Z'));
    expect(expected('health-canada-recalls', '2026-12-03T15:29:59Z')).toBe(Date.parse('2026-12-02T14:30:00Z'));
    expect(expected('health-canada-recalls', '2026-12-03T15:30:00Z')).toBe(december3);
    expect(expected('lobbying-disclosures', now.toISOString())).toBeNull();
    expect(publicationCadence('lobbying-disclosures', 'fr')).toBe('Fréquence indisponible');
  });
});

describe('Admin live pipeline monitoring', () => {
  it('reads a dated failed refresh and its older verified archive alongside a complete refresh', async () => {
    const fixture = fixtureArchive();
    await addOccurrence(fixture, cihr, december1, 'complete');
    await addOccurrence(fixture, cihr, december3, 'degraded', {
      reason: 'acquire: SSL certificate verification failed at https://private.internal/token',
    });
    await addOccurrence(fixture, healthCanada, december3, 'complete');
    const view = await readAdminOverview({ archive: fixture.archive, now,
      async observeOccurrence({ collection, environment, checkedAt, retainedAttempt }) {
        if (collection === canadaBuys) return null;
        expect(environment).toBe('staging');
        expect(checkedAt).toBe(now.toISOString());
        expect(retainedAttempt).toEqual({ instanceId: instance(collection, december3), scheduledTime: december3 });
        return { schedule: { state: 'found', expectedAt: december3, run: observed(collection, december3) } };
      },
    });

    expect(view).toMatchObject({ mode: 'live', checkedAt: now.toISOString() });
    expect(view.pipelines.map(row => row.id)).toEqual(monitoredStagingPublications.map(({ id }) => id));
    expect(view.pipelines[0]).toMatchObject({
      environment: 'staging', health: 'degraded', schedule: { state: 'verified' },
      latestAttempt: { status: 'degraded', trigger: 'scheduled', occurredAt: '2026-12-03T14:30:00.000Z',
        finishedAt: '2026-12-03T14:31:08.455Z', observedAt: null, detail: 'Publisher certificate verification failed.' },
      lastVerifiedArchive: { occurredAt: '2026-12-01T14:30:00.000Z', observedAt: '2026-12-01T14:30:21.000Z',
        instanceId: instance(cihr, december1), version: archiveDigest, recordCount: 32, sourceCount: 28 },
      serving: { status: 'unverified', version: null },
    });
    expect(view.pipelines[1]).toMatchObject({
      health: 'healthy', schedule: { state: 'verified', expectedAt: '2026-12-03T14:30:00.000Z' },
      latestAttempt: { status: 'complete', observedAt: '2026-12-03T14:30:21.000Z', recordCount: 32, sourceCount: 28 },
      lastVerifiedArchive: { instanceId: instance(healthCanada, december3) },
      serving: { status: 'unverified' },
    });
    expect(JSON.stringify(view)).not.toContain('private.internal');
  });

  it('reads the December 3 CanadaBuys notice archive and keeps native schedule evidence independent', async () => {
    const fixture = fixtureArchive();
    // Reproduce the observed metadata from the December 3 independent CanadaBuys readback.
    await addOccurrence(fixture, canadaBuys, december3, 'complete', {
      observedAt: '2026-12-03T14:30:50.781642Z', records: 955, sources: 3,
    });
    const expectedArchive = {
      instanceId: instance(canadaBuys, december3), occurredAt: '2026-12-03T14:30:00.000Z',
      observedAt: '2026-12-03T14:30:50.781Z', recordCount: 955, sourceCount: 3,
    };
    const { pipelines } = await readAdminOverview({ archive: fixture.archive, now });
    expect(pipelines.find(row => row.id === 'FIN-13')).toMatchObject({
      name: 'CanadaBuys tenders, amendments and closing dates', environment: 'staging', health: 'healthy',
      latestAttempt: { ...expectedArchive, status: 'complete', trigger: 'unknown', finishedAt: null },
      lastVerifiedArchive: expectedArchive,
      serving: { status: 'unverified' }, schedule: { state: 'unknown', cadence: 'Daily at 14:30 UTC' },
    });

    const live = await readAdminOverview({ archive: fixture.archive, now, async observeOccurrence({ collection }) {
      if (collection !== canadaBuys) return null;
      return { schedule: { state: 'found', expectedAt: december3, run: {
        ...observed(collection, december3), finishedAt: '2026-12-03T14:31:13.050Z',
      } } };
    } });
    expect(live.pipelines.find(row => row.id === 'FIN-13')).toMatchObject({
      latestAttempt: { ...expectedArchive, trigger: 'scheduled', finishedAt: '2026-12-03T14:31:13.050Z' },
      lastVerifiedArchive: expectedArchive,
      schedule: { state: 'verified', expectedAt: '2026-12-03T14:30:00.000Z' },
    });
  });

  it('reads each additional family’s exact archive without expanding native metadata observations', async () => {
    const fixture = fixtureArchive();
    const weekday = Date.parse('2026-12-02T17:45:00Z');
    const sunday = Date.parse('2026-11-29T17:00:00Z');
    const roster = [
      ['PAR-05', 'parliament-business-status', december3], ['PAR-06', 'house-business-status', december3],
      ['REG-10', 'crtc-proceedings', december3], ['REG-17', 'health-canada-recalls', december3],
      ['GOV-20', 'federal-announcements', december3], ['DAT-01', 'statcan-daily', weekday],
      ['LAW-04', 'justice-public-statutes-table', sunday], ['PAR-15', 'charter-statements', sunday],
    ] as const;
    for (const [, collection, occurredAt] of roster) await addOccurrence(fixture, collection, occurredAt, 'complete');
    const observations: string[] = [];
    const { pipelines } = await readAdminOverview({ archive: fixture.archive, now, async observeOccurrence({ collection }) {
      observations.push(collection);
      return null;
    } });
    expect(observations.sort()).toEqual([canadaBuys, cihr, healthCanada].sort());
    for (const [id, collection, occurredAt] of roster) {
      expect(pipelines.find(row => row.id === id)).toMatchObject({
        health: 'healthy', lastVerifiedArchive: { instanceId: instance(collection, occurredAt), recordCount: 32 },
        latestAttempt: { trigger: 'unknown', finishedAt: null },
        schedule: { state: 'unknown', expectedAt: null, cadence: publicationCadence(collection) },
        serving: { status: 'unverified' },
      });
    }
    expect(pipelines).toHaveLength(monitoredStagingPublications.length);
  });

  it('does not substitute an occurrence for an invalid source observation', async () => {
    const fixture = fixtureArchive();
    await addOccurrence(fixture, 'health-canada-recalls', december3, 'complete', { observedAt: '2026-12-03T16:00:00Z' });
    const { pipelines } = await readAdminOverview({ archive: fixture.archive, now });
    expect(pipelines.find(row => row.id === 'REG-17')).toMatchObject({ latestAttempt: { status: 'complete' }, lastVerifiedArchive: null });
  });

  it('retains a verified zero-result archive when a valid source was checked', async () => {
    const fixture = fixtureArchive();
    await addOccurrence(fixture, 'health-canada-recalls', december3, 'complete', { records: 0, sources: 3 });
    const { pipelines } = await readAdminOverview({ archive: fixture.archive, now });
    expect(pipelines.find(row => row.id === 'REG-17')).toMatchObject({ lastVerifiedArchive: { recordCount: 0, sourceCount: 3 } });
  });

  it('keeps manual activity distinct from the calendar even when it uses an expected occurrence ID', async () => {
    const fixture = fixtureArchive();
    await addOccurrence(fixture, cihr, december3, 'complete');
    const { pipelines } = await readAdminOverview({ archive: fixture.archive, now,
      async observeOccurrence({ collection }) {
        return { schedule: { state: 'found', expectedAt: december3, run: observed(collection, december3, 'api') } };
      },
    });
    expect(pipelines[0]).toMatchObject({
      latestAttempt: { status: 'complete', trigger: 'manual' },
      schedule: { state: 'unknown', expectedAt: '2026-12-03T14:30:00.000Z' },
    });
  });

  it('distinguishes an observed missing run from an unavailable independent read and preserves the archive', async () => {
    const fixture = fixtureArchive();
    await addOccurrence(fixture, cihr, december1, 'complete');
    const { pipelines } = await readAdminOverview({ archive: fixture.archive, now,
      async observeOccurrence({ collection }) {
        if (collection === healthCanada) throw new Error('Provider access unavailable.');
        return { schedule: { state: 'missing', expectedAt: december3, instanceId: instance(collection, december3) } };
      },
    });
    expect(pipelines[0]).toMatchObject({
      latestAttempt: { status: 'complete', trigger: 'unknown', finishedAt: null },
      lastVerifiedArchive: { instanceId: instance(cihr, december1) },
      schedule: { state: 'missing', expectedAt: '2026-12-03T14:30:00.000Z' },
    });
    expect(pipelines[1]).toMatchObject({ health: 'unknown', latestAttempt: null, lastVerifiedArchive: null,
      schedule: { state: 'unknown', expectedAt: null } });
  });

  it.each(['failed', 'running'] as const)('shows a %s Workflow even after its complete receipt is archived', async state => {
    const fixture = fixtureArchive();
    await addOccurrence(fixture, cihr, december3, 'complete');
    const { pipelines } = await readAdminOverview({ archive: fixture.archive, now,
      async observeOccurrence({ collection }) {
        const run = observed(collection, december3);
        return { schedule: { state: 'found', expectedAt: december3, run: {
          ...run, state, finishedAt: state === 'running' ? null : run.finishedAt,
        } } };
      },
    });
    expect(pipelines[0]).toMatchObject({
      health: state,
      latestAttempt: { status: state, trigger: 'scheduled', occurredAt: '2026-12-03T14:30:00.000Z',
        finishedAt: state === 'running' ? null : '2026-12-03T14:31:08.455Z' },
      lastVerifiedArchive: { instanceId: instance(cihr, december3), recordCount: 32, version: archiveDigest },
      schedule: { state: 'verified' },
    });
  });

  it('counts a confirmed schedule miss once even when the prior attempt is healthy', async () => {
    const fixture = fixtureArchive();
    await addOccurrence(fixture, cihr, december1, 'complete');
    const withObserver = await readAdminOverview({ archive: fixture.archive, now,
      async observeOccurrence({ collection }) {
        return { schedule: { state: 'missing', expectedAt: december3, instanceId: instance(collection, december3) } };
      },
    });
    const [priorComplete, noArchive] = withObserver.pipelines;
    expect(priorComplete).toMatchObject({ health: 'healthy', schedule: { state: 'missing' },
      lastVerifiedArchive: { instanceId: instance(cihr, december1) } });
    expect(countPipelinesNeedingAttention([priorComplete])).toBe(1);
    expect(countPipelinesNeedingAttention([noArchive])).toBe(1);
    const withoutObserver = await readAdminOverview({ archive: fixture.archive, now });
    expect(withoutObserver.pipelines[0]).toMatchObject({ health: 'healthy', schedule: { state: 'unknown' } });
    expect(countPipelinesNeedingAttention([withoutObserver.pipelines[0]])).toBe(0);
  });

  it('reports a newer observed Workflow failure when it produced no retained receipt', async () => {
    const fixture = fixtureArchive();
    await addOccurrence(fixture, cihr, december1, 'complete');
    const { pipelines } = await readAdminOverview({ archive: fixture.archive, now,
      async observeOccurrence({ collection }) {
        return { schedule: { state: 'found', expectedAt: december3, run: { ...observed(collection, december3), state: 'failed' } } };
      },
    });
    expect(pipelines[0]).toMatchObject({
      health: 'failed', latestAttempt: { status: 'failed', trigger: 'scheduled', occurredAt: '2026-12-03T14:30:00.000Z' },
      lastVerifiedArchive: { instanceId: instance(cihr, december1) },
      schedule: { state: 'verified' },
    });
  });

  it('requires matching receipt identities and bounds reads to the selected collection', async () => {
    const fixture = fixtureArchive();
    const { pointer } = await addOccurrence(fixture, cihr, december3, 'complete');
    fixture.put(pointer.receiptKey, { ...pointer, schemaVersion: 1, report: { key: 'unrelated-private-object', sha256: archiveDigest, bytes: 234 } });
    fixture.put(`${root(healthCanada)}/latest-attempt.json`, pointer);
    const { pipelines } = await readAdminOverview({ archive: fixture.archive, now });
    expect(pipelines[0]).toMatchObject({ latestAttempt: { recordCount: null, observedAt: null },
      lastVerifiedArchive: null });
    expect(pipelines[1]).toMatchObject({ health: 'unknown', latestAttempt: null });
    expect(fixture.reads).not.toContain('unrelated-private-object');

    fixture.put(pointer.receiptKey, { ...pointer, collection: healthCanada, schemaVersion: 1 });
    const mismatch = await readAdminOverview({ archive: fixture.archive, now });
    expect(mismatch.pipelines[0]).toMatchObject({ health: 'unknown', latestAttempt: { status: 'unknown' }, lastVerifiedArchive: null });
  });

  it('rejects modified archived report metadata without substituting an occurrence timestamp as source freshness', async () => {
    const fixture = fixtureArchive();
    const { report, body } = await addOccurrence(fixture, cihr, december3, 'complete');
    fixture.put(report.key, { ...body, records: 99 });
    const { pipelines } = await readAdminOverview({ archive: fixture.archive, now });
    expect(pipelines[0]).toMatchObject({
      health: 'healthy', latestAttempt: { status: 'complete', occurredAt: '2026-12-03T14:30:00.000Z',
        observedAt: null, finishedAt: null, recordCount: null },
      lastVerifiedArchive: null,
      schedule: { state: 'unknown', expectedAt: null },
    });
  });

  it('uses a newer complete pointer during publication and skips an observation from the future', async () => {
    const fixture = fixtureArchive();
    const { pointer: older } = await addOccurrence(fixture, cihr, december1, 'complete');
    await addOccurrence(fixture, cihr, december3, 'complete');
    fixture.put(`${root(cihr)}/latest-attempt.json`, older);
    const tomorrow = december3 + 86_400_000;
    const { pipelines } = await readAdminOverview({ archive: fixture.archive, now,
      async observeOccurrence({ collection }) {
        return { attempt: observed(collection, tomorrow), schedule: { state: 'missing', expectedAt: tomorrow,
          instanceId: instance(collection, tomorrow) } };
      },
    });
    expect(pipelines[0]).toMatchObject({ health: 'healthy',
      latestAttempt: { instanceId: instance(cihr, december3), finishedAt: null, trigger: 'unknown' },
      lastVerifiedArchive: { instanceId: instance(cihr, december3) },
      schedule: { state: 'unknown', expectedAt: null },
    });
  });

  it('never fills unavailable archive reads with preview data', async () => {
    const archive: AdminArchiveReader = { async get() { throw new Error('Archive unavailable.'); } };
    const { mode, pipelines } = await readAdminOverview({ archive, now });
    expect(mode).toBe('live');
    expect(pipelines.map(({ id, health, latestAttempt, lastVerifiedArchive }) => ({ id, health, latestAttempt, lastVerifiedArchive })))
      .toEqual(monitoredStagingPublications.map(({ id }) => ({ id, health: 'unknown', latestAttempt: null, lastVerifiedArchive: null })));
    expect(pipelines[0].publicationScopes?.[0]).toMatchObject({ readError: true });
    expect(adminPreviewOverview.pipelines.map(row => row.id)).toEqual(['FIN-07', 'REG-05', 'REG-16', 'LAW-01']);
  });
});
