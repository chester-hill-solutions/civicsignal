import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRuntimeSettings } from '../src/admin/settings.server';
import { runGazetteManualCheck, sourceFeedEventKeyV1, workspaceGazetteRequest } from '../services/home/app/workspace-gazette.server';
import { createPolicyGazette } from '../src/web/policy-gazette.server';
import { createPolicyFileEventStore } from '../src/web/policy-file-events.server';
import { createPolicySetups } from '../src/web/policy-setup.server';
import { textSha256 } from '../src/corpora/text-store';
import { splitSqlStatements } from './helpers/home-migrations';
import type { SourceFeedResponse } from '../src/routes/source-feed-contract';

const workspaceId = 'gazette-durable-ingest';
const ownerId = 'gazette-durable-owner';
const sourceObservedAt = '2026-12-03T18:00:00Z';
const citationUrl = 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors65-fra.html';

function feedEvent(id: number, kind: 'added' | 'corrected' | 'removed', recordId: string,
  matches: { before: boolean; after: boolean }, observedAt = sourceObservedAt) {
  return { id, kind, recordId, editionId: 'ii', part: 'II' as const, label: `Gazette ${recordId}`,
    publicationDate: '2026-04-22', observedAt, citationUrl, matches };
}

function sourcePage(events: SourceFeedResponse['events'], nextCursor = 'cursor-one'): SourceFeedResponse {
  return { scope: { source: 'gazette', language: 'fr', publisher: 'Government of Canada',
    redistribution: 'metadata-only', attribution: 'Source: Canada Gazette, Government of Canada.', editions: [
      { editionId: 'i', part: 'I', publicationDate: '2026-04-18', observedAt: sourceObservedAt },
      { editionId: 'ii', part: 'II', publicationDate: '2026-04-22', observedAt: sourceObservedAt },
    ] }, events, hasMore: false, nextCursor };
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('manual Gazette durable ingest in disposable D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let seedNumber = 0;

  beforeAll(async () => {
    const name = 'gazette-durable-ingest-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    for (const migration of (await readdir('services/home/auth-migrations')).filter(path => path.endsWith('.sql')).sort()) {
      const sql = await readFile(`services/home/auth-migrations/${migration}`, 'utf8');
      await database.batch(splitSqlStatements(sql).map(statement => database.prepare(statement)));
    }
    await database.batch([
      database.prepare('INSERT INTO workspace(id,name) VALUES (?1,?2)').bind(workspaceId, 'Gazette durable ingest fixture'),
      database.prepare('INSERT INTO user(id,name,email,email_verified) VALUES (?1,?2,?3,1)')
        .bind(ownerId, 'Gazette owner', 'gazette-owner@example.test'),
      database.prepare("INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES ('gazette-owner-member',?1,?2,'owner')")
        .bind(workspaceId, ownerId),
    ]);
    await createRuntimeSettings(database).applyDocument('test-admin', {
      group: 'feature-gates', scope: { type: 'workspace', workspaceId }, key: 'overrides',
    } as const, { features: { 'workspace.gazette_watch': true } }, {
      expectedVersion: 1, reason: 'enable Gazette watch for this disposable fixture',
    });
  });

  afterAll(async () => { await worker?.dispose(); });

  async function makeWatch() {
    const setups = createPolicySetups(database);
    const draftId = crypto.randomUUID();
    await setups.save({ workspaceId, userId: ownerId, draftId, expectedVersion: null,
      draft: { title: `Gazette fixture ${++seedNumber}`, question: 'Monitor Gazette metadata',
        termEn: '', termFr: 'private-query-needle', exclusionsEn: [], exclusionsFr: [] } });
    const created = await setups.confirm({ workspaceId, userId: ownerId, draftId, expectedVersion: 1,
      gazetteAvailable: true, reviewedGazetteAvailable: true });
    const baseActor = { workspaceId, fileId: created.fileId, userId: ownerId };
    const gazette = createPolicyGazette(database);
    const record = await gazette.read(baseActor);
    const watch = record.watches.find(item => item.language === 'fr');
    if (!watch) throw new Error('test expected a French Gazette watch');
    const criteria = await database.prepare(`SELECT criteria_revision_id AS id FROM policy_file_gazette_watch
      WHERE workspace_id = ? AND file_id = ? AND language = 'fr'`)
      .bind(workspaceId, created.fileId).first<{ id: string | null }>();
    if (!criteria?.id || criteria.id === watch.version) throw new Error('test expected a distinct criteria revision');
    return { actor: { ...baseActor, language: 'fr' as const, version: watch.version }, gazette, criteriaRevisionId: criteria.id };
  }

  async function localRequest(fetch: (input: RequestInfo | URL) => Promise<Response>) {
    const request = await workspaceGazetteRequest({ APP_AUTH_DB: database, CIVICSIGNAL_API: { fetch },
      WORKSPACE_STATUTE_LOOKUP_ID: workspaceId, WORKSPACE_STATUTE_LOOKUP_KEY: 'test-local-key' },
      { workspaceId, role: 'owner', canWritePolicy: true, canManageMembers: true });
    if (!request) throw new Error('the local Gazette fixture needs its fake service binding');
    return request;
  }

  it('commits v1 events, separate match reasons, incomplete observations and durable cursor before display', async () => {
    const { actor, gazette, criteriaRevisionId } = await makeWatch();
    await database.prepare(`UPDATE policy_file_gazette_watch SET cursor='legacy-only-cursor',page_id=?1,latest_page=?2
      WHERE workspace_id=?3 AND file_id=?4 AND language='fr'`)
      .bind(crypto.randomUUID(), JSON.stringify({ language: 'fr', term: 'private-query-needle', baseline: false,
        hasMore: false, checkedAt: sourceObservedAt,
        editions: [{ part: 'I', editionCount: 1, latest: '2026-04-18' },
          { part: 'II', editionCount: 1, latest: '2026-04-22' }], events: [],
        attribution: 'Source: Canada Gazette.' }), workspaceId, actor.fileId).run();
    const correction = feedEvent(12, 'corrected', 'record-corrected', { before: true, after: false });
    const firstPage = sourcePage([
      feedEvent(10, 'added', 'record-added', { before: false, after: true }),
      correction,
      feedEvent(14, 'removed', 'record-removed', { before: true, after: true }),
    ]);
    const reobserved = feedEvent(99, 'corrected', 'record-corrected', { before: false, after: true }, '2026-12-04T18:00:00Z');
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(new Request(input).url);
      expect(url.pathname).toBe('/api/gazette/changes');
      expect(url.searchParams.get('topic')).toBe('private-query-needle');
      return Response.json(fetch.mock.calls.length === 1 ? firstPage : sourcePage([reobserved], 'cursor-two'));
    });
    const request = await localRequest(fetch);
    let clockValue = Date.parse('2026-12-16T10:00:00Z');
    const now = () => clockValue++;

    expect(await runGazetteManualCheck(database, gazette, actor, request, now)).toEqual({ state: 'pageSaved' });
    const firstDisplay = (await gazette.read(actor)).watches[0]?.page;
    expect(firstDisplay?.events[1]?.durableIdentity?.position).toEqual(expect.any(Number));
    expect(firstDisplay!.events[1]!.durableIdentity!.position).toBeGreaterThan(0);
    expect(JSON.stringify(firstDisplay)).not.toContain('nativeId');
    expect(JSON.stringify(firstDisplay)).not.toContain('revisionFingerprint');
    expect(firstDisplay?.events[1]?.eventKey).toMatch(/^[a-f0-9]{64}$/u);
    expect(await runGazetteManualCheck(database, gazette, actor, request, now)).toEqual({ state: 'pageSaved' });

    expect(fetch).toHaveBeenCalledTimes(2);
    const requestedCursors = fetch.mock.calls.map(([input]) => new URL(new Request(input).url).searchParams.get('cursor'));
    expect(requestedCursors).toEqual([null, 'cursor-one']);

    const events = await createPolicyFileEventStore(database).listPage({ ...actor, userId: ownerId, limit: 20 });
    expect(events.events.map(event => event.eventKind).sort()).toEqual(['added', 'corrected', 'removed']);
    expect(new Set(events.events.map(event => event.position)).size).toBe(3);
    for (const display of firstDisplay!.events) {
      const position = display.durableIdentity?.position;
      expect(position).toEqual(expect.any(Number));
      const resolved = events.events.find(event => event.position === position);
      expect(resolved).toBeDefined();
      expect(resolved).toMatchObject({ source: 'gazette', language: firstDisplay!.language, eventKind: display.kind,
        sourceUrl: display.citationUrl,
        published: { value: display.publicationDate, precision: 'day' },
        payload: { label: display.label, editionId: display.editionId, part: display.part,
          publicationDate: display.publicationDate, citationUrl: display.citationUrl },
      });
      const legacyIdentity = JSON.stringify([firstDisplay!.language, resolved!.nativeId, display.kind,
        display.observedAt, display.citationUrl, display.label]);
      expect(display.eventKey).toBe(await textSha256(Uint8Array.from(new TextEncoder().encode(legacyIdentity))));
    }
    const corrected = events.events.find(event => event.nativeId === 'record-corrected');
    expect(corrected).toMatchObject({ source: 'gazette', language: 'fr', eventKind: 'corrected',
      event: { value: sourceObservedAt, precision: 'instant', timezone: 'UTC' },
      provenance: { sourceObservations: [{ feedSequenceId: 12, rawSourceKind: 'corrected', sourceObservedAt }],
        publisher: 'Government of Canada', attribution: 'Source: Canada Gazette, Government of Canada.' },
      payload: { label: 'Gazette record-corrected', editionId: 'ii', part: 'II',
        publicationDate: '2026-04-22', citationUrl },
    });
    expect(corrected?.firstObservedAt).not.toBe(sourceObservedAt);
    expect(corrected?.revisionFingerprint).toBe(await sourceFeedEventKeyV1({ source: 'gazette', language: 'fr',
      recordId: 'record-corrected', kind: 'corrected', publicationDate: '2026-04-22', citationUrl,
      editionId: 'ii', part: 'II', label: 'Gazette record-corrected' }));
    expect(JSON.stringify({ payload: corrected?.payload, provenance: corrected?.provenance })).not.toContain('private-query-needle');
    expect(JSON.stringify(corrected?.payload)).not.toContain('matches');

    const associations = await database.prepare(`SELECT event.position,match.rule_revision_id AS ruleRevisionId,
        match.reason_codes_json AS reasonCodes
      FROM policy_file_event_match AS match JOIN policy_file_event AS event
        ON event.workspace_id=match.workspace_id AND event.file_id=match.file_id AND event.position=match.event_position
      WHERE match.workspace_id=?1 AND match.file_id=?2 AND event.native_id='record-corrected'
      ORDER BY match.match_position`).bind(workspaceId, actor.fileId)
      .all<{ position: number; ruleRevisionId: string; reasonCodes: string }>();
    expect(associations.results).toEqual([
      { position: corrected?.position, ruleRevisionId: criteriaRevisionId, reasonCodes: '["watch-term-before"]' },
      { position: corrected?.position, ruleRevisionId: criteriaRevisionId, reasonCodes: '["watch-term-after"]' },
    ]);

    const observations = await database.prepare(`SELECT partition_key AS partitionKey,outcome,cursor_start AS cursorStart,
        cursor_end AS cursorEnd,coverage_through AS coverageThrough,official_head_evidence_json AS officialHead,
        run_complete AS runComplete
      FROM policy_file_event_source_observation WHERE workspace_id=?1 AND file_id=?2 ORDER BY ended_at`)
      .bind(workspaceId, actor.fileId).all<{ partitionKey: string; outcome: string; cursorStart: string | null;
        cursorEnd: string | null; coverageThrough: string | null; officialHead: string | null; runComplete: number }>();
    expect(observations.results).toHaveLength(2);
    expect(observations.results.map(({ partitionKey, outcome, cursorStart, cursorEnd, coverageThrough, officialHead, runComplete }) =>
      ({ partitionKey, outcome, cursorStart, cursorEnd, coverageThrough, officialHead, runComplete }))).toEqual([
      { partitionKey: `both:${actor.version}`, outcome: 'success', cursorStart: null, cursorEnd: 'cursor-one',
        coverageThrough: null, officialHead: null, runComplete: 0 },
      { partitionKey: `both:${actor.version}`, outcome: 'success', cursorStart: 'cursor-one', cursorEnd: 'cursor-two',
        coverageThrough: null, officialHead: null, runComplete: 0 },
    ]);
    expect(JSON.stringify(observations.results)).not.toContain('private-query-needle');

    const lane = await database.prepare(`SELECT cursor FROM policy_file_event_lane WHERE workspace_id=?1 AND file_id=?2`)
      .bind(workspaceId, actor.fileId).first<{ cursor: string | null }>();
    expect(lane?.cursor).toBe('cursor-two');
    const legacy = await database.prepare(`SELECT cursor,page_id AS pageId FROM policy_file_gazette_watch
      WHERE workspace_id=?1 AND file_id=?2 AND language='fr'`).bind(workspaceId, actor.fileId)
      .first<{ cursor: string | null; pageId: string | null }>();
    expect(legacy?.cursor).toBe('cursor-two');
    expect(legacy?.pageId).toBeTruthy();
  });

  it('records an item gap and advances only a cursor-trusted partial page', async () => {
    const { actor, gazette } = await makeWatch();
    const valid = feedEvent(1, 'added', 'record-valid', { before: false, after: true });
    const unrepresentable = { ...feedEvent(2, 'corrected', 'record-untrusted-link', { before: true, after: false }),
      citationUrl: 'https://not-gazette.example.test/item' };
    const fetch = vi.fn(async () => Response.json(sourcePage([valid, unrepresentable])));
    expect(await runGazetteManualCheck(database, gazette, actor, await localRequest(fetch))).toEqual({ state: 'uncertain' });

    const observation = await database.prepare(`SELECT outcome,cursor_start AS cursorStart,cursor_end AS cursorEnd,
        known_gaps_json AS knownGaps,coverage_through AS coverageThrough,official_head_evidence_json AS officialHead,
        run_complete AS runComplete
      FROM policy_file_event_source_observation WHERE workspace_id=?1 AND file_id=?2`)
      .bind(workspaceId, actor.fileId).first<{ outcome: string; cursorStart: string | null; cursorEnd: string | null;
        knownGaps: string; coverageThrough: string | null; officialHead: string | null; runComplete: number }>();
    expect(observation).toMatchObject({ outcome: 'partial', cursorStart: null, cursorEnd: 'cursor-one',
      coverageThrough: null, officialHead: null, runComplete: 0 });
    expect(JSON.parse(observation!.knownGaps)).toEqual([expect.objectContaining({ kind: 'malformed-item', nativeId: 'record-untrusted-link' })]);
    const events = await createPolicyFileEventStore(database).listPage({ ...actor, userId: ownerId, limit: 20 });
    expect(events.events.map(event => event.nativeId)).toEqual(['record-valid']);
    const lane = await database.prepare(`SELECT cursor FROM policy_file_event_lane WHERE workspace_id=?1 AND file_id=?2`)
      .bind(workspaceId, actor.fileId).first<{ cursor: string | null }>();
    expect(lane?.cursor).toBe('cursor-one');
    const display = (await gazette.read(actor)).watches[0]?.page;
    expect(display?.events).toHaveLength(1);
    expect(display?.events[0]?.durableIdentity?.position).toBe(events.events[0]?.position);
    const legacy = await database.prepare(`SELECT cursor FROM policy_file_gazette_watch
      WHERE workspace_id=?1 AND file_id=?2 AND language='fr'`).bind(workspaceId, actor.fileId)
      .first<{ cursor: string | null }>();
    expect(legacy?.cursor).toBe('cursor-one');
  });

  it('coalesces repeated v1 metadata identity, unions reasons, and retains both source observations', async () => {
    const { actor, gazette, criteriaRevisionId } = await makeWatch();
    const first = feedEvent(31, 'corrected', 'record-repeated', { before: true, after: false }, sourceObservedAt);
    const second = feedEvent(32, 'corrected', 'record-repeated', { before: false, after: true }, '2026-12-04T18:00:00Z');
    const fetch = vi.fn(async () => Response.json(sourcePage([first, second])));

    expect(await runGazetteManualCheck(database, gazette, actor, await localRequest(fetch))).toEqual({ state: 'uncertain' });
    const stored = await createPolicyFileEventStore(database).listPage({ ...actor, userId: ownerId, limit: 20 });
    expect(stored.events).toHaveLength(1);
    const event = stored.events[0]!;
    expect(event.eventKind).toBe('corrected');
    expect(event.provenance).toMatchObject({ sourceObservations: [
      { feedSequenceId: 31, rawSourceKind: 'corrected', sourceObservedAt },
      { feedSequenceId: 32, rawSourceKind: 'corrected', sourceObservedAt: '2026-12-04T18:00:00Z' },
    ] });
    expect(JSON.stringify({ payload: event.payload, provenance: event.provenance })).not.toContain('private-query-needle');

    const matches = await database.prepare(`SELECT reason_codes_json AS reasonCodes,rule_revision_id AS ruleRevisionId
      FROM policy_file_event_match WHERE workspace_id=?1 AND file_id=?2`)
      .bind(workspaceId, actor.fileId).all<{ reasonCodes: string; ruleRevisionId: string }>();
    expect(matches.results).toEqual([{ reasonCodes: '["watch-term-before","watch-term-after"]', ruleRevisionId: criteriaRevisionId }]);

    const observation = await database.prepare(`SELECT outcome,known_gaps_json AS knownGaps,run_complete AS runComplete
      FROM policy_file_event_source_observation WHERE workspace_id=?1 AND file_id=?2`)
      .bind(workspaceId, actor.fileId).first<{ outcome: string; knownGaps: string; runComplete: number }>();
    expect(observation).toMatchObject({ outcome: 'partial', runComplete: 0 });
    expect(JSON.parse(observation!.knownGaps)).toEqual([expect.objectContaining({ kind: 'other',
      detail: 'Revision detail unavailable for repeated metadata identity.', nativeId: 'record-repeated' })]);

    const page = (await gazette.read(actor)).watches[0]?.page;
    expect(page?.events).toHaveLength(1);
    const display = page!.events[0]!;
    expect(display.matches).toEqual({ before: true, after: true });
    expect(display.durableIdentity).toEqual({ position: event.position });
    expect(JSON.stringify(page)).not.toContain('nativeId');
    expect(JSON.stringify(page)).not.toContain('revisionFingerprint');
    const legacyIdentity = JSON.stringify(['fr', 'record-repeated', 'corrected', sourceObservedAt, citationUrl,
      'Gazette record-repeated']);
    expect(display.eventKey).toBe(await textSha256(Uint8Array.from(new TextEncoder().encode(legacyIdentity))));
  });

  it('carries the authenticated actor through reserve so commit-time write revocation prevents ingest', async () => {
    const { actor, gazette } = await makeWatch();
    const fetch = vi.fn(async () => {
      await database.prepare(`INSERT INTO workspace_feature_permission(id,workspace_id,role_id,feature_id,allowed)
        VALUES ('gazette-ingest-revocation',?1,'owner','workspace.policy.write',0)
        ON CONFLICT(workspace_id,role_id,feature_id) DO UPDATE SET allowed=0`).bind(workspaceId).run();
      return Response.json(sourcePage([feedEvent(1, 'added', 'record-revoked', { before: false, after: true })]));
    });
    try {
      expect(await runGazetteManualCheck(database, gazette, actor, await localRequest(fetch))).toEqual({ state: 'stale' });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(await database.prepare('SELECT COUNT(*) AS count FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2')
        .bind(workspaceId, actor.fileId).first<{ count: number }>()).toEqual({ count: 0 });
      expect(await database.prepare(`SELECT COUNT(*) AS count FROM policy_file_event_source_observation
        WHERE workspace_id=?1 AND file_id=?2`).bind(workspaceId, actor.fileId).first<{ count: number }>())
        .toEqual({ count: 0 });
      expect(await database.prepare(`SELECT cursor,page_id AS pageId FROM policy_file_gazette_watch
        WHERE workspace_id=?1 AND file_id=?2 AND language='fr'`).bind(workspaceId, actor.fileId)
        .first<{ cursor: string | null; pageId: string | null }>()).toEqual({ cursor: null, pageId: null });
    } finally {
      await database.prepare(`DELETE FROM workspace_feature_permission
        WHERE workspace_id=?1 AND role_id='owner' AND feature_id='workspace.policy.write'`).bind(workspaceId).run();
    }
  });

  it.each([
    ['transport failure', async () => { throw new Error('local fixture transport error'); }, 'fetch-failure'],
    ['unparseable page', async () => new Response('not json', { status: 200 }), 'other'],
  ] as const)('records an explicit gap and keeps the cursor and display page unchanged on %s', async (_label, respond, gapKind) => {
    const { actor, gazette } = await makeWatch();
    const result = await runGazetteManualCheck(database, gazette, actor, await localRequest(vi.fn(respond)));
    expect(result.state).toBe('uncertain');
    const observation = await database.prepare(`SELECT outcome,cursor_start AS cursorStart,cursor_end AS cursorEnd,
        known_gaps_json AS knownGaps,run_complete AS runComplete
      FROM policy_file_event_source_observation WHERE workspace_id=?1 AND file_id=?2`)
      .bind(workspaceId, actor.fileId).first<{ outcome: string; cursorStart: string | null; cursorEnd: string | null;
        knownGaps: string; runComplete: number }>();
    expect(observation).toMatchObject({ outcome: 'failed', cursorStart: null, cursorEnd: null, runComplete: 0 });
    expect(JSON.parse(observation!.knownGaps)).toEqual([expect.objectContaining({ kind: gapKind })]);
    const lane = await database.prepare(`SELECT cursor FROM policy_file_event_lane WHERE workspace_id=?1 AND file_id=?2`)
      .bind(workspaceId, actor.fileId).first<{ cursor: string | null }>();
    expect(lane?.cursor).toBeNull();
    const legacy = await database.prepare(`SELECT cursor,page_id AS pageId,latest_page AS latestPage FROM policy_file_gazette_watch
      WHERE workspace_id=?1 AND file_id=?2 AND language='fr'`).bind(workspaceId, actor.fileId)
      .first<{ cursor: string | null; pageId: string | null; latestPage: string | null }>();
    expect(legacy).toEqual({ cursor: null, pageId: null, latestPage: null });
    expect(await database.prepare('SELECT COUNT(*) AS count FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2')
      .bind(workspaceId, actor.fileId).first<{ count: number }>()).toEqual({ count: 0 });
  });

  it('records a rejected durable cursor without advancing or replacing the previously committed display page', async () => {
    const { actor, gazette } = await makeWatch();
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json(sourcePage([feedEvent(1, 'removed', 'record-one', { before: true, after: false })])))
      .mockResolvedValueOnce(Response.json({ error: 'The source feed cursor is no longer valid for this database.' }, { status: 400 }));
    const request = await localRequest(fetch);
    const now = () => Date.now();
    expect(await runGazetteManualCheck(database, gazette, actor, request, now)).toEqual({ state: 'pageSaved' });
    const before = await database.prepare(`SELECT cursor,page_id AS pageId FROM policy_file_gazette_watch
      WHERE workspace_id=?1 AND file_id=?2 AND language='fr'`).bind(workspaceId, actor.fileId)
      .first<{ cursor: string | null; pageId: string | null }>();

    expect(await runGazetteManualCheck(database, gazette, actor, request, now)).toEqual({ state: 'baselineRequired' });
    const observation = await database.prepare(`SELECT outcome,cursor_start AS cursorStart,cursor_end AS cursorEnd,
        known_gaps_json AS knownGaps FROM policy_file_event_source_observation
      WHERE workspace_id=?1 AND file_id=?2 ORDER BY ended_at DESC LIMIT 1`).bind(workspaceId, actor.fileId)
      .first<{ outcome: string; cursorStart: string | null; cursorEnd: string | null; knownGaps: string }>();
    expect(observation).toMatchObject({ outcome: 'failed', cursorStart: 'cursor-one', cursorEnd: 'cursor-one' });
    expect(JSON.parse(observation!.knownGaps)).toEqual([expect.objectContaining({ kind: 'cursor-gap' })]);
    const lane = await database.prepare(`SELECT cursor FROM policy_file_event_lane WHERE workspace_id=?1 AND file_id=?2`)
      .bind(workspaceId, actor.fileId).first<{ cursor: string | null }>();
    const after = await database.prepare(`SELECT cursor,page_id AS pageId FROM policy_file_gazette_watch
      WHERE workspace_id=?1 AND file_id=?2 AND language='fr'`).bind(workspaceId, actor.fileId)
      .first<{ cursor: string | null; pageId: string | null }>();
    expect(lane?.cursor).toBe('cursor-one');
    expect(after).toEqual(before);
    expect(await database.prepare('SELECT COUNT(*) AS count FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2')
      .bind(workspaceId, actor.fileId).first<{ count: number }>()).toEqual({ count: 1 });
  });

  it('does not save the mutable watch page when the durable page commit is stale', async () => {
    const { actor, gazette } = await makeWatch();
    const fetch = vi.fn(async () => {
      await database.prepare(`UPDATE policy_file_event_lane SET cursor='concurrent-cursor',lane_version=lane_version+1,
          lease_token=NULL,lease_until_ms=NULL WHERE workspace_id=?1 AND file_id=?2 AND source='gazette' AND language='fr'`)
        .bind(workspaceId, actor.fileId).run();
      return Response.json(sourcePage([feedEvent(1, 'added', 'record-stale', { before: false, after: true })]));
    });
    expect(await runGazetteManualCheck(database, gazette, actor, await localRequest(fetch))).toEqual({ state: 'stale' });
    const legacy = await database.prepare(`SELECT cursor,page_id AS pageId,latest_page AS latestPage FROM policy_file_gazette_watch
      WHERE workspace_id=?1 AND file_id=?2 AND language='fr'`).bind(workspaceId, actor.fileId)
      .first<{ cursor: string | null; pageId: string | null; latestPage: string | null }>();
    expect(legacy).toEqual({ cursor: null, pageId: null, latestPage: null });
    expect(await database.prepare('SELECT COUNT(*) AS count FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2')
      .bind(workspaceId, actor.fileId).first<{ count: number }>()).toEqual({ count: 0 });
  });
});
