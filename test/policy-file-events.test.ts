import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ConflictingPolicyFileSourcePageError,
  PolicyFileEventsError,
  StalePolicyFileSourcePageError,
  createPolicyFileEventStore,
  type CommitPolicyFileSourcePageInput,
  type PolicyFileEventInput,
  type PolicyFileEventLanguage,
  type PolicyFileEventMatchInput,
  type PolicyFileEventMatchReasonCode,
  type PolicyFileSourceLane,
  type PolicyFileSourcePageLease,
  type PolicyFileSourcePageObservation,
} from '../src/web/policy-file-events.server';

const workspaceId = 'event-history-workspace';
const ownerId = 'event-history-owner';
const teammateId = 'event-history-teammate';
const ruleRevisionOne = '00000000-0000-4000-8000-000000000001';
const ruleRevisionTwo = '00000000-0000-4000-8000-000000000002';

function migrationStatements(sql: string): string[] {
  // Keep trigger bodies intact when splitting the repository's SQL migrations.
  return sql.split(/;\s*(?=(?:CREATE|INSERT|UPDATE|DELETE|ALTER|DROP|PRAGMA)\b)/iu)
    .map(statement => statement.trim())
    .filter(Boolean);
}

function event(source: string, language: PolicyFileEventLanguage, nativeId: string, options: Partial<PolicyFileEventInput> = {}): PolicyFileEventInput {
  return {
    source,
    nativeId,
    language,
    // Test input only: the repository accepts an adapter-supplied fingerprint
    // and does not derive one from a label or native identifier.
    revisionFingerprint: options.revisionFingerprint ?? 'synthetic-explicit-fingerprint',
    eventKind: options.eventKind ?? 'published',
    jurisdiction: options.jurisdiction ?? 'federal',
    session: options.session ?? '45-1',
    sourceUrl: options.sourceUrl ?? `https://official.example.test/${encodeURIComponent(nativeId)}`,
    published: options.published ?? { value: '2026-12-16', precision: 'day', timezone: null },
    effective: options.effective ?? null,
    event: options.event ?? null,
    firstObservedAt: options.firstObservedAt ?? '2026-12-16T10:00:00.000Z',
    predecessorFingerprint: options.predecessorFingerprint ?? null,
    // Metadata-only synthetic records: never model raw source text here.
    payload: options.payload ?? { officialId: nativeId, recordType: 'official-publication' },
    before: options.before ?? null,
    after: options.after ?? null,
    provenance: options.provenance ?? { adapter: 'disposable-test', recordUrl: `https://official.example.test/${nativeId}` },
  };
}

function lane(fileId: string, source = 'gazette', language: PolicyFileEventLanguage = 'en', partition = 'regular'): PolicyFileSourceLane {
  return { workspaceId, fileId, source, language, partition };
}

function matchFor(
  sourceLane: PolicyFileSourceLane,
  sourceEvent: PolicyFileEventInput,
  ruleRevisionId: string,
  reasonCodes: PolicyFileEventMatchReasonCode[],
): PolicyFileEventMatchInput {
  return {
    workspaceId: sourceLane.workspaceId,
    fileId: sourceLane.fileId,
    source: sourceEvent.source,
    nativeId: sourceEvent.nativeId,
    language: sourceEvent.language,
    revisionFingerprint: sourceEvent.revisionFingerprint,
    eventKind: sourceEvent.eventKind,
    ruleRevisionId,
    reasonCodes,
  };
}

function observation(
  runId: string,
  pageId: string,
  cursorStart: string | null,
  cursorEnd: string | null,
  overrides: Partial<PolicyFileSourcePageObservation> = {},
): PolicyFileSourcePageObservation {
  return {
    runId,
    pageId,
    cursorStart,
    cursorEnd,
    startedAt: '2026-12-16T10:00:00.000Z',
    endedAt: '2026-12-16T10:00:01.000Z',
    outcome: 'success',
    coverageThrough: cursorEnd,
    knownGaps: [],
    officialHeadEvidence: { observedHead: cursorEnd, source: 'official-index' },
    runComplete: true,
    ...overrides,
  };
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('private policy-file event history in disposable D1', () => {
  let worker: Miniflare;
  let db: D1Database;
  let store: ReturnType<typeof createPolicyFileEventStore>;
  let seedNumber = 0;

  async function seedFile(prefix = 'file') {
    const fileId = `${prefix}-${++seedNumber}`;
    await db.prepare('INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES (?1,?2,?3,?4)')
      .bind(workspaceId, fileId, fileId, ownerId).run();
    return fileId;
  }

  async function setMemberWritePermission(allowed: 0 | 1) {
    await db.prepare(`INSERT INTO workspace_feature_permission(id,workspace_id,role_id,feature_id,allowed)
      VALUES ('event-history-member-write-override',?1,'member','workspace.policy.write',?2)
      ON CONFLICT(workspace_id,role_id,feature_id) DO UPDATE SET allowed=excluded.allowed`)
      .bind(workspaceId, allowed).run();
  }

  async function reserve(
    sourceLane: PolicyFileSourceLane,
    expectedCursor: string | null = null,
    expectedLaneVersion = 0,
    now = 1_000,
    leaseMilliseconds = 60_000,
  ) {
    const lease = await store.reserveSourcePage({ ...sourceLane, expectedCursor, expectedLaneVersion,
      ruleVersion: 1, now, leaseMilliseconds });
    if (!lease) throw new Error('test expected to reserve a source page');
    return lease;
  }

  function pageInput(
    lease: PolicyFileSourcePageLease,
    events: PolicyFileEventInput[],
    options: { nextCursor: string | null; runId: string; pageId: string; now?: number;
      observation?: Partial<PolicyFileSourcePageObservation>; matches?: PolicyFileEventMatchInput[] },
  ): CommitPolicyFileSourcePageInput {
    return {
      lease,
      nextCursor: options.nextCursor,
      events,
      matches: options.matches ?? [],
      observation: observation(options.runId, options.pageId, lease.expectedCursor, options.nextCursor, options.observation),
      now: options.now ?? 1_001,
    };
  }

  function revokeReadPermissionAt(
    database: D1Database,
    permissionId: string,
    boundary: 'after-high-water' | 'before-receipt-batch',
  ): D1Database {
    const receiptStatements = new WeakSet<object>();
    let revoked = false;
    const revoke = async () => {
      if (revoked) return;
      const result = await database.prepare('UPDATE workspace_feature_permission SET allowed=0 WHERE id=?1')
        .bind(permissionId).run();
      if (result.meta.changes !== 1) throw new Error('test failed to revoke workspace.read permission');
      revoked = true;
    };
    const wrapHighWaterStatement = (statement: ReturnType<D1Database['prepare']>) => new Proxy(statement, {
      get(statementTarget, statementProperty) {
        if (statementProperty === 'bind') {
          const bind = Reflect.get(statementTarget, 'bind', statementTarget) as (...args: unknown[]) => ReturnType<D1Database['prepare']>;
          return (...args: unknown[]) => wrapHighWaterStatement(bind.apply(statementTarget, args));
        }
        if (statementProperty === 'first') {
          const first = Reflect.get(statementTarget, 'first', statementTarget) as (...args: unknown[]) => Promise<unknown>;
          return async (...args: unknown[]) => {
            const result = await first.apply(statementTarget, args);
            await revoke();
            return result;
          };
        }
        const value = Reflect.get(statementTarget, statementProperty, statementTarget);
        return typeof value === 'function' ? value.bind(statementTarget) : value;
      },
    }) as ReturnType<D1Database['prepare']>;
    const wrapReceiptStatement = (statement: ReturnType<D1Database['prepare']>) => new Proxy(statement, {
      get(statementTarget, statementProperty) {
        if (statementProperty === 'bind') {
          const bind = Reflect.get(statementTarget, 'bind', statementTarget) as (...args: unknown[]) => ReturnType<D1Database['prepare']>;
          return (...args: unknown[]) => {
            const bound = bind.apply(statementTarget, args);
            receiptStatements.add(bound as object);
            return bound;
          };
        }
        const value = Reflect.get(statementTarget, statementProperty, statementTarget);
        return typeof value === 'function' ? value.bind(statementTarget) : value;
      },
    }) as ReturnType<D1Database['prepare']>;

    return new Proxy(database, {
      get(target, property) {
        if (property === 'prepare') {
          return (query: string) => {
            const statement = target.prepare(query);
            if (boundary === 'after-high-water' && query.includes('MAX(event.position)')) {
              return wrapHighWaterStatement(statement);
            }
            if (boundary === 'before-receipt-batch' && query.includes('INSERT INTO policy_file_event_read_receipt')) {
              return wrapReceiptStatement(statement);
            }
            return statement;
          };
        }
        if (property === 'batch') {
          return async (statements: unknown[]) => {
            if (boundary === 'before-receipt-batch' && statements.some(statement => receiptStatements.has(statement as object))) {
              await revoke();
            }
            const batch = Reflect.get(target, property, target) as (...args: unknown[]) => Promise<unknown>;
            return batch.apply(target, [statements]);
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as D1Database;
  }

  beforeAll(async () => {
    const name = 'policy-file-events-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    const directory = 'services/home/auth-migrations';
    for (const file of (await readdir(directory)).filter(path => path.endsWith('.sql')).sort()) {
      const sql = await readFile(`${directory}/${file}`, 'utf8');
      await db.batch(migrationStatements(sql).map(statement => db.prepare(statement)));
    }
    await db.batch([
      db.prepare('INSERT INTO workspace(id,name) VALUES (?1,?2)').bind(workspaceId, 'Event History'),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        (?1,'Owner','events-owner@example.test',1),(?2,'Teammate','events-teammate@example.test',1)`)
        .bind(ownerId, teammateId),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('event-owner',?1,?2,'owner'),('event-teammate',?1,?3,'member')`)
        .bind(workspaceId, ownerId, teammateId),
    ]);
    store = createPolicyFileEventStore(db);
  });

  afterAll(async () => { await worker?.dispose(); });

  it('replays a committed page with its original positions and advances the lane once', async () => {
    const fileId = await seedFile('replay');
    const sourceLane = lane(fileId);
    const lease = await reserve(sourceLane);
    const sourceEvent = event('gazette', 'en', 'replay-native');
    const input = pageInput(lease, [sourceEvent], {
      nextCursor: 'cursor-1', runId: 'replay-run', pageId: 'page-1',
      matches: [matchFor(sourceLane, sourceEvent, ruleRevisionOne, ['watch-term-before'])],
    });

    const first = await store.commitSourcePage(input);
    const replay = await store.commitSourcePage(input);
    const replayAgain = await store.commitSourcePage(input);

    expect(first).toMatchObject({ replayed: false, laneVersion: 1, cursor: 'cursor-1' });
    expect(replay).toMatchObject({ replayed: true, laneVersion: 1, cursor: 'cursor-1', positions: first.positions });
    expect(replayAgain).toMatchObject({ replayed: true, laneVersion: 1, cursor: 'cursor-1', positions: first.positions });
    expect(first.positions).toHaveLength(1);
    const checkpoint = await db.prepare(`SELECT cursor,lane_version,last_commit_token FROM policy_file_event_lane
      WHERE workspace_id=?1 AND file_id=?2 AND source='gazette' AND language='en' AND partition_key='regular'`)
      .bind(workspaceId, fileId).first<{ cursor: string; lane_version: number; last_commit_token: string }>();
    const counts = await db.prepare(`SELECT
      (SELECT COUNT(*) FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2) AS events,
      (SELECT COUNT(*) FROM policy_file_event_source_observation WHERE workspace_id=?1 AND file_id=?2) AS observations,
      (SELECT COUNT(*) FROM policy_file_event_match WHERE workspace_id=?1 AND file_id=?2) AS matches`)
      .bind(workspaceId, fileId).first<{ events: number; observations: number; matches: number }>();
    expect(checkpoint).toEqual({ cursor: 'cursor-1', lane_version: 1, last_commit_token: null });
    expect(counts).toEqual({ events: 1, observations: 1, matches: 1 });
  });

  it('stores before-only positive matches separately from the corrected event identity and payload', async () => {
    const fileId = await seedFile('match-separate');
    const sourceLane = lane(fileId);
    const sourceEvent = event('gazette', 'en', 'corrected-instrument', {
      eventKind: 'corrected',
      revisionFingerprint: 'source-metadata-fingerprint-v1',
      payload: { officialId: 'corrected-instrument', state: 'corrected' },
      before: { metadata: 'previous' },
      after: { metadata: 'corrected' },
    });
    const lease = await reserve(sourceLane);
    const result = await store.commitSourcePage(pageInput(lease, [sourceEvent], {
      nextCursor: 'match-through-1', runId: 'match-run', pageId: 'match-page',
      matches: [matchFor(sourceLane, sourceEvent, ruleRevisionOne, ['watch-term-before'])],
    }));

    const association = await db.prepare(`SELECT match_position,event_position,observation_id,rule_revision_id,reason_codes_json
      FROM policy_file_event_match WHERE workspace_id=?1 AND file_id=?2`)
      .bind(workspaceId, fileId).first<{ match_position: number; event_position: number; observation_id: string;
        rule_revision_id: string; reason_codes_json: string }>();
    const storedEvent = await db.prepare(`SELECT event_kind,revision_fingerprint,payload_json,before_json,after_json
      FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2`)
      .bind(workspaceId, fileId).first<{ event_kind: string; revision_fingerprint: string; payload_json: string;
        before_json: string; after_json: string }>();

    expect(association).toMatchObject({ event_position: result.positions[0]?.position,
      rule_revision_id: ruleRevisionOne, reason_codes_json: '["watch-term-before"]' });
    expect(association?.match_position).toBeGreaterThan(0);
    expect(association?.observation_id).toBeTruthy();
    expect(storedEvent).toEqual({ event_kind: 'corrected', revision_fingerprint: 'source-metadata-fingerprint-v1',
      payload_json: '{"officialId":"corrected-instrument","state":"corrected"}',
      before_json: '{"metadata":"previous"}', after_json: '{"metadata":"corrected"}' });
    expect(JSON.stringify(storedEvent)).not.toContain('watch-term-before');
  });

  it('reads missing and advanced durable lane state without mutating it', async () => {
    const fileId = await seedFile('read-lane');
    const sourceLane = lane(fileId, 'gazette', 'fr', 'part-ii');
    await expect(store.readSourceLane(sourceLane)).resolves.toBeNull();
    const lease = await store.reserveSourcePage({ ...sourceLane, expectedCursor: null, expectedLaneVersion: 0,
      ruleVersion: 3, now: 1_000 });
    if (!lease) throw new Error('test expected to reserve a source page');
    const sourceEvent = event('gazette', 'fr', 'lane-state-event');
    await store.commitSourcePage(pageInput(lease, [sourceEvent], {
      nextCursor: 'gazette-fr-through-1', runId: 'lane-state-run', pageId: 'lane-state-page',
    }));

    await expect(store.readSourceLane(sourceLane)).resolves.toEqual({
      cursor: 'gazette-fr-through-1', laneVersion: 1, ruleVersion: 3,
    });
  });

  it('reobserves the same logical event at its original position and appends rule-version matches', async () => {
    const fileId = await seedFile('match-reobserve');
    const sourceLane = lane(fileId);
    const sourceEvent = event('gazette', 'en', 'same-logical-match-event', {
      eventKind: 'corrected', revisionFingerprint: 'stable-source-metadata-v1',
    });
    const firstLease = await reserve(sourceLane);
    const first = await store.commitSourcePage(pageInput(firstLease, [sourceEvent], {
      nextCursor: 'reobserve-1', runId: 'reobserve-run-1', pageId: 'reobserve-page-1',
      matches: [matchFor(sourceLane, sourceEvent, ruleRevisionOne, ['watch-term-before'])],
    }));
    const secondLease = await reserve(sourceLane, 'reobserve-1', 1, 2_000);
    const second = await store.commitSourcePage(pageInput(secondLease, [sourceEvent], {
      nextCursor: 'reobserve-2', runId: 'reobserve-run-2', pageId: 'reobserve-page-2', now: 2_001,
      matches: [
        matchFor(sourceLane, sourceEvent, ruleRevisionOne, ['watch-term-after']),
        matchFor(sourceLane, sourceEvent, ruleRevisionTwo, ['watch-term-before', 'watch-term-after']),
      ],
    }));

    expect(first.positions[0]?.position).toBe(1);
    expect(second.positions[0]?.position).toBe(1);
    const rows = await db.prepare(`SELECT match_position,event_position,observation_id,rule_revision_id,reason_codes_json
      FROM policy_file_event_match WHERE workspace_id=?1 AND file_id=?2 ORDER BY match_position`)
      .bind(workspaceId, fileId).all<{ match_position: number; event_position: number; observation_id: string;
        rule_revision_id: string; reason_codes_json: string }>();
    const eventCount = await db.prepare('SELECT COUNT(*) AS count FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2')
      .bind(workspaceId, fileId).first<{ count: number }>();
    expect(eventCount?.count).toBe(1);
    const matchPositions = rows.results?.map(row => row.match_position) ?? [];
    expect(matchPositions.every((position, index) => {
      const previous = matchPositions[index - 1];
      return previous === undefined || position > previous;
    })).toBe(true);
    expect(rows.results?.map(({ event_position, rule_revision_id, reason_codes_json }) =>
      [event_position, rule_revision_id, reason_codes_json])).toEqual([
      [1, ruleRevisionOne, '["watch-term-before"]'],
      [1, ruleRevisionOne, '["watch-term-after"]'],
      [1, ruleRevisionTwo, '["watch-term-before","watch-term-after"]'],
    ]);
    expect(new Set(rows.results?.map(row => row.observation_id)).size).toBe(2);
  });

  it('holds a separate match high-water when a later observation associates an older event', async () => {
    const fileId = await seedFile('match-snapshot');
    const sourceLane = lane(fileId);
    const olderEvent = event('gazette', 'en', 'a-old-event', { revisionFingerprint: 'stable-old-event' });
    const newerEvent = event('gazette', 'en', 'z-new-event', { revisionFingerprint: 'stable-new-event' });
    const firstLease = await reserve(sourceLane);
    await store.commitSourcePage(pageInput(firstLease, [olderEvent, newerEvent], {
      nextCursor: 'match-snapshot-1', runId: 'match-snapshot-run-1', pageId: 'match-snapshot-page-1',
      matches: [matchFor(sourceLane, olderEvent, ruleRevisionOne, ['watch-term-before'])],
    }));

    const firstPage = await store.listPage({ workspaceId, fileId, userId: ownerId, limit: 1 });
    expect(firstPage.snapshot.highWater).toBe(2);
    expect(firstPage.snapshot.matchHighWater).toBeGreaterThan(0);
    const capturedMatchHighWater = firstPage.snapshot.matchHighWater;
    expect(firstPage.events[0]?.nativeId).toBe('z-new-event');
    expect(firstPage.nextCursor).toMatchObject({ highWater: 2, matchHighWater: capturedMatchHighWater, afterPosition: 2 });

    const secondLease = await reserve(sourceLane, 'match-snapshot-1', 1, 2_000);
    await store.commitSourcePage(pageInput(secondLease, [olderEvent], {
      nextCursor: 'match-snapshot-2', runId: 'match-snapshot-run-2', pageId: 'match-snapshot-page-2', now: 2_001,
      observation: { endedAt: '2026-12-16T12:34:56-05:00' },
      matches: [
        matchFor(sourceLane, olderEvent, ruleRevisionOne, ['watch-term-after']),
        matchFor(sourceLane, olderEvent, ruleRevisionTwo, ['watch-term-before']),
      ],
    }));

    const continuation = await store.listPage({ workspaceId, fileId, userId: ownerId, limit: 1, cursor: firstPage.nextCursor! });
    expect(continuation.snapshot).toMatchObject({ highWater: 2, matchHighWater: capturedMatchHighWater });
    expect(continuation.events.map(row => row.position)).toEqual([1]);
    expect(continuation.matchObservations).toHaveLength(1);
    expect(continuation.matchObservations[0]).toMatchObject({
      eventPosition: 1,
      observationId: expect.any(String),
      ruleRevisionId: ruleRevisionOne,
      reasonCodes: ['watch-term-before'],
      observationEndedAt: '2026-12-16T10:00:01.000Z',
    });

    const refreshed = await store.listPage({ workspaceId, fileId, userId: ownerId, limit: 10 });
    expect(refreshed.snapshot.highWater).toBe(2);
    expect(refreshed.snapshot.matchHighWater).toBeGreaterThan(capturedMatchHighWater);
    expect(refreshed.matchObservations.map(match => [match.ruleRevisionId, match.reasonCodes, match.observationEndedAt]))
      .toEqual([
        [ruleRevisionTwo, ['watch-term-before'], '2026-12-16T12:34:56-05:00'],
        [ruleRevisionOne, ['watch-term-after'], '2026-12-16T12:34:56-05:00'],
      ]);
    expect(refreshed.matchObservations.every(match => match.matchPosition <= refreshed.snapshot.matchHighWater)).toBe(true);
  });

  it('bounds match observations to the latest 20 rule revisions per event and reports truncation', async () => {
    const fileId = await seedFile('bounded-matches');
    const sourceLane = lane(fileId);
    const sourceEvent = event('gazette', 'en', 'many-rule-revisions');
    const matches = Array.from({ length: 21 }, (_, index) => matchFor(sourceLane, sourceEvent,
      `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      index % 2 === 0 ? ['watch-term-before'] : ['watch-term-after']));
    const lease = await reserve(sourceLane);
    await store.commitSourcePage(pageInput(lease, [sourceEvent], {
      nextCursor: 'bounded-match-cursor', runId: 'bounded-match-run', pageId: 'bounded-match-page', matches,
    }));

    const page = await store.listPage({ workspaceId, fileId, userId: ownerId, limit: 10 });
    expect(page.matchObservations).toHaveLength(20);
    expect(page.matchObservationsTruncatedPositions).toEqual([1]);
    expect(new Set(page.matchObservations.map(match => match.ruleRevisionId)).size).toBe(20);
    expect(page.matchObservations.every(match => match.eventPosition === 1 && match.matchPosition <= page.snapshot.matchHighWater)).toBe(true);
  });

  it('allocates unique monotonic file positions for concurrent commits from different lanes', async () => {
    const fileId = await seedFile('concurrent-lanes');
    const gazetteLane = lane(fileId, 'gazette', 'en', 'regular');
    const committeeLane = lane(fileId, 'committee', 'en', 'house');
    const [gazetteLease, committeeLease] = await Promise.all([
      reserve(gazetteLane, null, 0, 5_000),
      reserve(committeeLane, null, 0, 5_000),
    ]);
    const gazettePage = pageInput(gazetteLease, [
      event('gazette', 'en', 'gazette-concurrent-1'), event('gazette', 'en', 'gazette-concurrent-2'),
    ], { nextCursor: 'gazette-through-2', runId: 'concurrent-run', pageId: 'gazette-page', now: 5_001 });
    const committeePage = pageInput(committeeLease, [
      event('committee', 'en', 'committee-concurrent-1'), event('committee', 'en', 'committee-concurrent-2'),
    ], { nextCursor: 'committee-through-2', runId: 'concurrent-run', pageId: 'committee-page', now: 5_001 });

    const [gazetteResult, committeeResult] = await Promise.all([
      store.commitSourcePage(gazettePage),
      store.commitSourcePage(committeePage),
    ]);

    expect(gazetteResult.replayed).toBe(false);
    expect(committeeResult.replayed).toBe(false);
    expect([...gazetteResult.positions, ...committeeResult.positions]
      .map(row => row.position).sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
    const persistedEvents = await db.prepare(`SELECT source,position FROM policy_file_event
      WHERE workspace_id=?1 AND file_id=?2 ORDER BY position`)
      .bind(workspaceId, fileId).all<{ source: string; position: number }>();
    expect(persistedEvents.results).toHaveLength(4);
    expect(persistedEvents.results?.map(row => row.position)).toEqual([1, 2, 3, 4]);
    expect(new Set(persistedEvents.results?.map(row => row.position)).size).toBe(4);
    const checkpoints = await db.prepare(`SELECT source,partition_key,cursor,lane_version,lease_token
      FROM policy_file_event_lane WHERE workspace_id=?1 AND file_id=?2 ORDER BY source`)
      .bind(workspaceId, fileId).all<{ source: string; partition_key: string; cursor: string;
        lane_version: number; lease_token: string | null }>();
    expect(checkpoints.results).toEqual([
      { source: 'committee', partition_key: 'house', cursor: 'committee-through-2', lane_version: 1, lease_token: null },
      { source: 'gazette', partition_key: 'regular', cursor: 'gazette-through-2', lane_version: 1, lease_token: null },
    ]);
    const page = await store.listPage({ workspaceId, fileId, userId: ownerId });
    expect(page.snapshot.highWater).toBe(4);
  }, 15_000);

  it('round-trips Gazette source kinds added, corrected, and removed verbatim', async () => {
    const fileId = await seedFile('gazette-kinds');
    const sourceLane = lane(fileId, 'gazette', 'en', 'part-ii');
    const lease = await reserve(sourceLane, null, 0, 7_000);
    await store.commitSourcePage(pageInput(lease, [
      event('gazette', 'en', 'gazette-added', { eventKind: 'added' }),
      event('gazette', 'en', 'gazette-corrected', { eventKind: 'corrected' }),
      event('gazette', 'en', 'gazette-removed', { eventKind: 'removed' }),
    ], { nextCursor: 'gazette-kinds-through-3', runId: 'gazette-kinds-run', pageId: 'gazette-kinds-page', now: 7_001 }));

    const listed = await store.listPage({ workspaceId, fileId, userId: ownerId });
    expect(listed.events.map(({ nativeId, eventKind }) => [nativeId, eventKind]).sort())
      .toEqual([
        ['gazette-added', 'added'],
        ['gazette-corrected', 'corrected'],
        ['gazette-removed', 'removed'],
      ]);
    const persisted = await db.prepare(`SELECT native_id,event_kind FROM policy_file_event
      WHERE workspace_id=?1 AND file_id=?2 ORDER BY native_id`)
      .bind(workspaceId, fileId).all<{ native_id: string; event_kind: string }>();
    expect(persisted.results).toEqual([
      { native_id: 'gazette-added', event_kind: 'added' },
      { native_id: 'gazette-corrected', event_kind: 'corrected' },
      { native_id: 'gazette-removed', event_kind: 'removed' },
      ]);
  });

  it('requires workspace.policy.write for actor-bound reservations but permits trusted system reservations', async () => {
    const fileId = await seedFile('write-denied-reserve');
    const sourceLane = lane(fileId);
    await setMemberWritePermission(0);
    const member = await db.prepare(`SELECT role_id FROM workspace_member
      WHERE workspace_id=?1 AND user_id=?2`).bind(workspaceId, teammateId).first<{ role_id: string }>();
    expect(member).toEqual({ role_id: 'member' });

    const denied = await store.reserveSourcePage({ ...sourceLane, expectedCursor: null,
      expectedLaneVersion: 0, ruleVersion: 1, authorizedUserId: teammateId, now: 130_000 });
    expect(denied).toBeNull();
    const beforeSystemReservation = await db.prepare(`SELECT COUNT(*) AS count FROM policy_file_event_lane
      WHERE workspace_id=?1 AND file_id=?2`).bind(workspaceId, fileId).first<{ count: number }>();
    expect(beforeSystemReservation?.count).toBe(0);

    // The absent actor is the documented trusted internal/system path.
    const systemLease = await store.reserveSourcePage({ ...sourceLane, expectedCursor: null,
      expectedLaneVersion: 0, ruleVersion: 1, now: 130_001 });
    expect(systemLease).not.toBeNull();
    expect(systemLease?.authorizedUserId).toBeUndefined();
    await setMemberWritePermission(1);
  });

  it('rechecks workspace.policy.write at commit and writes nothing after revocation', async () => {
    const fileId = await seedFile('write-revoked-commit');
    const sourceLane = lane(fileId);
    await setMemberWritePermission(1);
    const lease = await store.reserveSourcePage({ ...sourceLane, expectedCursor: null,
      expectedLaneVersion: 0, ruleVersion: 1, authorizedUserId: teammateId, now: 140_000 });
    expect(lease).toMatchObject({ authorizedUserId: teammateId, expectedCursor: null, expectedLaneVersion: 0 });
    if (!lease) throw new Error('member with workspace.policy.write should reserve a lease');
    const sourceEvent = event('gazette', 'en', 'revoked-before-commit');
    const input = pageInput(lease, [sourceEvent], {
      nextCursor: 'must-not-advance', runId: 'revoked-write-run', pageId: 'revoked-write-page', now: 140_001,
      matches: [matchFor(sourceLane, sourceEvent, ruleRevisionOne, ['watch-term-before'])],
    });
    const before = await db.prepare(`SELECT cursor,lane_version,rule_version,lease_token,lease_until_ms,last_commit_token
      FROM policy_file_event_lane WHERE workspace_id=?1 AND file_id=?2 AND source=?3 AND language=?4 AND partition_key=?5`)
      .bind(workspaceId, fileId, sourceLane.source, sourceLane.language, sourceLane.partition)
      .first<Record<string, unknown>>();
    expect(before).toMatchObject({ cursor: null, lane_version: 0, rule_version: 1,
      lease_token: lease.token, last_commit_token: null });

    await setMemberWritePermission(0);
    await expect(store.commitSourcePage(input)).rejects.toBeInstanceOf(StalePolicyFileSourcePageError);

    const after = await db.prepare(`SELECT cursor,lane_version,rule_version,lease_token,lease_until_ms,last_commit_token
      FROM policy_file_event_lane WHERE workspace_id=?1 AND file_id=?2 AND source=?3 AND language=?4 AND partition_key=?5`)
      .bind(workspaceId, fileId, sourceLane.source, sourceLane.language, sourceLane.partition)
      .first<Record<string, unknown>>();
    expect(after).toEqual(before);
    const counts = await db.prepare(`SELECT
      (SELECT COUNT(*) FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2) AS events,
      (SELECT COUNT(*) FROM policy_file_event_source_observation WHERE workspace_id=?1 AND file_id=?2) AS observations,
      (SELECT COUNT(*) FROM policy_file_event_match WHERE workspace_id=?1 AND file_id=?2) AS matches`)
      .bind(workspaceId, fileId).first<{ events: number; observations: number; matches: number }>();
    expect(counts).toEqual({ events: 0, observations: 0, matches: 0 });
    await setMemberWritePermission(1);
  });

  it('writes nothing when a lease is stale and refuses a stale expected cursor', async () => {
    const fileId = await seedFile('stale');
    const sourceLane = lane(fileId);
    const expiredLease = await reserve(sourceLane, null, 0, 10_000, 10);
    const staleEvent = event('gazette', 'en', 'must-not-write');
    const firstInput = pageInput(expiredLease, [staleEvent], {
      nextCursor: 'cursor-1', runId: 'stale-run', pageId: 'page-1', now: 20_000,
      matches: [matchFor(sourceLane, staleEvent, ruleRevisionOne, ['watch-term-after'])],
    });
    await expect(store.commitSourcePage(firstInput)).rejects.toBeInstanceOf(StalePolicyFileSourcePageError);

    const resumedLease = await reserve(sourceLane, null, 0, 20_001);
    const goodInput = pageInput(resumedLease, [event('gazette', 'en', 'accepted-after-resume')], {
      nextCursor: 'cursor-1', runId: 'stale-run', pageId: 'page-1', now: 20_002,
    });
    await store.commitSourcePage(goodInput);
    await expect(store.reserveSourcePage({ ...sourceLane, expectedCursor: null, expectedLaneVersion: 0,
      ruleVersion: 1, now: 30_000 })).resolves.toBeNull();

    const counts = await db.prepare(`SELECT
      (SELECT COUNT(*) FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2) AS events,
      (SELECT COUNT(*) FROM policy_file_event_source_observation WHERE workspace_id=?1 AND file_id=?2) AS observations,
      (SELECT COUNT(*) FROM policy_file_event_match WHERE workspace_id=?1 AND file_id=?2) AS matches`)
      .bind(workspaceId, fileId).first<{ events: number; observations: number; matches: number }>();
    expect(counts).toEqual({ events: 1, observations: 1, matches: 0 });
  });

  it('rejects a match identity outside the page without committing any page state', async () => {
    const fileId = await seedFile('invalid-match');
    const sourceLane = lane(fileId);
    const sourceEvent = event('gazette', 'en', 'valid-page-event');
    const invalidMatch = { ...matchFor(sourceLane, sourceEvent, ruleRevisionOne, ['watch-term-before']),
      nativeId: 'not-in-this-page' };
    const lease = await reserve(sourceLane, null, 0, 25_000);
    const input = pageInput(lease, [sourceEvent], {
      nextCursor: 'must-not-advance', runId: 'invalid-match-run', pageId: 'invalid-match-page', now: 25_001,
      matches: [invalidMatch],
    });
    await expect(store.commitSourcePage(input)).rejects.toMatchObject({ status: 400 });

    const counts = await db.prepare(`SELECT
      (SELECT COUNT(*) FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2) AS events,
      (SELECT COUNT(*) FROM policy_file_event_source_observation WHERE workspace_id=?1 AND file_id=?2) AS observations,
      (SELECT COUNT(*) FROM policy_file_event_match WHERE workspace_id=?1 AND file_id=?2) AS matches`)
      .bind(workspaceId, fileId).first<{ events: number; observations: number; matches: number }>();
    expect(counts).toEqual({ events: 0, observations: 0, matches: 0 });
    await expect(store.readSourceLane(sourceLane)).resolves.toEqual({ cursor: null, laneVersion: 0, ruleVersion: 1 });
  });

  it('stores 257 revisions across three lanes, resumes before page three, and appends late/corrected revisions', async () => {
    const fileId = await seedFile('replay257');
    const lanes = [lane(fileId, 'gazette', 'en', 'regular'), lane(fileId, 'gazette', 'fr', 'regular'),
      lane(fileId, 'committee', 'en', 'house')];
    const pageSizes = [43, 43, 43, 43, 43, 42];
    const pageLanes = [0, 0, 1, 1, 2, 2];
    let syntheticIndex = 0;
    let now = 40_000;
    const laneState = lanes.map(() => ({ cursor: null as string | null, version: 0 }));

    for (let pageIndex = 0; pageIndex < pageSizes.length; pageIndex += 1) {
      const laneIndex = pageLanes[pageIndex]!;
      const sourceLane = lanes[laneIndex]!;
      const state = laneState[laneIndex]!;
      if (pageIndex === 2) {
        const interrupted = await reserve(sourceLane, state.cursor, state.version, now, 10);
        const noWrite = await db.prepare('SELECT COUNT(*) AS count FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2')
          .bind(workspaceId, fileId).first<{ count: number }>();
        expect(noWrite?.count).toBe(86);
        now += 11;
        const resumed = await reserve(sourceLane, state.cursor, state.version, now);
        const interruptedInput = pageInput(interrupted, [event(sourceLane.source, sourceLane.language, 'stale-page-three')], {
          nextCursor: 'never-committed', runId: 'bulk-run', pageId: 'page-3', now: now + 1,
        });
        await expect(store.commitSourcePage(interruptedInput)).rejects.toBeInstanceOf(StalePolicyFileSourcePageError);
        const nativeIds = Array.from({ length: pageSizes[pageIndex]! }, () => `synthetic-${String(syntheticIndex++).padStart(3, '0')}`);
        const input = pageInput(resumed, nativeIds.map(nativeId => event(sourceLane.source, sourceLane.language, nativeId)), {
          nextCursor: `${sourceLane.source}-${sourceLane.language}-cursor-${state.version + 1}`,
          runId: 'bulk-run', pageId: `page-${pageIndex + 1}`, now: now + 1,
          observation: { runComplete: pageIndex % 2 === 1 },
        });
        await store.commitSourcePage(input);
        expect((await store.commitSourcePage(input)).replayed).toBe(true);
        expect((await store.commitSourcePage(input)).replayed).toBe(true);
      } else {
        const lease = await reserve(sourceLane, state.cursor, state.version, now);
        const nativeIds = Array.from({ length: pageSizes[pageIndex]! }, () => `synthetic-${String(syntheticIndex++).padStart(3, '0')}`);
        const input = pageInput(lease, nativeIds.map(nativeId => event(sourceLane.source, sourceLane.language, nativeId)), {
          nextCursor: `${sourceLane.source}-${sourceLane.language}-cursor-${state.version + 1}`,
          runId: 'bulk-run', pageId: `page-${pageIndex + 1}`, now: now + 1,
          observation: { runComplete: pageIndex % 2 === 1 },
        });
        await store.commitSourcePage(input);
        expect((await store.commitSourcePage(input)).replayed).toBe(true);
        expect((await store.commitSourcePage(input)).replayed).toBe(true);
      }
      state.cursor = `${sourceLane.source}-${sourceLane.language}-cursor-${state.version + 1}`;
      state.version += 1;
      now += 100;
    }
    expect(syntheticIndex).toBe(257);
    const runCompleteness = await db.prepare(`SELECT page_id,run_complete FROM policy_file_event_source_observation
      WHERE workspace_id=?1 AND file_id=?2 AND run_id='bulk-run' ORDER BY page_id`)
      .bind(workspaceId, fileId).all<{ page_id: string; run_complete: number }>();
    expect(runCompleteness.results?.map(row => row.run_complete)).toEqual([0, 1, 0, 1, 0, 1]);

    let listed = await store.listPage({ workspaceId, fileId, userId: ownerId, limit: 100 });
    const originalPositions = [...listed.events];
    while (listed.nextCursor) {
      listed = await store.listPage({ workspaceId, fileId, userId: ownerId, limit: 100, cursor: listed.nextCursor });
      originalPositions.push(...listed.events);
    }
    expect(originalPositions).toHaveLength(257);
    expect(new Set(originalPositions.map(row => row.position))).toEqual(new Set(Array.from({ length: 257 }, (_, index) => index + 1)));

    const gazetteEn = lanes[0]!;
    const state = laneState[0]!;
    const lateLease = await reserve(gazetteEn, state.cursor, state.version, now);
    const late = event('gazette', 'en', 'late-old-publication', {
      published: { value: '2019-04-03', precision: 'day', timezone: null },
      payload: { title: 'Arrived late, published years earlier' },
    });
    const lateResult = await store.commitSourcePage(pageInput(lateLease, [late], {
      nextCursor: 'gazette-en-cursor-late', runId: 'late-arrival-run', pageId: 'late-page', now: now + 1,
    }));
    expect(lateResult.positions[0]?.position).toBe(258);

    const correctionLease = await reserve(gazetteEn, 'gazette-en-cursor-late', state.version + 1, now + 200);
    const original = event('gazette', 'en', 'same-instrument', { revisionFingerprint: 'revision-v1',
      payload: { officialId: 'same-instrument', status: 'published' } });
    const corrected = event('gazette', 'en', 'same-instrument', { revisionFingerprint: 'revision-v2',
      eventKind: 'corrected', predecessorFingerprint: 'revision-v1', before: { status: 'published' },
      after: { status: 'corrected' }, payload: { officialId: 'same-instrument', status: 'corrected' } });
    const correctionResult = await store.commitSourcePage(pageInput(correctionLease, [original, corrected], {
      nextCursor: 'gazette-en-cursor-correction', runId: 'correction-run', pageId: 'correction-page', now: now + 201,
    }));
    expect(correctionResult.positions.map(row => row.position)).toEqual([259, 260]);
    const versions = await db.prepare(`SELECT position,revision_fingerprint,event_kind,payload_json,before_json,after_json
      FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2 AND native_id='same-instrument' ORDER BY position`)
      .bind(workspaceId, fileId).all<{ position: number; revision_fingerprint: string; event_kind: string;
        payload_json: string; before_json: string | null; after_json: string | null }>();
    expect(versions.results).toHaveLength(2);
    expect(versions.results?.[0]).toMatchObject({ revision_fingerprint: 'revision-v1', event_kind: 'published', before_json: null });
    expect(JSON.parse(versions.results?.[0]?.payload_json ?? '{}')).toMatchObject({ officialId: 'same-instrument', status: 'published' });
    expect(versions.results?.[1]).toMatchObject({ revision_fingerprint: 'revision-v2', event_kind: 'corrected',
      before_json: JSON.stringify({ status: 'published' }), after_json: JSON.stringify({ status: 'corrected' }) });

    const ordered = await db.prepare('SELECT position FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2 ORDER BY position')
      .bind(workspaceId, fileId).all<{ position: number }>();
    expect(ordered.results?.map(row => row.position)).toEqual(Array.from({ length: 260 }, (_, index) => index + 1));
  }, 20_000);

  it('holds a fixed high-water across keyset pages and marks only displayed filtered positions read', async () => {
    const fileId = await seedFile('snapshot');
    const gazetteEn = lane(fileId, 'gazette', 'en', 'regular');
    const committeeEn = lane(fileId, 'committee', 'en', 'house');
    const gazetteFr = lane(fileId, 'gazette', 'fr', 'regular');
    const firstLease = await reserve(gazetteEn, null, 0, 80_000);
    await store.commitSourcePage(pageInput(firstLease, [
      event('gazette', 'en', 'g-en-1'), event('gazette', 'en', 'g-en-2'),
    ], { nextCursor: 'gazette-en-1', runId: 'snapshot-run', pageId: 'g-en-page', now: 80_001 }));
    const committeeLease = await reserve(committeeEn, null, 0, 80_100);
    await store.commitSourcePage(pageInput(committeeLease, [event('committee', 'en', 'committee-1')], {
      nextCursor: 'committee-1', runId: 'snapshot-run', pageId: 'committee-page', now: 80_101,
    }));
    const frenchLease = await reserve(gazetteFr, null, 0, 80_200);
    await store.commitSourcePage(pageInput(frenchLease, [event('gazette', 'fr', 'g-fr-1')], {
      nextCursor: 'gazette-fr-1', runId: 'snapshot-run', pageId: 'g-fr-page', now: 80_201,
    }));

    const first = await store.listPage({ workspaceId, fileId, userId: ownerId,
      filters: { source: 'gazette', language: 'en' }, limit: 1 });
    expect(first.snapshot.highWater).toBe(4);
    expect(first.snapshot.matchHighWater).toBe(0);
    expect(first.events).toHaveLength(1);
    expect(first.nextCursor).toMatchObject({ highWater: 4, matchHighWater: 0, workspaceId, fileId, filterKey: first.snapshot.filterKey });
    const displayedPosition = first.events[0]!.position;
    await expect(store.listPage({ workspaceId, fileId, userId: ownerId, filters: { source: 'committee', language: 'en' },
      limit: 1, cursor: first.nextCursor! })).rejects.toMatchObject({ status: 400 });
    const nextLease = await reserve(gazetteEn, 'gazette-en-1', 1, 80_300);
    await store.commitSourcePage(pageInput(nextLease, [event('gazette', 'en', 'arrived-after-snapshot')], {
      nextCursor: 'gazette-en-2', runId: 'later-run', pageId: 'later-page', now: 80_301,
    }));
    const continuation = await store.listPage({ workspaceId, fileId, userId: ownerId, filters: { source: 'gazette', language: 'en' },
      limit: 1, cursor: first.nextCursor! });
    expect(continuation.snapshot.highWater).toBe(4);
    expect(continuation.snapshot.matchHighWater).toBe(0);
    expect(continuation.events.map(row => row.position)).not.toContain(5);
    expect(continuation.events[0]?.position).toBeLessThan(displayedPosition);
    expect(continuation.nextCursor).toBeNull();

    const ownerReceipt = await store.markRead({ userId: ownerId, snapshot: first.snapshot,
      positions: [displayedPosition], readAt: '2026-12-16T11:00:00.000Z' });
    expect(ownerReceipt).toEqual({ positions: [displayedPosition], insertedCount: 1 });
    const ownerView = await store.listPage({ workspaceId, fileId, userId: ownerId,
      filters: { source: 'gazette', language: 'en' }, limit: 10 });
    const teammateViewBeforeReceipt = await store.listPage({ workspaceId, fileId, userId: teammateId,
      filters: { source: 'gazette', language: 'en' }, limit: 10 });
    expect(ownerView.events.find(row => row.position === displayedPosition)?.readAt).toBe('2026-12-16T11:00:00.000Z');
    expect(teammateViewBeforeReceipt.events.find(row => row.position === displayedPosition)?.readAt).toBeNull();
    expect(ownerView.events.find(row => row.position === 5)?.readAt).toBeNull();
    await expect(store.markRead({ userId: ownerId, snapshot: first.snapshot, positions: [3] }))
      .rejects.toMatchObject({ status: 400 });
    await expect(store.markRead({ userId: ownerId, snapshot: first.snapshot, positions: [5] }))
      .rejects.toMatchObject({ status: 400 });

    const memberSnapshot = await store.listPage({ workspaceId, fileId, userId: teammateId,
      filters: { source: 'gazette', language: 'en' }, limit: 10 });
    const otherPosition = memberSnapshot.events.find(row => row.position !== displayedPosition && row.position < 5)!.position;
    await store.markRead({ userId: teammateId, snapshot: memberSnapshot.snapshot, positions: [otherPosition] });
    const teammateViewAfterReceipt = await store.listPage({ workspaceId, fileId, userId: teammateId,
      filters: { source: 'gazette', language: 'en' }, limit: 10 });
    const ownerViewAfterTeammateReceipt = await store.listPage({ workspaceId, fileId, userId: ownerId,
      filters: { source: 'gazette', language: 'en' }, limit: 10 });
    expect(teammateViewAfterReceipt.events.find(row => row.position === otherPosition)?.readAt).not.toBeNull();
    expect(ownerViewAfterTeammateReceipt.events.find(row => row.position === otherPosition)?.readAt).toBeNull();
    const receipts = await db.prepare(`SELECT user_id,position FROM policy_file_event_read_receipt
      WHERE workspace_id=?1 AND file_id=?2 ORDER BY user_id,position`)
      .bind(workspaceId, fileId).all<{ user_id: string; position: number }>();
    expect(receipts.results).toEqual([
      { user_id: ownerId, position: displayedPosition },
      { user_id: teammateId, position: otherPosition },
    ].sort((a, b) => a.user_id.localeCompare(b.user_id)));
    expect(receipts.results?.some(row => row.position === 5)).toBe(false);
  });

  it('stores source coverage evidence verbatim and never advances a failed page cursor', async () => {
    const fileId = await seedFile('observations');
    const sourceLane = lane(fileId, 'committee', 'fr', 'senate');
    const lease = await reserve(sourceLane, null, 0, 90_000);
    await store.commitSourcePage(pageInput(lease, [], {
      nextCursor: null, runId: 'failed-run', pageId: 'failed-page', now: 90_001,
      observation: { outcome: 'failed', coverageThrough: null, knownGaps: [
        { kind: 'fetch-failure', detail: 'Official index timed out; no withdrawal inferred.' },
      ], officialHeadEvidence: null, runComplete: false },
    }));
    const checkpoint = await db.prepare(`SELECT cursor,lane_version FROM policy_file_event_lane
      WHERE workspace_id=?1 AND file_id=?2 AND source=?3 AND language=?4 AND partition_key=?5`)
      .bind(workspaceId, fileId, 'committee', 'fr', 'senate')
      .first<{ cursor: string | null; lane_version: number }>();
    const saved = await db.prepare(`SELECT source,language,partition_key,run_id,page_id,cursor_start,cursor_end,
      started_at,ended_at,outcome,coverage_through,known_gaps_json,official_head_evidence_json,run_complete
      FROM policy_file_event_source_observation WHERE workspace_id=?1 AND file_id=?2`)
      .bind(workspaceId, fileId).first<Record<string, unknown>>();
    expect(checkpoint).toEqual({ cursor: null, lane_version: 1 });
    expect(saved).toMatchObject({ source: 'committee', language: 'fr', partition_key: 'senate',
      run_id: 'failed-run', page_id: 'failed-page', cursor_start: null, cursor_end: null,
      outcome: 'failed', coverage_through: null, official_head_evidence_json: null, run_complete: 0 });
    expect(JSON.parse(String(saved?.known_gaps_json))).toEqual([
      { kind: 'fetch-failure', detail: 'Official index timed out; no withdrawal inferred.' },
    ]);

    const eventCounts = await db.prepare(`SELECT
      (SELECT COUNT(*) FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2) AS events,
      (SELECT COUNT(*) FROM policy_file_event_match WHERE workspace_id=?1 AND file_id=?2) AS matches`)
      .bind(workspaceId, fileId).first<{ events: number; matches: number }>();
    expect(eventCounts).toEqual({ events: 0, matches: 0 });
  });

  it('rejects a page identity replayed with different source content', async () => {
    const fileId = await seedFile('page-conflict');
    const sourceLane = lane(fileId);
    const lease = await reserve(sourceLane, null, 0, 100_000);
    const sourceEvent = event('gazette', 'en', 'conflicting-page-event');
    const first = pageInput(lease, [sourceEvent], {
      nextCursor: 'conflict-1', runId: 'same-run', pageId: 'same-page', now: 100_001,
      matches: [matchFor(sourceLane, sourceEvent, ruleRevisionOne, ['watch-term-before'])],
    });
    await store.commitSourcePage(first);
    const changed = { ...first, events: [{ ...first.events[0]!, payload: { officialId: 'conflicting-page-event', status: 'mutated' } }] };
    await expect(store.commitSourcePage(changed)).rejects.toBeInstanceOf(ConflictingPolicyFileSourcePageError);
    const changedReason = { ...first, matches: [matchFor(sourceLane, sourceEvent, ruleRevisionOne, ['watch-term-after'])] };
    await expect(store.commitSourcePage(changedReason)).rejects.toBeInstanceOf(ConflictingPolicyFileSourcePageError);
    const counts = await db.prepare(`SELECT
      (SELECT COUNT(*) FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2) AS events,
      (SELECT COUNT(*) FROM policy_file_event_source_observation WHERE workspace_id=?1 AND file_id=?2) AS observations,
      (SELECT COUNT(*) FROM policy_file_event_match WHERE workspace_id=?1 AND file_id=?2) AS matches`)
      .bind(workspaceId, fileId).first<{ events: number; observations: number; matches: number }>();
    expect(counts).toEqual({ events: 1, observations: 1, matches: 1 });
  });

  it('keeps event revisions and personal receipts append-only at the database boundary', async () => {
    const fileId = await seedFile('append-only');
    const sourceLane = lane(fileId);
    const lease = await reserve(sourceLane, null, 0, 110_000);
    const sourceEvent = event('gazette', 'en', 'immutable-event');
    const saved = await store.commitSourcePage(pageInput(lease, [sourceEvent], {
      nextCursor: 'immutable-1', runId: 'immutable-run', pageId: 'immutable-page', now: 110_001,
      matches: [matchFor(sourceLane, sourceEvent, ruleRevisionOne, ['watch-term-before'])],
    }));
    const page = await store.listPage({ workspaceId, fileId, userId: ownerId });
    await store.markRead({ userId: ownerId, snapshot: page.snapshot, positions: [saved.positions[0]!.position] });
    await expect(db.prepare('UPDATE policy_file_event SET payload_json=?1 WHERE workspace_id=?2 AND file_id=?3')
      .bind('{}', workspaceId, fileId).run()).rejects.toThrow('append-only');
    await expect(db.prepare('DELETE FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2')
      .bind(workspaceId, fileId).run()).rejects.toThrow('append-only');
    await expect(db.prepare('UPDATE policy_file_event_read_receipt SET read_at=?1 WHERE workspace_id=?2 AND file_id=?3')
      .bind('2026-12-17T00:00:00.000Z', workspaceId, fileId).run()).rejects.toThrow('append-only');
    await expect(db.prepare('UPDATE policy_file_event_match SET reason_codes_json=?1 WHERE workspace_id=?2 AND file_id=?3')
      .bind('["watch-term-after"]', workspaceId, fileId).run()).rejects.toThrow('append-only');
    await expect(db.prepare('DELETE FROM policy_file_event_match WHERE workspace_id=?1 AND file_id=?2')
      .bind(workspaceId, fileId).run()).rejects.toThrow('append-only');
    await expect(store.markRead({ userId: 'not-a-member', snapshot: page.snapshot, positions: [1] }))
      .rejects.toBeInstanceOf(PolicyFileEventsError);
    await expect(store.listPage({ workspaceId, fileId, userId: 'not-a-member' }))
      .rejects.toMatchObject({ status: 404 });
    await expect(store.listPage({ workspaceId, fileId, userId: '' }))
      .rejects.toMatchObject({ status: 400 });
  });

  it('denies listing and read receipts for a valid member under a workspace.read deny override', async () => {
    const fileId = await seedFile('workspace-read-deny');
    const sourceLane = lane(fileId);
    const lease = await reserve(sourceLane, null, 0, 120_000);
    const saved = await store.commitSourcePage(pageInput(lease, [event('gazette', 'en', 'denied-member-event')], {
      nextCursor: 'deny-override-1', runId: 'deny-override-run', pageId: 'deny-override-page', now: 120_001,
    }));
    const ownerPage = await store.listPage({ workspaceId, fileId, userId: ownerId });
    expect(ownerPage.events).toHaveLength(1);
    const memberBeforeOverride = await db.prepare(`SELECT role_id FROM workspace_member
      WHERE workspace_id=?1 AND user_id=?2`).bind(workspaceId, teammateId).first<{ role_id: string }>();
    expect(memberBeforeOverride).toEqual({ role_id: 'member' });

    const permissionId = `deny-workspace-read-${fileId}`;
    await db.prepare(`INSERT INTO workspace_feature_permission(id,workspace_id,role_id,feature_id,allowed)
      VALUES (?1,?2,'member','workspace.read',0)`)
      .bind(permissionId, workspaceId).run();

    await expect(store.listPage({ workspaceId, fileId, userId: teammateId }))
      .rejects.toMatchObject({ status: 404 });
    await expect(store.markRead({ userId: teammateId, snapshot: ownerPage.snapshot,
      positions: [saved.positions[0]!.position] })).rejects.toMatchObject({ status: 404 });
    const receipts = await db.prepare(`SELECT COUNT(*) AS count FROM policy_file_event_read_receipt
      WHERE workspace_id=?1 AND file_id=?2 AND user_id=?3`)
      .bind(workspaceId, fileId, teammateId).first<{ count: number }>();
    expect(receipts?.count).toBe(0);

    // Revoke after the member preflight but before the event SELECT. The
    // storage predicate must suppress rows even though high-water was read.
    await db.prepare('UPDATE workspace_feature_permission SET allowed=1 WHERE id=?1').bind(permissionId).run();
    const listRaceStore = createPolicyFileEventStore(revokeReadPermissionAt(db, permissionId, 'after-high-water'));
    const racedList = await listRaceStore.listPage({ workspaceId, fileId, userId: teammateId });
    expect(racedList.snapshot.highWater).toBe(1);
    const afterListRevoke = await db.prepare('SELECT allowed FROM workspace_feature_permission WHERE id=?1')
      .bind(permissionId).first<{ allowed: number }>();
    expect(afterListRevoke?.allowed).toBe(0);
    expect(racedList.events).toEqual([]);

    // Restore, then revoke after position validation and immediately before
    // the receipt batch. The per-INSERT predicate must prevent the write.
    await db.prepare('UPDATE workspace_feature_permission SET allowed=1 WHERE id=?1').bind(permissionId).run();
    const receiptRaceStore = createPolicyFileEventStore(revokeReadPermissionAt(db, permissionId, 'before-receipt-batch'));
    const racedReceipt = await receiptRaceStore.markRead({ userId: teammateId, snapshot: ownerPage.snapshot,
      positions: [saved.positions[0]!.position] });
    expect(racedReceipt).toEqual({ positions: [saved.positions[0]!.position], insertedCount: 0 });
    const raceReceipts = await db.prepare(`SELECT COUNT(*) AS count FROM policy_file_event_read_receipt
      WHERE workspace_id=?1 AND file_id=?2 AND user_id=?3`)
      .bind(workspaceId, fileId, teammateId).first<{ count: number }>();
    expect(raceReceipts?.count).toBe(0);

    // The override is member-scoped; the owner retains normal read access.
    await expect(store.listPage({ workspaceId, fileId, userId: ownerId })).resolves.toMatchObject({
      events: [{ position: saved.positions[0]!.position, readAt: null }],
    });
  });
});
