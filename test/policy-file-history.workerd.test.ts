import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPolicyFileEventStore, type PolicyFileEventInput, type PolicyFileEventMatchInput,
  type PolicyFileEventMatchReasonCode, type PolicyFileSourceLane } from '../src/web/policy-file-events.server';
import { listPolicyFileHistoryPage, markPolicyFileHistoryPageRead } from '../services/home/app/policy-file-history.server';

const workspaceId = 'policy-file-history-route';
const ownerId = 'policy-file-history-owner';
const teammateId = 'policy-file-history-teammate';
const fileId = 'policy-file-history-file';
const ruleRevisionOne = '00000000-0000-4000-8000-000000000001';
const ruleRevisionTwo = '00000000-0000-4000-8000-000000000002';

function migrationStatements(sql: string): string[] {
  return sql.split(/;\s*(?=(?:CREATE|INSERT|UPDATE|DELETE|ALTER|DROP|PRAGMA)\b)/iu)
    .map(statement => statement.trim())
    .filter(Boolean);
}

function event(nativeId: string): PolicyFileEventInput {
  return {
    source: 'gazette', nativeId, language: 'en', revisionFingerprint: `fingerprint-${nativeId}`,
    eventKind: 'added', jurisdiction: 'federal', session: '45-1',
    sourceUrl: `https://example.test/${nativeId}`,
    published: { value: '2026-12-16', precision: 'day', timezone: null },
    effective: null, event: null, firstObservedAt: '2026-12-16T18:00:00.000Z',
    predecessorFingerprint: null, payload: { label: `Source item ${nativeId}` }, before: null, after: null,
    provenance: { adapter: 'disposable-route-test' },
  };
}

function matchFor(sourceEvent: PolicyFileEventInput, ruleRevisionId: string,
  reasonCodes: PolicyFileEventMatchReasonCode[]): PolicyFileEventMatchInput {
  return {
    workspaceId, fileId, source: sourceEvent.source, nativeId: sourceEvent.nativeId,
    language: sourceEvent.language, revisionFingerprint: sourceEvent.revisionFingerprint,
    eventKind: sourceEvent.eventKind, ruleRevisionId, reasonCodes,
  };
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('policy-file history read contract in disposable D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let store: ReturnType<typeof createPolicyFileEventStore>;
  let nextNow = Date.parse('2026-12-16T18:00:00.000Z');

  beforeAll(async () => {
    const name = 'policy-file-history-route-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    for (const migration of (await readdir('services/home/auth-migrations')).filter(path => path.endsWith('.sql')).sort()) {
      const sql = await readFile(`services/home/auth-migrations/${migration}`, 'utf8');
      await database.batch(migrationStatements(sql).map(statement => database.prepare(statement)));
    }
    await database.batch([
      database.prepare('INSERT INTO workspace(id,name) VALUES (?1,?2)').bind(workspaceId, 'History route fixture'),
      database.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        (?1,'History owner','history-owner@example.test',1),(?2,'History teammate','history-teammate@example.test',1)`)
        .bind(ownerId, teammateId),
      database.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('history-owner',?1,?2,'owner'),('history-teammate',?1,?3,'member')`)
        .bind(workspaceId, ownerId, teammateId),
      database.prepare('INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES (?1,?2,?3,?4)')
        .bind(workspaceId, fileId, 'History route file', ownerId),
    ]);
    store = createPolicyFileEventStore(database);
  }, 120_000);

  afterAll(async () => { await worker?.dispose(); });

  async function commit(sourceLane: PolicyFileSourceLane, nativeIds: string[], matches: PolicyFileEventMatchInput[] = []) {
    const state = await store.readSourceLane(sourceLane);
    const now = nextNow++;
    const nextCursor = `route-cursor-${now}`;
    const lease = await store.reserveSourcePage({ ...sourceLane, expectedCursor: state?.cursor ?? null,
      expectedLaneVersion: state?.laneVersion ?? 0, ruleVersion: state?.ruleVersion ?? 1, now, leaseMilliseconds: 60_000 });
    if (!lease) throw new Error('test expected an event-source lease');
    const startedAt = new Date(now).toISOString();
    const endedAt = new Date(now + 1).toISOString();
    return store.commitSourcePage({ lease, nextCursor, events: nativeIds.map(event), matches,
      observation: { runId: `route-run-${now}`, pageId: `route-page-${now}`, cursorStart: state?.cursor ?? null,
        cursorEnd: nextCursor, startedAt, endedAt, outcome: 'partial', coverageThrough: null,
        knownGaps: [{ kind: 'other', detail: 'Synthetic route fixture has no independent source head.' }],
        officialHeadEvidence: null, runComplete: false }, now: now + 1 });
  }

  function readyPage(result: Awaited<ReturnType<typeof listPolicyFileHistoryPage>>) {
    if (result.state !== 'ready') throw new Error(`expected a history page, received ${result.state}`);
    return result.page;
  }

  function actor(userId: string) { return { userId, workspaceId, fileId }; }

  async function load(userId: string, cursor?: Awaited<ReturnType<ReturnType<typeof createPolicyFileEventStore>['listPage']>>['nextCursor']) {
    const params = new URLSearchParams();
    if (cursor) params.set('historyCursor', JSON.stringify(cursor));
    return listPolicyFileHistoryPage(database, actor(userId), params);
  }

  async function postHistoryRead(userId: string, input: {
    snapshot: unknown; pageAfterPosition: number; positions: number[]; eventIds: string[];
  }, cursor?: Awaited<ReturnType<ReturnType<typeof createPolicyFileEventStore>['listPage']>>['nextCursor']) {
    const form = new FormData();
    form.set('snapshot', JSON.stringify(input.snapshot));
    form.set('pageAfterPosition', String(input.pageAfterPosition));
    input.positions.forEach(position => form.append('position', String(position)));
    input.eventIds.forEach(eventId => form.append('eventId', eventId));
    const url = new URL(`https://civicsignal.test/workspaces/${workspaceId}/files/${fileId}`);
    if (cursor) url.searchParams.set('historyCursor', JSON.stringify(cursor));
    return markPolicyFileHistoryPageRead(database, actor(userId), url, form);
  }

  it('keeps continuation at the captured high-water and marks only the rendered user page', async () => {
    const sourceLane: PolicyFileSourceLane = { workspaceId, fileId, source: 'gazette', language: 'en', partition: 'regular' };
    const oldestNativeId = 'aaaaaaaaaa';
    const oldestEvent = event(oldestNativeId);
    await commit(sourceLane, [oldestNativeId, ...Array.from({ length: 50 }, (_, index) => `history-${index + 1}`)],
      [matchFor(oldestEvent, ruleRevisionOne, ['watch-term-before'])]);

    const firstPage = readyPage(await load(ownerId));
    expect(firstPage.snapshot).toMatchObject({ workspaceId, fileId, highWater: 51, filters: {} });
    expect(firstPage.snapshot.matchHighWater).toBeGreaterThan(0);
    const capturedMatchHighWater = firstPage.snapshot.matchHighWater;
    expect(firstPage.events).toHaveLength(50);
    expect(firstPage.events[0]?.position).toBe(51);
    expect(firstPage.events.at(-1)?.position).toBe(2);
    expect(firstPage.nextCursor).toMatchObject({ highWater: 51, matchHighWater: capturedMatchHighWater, afterPosition: 2 });
    expect(firstPage.matchObservations).toEqual([]);
    expect(firstPage.events.every(row => row.readAt === null)).toBe(true);

    const positions = firstPage.events.map(row => row.position);
    const eventIds = firstPage.events.map(row => row.eventId);
    const firstPageAfterPosition = firstPage.snapshot.highWater + 1;

    // Appending during review stays out of the open snapshot, and a forged page set is rejected.
    await commit(sourceLane, ['arrived-after-high-water', oldestNativeId],
      [matchFor(oldestEvent, ruleRevisionTwo, ['watch-term-after'])]);
    const latest = await store.listPage({ ...actor(ownerId), limit: 100 });
    const appended = latest.events.find(row => row.position === 52)!;
    const continuation = readyPage(await load(ownerId, firstPage.nextCursor ?? undefined));
    expect(continuation.snapshot.highWater).toBe(51);
    expect(continuation.snapshot.matchHighWater).toBe(capturedMatchHighWater);
    expect(continuation.events.map(row => row.position)).toEqual([1]);
    expect(continuation.events.map(row => row.position)).not.toContain(appended.position);
    expect(continuation.matchObservations.map(row => [row.ruleRevisionId, row.reasonCodes]))
      .toEqual([[ruleRevisionOne, ['watch-term-before']]]);
    await expect(postHistoryRead(ownerId, {
      snapshot: { ...continuation.snapshot, matchHighWater: continuation.snapshot.matchHighWater + 1 },
      pageAfterPosition: firstPage.nextCursor!.afterPosition,
      positions: continuation.events.map(row => row.position),
      eventIds: continuation.events.map(row => row.eventId),
    }, firstPage.nextCursor ?? undefined)).resolves.toMatchObject({ state: 'invalid' });
    const oldestPosition = latest.events.find(row => row.nativeId === oldestNativeId)!.position;
    expect(latest.snapshot.highWater).toBe(52);
    expect(latest.snapshot.matchHighWater).toBeGreaterThan(capturedMatchHighWater);
    expect(latest.matchObservations.filter(row => row.eventPosition === oldestPosition)
      .map(row => [row.ruleRevisionId, row.reasonCodes]))
      .toEqual([[ruleRevisionTwo, ['watch-term-after']], [ruleRevisionOne, ['watch-term-before']]]);

    await expect(postHistoryRead(ownerId, { snapshot: firstPage.snapshot, pageAfterPosition: firstPageAfterPosition,
      positions: [appended.position, ...positions.slice(1)], eventIds: [appended.eventId, ...eventIds.slice(1)] }))
      .resolves.toMatchObject({ state: 'invalid' });
    await expect(postHistoryRead(ownerId, { snapshot: { ...firstPage.snapshot, fileId: 'another-file' },
      pageAfterPosition: firstPageAfterPosition, positions, eventIds }))
      .resolves.toMatchObject({ state: 'invalid' });
    await expect(postHistoryRead(ownerId, { snapshot: { ...firstPage.snapshot, filters: { source: 'gazette' } },
      pageAfterPosition: firstPageAfterPosition, positions, eventIds }))
      .resolves.toMatchObject({ state: 'invalid' });
    await expect(postHistoryRead(ownerId, { snapshot: { ...firstPage.snapshot, matchHighWater: -1 },
      pageAfterPosition: firstPageAfterPosition, positions, eventIds }))
      .resolves.toMatchObject({ state: 'invalid' });

    await expect(postHistoryRead(ownerId, { snapshot: firstPage.snapshot, pageAfterPosition: firstPageAfterPosition,
      positions, eventIds })).resolves.toMatchObject({ state: 'success', insertedCount: 50, positionCount: 50 });

    const refreshedOwner = readyPage(await load(ownerId));
    expect(refreshedOwner.snapshot.highWater).toBe(52);
    expect(refreshedOwner.snapshot.matchHighWater).toBeGreaterThan(capturedMatchHighWater);
    expect(refreshedOwner.events.find(row => row.position === 52)?.readAt).toBeNull();
    expect(refreshedOwner.events.filter(row => row.position < 52).every(row => row.readAt !== null)).toBe(true);

    const teammate = readyPage(await load(teammateId));
    expect(teammate.events.every(row => row.readAt === null)).toBe(true);
  }, 120_000);
});
