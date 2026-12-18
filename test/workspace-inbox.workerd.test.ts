import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_NOTIFICATION_POLICY, NOTIFICATION_POLICY_IDENTITY } from '../src/admin/settings';
import { createRuntimeSettings } from '../src/admin/settings.server';
import { listPolicyFileHistoryPage } from '../services/home/app/policy-file-history.server';
import {
  createPolicyFileEventStore,
  type PolicyFileEventMatchInput,
  type PolicyFileEventInput,
  type PolicyFileSourceLane,
} from '../src/web/policy-file-events.server';
import {
  assignPolicyEvent,
  reopenPolicyEvent,
  resolvePolicyEvent,
} from '../src/web/policy-file-workflow.server';
import { readWorkspaceInbox, type WorkspaceInbox, type WorkspaceInboxFile } from '../src/web/workspace-inbox.server';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

const workspaceId = 'inbox-workspace';
const otherWorkspaceId = 'inbox-other-workspace';
const ownerId = 'inbox-owner';
const memberId = 'inbox-member';
const outsiderId = 'inbox-outsider';
const alphaFile = 'inbox-alpha';
const gapFile = 'inbox-gap';
const pendingFile = 'inbox-pending';
const betaFile = 'inbox-beta';
const otherFile = 'inbox-other-file';

const alphaLane: PolicyFileSourceLane = { workspaceId, fileId: alphaFile, source: 'gazette', language: 'en', partition: 'regular' };
const gapLane: PolicyFileSourceLane = { workspaceId, fileId: gapFile, source: 'gazette', language: 'en', partition: 'regular' };
const otherLane: PolicyFileSourceLane = { workspaceId: otherWorkspaceId, fileId: otherFile, source: 'gazette', language: 'en', partition: 'regular' };

function file(inbox: WorkspaceInbox, id: string): WorkspaceInboxFile {
  const found = inbox.files.find(candidate => candidate.id === id);
  if (!found) throw new Error(`Expected readable inbox file ${id}`);
  return found;
}

function criteriaJson(termEn: string, termFr: string) {
  return JSON.stringify({ question: 'Does the fixture apply?', termEn, termFr, exclusionsEn: [], exclusionsFr: [] });
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('workspace inbox in local Workerd D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let store: ReturnType<typeof createPolicyFileEventStore>;
  let clock = Date.parse('2026-12-16T12:00:00.000Z');

  function eventInput(lane: PolicyFileSourceLane, nativeId: string, published: string): PolicyFileEventInput {
    return {
      source: lane.source, nativeId, language: lane.language, revisionFingerprint: `fingerprint-${nativeId}`,
      eventKind: 'added', jurisdiction: 'federal', session: '45-1',
      sourceUrl: `https://example.test/${nativeId}`,
      published: { value: published, precision: 'day', timezone: null },
      effective: null, event: null, firstObservedAt: new Date(clock + 500).toISOString(),
      predecessorFingerprint: null, payload: { label: `Source item ${nativeId}` }, before: null, after: null,
      provenance: { adapter: 'inbox-workerd-test' },
    };
  }

  async function reserve(lane: PolicyFileSourceLane) {
    const state = await store.readSourceLane(lane);
    const now = clock;
    const lease = await store.reserveSourcePage({ ...lane, expectedCursor: state?.cursor ?? null,
      expectedLaneVersion: state?.laneVersion ?? 0, ruleVersion: state?.ruleVersion ?? 1,
      now, leaseMilliseconds: 60_000 });
    if (!lease) throw new Error('Expected a source-page lease for the inbox fixture.');
    return { lease, state, now };
  }

  async function commitSuccess(lane: PolicyFileSourceLane, nativeIds: string[], published: string,
    associations: Array<Pick<PolicyFileEventMatchInput, 'nativeId' | 'ruleRevisionId' | 'origin'>> = [],
    overrides: Pick<Partial<PolicyFileEventInput>, 'sourceUrl' | 'firstObservedAt'> = {},
  ) {
    const { lease, state, now } = await reserve(lane);
    const nextCursor = `cursor-${now}`;
    const result = await store.commitSourcePage({
      lease, nextCursor,
      events: nativeIds.map(nativeId => ({ ...eventInput(lane, nativeId, published), ...overrides })),
      matches: associations.map(match => ({
        workspaceId: lane.workspaceId, fileId: lane.fileId, source: lane.source, language: lane.language,
        ...match, revisionFingerprint: `fingerprint-${match.nativeId}`, eventKind: 'added',
        reasonCodes: ['watch-term-after'],
      })),
      observation: {
        runId: `run-${now}`, pageId: `page-${now}`, cursorStart: state?.cursor ?? null, cursorEnd: nextCursor,
        startedAt: new Date(now).toISOString(), endedAt: new Date(now + 1000).toISOString(),
        outcome: 'success', coverageThrough: '2026-12-16', knownGaps: [],
        officialHeadEvidence: { fixture: 'source-reported head' }, runComplete: true,
      },
      now: now + 1,
    });
    clock += 60_000;
    return result;
  }

  async function commitFailure(lane: PolicyFileSourceLane) {
    const { lease, state, now } = await reserve(lane);
    await store.commitSourcePage({
      lease, nextCursor: state?.cursor ?? null, events: [],
      observation: {
        runId: `failed-run-${now}`, pageId: `failed-page-${now}`, cursorStart: state?.cursor ?? null,
        cursorEnd: state?.cursor ?? null, startedAt: new Date(now).toISOString(),
        endedAt: new Date(now + 1000).toISOString(), outcome: 'failed', coverageThrough: null,
        knownGaps: [{ kind: 'fetch-failure', detail: 'Synthetic failed fetch for the inbox fixture.' }],
        officialHeadEvidence: null, runComplete: false,
      },
      now: now + 1,
    });
    clock += 60_000;
  }

  async function insertCriteria(lane: PolicyFileSourceLane, revisionId: string) {
    await database.prepare(`INSERT INTO policy_file_criteria_revision
      (workspace_id, file_id, revision_id, sequence, previous_revision_id, criteria_json, origin,
        actor_user_id, created_at, reason, operation_id)
      VALUES (?1, ?2, ?3, 1, NULL, ?4, 'setup', ?5, ?6, 'Fixture seed', ?3)`)
      .bind(lane.workspaceId, lane.fileId, revisionId, criteriaJson('', 'électricité propre'), ownerId, clock).run();
  }

  async function markRead(userId: string, fileId: string, positions: number[]) {
    const page = await store.listPage({ workspaceId, fileId, userId, limit: 50 });
    return store.markRead({ userId, snapshot: page.snapshot, positions });
  }

  beforeAll(async () => {
    const name = 'workspace-inbox-workerd-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(database);
    store = createPolicyFileEventStore(database);

    await database.batch([
      database.prepare('INSERT INTO workspace(id, name) VALUES (?1, ?2), (?3, ?4)')
        .bind(workspaceId, 'Inbox fixture', otherWorkspaceId, 'Other tenant fixture'),
      database.prepare(`INSERT INTO user(id, name, email, email_verified) VALUES
        (?1, 'Inbox owner', 'inbox-owner@example.test', 1),
        (?2, 'Inbox member', 'inbox-member@example.test', 1),
        (?3, 'Inbox outsider', 'inbox-outsider@example.test', 1)`).bind(ownerId, memberId, outsiderId),
      database.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
        ('inbox-owner-member', ?1, ?2, 'owner'),
        ('inbox-member-member', ?1, ?3, 'member'),
        ('inbox-outsider-member', ?4, ?5, 'member')`)
        .bind(workspaceId, ownerId, memberId, otherWorkspaceId, outsiderId),
      database.prepare(`INSERT INTO policy_file(workspace_id, id, title, created_by) VALUES
        (?1, ?2, 'Clean electricity standard', ?3),
        (?4, ?5, 'Never configured file', ?3),
        (?6, ?7, 'Failed check file', ?3),
        (?8, ?9, 'Pending check file', ?3),
        (?10, ?11, 'Other tenant file', ?12)`)
        .bind(workspaceId, alphaFile, ownerId, workspaceId, betaFile, workspaceId, gapFile,
          workspaceId, pendingFile, otherWorkspaceId, otherFile, outsiderId),
      // A configured lane with no observation yet.
      database.prepare(`INSERT INTO policy_file_event_lane
        (workspace_id, file_id, source, language, partition_key, cursor, lane_version, rule_version)
        VALUES (?1, ?2, 'gazette', 'en', 'regular', NULL, 0, 1)`).bind(workspaceId, pendingFile),
    ]);

    const criteria = [
      database.prepare(`INSERT INTO policy_file_criteria_revision
        (workspace_id, file_id, revision_id, sequence, previous_revision_id, criteria_json, origin,
          actor_user_id, created_at, reason, operation_id)
        VALUES (?1, ?2, ?3, 1, NULL, ?4, 'setup', ?5, ?6, 'Fixture seed', ?7)`)
        .bind(workspaceId, alphaFile, 'alpha-revision-1', criteriaJson('clean electricity', ''), ownerId, clock, 'seed-alpha'),
      database.prepare(`INSERT INTO policy_file_criteria_head(workspace_id, file_id, current_revision_id, version)
        VALUES (?1, ?2, 'alpha-revision-1', 1)`).bind(workspaceId, alphaFile),
      database.prepare(`INSERT INTO policy_file_criteria_revision
        (workspace_id, file_id, revision_id, sequence, previous_revision_id, criteria_json, origin,
          actor_user_id, created_at, reason, operation_id)
        VALUES (?1, ?2, ?3, 1, NULL, ?4, 'setup', ?5, ?6, 'Fixture seed', ?7)`)
        .bind(workspaceId, pendingFile, 'pending-revision-1', criteriaJson('clean electricity', 'électricité propre'),
          ownerId, clock, 'seed-pending'),
      database.prepare(`INSERT INTO policy_file_criteria_head(workspace_id, file_id, current_revision_id, version)
        VALUES (?1, ?2, 'pending-revision-1', 1)`).bind(workspaceId, pendingFile),
    ];
    await database.batch(criteria);
  }, 120_000);

  afterAll(async () => { await worker?.dispose(); });

  it('gives two members independent unread counts and lists only readable files', async () => {
    await commitSuccess(alphaLane, ['alpha-1', 'alpha-2', 'alpha-3'], '2026-12-10');
    await commitSuccess(otherLane, ['other-1'], '2026-12-10');

    const owner = await readWorkspaceInbox(database, { workspaceId, userId: ownerId });
    expect(owner.assignmentsAvailable).toBe(true);
    expect(owner.workflowAvailable).toBe(true);
    expect(owner.items.every(item => item.workflow?.eventId === item.eventId
      && item.workflow?.position === item.position && item.workflow?.status === 'open'
      && item.workflow?.history.length === 0)).toBe(true);
    expect(owner.fileCount).toBe(4);
    expect(owner.filesTruncated).toBe(false);
    expect(owner.coverageTruncated).toBe(false);
    expect(owner.files.map(row => row.id)).toEqual([alphaFile, gapFile, betaFile, pendingFile]);
    expect(file(owner, alphaFile).unreadCount).toBe(3);
    expect(file(owner, alphaFile).latestEventAt).toBe(new Date(Date.parse('2026-12-16T12:00:00.000Z') + 500).toISOString());
    expect(owner.unreadTotal).toBe(3);
    expect(owner.unreadFileCount).toBe(1);
    expect(owner.limit).toBe(20);
    expect(owner.truncated).toBe(false);
    expect(owner.items.map(item => item.position)).toEqual([3, 2, 1]);
    expect(owner.items.every(item => item.fileId === alphaFile)).toBe(true);
    expect(owner.items.every(item => item.fileTitle === 'Clean electricity standard')).toBe(true);
    expect(owner.items.every(item => item.source === 'gazette' && item.language === 'en'
      && item.eventKind === 'added' && item.readState === 'unread')).toBe(true);
    expect(owner.items[0]?.sourceDate).toEqual({ value: '2026-12-10', precision: 'day' });
    // The other tenant's unread event is never counted or listed.
    expect(owner.files.some(row => row.id === otherFile)).toBe(false);
    expect(owner.items.some(item => item.fileId === otherFile)).toBe(false);
    expect(owner).not.toHaveProperty('digestPreview');
    const empty = await readWorkspaceInbox(database, { workspaceId, userId: ownerId }, { includeDigestPreview: true });
    expect(empty.digestPreview).toMatchObject({ state: 'ready', groups: [], truncated: false, coverageLimited: true });
    expect(empty.unreadTotal).toBe(3);

    const member = await readWorkspaceInbox(database, { workspaceId, userId: memberId });
    expect(file(member, alphaFile).unreadCount).toBe(3);
    expect(member.unreadTotal).toBe(3);
    expect(member.unreadFileCount).toBe(1);
    expect(member.items).toHaveLength(3);

    await expect(readWorkspaceInbox(database, { workspaceId, userId: outsiderId }))
      .rejects.toMatchObject({ code: 'not-found' });
  });

  it('reports never checked and not monitored files honestly from stored evidence', async () => {
    const owner = await readWorkspaceInbox(database, { workspaceId, userId: ownerId });
    expect(file(owner, alphaFile).coverage).toMatchObject({ state: 'success', configuredLanguages: ['en'], missingLanguages: [] });
    expect(file(owner, alphaFile).coverage.lanes[0]).toMatchObject({ source: 'gazette', language: 'en',
      state: 'success', runComplete: true, knownGapCount: 0, coverageThrough: '2026-12-16' });
    expect(file(owner, alphaFile).coverage.lastSuccessAt).toEqual(expect.any(String));

    const beta = file(owner, betaFile).coverage;
    expect(beta).toMatchObject({ state: 'not-monitored', lanes: [], configuredLanguages: [], missingLanguages: [], lastSuccessAt: null });

    const pending = file(owner, pendingFile).coverage;
    expect(pending.state).toBe('not-checked');
    expect(pending.configuredLanguages).toEqual(['en', 'fr']);
    expect(pending.missingLanguages).toEqual(['en', 'fr']);
    expect(pending.lanes).toEqual([expect.objectContaining({ source: 'gazette', language: 'en', state: 'not-checked',
      lastObservationAt: null, coverageThrough: null, knownGapCount: 0 })]);
    expect(pending.lastSuccessAt).toBeNull();
  });

  it('reports a failed observation as a coverage gap distinct from unread items', async () => {
    await commitFailure(gapLane);
    const owner = await readWorkspaceInbox(database, { workspaceId, userId: ownerId });
    const gap = file(owner, gapFile);
    expect(gap.unreadCount).toBe(0);
    expect(gap.latestEventAt).toBeNull();
    expect(gap.coverage.state).toBe('gap');
    expect(gap.coverage.lanes).toEqual([expect.objectContaining({ source: 'gazette', language: 'en',
      state: 'failed', runComplete: false, knownGapCount: 1, coverageThrough: null })]);
    expect(owner.unreadTotal).toBe(3);
    expect(owner.items.some(item => item.fileId === gapFile)).toBe(false);
    expect(owner.items.every(item => item.fileId === alphaFile)).toBe(true);
  });

  it('keeps read state personal: marking read for one member leaves the other unread', async () => {
    const marked = await markRead(ownerId, alphaFile, [1, 2]);
    expect(marked.insertedCount).toBe(2);

    const owner = await readWorkspaceInbox(database, { workspaceId, userId: ownerId });
    expect(file(owner, alphaFile).unreadCount).toBe(1);
    expect(owner.unreadTotal).toBe(1);
    expect(owner.unreadFileCount).toBe(1);
    expect(owner.items.map(item => item.position)).toEqual([3]);

    const member = await readWorkspaceInbox(database, { workspaceId, userId: memberId });
    expect(file(member, alphaFile).unreadCount).toBe(3);
    expect(member.unreadTotal).toBe(3);
    expect(member.unreadFileCount).toBe(1);
    expect(member.items.map(item => item.position)).toEqual([3, 2, 1]);
  });

  it('keeps a late source-older event unread and ignores a receipt below the read high-water', async () => {
    await commitSuccess(alphaLane, ['alpha-late'], '2020-01-01');

    const beforeLowerReceipt = await readWorkspaceInbox(database, { workspaceId, userId: ownerId });
    expect(file(beforeLowerReceipt, alphaFile).unreadCount).toBe(2);
    expect(beforeLowerReceipt.unreadTotal).toBe(2);
    expect(beforeLowerReceipt.items.map(item => item.position)).toEqual([4, 3]);
    expect(beforeLowerReceipt.items[0]).toMatchObject({ position: 4, readState: 'unread',
      sourceDate: { value: '2020-01-01', precision: 'day' } });

    // Re-inserting a receipt at an already-lower position (1) must not move the
    // member's highest receipt, and the older source date must not make event 4 read.
    const lower = await markRead(ownerId, alphaFile, [1]);
    expect(lower.insertedCount).toBe(0);
    const afterLowerReceipt = await readWorkspaceInbox(database, { workspaceId, userId: ownerId });
    expect(file(afterLowerReceipt, alphaFile).unreadCount).toBe(2);
    expect(afterLowerReceipt.items.map(item => item.position)).toEqual([4, 3]);

    const member = await readWorkspaceInbox(database, { workspaceId, userId: memberId });
    expect(file(member, alphaFile).unreadCount).toBe(4);
    expect(member.items.map(item => item.position)).toEqual([4, 3, 2, 1]);
  });

  it('reports the bounded preview as truncated while counts stay complete', async () => {
    const member = await readWorkspaceInbox(database, { workspaceId, userId: memberId }, { limit: 2 });
    expect(member.limit).toBe(2);
    expect(member.items.map(item => item.position)).toEqual([4, 3]);
    expect(member.truncated).toBe(true);
    expect(member.unreadTotal).toBe(4);
    expect(file(member, alphaFile).unreadCount).toBe(4);
    expect(member.unreadFileCount).toBe(1);

    const owner = await readWorkspaceInbox(database, { workspaceId, userId: ownerId }, { limit: 50 });
    expect(owner.truncated).toBe(false);
    expect(owner.items.map(item => item.position)).toEqual([4, 3]);

    const fallback = await readWorkspaceInbox(database, { workspaceId, userId: ownerId }, { limit: 0 });
    expect(fallback.limit).toBe(20);
    expect(fallback.truncated).toBe(false);
  });

  it('previews only initially live unread evidence, with canonical grouping and an exact history cursor', async () => {
    const live = (nativeId: string, ruleRevisionId = 'alpha-revision-1') =>
      ({ nativeId, ruleRevisionId, origin: 'live' as const });
    const backfill = (nativeId: string, ruleRevisionId = 'alpha-revision-1') =>
      ({ nativeId, ruleRevisionId, origin: 'backfill' as const });
    const frLane = { ...gapLane, language: 'fr' as const };
    await insertCriteria(otherLane, 'other-revision-1');
    await insertCriteria(frLane, 'gap-revision-1');
    await commitSuccess(otherLane, ['other-live'], '2026-12-16', [live('other-live', 'other-revision-1')]);
    const collidingLane = { ...alphaLane, workspaceId: otherWorkspaceId };
    await database.prepare('INSERT INTO policy_file(workspace_id, id, title, created_by) VALUES (?, ?, ?, ?)')
      .bind(otherWorkspaceId, alphaFile, 'Other tenant with the same file ID', outsiderId).run();
    await insertCriteria(collidingLane, 'alpha-revision-1');
    await commitSuccess(collidingLane, ['other-same-file-live'], '2026-12-16', [live('other-same-file-live')]);

    const firstIds = ['alpha-first-live', 'alpha-backfill-first', 'alpha-no-origin',
      'alpha-opaque-legacy', 'alpha-mixed-page'];
    await commitSuccess(alphaLane, firstIds, '2000-01-01', [
      live('alpha-first-live'), backfill('alpha-backfill-first'),
      live('alpha-opaque-legacy', 'opaque-old-rule'), live('alpha-mixed-page'),
      backfill('alpha-mixed-page', 'z-opaque-backfill-rule'),
    ]);
    await commitSuccess(alphaLane, ['alpha-first-live', 'alpha-backfill-first', 'alpha-no-origin'], '2000-01-01', [
      backfill('alpha-first-live'), live('alpha-backfill-first'), live('alpha-no-origin'),
    ]);

    // The eligible event in Alpha is now far beyond the first history page.
    await commitSuccess(alphaLane, Array.from({ length: 51 }, (_, index) => `alpha-history-${index}`), '2020-01-01');
    const tiedObservation = clock;
    const offsetObservation = new Date(tiedObservation + 500 - 5 * 60 * 60 * 1000).toISOString().replace('Z', '-05:00');
    await commitSuccess(frLane, ['gap-live-fr'], '1990-01-01', [live('gap-live-fr', 'gap-revision-1')], {
      firstObservedAt: offsetObservation,
    });
    clock = tiedObservation;
    await commitSuccess(alphaLane, ['alpha-unsafe-live'], '1980-01-01', [live('alpha-unsafe-live')], {
      sourceUrl: 'https://user:pass@example.test/',
    });
    const actor = { workspaceId, userId: ownerId };
    const receiptRows = () => database.prepare(`SELECT * FROM policy_file_event_read_receipt
      ORDER BY workspace_id, file_id, user_id, position`).all();
    const before = await receiptRows();

    await createRuntimeSettings(database).applyDocument(ownerId, NOTIFICATION_POLICY_IDENTITY, {
      ...DEFAULT_NOTIFICATION_POLICY,
      dailyCap: 1,
      quietHours: { startLocalTime: '22:00', endLocalTime: '06:00', timeZone: 'America/Toronto' },
    }, { expectedVersion: 1, reason: 'Verify delivery policy limits do not drive the local preview' });
    const previewInbox = await readWorkspaceInbox(database, actor, { includeDigestPreview: true });
    expect(previewInbox.digestPreview).toMatchObject({
      state: 'ready', limit: 20, truncated: false, coverageLimited: true,
      digestMode: 'preview-only', deliveryEnabled: false, providerEnabled: false,
    });
    expect(file(previewInbox, gapFile).coverage.state).toBe('gap');
    expect(previewInbox.digestPreview).not.toHaveProperty('dailyCap');
    expect(previewInbox.digestPreview).not.toHaveProperty('quietHours');
    const { digestPreview, ...defaultInbox } = previewInbox;
    expect(defaultInbox).toEqual(await readWorkspaceInbox(database, actor));
    const groups = digestPreview?.groups ?? [];
    expect(groups.map(group => ({
      fileId: group.fileId, items: group.items.map(item => item.nativeId),
    }))).toEqual([
      { fileId: alphaFile, items: ['alpha-unsafe-live', 'alpha-first-live'] },
      { fileId: gapFile, items: ['gap-live-fr'] },
    ]);
    expect(groups[1]?.items[0]?.firstObservedAt).toBe(offsetObservation);
    expect(groups[0]?.items[0]?.sourceUrl).toBeNull();
    expect(groups[1]?.items[0]).toMatchObject({ language: 'fr', sourceUrl: 'https://example.test/gap-live-fr' });
    const item = groups[0]?.items[1];
    expect(item).toBeDefined();
    if (!item) throw new Error('Missing exact digest event');
    expect(item).toMatchObject({
      language: 'en', source: 'gazette', eventKind: 'added',
      revisionFingerprint: 'fingerprint-alpha-first-live', sourceDate: { value: '2000-01-01', precision: 'day' },
      sourceUrl: 'https://example.test/alpha-first-live',
      historyCursor: { highWater: item.position, afterPosition: item.position + 1, filters: {} },
    });
    expect(Object.keys(item).sort()).toEqual([
      'eventId', 'eventKind', 'firstObservedAt', 'historyCursor', 'language', 'nativeId',
      'position', 'revisionFingerprint', 'source', 'sourceDate', 'sourceUrl',
    ]);
    const historyActor = { ...actor, fileId: alphaFile };
    const latestHistory = await store.listPage(historyActor);
    expect(latestHistory.events.some(event => event.eventId === item.eventId)).toBe(false);
    expect(item.historyCursor.matchHighWater).toBe(latestHistory.snapshot.matchHighWater);
    const params = new URLSearchParams({ historyCursor: JSON.stringify(item.historyCursor) });
    const history = await listPolicyFileHistoryPage(database, historyActor, params);
    expect(history.state).toBe('ready');
    expect(history.page?.events[0]?.eventId).toBe(item.eventId);

    const capped = await readWorkspaceInbox(database, actor, { includeDigestPreview: true, limit: 2 });
    expect(capped.digestPreview).toMatchObject({ state: 'ready', limit: 2, truncated: true, groups: [
      { fileId: alphaFile, items: [{ nativeId: 'alpha-unsafe-live' }] },
      { fileId: gapFile, items: [{ nativeId: 'gap-live-fr' }] },
    ] });
    const repeated = await readWorkspaceInbox(database, actor, { includeDigestPreview: true, limit: 2 });
    expect(repeated.digestPreview).toEqual(capped.digestPreview);
    expect((await receiptRows()).results).toEqual(before.results);

    await markRead(ownerId, alphaFile, [item.position]);
    const owner = await readWorkspaceInbox(database, actor, { includeDigestPreview: true });
    expect(owner.digestPreview?.groups[0]?.items.map(event => event.nativeId)).toEqual(['alpha-unsafe-live']);
    const member = await readWorkspaceInbox(database, { workspaceId, userId: memberId }, { includeDigestPreview: true });
    expect(member.digestPreview?.groups[0]?.items.map(event => event.nativeId))
      .toEqual(['alpha-unsafe-live', 'alpha-first-live']);
  }, 30_000);

  it('preserves the exact safe source citation and omits ambiguous URLs', async () => {
    const citations = [
      ['literal', 'https://EXAMPLE.test:443/source/@file?q=a%20b#Ref'],
      ['credentials', 'https://user:pass@example.test/source'],
      ['empty-userinfo', 'https://@example.test/source'],
      ['insecure', 'http://example.test/source'],
      ['relative', '//example.test/source'],
      ['missing-authority', 'https:///example.test/source'],
      ['whitespace', 'https://example.test/source\u00a0item'],
      ['tab', 'https://exam\tple.test/source'],
      ['control', 'https://example.test/source\u007fitem'],
      ['backslash', 'https://example.test\\source'],
    ] as const;
    for (const [id, sourceUrl] of citations) {
      await commitSuccess(alphaLane, [id], '2000-01-01', [
        { nativeId: id, ruleRevisionId: 'alpha-revision-1', origin: 'live' },
      ], { sourceUrl });
    }

    const inbox = await readWorkspaceInbox(database, { workspaceId, userId: ownerId }, { includeDigestPreview: true });
    expect(inbox.digestPreview?.state).toBe('ready');
    const alpha = inbox.digestPreview?.groups.find(group => group.fileId === alphaFile);
    const exposed = new Map(alpha?.items.map(item => [item.nativeId, item.sourceUrl]));
    expect(exposed.get('literal')).toBe(citations[0][1]);
    for (const [id] of citations.slice(1)) expect(exposed.get(id)).toBeNull();
  }, 30_000);

  it('reapplies access when the membership is revoked after the inbox batch', async () => {
    const revoke = database.prepare("DELETE FROM workspace_member WHERE id = 'inbox-member-member'");
    const revokedAfterInbox = new Proxy(database, {
      get(target, property, receiver) {
        if (property === 'batch') return async (statements: D1PreparedStatement[]) => {
          const result = await target.batch(statements);
          await revoke.run();
          return result;
        };
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const actor = { workspaceId, userId: memberId };
    try {
      await expect(readWorkspaceInbox(revokedAfterInbox, actor, { includeDigestPreview: true }))
        .resolves.toMatchObject({ digestPreview: { state: 'ready', groups: [] } });
      await expect(readWorkspaceInbox(database, actor, { includeDigestPreview: true }))
        .rejects.toMatchObject({ code: 'not-found' });
      await expect(readWorkspaceInbox(database, { workspaceId, userId: outsiderId }, { includeDigestPreview: true }))
        .rejects.toMatchObject({ code: 'not-found' });
    } finally {
      await database.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id)
        VALUES ('inbox-member-member', ?1, ?2, 'member')`).bind(workspaceId, memberId).run();
    }
  });

  it('keeps regular inbox reads available during a settings failure', async () => {
    const actor = { workspaceId, userId: ownerId };
    const before = await readWorkspaceInbox(database, actor);
    const settingsUnavailable = new Proxy(database, {
      get(target, property, receiver) {
        if (property === 'prepare') return (sql: string) => {
          if (sql.includes('FROM runtime_setting')) throw new Error('Fixture settings read failure');
          return target.prepare(sql);
        };
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    expect(await readWorkspaceInbox(settingsUnavailable, actor)).toEqual(before);
    const { digestPreview, ...inbox } = await readWorkspaceInbox(settingsUnavailable, actor, { includeDigestPreview: true });
    expect(inbox).toEqual(before);
    expect(digestPreview).toEqual({ state: 'unavailable', groups: [], limit: 20, truncated: false, coverageLimited: true });
  });

  it('attaches shared workflow state without changing personal unread counts or receipts', async () => {
    const actor = { workspaceId, userId: ownerId };
    const before = await readWorkspaceInbox(database, actor);
    const item = before.items.find(candidate => candidate.fileId === alphaFile);
    expect(item).toBeDefined();
    if (!item) throw new Error('Expected an unread alpha item for workflow coverage');
    const receiptRows = () => database.prepare(`SELECT * FROM policy_file_event_read_receipt
      ORDER BY workspace_id, file_id, user_id, position`).all();
    const receiptsBefore = await receiptRows();
    const snapshot = (inbox: WorkspaceInbox) => ({
      unreadTotal: inbox.unreadTotal,
      unreadFileCount: inbox.unreadFileCount,
      files: inbox.files.map(file => ({ id: file.id, unreadCount: file.unreadCount })),
      items: inbox.items.map(row => ({ fileId: row.fileId, eventId: row.eventId, position: row.position,
        readState: row.readState })),
    });

    await assignPolicyEvent(database, { ...actor, fileId: item.fileId }, {
      eventId: item.eventId, position: item.position, assigneeUserId: memberId, dueDate: '2026-12-31',
    });
    const assigned = await readWorkspaceInbox(database, actor);
    expect(snapshot(assigned)).toEqual(snapshot(before));
    const assignedItem = assigned.items.find(row => row.fileId === item.fileId && row.position === item.position);
    expect(assignedItem?.workflow).toMatchObject({
      eventId: item.eventId, position: item.position, status: 'open',
      assignee: { userId: memberId, name: 'Inbox member', eligible: true },
      dueDate: '2026-12-31', resolved: null,
    });

    await resolvePolicyEvent(database, { ...actor, fileId: item.fileId }, {
      eventId: item.eventId, position: item.position, outcome: 'Reviewed and closed',
    });
    const resolved = await readWorkspaceInbox(database, actor);
    expect(snapshot(resolved)).toEqual(snapshot(before));
    expect(resolved.items.find(row => row.fileId === item.fileId && row.position === item.position)?.workflow)
      .toMatchObject({
        status: 'resolved',
        assignee: { userId: memberId, eligible: true },
        dueDate: '2026-12-31',
        resolved: { outcome: 'Reviewed and closed', actor: { userId: ownerId, name: 'Inbox owner' } },
      });
    // Another member sees the same shared state through the same unread filter,
    // while their own unread state is untouched.
    const memberBefore = await readWorkspaceInbox(database, { workspaceId, userId: memberId });
    const memberItem = memberBefore.items.find(row => row.fileId === item.fileId && row.position === item.position);
    expect(memberItem?.workflow?.status).toBe('resolved');
    expect(memberItem?.readState).toBe('unread');

    await reopenPolicyEvent(database, { ...actor, fileId: item.fileId }, {
      eventId: item.eventId, position: item.position,
    });
    const reopened = await readWorkspaceInbox(database, actor);
    expect(snapshot(reopened)).toEqual(snapshot(before));
    const reopenedWorkflow = reopened.items.find(row => row.fileId === item.fileId && row.position === item.position)?.workflow;
    expect(reopenedWorkflow).toMatchObject({
      status: 'open', resolved: null,
      assignee: { userId: memberId, eligible: true }, dueDate: '2026-12-31',
    });
    expect(reopenedWorkflow?.history.map(entry => entry.action)).toEqual(['reopen', 'resolve', 'assign']);
    expect((await receiptRows()).results).toEqual(receiptsBefore.results);
  });

  it('reports missing workflow table as unavailable with null workflow states', async () => {
    const actor = { workspaceId, userId: ownerId };
    const normal = await readWorkspaceInbox(database, actor);
    const missing = new Proxy(database, {
      get(target, property, receiver) {
        if (property === 'prepare') return (sql: string) => {
          if (sql.includes('FROM policy_file_event_workflow')) {
            throw new Error('D1_ERROR: no such table: policy_file_event_workflow: SQLITE_ERROR');
          }
          return target.prepare(sql);
        };
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as D1Database;
    const fallback = await readWorkspaceInbox(missing, actor);
    expect(fallback.assignmentsAvailable).toBe(false);
    expect(fallback.workflowAvailable).toBe(false);
    expect(fallback.items.every(item => item.workflow === null)).toBe(true);
    expect(fallback.unreadTotal).toBe(normal.unreadTotal);
    expect(fallback.unreadFileCount).toBe(normal.unreadFileCount);
    expect(fallback.items.map(item => ({ eventId: item.eventId, position: item.position, readState: item.readState })))
      .toEqual(normal.items.map(item => ({ eventId: item.eventId, position: item.position, readState: item.readState })));
  });
});
