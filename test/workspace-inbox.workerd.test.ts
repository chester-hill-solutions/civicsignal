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
import { RequestInputError } from '../src/http';
import {
  encodeWorkspaceInboxCursor,
  parseWorkspaceInboxCursor,
  readWorkspaceInbox,
  reviewWorkspaceInboxShown,
  undoWorkspaceInboxReview,
  type WorkspaceInbox,
  type WorkspaceInboxCursor,
  type WorkspaceInboxFile,
} from '../src/web/workspace-inbox.server';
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
    expect(member.nextCursor).toMatchObject({
      workspaceId, fileId: alphaFile, position: 3, eventId: member.items[1]?.eventId,
    });
    expect(member.unreadTotal).toBe(4);
    expect(file(member, alphaFile).unreadCount).toBe(4);
    expect(member.unreadFileCount).toBe(1);

    const owner = await readWorkspaceInbox(database, { workspaceId, userId: ownerId }, { limit: 50 });
    expect(owner.truncated).toBe(false);
    expect(owner.nextCursor).toBeNull();
    expect(owner.items.map(item => item.position)).toEqual([4, 3]);

    const fallback = await readWorkspaceInbox(database, { workspaceId, userId: ownerId }, { limit: 0 });
    expect(fallback.limit).toBe(20);
    expect(fallback.truncated).toBe(false);
    expect(fallback.nextCursor).toBeNull();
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

  describe('durable paginated inbox read', () => {
    const pageOwnerId = 'inbox-paging-owner';
    const pageMemberId = 'inbox-paging-member';
    const pageOutsiderId = 'inbox-paging-outsider';
    const pageOtherUserId = 'inbox-paging-other-owner';
    const invalidCursorMessage = 'Invalid inbox cursor.';

    type SeededEvent = {
      fileId: string;
      position: number;
      eventId: string;
      firstObservedAt: string;
      nativeId?: string;
    };

    function compareText(left: string, right: string) {
      return left < right ? -1 : left > right ? 1 : 0;
    }

    function expectedOrder(events: readonly SeededEvent[]) {
      return [...events].sort((left, right) =>
        compareText(right.firstObservedAt, left.firstObservedAt)
        || right.position - left.position
        || compareText(left.fileId, right.fileId)
        || compareText(left.eventId, right.eventId));
    }

    function expectInvalidCursor(run: () => unknown, raw?: string) {
      let caught: unknown;
      try {
        run();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(RequestInputError);
      const error = caught as RequestInputError;
      expect(error.status).toBe(400);
      expect(error.message).toBe(invalidCursorMessage);
      if (raw) expect(error.message).not.toContain(raw);
    }

    function encodeRawCursor(payload: unknown) {
      return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    }

    function decodeRawCursor(token: string) {
      return JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Record<string, unknown>;
    }

    function trackingDatabase(records: Array<{ sql: string; bindCount: number; placeholderMax: number }>) {
      const actualFor = new WeakMap<object, D1PreparedStatement>();
      const wrap = (sql: string, statement: D1PreparedStatement): D1PreparedStatement => {
        const proxy = new Proxy(statement, {
          get(target, property) {
            if (property === 'bind') {
              return (...values: unknown[]) => {
                const placeholders = [...sql.matchAll(/\?(\d+)/gu)].map(match => Number(match[1]));
                records.push({
                  sql,
                  bindCount: values.length,
                  placeholderMax: placeholders.length ? Math.max(...placeholders) : 0,
                });
                const bound = target.bind(...values);
                const boundProxy = wrap(sql, bound);
                actualFor.set(boundProxy, bound);
                return boundProxy;
              };
            }
            const value = Reflect.get(target, property, target);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        actualFor.set(proxy, statement);
        return proxy;
      };
      return new Proxy(database, {
        get(target, property, receiver) {
          if (property === 'prepare') return (sql: string) => wrap(sql, target.prepare(sql));
          if (property === 'batch') return (statements: D1PreparedStatement[]) =>
            target.batch(statements.map(statement => actualFor.get(statement) ?? statement));
          const value = Reflect.get(target, property, receiver);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      }) as D1Database;
    }

    async function createWorkspace(id: string, files: string[]) {
      await database.batch([
        database.prepare('INSERT INTO workspace(id, name) VALUES (?1, ?2)').bind(id, `Paging ${id}`),
        database.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
          (?1, ?3, ?4, 'owner'), (?2, ?3, ?5, 'member')`)
          .bind(`${id}-owner`, `${id}-member`, id, pageOwnerId, pageMemberId),
        ...files.map(fileId => database.prepare(
          'INSERT INTO policy_file(workspace_id, id, title, created_by) VALUES (?1, ?2, ?3, ?4)')
          .bind(id, fileId, `Paging file ${fileId}`, pageOwnerId)),
      ]);
    }

    async function seedEvents(workspaceId: string, events: readonly SeededEvent[]) {
      if (events.length === 0) return;
      await database.batch(events.map(event => database.prepare(`INSERT INTO policy_file_event (
          event_id, workspace_id, file_id, position, source, native_id, language,
          revision_fingerprint, event_kind, first_observed_at, payload_json, provenance_json
        ) VALUES (?1, ?2, ?3, ?4, 'gazette', ?5, 'en', ?6, 'added', ?7, '{"fixture":true}', '{"adapter":"paging-test"}')`)
        .bind(event.eventId, workspaceId, event.fileId, event.position,
          event.nativeId ?? event.eventId, `fingerprint-${event.eventId}`, event.firstObservedAt)));
    }

    async function pageThrough(workspaceId: string, userId: string, limit: number) {
      const pages: WorkspaceInbox[] = [];
      let cursor: WorkspaceInboxCursor | null = null;
      for (let guard = 0; guard < 50; guard++) {
        const page = await readWorkspaceInbox(database, { workspaceId, userId }, cursor
          ? { limit, cursor: parseWorkspaceInboxCursor(encodeWorkspaceInboxCursor(cursor), workspaceId) }
          : { limit });
        pages.push(page);
        expect(page.items.length).toBeLessThanOrEqual(limit);
        if (!page.nextCursor) {
          expect(page.truncated).toBe(false);
          break;
        }
        expect(page.truncated).toBe(true);
        cursor = page.nextCursor;
      }
      expect(pages.length).toBeLessThan(50);
      return pages;
    }

    beforeAll(async () => {
      await database.prepare(`INSERT INTO user(id, name, email, email_verified) VALUES
        (?1, 'Paging owner', 'paging-owner@example.test', 1),
        (?2, 'Paging member', 'paging-member@example.test', 1),
        (?3, 'Paging outsider', 'paging-outsider@example.test', 1),
        (?4, 'Paging other owner', 'paging-other-owner@example.test', 1)`)
        .bind(pageOwnerId, pageMemberId, pageOutsiderId, pageOtherUserId).run();
    });

    it('pages deterministically across files with tied timestamps through opaque cursors', async () => {
      const workspace = 'paging-multi-workspace';
      await createWorkspace(workspace, ['paging-alpha', 'paging-beta']);
      const events: SeededEvent[] = [
        { fileId: 'paging-alpha', position: 6, eventId: 'multi-e11', firstObservedAt: '2026-12-15T12:00:00.000Z' },
        { fileId: 'paging-beta', position: 5, eventId: 'multi-e10', firstObservedAt: '2026-12-15T12:00:00.000Z' },
        { fileId: 'paging-alpha', position: 5, eventId: 'multi-e09', firstObservedAt: '2026-12-14T12:00:00.000Z' },
        { fileId: 'paging-alpha', position: 4, eventId: 'multi-e08', firstObservedAt: '2026-12-14T12:00:00.000Z' },
        { fileId: 'paging-beta', position: 4, eventId: 'multi-e07', firstObservedAt: '2026-12-14T12:00:00.000Z' },
        { fileId: 'paging-beta', position: 3, eventId: 'multi-e06', firstObservedAt: '2026-12-14T12:00:00.000Z' },
        { fileId: 'paging-alpha', position: 3, eventId: 'multi-e05', firstObservedAt: '2026-12-13T12:00:00.000Z' },
        { fileId: 'paging-alpha', position: 2, eventId: 'multi-e04', firstObservedAt: '2026-12-13T12:00:00.000Z' },
        { fileId: 'paging-beta', position: 2, eventId: 'multi-e03', firstObservedAt: '2026-12-13T12:00:00.000Z' },
        { fileId: 'paging-alpha', position: 1, eventId: 'multi-e02', firstObservedAt: '2026-12-13T12:00:00.000Z' },
        { fileId: 'paging-beta', position: 1, eventId: 'multi-e01', firstObservedAt: '2026-12-13T12:00:00.000Z' },
      ];
      await seedEvents(workspace, events);

      const pages = await pageThrough(workspace, pageOwnerId, 3);
      expect(pages.map(page => page.items.length)).toEqual([3, 3, 3, 2]);
      expect(pages.map(page => page.truncated)).toEqual([true, true, true, false]);
      expect(pages.map(page => page.nextCursor === null)).toEqual([false, false, false, true]);
      const items = pages.flatMap(page => page.items);
      expect(new Set(items.map(item => item.eventId)).size).toBe(events.length);
      const expected = expectedOrder(events);
      expect(items.map(item => ({
        eventId: item.eventId, fileId: item.fileId, position: item.position, firstObservedAt: item.firstObservedAt,
      }))).toEqual(expected.map(event => ({
        eventId: event.eventId, fileId: event.fileId, position: event.position,
        firstObservedAt: event.firstObservedAt,
      })));
      for (const page of pages) {
        expect(page.fileCount).toBe(2);
        expect(page.unreadTotal).toBe(11);
        expect(page.unreadFileCount).toBe(2);
        expect(page.limit).toBe(3);
        expect(page.files.map(row => row.id).sort()).toEqual(['paging-alpha', 'paging-beta']);
        expect(file(page, 'paging-alpha').unreadCount).toBe(6);
        expect(file(page, 'paging-beta').unreadCount).toBe(5);
      }
      const firstCursor = pages[0]?.nextCursor;
      expect(firstCursor).not.toBeNull();
      if (!firstCursor) throw new Error('Expected a first-page continuation cursor.');
      const token = encodeWorkspaceInboxCursor(firstCursor);
      expect(token).toMatch(/^[A-Za-z0-9_-]+$/u);
      expect(encodeWorkspaceInboxCursor(firstCursor)).toBe(token);
      expect(parseWorkspaceInboxCursor(token, workspace)).toEqual(firstCursor);
      expect(firstCursor).toMatchObject({
        workspaceId: workspace,
        firstObservedAt: '2026-12-14T12:00:00.000Z',
        fileId: 'paging-alpha',
        position: 5,
        eventId: 'multi-e09',
      });
    });

    it('keeps keyset pages stable under concurrent newer and older arrivals', async () => {
      const workspace = 'paging-concurrent-workspace';
      await createWorkspace(workspace, ['paging-alpha', 'paging-beta']);
      const initial: SeededEvent[] = [
        { fileId: 'paging-alpha', position: 4, eventId: 'conc-e1', firstObservedAt: '2026-12-16T10:00:00.000Z' },
        { fileId: 'paging-beta', position: 3, eventId: 'conc-e2', firstObservedAt: '2026-12-15T10:00:00.000Z' },
        { fileId: 'paging-beta', position: 2, eventId: 'conc-e3', firstObservedAt: '2026-12-14T10:00:00.000Z' },
        { fileId: 'paging-alpha', position: 3, eventId: 'conc-e4', firstObservedAt: '2026-12-12T10:00:00.000Z' },
        { fileId: 'paging-alpha', position: 2, eventId: 'conc-e5', firstObservedAt: '2026-12-11T10:00:00.000Z' },
        { fileId: 'paging-beta', position: 1, eventId: 'conc-e6', firstObservedAt: '2026-12-10T10:00:00.000Z' },
        { fileId: 'paging-alpha', position: 1, eventId: 'conc-e7', firstObservedAt: '2026-12-09T10:00:00.000Z' },
      ];
      await seedEvents(workspace, initial);
      const actor = { workspaceId: workspace, userId: pageOwnerId };
      const first = await readWorkspaceInbox(database, actor, { limit: 3 });
      expect(first.items.map(item => item.eventId)).toEqual(['conc-e1', 'conc-e2', 'conc-e3']);
      expect(first.truncated).toBe(true);
      const cursor = first.nextCursor;
      if (!cursor) throw new Error('Expected a continuation cursor after page one.');
      expect(cursor).toMatchObject({
        workspaceId: workspace,
        firstObservedAt: '2026-12-14T10:00:00.000Z',
        fileId: 'paging-beta',
        position: 2,
        eventId: 'conc-e3',
      });
      const token = encodeWorkspaceInboxCursor(cursor);

      const arrivals: SeededEvent[] = [
        // Newer than the cursor and than the first page: shifts only fresh pages.
        { fileId: 'paging-beta', position: 4, eventId: 'conc-newer', firstObservedAt: '2026-12-18T10:00:00.000Z' },
        // Tied at the cursor's firstObservedAt, but position 5 sorts before the cursor (position 2).
        { fileId: 'paging-alpha', position: 5, eventId: 'conc-before-tie', firstObservedAt: '2026-12-14T10:00:00.000Z' },
        // Strictly after the cursor tuple and interleaved into later pages.
        { fileId: 'paging-alpha', position: 6, eventId: 'conc-after-1', firstObservedAt: '2026-12-13T10:00:00.000Z' },
        { fileId: 'paging-alpha', position: 7, eventId: 'conc-after-2', firstObservedAt: '2026-12-08T10:00:00.000Z' },
      ];
      await seedEvents(workspace, arrivals);

      const continuationItems = [];
      let next: WorkspaceInboxCursor | null = parseWorkspaceInboxCursor(token, workspace);
      let pageCount = 0;
      while (next) {
        const page = await readWorkspaceInbox(database, actor, { limit: 3, cursor: next });
        pageCount += 1;
        expect(page.items.length).toBeLessThanOrEqual(3);
        expect(page.fileCount).toBe(2);
        expect(page.unreadTotal).toBe(11);
        expect(page.unreadFileCount).toBe(2);
        continuationItems.push(...page.items);
        if (!page.nextCursor) {
          expect(page.truncated).toBe(false);
          next = null;
        } else {
          expect(page.truncated).toBe(true);
          next = parseWorkspaceInboxCursor(encodeWorkspaceInboxCursor(page.nextCursor), workspace);
        }
      }
      expect(pageCount).toBe(2);
      expect(new Set(continuationItems.map(item => item.eventId)).size).toBe(continuationItems.length);
      expect(continuationItems.map(item => item.eventId)).toEqual([
        'conc-after-1', 'conc-e4', 'conc-e5',
        'conc-e6', 'conc-e7', 'conc-after-2',
      ]);
      expect(continuationItems.some(item => item.eventId === 'conc-newer')).toBe(false);
      expect(continuationItems.some(item => item.eventId === 'conc-before-tie')).toBe(false);

      // A fresh first page sees the newer arrival; the full fresh walk matches the new order.
      const freshFirst = await readWorkspaceInbox(database, actor, { limit: 3 });
      expect(freshFirst.items.map(item => item.eventId)).toEqual(['conc-newer', 'conc-e1', 'conc-e2']);
      expect(freshFirst.unreadTotal).toBe(11);
      const freshPages = await pageThrough(workspace, pageOwnerId, 3);
      expect(freshPages.flatMap(page => page.items).map(item => item.eventId))
        .toEqual(expectedOrder([...initial, ...arrivals]).map(event => event.eventId));
    });

    it('validates cursors strictly and keeps every page scoped to authorized files', async () => {
      const workspace = 'paging-tenant-workspace';
      const otherWorkspace = 'paging-tenant-other';
      await createWorkspace(workspace, ['paging-alpha', 'paging-beta']);
      const ownEvents: SeededEvent[] = [
        { fileId: 'paging-alpha', position: 3, eventId: 'tenant-own-1', firstObservedAt: '2026-12-16T10:00:00.000Z' },
        { fileId: 'paging-beta', position: 2, eventId: 'tenant-own-2', firstObservedAt: '2026-12-15T10:00:00.000Z' },
        { fileId: 'paging-alpha', position: 2, eventId: 'tenant-own-3', firstObservedAt: '2026-12-14T10:00:00.000Z' },
        { fileId: 'paging-beta', position: 1, eventId: 'tenant-own-4', firstObservedAt: '2026-12-13T10:00:00.000Z' },
        { fileId: 'paging-alpha', position: 1, eventId: 'tenant-own-5', firstObservedAt: '2026-12-12T10:00:00.000Z' },
      ];
      await seedEvents(workspace, ownEvents);
      await database.batch([
        database.prepare('INSERT INTO workspace(id, name) VALUES (?1, ?2)').bind(otherWorkspace, 'Other paging tenant'),
        database.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id)
          VALUES ('paging-tenant-other-owner', ?1, ?2, 'owner')`).bind(otherWorkspace, pageOtherUserId),
        database.prepare('INSERT INTO policy_file(workspace_id, id, title, created_by) VALUES (?1, ?2, ?3, ?4)')
          .bind(otherWorkspace, 'paging-alpha', 'Other tenant same file id', pageOtherUserId),
      ]);
      const otherEvents: SeededEvent[] = [
        { fileId: 'paging-alpha', position: 2, eventId: 'tenant-other-1', firstObservedAt: '2026-12-20T10:00:00.000Z' },
        { fileId: 'paging-alpha', position: 1, eventId: 'tenant-other-2', firstObservedAt: '2026-12-19T10:00:00.000Z' },
      ];
      await seedEvents(otherWorkspace, otherEvents);

      const member = { workspaceId: workspace, userId: pageMemberId };
      const first = await readWorkspaceInbox(database, member, { limit: 2 });
      const cursor = first.nextCursor;
      if (!cursor) throw new Error('Expected a tenant fixture continuation cursor.');
      const token = encodeWorkspaceInboxCursor(cursor);

      expect(() => parseWorkspaceInboxCursor(token, otherWorkspace)).toThrow(RequestInputError);
      expectInvalidCursor(() => parseWorkspaceInboxCursor(token, otherWorkspace), token);
      expectInvalidCursor(() => parseWorkspaceInboxCursor(token, 'another-workspace'), token);
      expect(parseWorkspaceInboxCursor(token, workspace)).toEqual(cursor);

      const payload = decodeRawCursor(token);
      expect(payload).toMatchObject({ v: 1, w: workspace });
      const tamperedPayloads: unknown[] = [
        { ...payload, v: 2 },
        { ...payload, w: otherWorkspace },
        { ...payload, p: 0 },
        { ...payload, p: -1 },
        { ...payload, p: 1.5 },
        { ...payload, p: '2' },
        { ...payload, p: 9007199254740992 },
        { ...payload, t: '' },
        { ...payload, t: 'x'.repeat(65) },
        { ...payload, t: '2026-12-14T10:00:00.000Z\u0000' },
        { ...payload, f: '' },
        { ...payload, f: 'paging-alpha\u001f' },
        { ...payload, e: '' },
        { ...payload, e: 'e'.repeat(257) },
        { ...payload, extra: true },
        { v: 1, w: workspace, t: payload.t, p: payload.p, f: payload.f },
      ];
      for (const tampered of tamperedPayloads) {
        const tamperedToken = encodeRawCursor(tampered);
        expectInvalidCursor(() => parseWorkspaceInboxCursor(tamperedToken, workspace), tamperedToken);
      }
      const reordered = encodeRawCursor({ e: payload.e, f: payload.f, p: payload.p, t: payload.t, w: payload.w, v: 1 });
      if (reordered !== token) expectInvalidCursor(() => parseWorkspaceInboxCursor(reordered, workspace), reordered);
      const malformedTokens = [
        '',
        'not-base64!',
        token + '=',
        'a'.repeat(2049),
        encodeRawCursor([]),
        encodeRawCursor({ v: 1 }),
        encodeRawCursor(null),
        Buffer.from('{not json', 'utf8').toString('base64url'),
      ];
      for (const malformed of malformedTokens) {
        expectInvalidCursor(() => parseWorkspaceInboxCursor(malformed, workspace), malformed);
      }
      const flippedToken = token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A');
      expectInvalidCursor(() => parseWorkspaceInboxCursor(flippedToken, workspace), flippedToken);
      expectInvalidCursor(() => parseWorkspaceInboxCursor(42 as unknown as string, workspace));

      // A structurally valid cursor bound to another workspace cannot be passed via options either.
      const otherFirst = await readWorkspaceInbox(database, { workspaceId: otherWorkspace, userId: pageOtherUserId }, { limit: 1 });
      if (!otherFirst.nextCursor) throw new Error('Expected other tenant continuation cursor.');
      await expect(readWorkspaceInbox(database, member, { limit: 2, cursor: otherFirst.nextCursor }))
        .rejects.toMatchObject({ name: 'RequestInputError', status: 400, message: invalidCursorMessage });

      const pages = await pageThrough(workspace, pageMemberId, 2);
      const allItems = pages.flatMap(page => page.items);
      expect(allItems.map(item => item.eventId).sort()).toEqual(ownEvents.map(event => event.eventId).sort());
      expect(allItems.some(item => item.eventId.startsWith('tenant-other-'))).toBe(false);
      expect(allItems.every(item => item.fileId === 'paging-alpha' || item.fileId === 'paging-beta')).toBe(true);
      for (const page of pages) {
        expect(page.fileCount).toBe(2);
        expect(page.unreadTotal).toBe(5);
        expect(page.unreadFileCount).toBe(2);
        expect(page.files.map(row => row.id).sort()).toEqual(['paging-alpha', 'paging-beta']);
      }

      await expect(readWorkspaceInbox(database, { workspaceId: workspace, userId: pageOutsiderId }, { cursor }))
        .rejects.toMatchObject({ code: 'not-found' });
      await expect(readWorkspaceInbox(database, { workspaceId: otherWorkspace, userId: pageOwnerId }, { cursor }))
        .rejects.toMatchObject({ code: 'not-found' });

      const membershipId = `${workspace}-member`;
      try {
        await database.prepare('DELETE FROM workspace_member WHERE id = ?1').bind(membershipId).run();
        await expect(readWorkspaceInbox(database, member, { cursor }))
          .rejects.toMatchObject({ code: 'not-found' });
      } finally {
        await database.prepare(`INSERT OR IGNORE INTO workspace_member(id, workspace_id, user_id, role_id)
          VALUES (?1, ?2, ?3, 'member')`).bind(membershipId, workspace, pageMemberId).run();
      }
      // Revoking the read capability alone also invalidates continuation.
      const overrideId = `${workspace}-member-read-denied`;
      try {
        await database.prepare(`INSERT INTO workspace_feature_permission
          (id, workspace_id, role_id, feature_id, allowed)
          VALUES (?1, ?2, 'member', 'workspace.read', 0)`).bind(overrideId, workspace).run();
        await expect(readWorkspaceInbox(database, member, { cursor }))
          .rejects.toMatchObject({ code: 'not-found' });
      } finally {
        await database.prepare('DELETE FROM workspace_feature_permission WHERE id = ?1').bind(overrideId).run();
      }
      const restored = await readWorkspaceInbox(database, member, { cursor });
      expect(restored.items.map(item => item.eventId))
        .toEqual(['tenant-own-3', 'tenant-own-4', 'tenant-own-5']);
    });

    it('attaches workflow state on later pages and preserves missing-table fallback', async () => {
      const workspace = 'paging-workflow-workspace';
      await createWorkspace(workspace, ['paging-alpha', 'paging-beta']);
      const events: SeededEvent[] = [
        { fileId: 'paging-alpha', position: 3, eventId: 'workflow-e1', firstObservedAt: '2026-12-16T10:00:00.000Z' },
        { fileId: 'paging-beta', position: 2, eventId: 'workflow-e2', firstObservedAt: '2026-12-15T10:00:00.000Z' },
        { fileId: 'paging-alpha', position: 2, eventId: 'workflow-e3', firstObservedAt: '2026-12-14T10:00:00.000Z' },
        { fileId: 'paging-beta', position: 1, eventId: 'workflow-e4', firstObservedAt: '2026-12-13T10:00:00.000Z' },
        { fileId: 'paging-alpha', position: 1, eventId: 'workflow-e5', firstObservedAt: '2026-12-12T10:00:00.000Z' },
      ];
      await seedEvents(workspace, events);
      const actor = { workspaceId: workspace, userId: pageOwnerId };
      const page1Before = await readWorkspaceInbox(database, actor, { limit: 2 });
      expect(page1Before.items.map(item => item.eventId)).toEqual(['workflow-e1', 'workflow-e2']);
      const page1Cursor = page1Before.nextCursor;
      if (!page1Cursor) throw new Error('Expected workflow fixture continuation cursor.');
      const cursor = parseWorkspaceInboxCursor(encodeWorkspaceInboxCursor(page1Cursor), workspace);
      const page2Before = await readWorkspaceInbox(database, actor, { limit: 2, cursor });
      const target = page2Before.items[0];
      if (!target) throw new Error('Expected a target event on page two.');
      expect(target.eventId).toBe('workflow-e3');
      expect(target.workflow).toMatchObject({ status: 'open', assignee: null, dueDate: null, history: [] });

      await assignPolicyEvent(database, { ...actor, fileId: target.fileId }, {
        eventId: target.eventId, position: target.position, assigneeUserId: pageMemberId, dueDate: '2026-12-31',
      });
      const page1Assigned = await readWorkspaceInbox(database, actor, { limit: 2 });
      expect(page1Assigned.items).toEqual(page1Before.items);
      const page2Assigned = await readWorkspaceInbox(database, actor, { limit: 2, cursor });
      expect(page2Assigned.items.find(item => item.eventId === target.eventId)?.workflow).toMatchObject({
        eventId: target.eventId,
        position: target.position,
        status: 'open',
        assignee: { userId: pageMemberId, name: 'Paging member', eligible: true },
        dueDate: '2026-12-31',
        resolved: null,
      });

      await resolvePolicyEvent(database, { ...actor, fileId: target.fileId }, {
        eventId: target.eventId, position: target.position, outcome: 'Reviewed on page two',
      });
      const page1Resolved = await readWorkspaceInbox(database, actor, { limit: 2 });
      expect(page1Resolved.items).toEqual(page1Before.items);
      const page2Resolved = await readWorkspaceInbox(database, actor, { limit: 2, cursor });
      expect(page2Resolved.items.find(item => item.eventId === target.eventId)?.workflow).toMatchObject({
        status: 'resolved',
        assignee: { userId: pageMemberId, name: 'Paging member', eligible: true },
        resolved: { outcome: 'Reviewed on page two', actor: { userId: pageOwnerId } },
      });
      expect(page2Resolved.items.find(item => item.eventId !== target.eventId)?.workflow).toMatchObject({
        status: 'open', assignee: null, history: [],
      });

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
      const fallback = await readWorkspaceInbox(missing, actor, { limit: 2, cursor });
      expect(fallback.assignmentsAvailable).toBe(false);
      expect(fallback.workflowAvailable).toBe(false);
      expect(fallback.items.every(item => item.workflow === null)).toBe(true);
      expect(fallback.unreadTotal).toBe(5);
      expect(fallback.unreadFileCount).toBe(2);
      expect(fallback.nextCursor).toEqual(page2Resolved.nextCursor);
      expect(fallback.items.map(item => ({ eventId: item.eventId, position: item.position, readState: item.readState })))
        .toEqual(page2Resolved.items.map(item => ({ eventId: item.eventId, position: item.position, readState: item.readState })));
    });

    it('pages read-only and keeps personal unread totals truthful after marking read', async () => {
      const workspace = 'paging-read-workspace';
      await createWorkspace(workspace, ['paging-alpha', 'paging-beta']);
      const events: SeededEvent[] = [
        { fileId: 'paging-alpha', position: 4, eventId: 'read-a4', firstObservedAt: '2026-12-16T10:00:00.000Z' },
        { fileId: 'paging-alpha', position: 3, eventId: 'read-a3', firstObservedAt: '2026-12-15T10:00:00.000Z' },
        { fileId: 'paging-beta', position: 2, eventId: 'read-b2', firstObservedAt: '2026-12-14T10:00:00.000Z' },
        { fileId: 'paging-beta', position: 1, eventId: 'read-b1', firstObservedAt: '2026-12-11T10:00:00.000Z' },
        { fileId: 'paging-alpha', position: 2, eventId: 'read-a2', firstObservedAt: '2026-12-10T10:00:00.000Z' },
        { fileId: 'paging-alpha', position: 1, eventId: 'read-a1', firstObservedAt: '2026-12-09T10:00:00.000Z' },
      ];
      await seedEvents(workspace, events);
      const owner = { workspaceId: workspace, userId: pageOwnerId };
      const member = { workspaceId: workspace, userId: pageMemberId };
      const tableRows = async () => {
        const receipts = await database.prepare(`SELECT * FROM policy_file_event_read_receipt
          WHERE workspace_id = ?1 ORDER BY user_id, file_id, position`).bind(workspace).all();
        const workflow = await database.prepare(`SELECT * FROM policy_file_event_workflow
          WHERE workspace_id = ?1 ORDER BY sequence`).bind(workspace).all();
        return { receipts: receipts.results, workflow: workflow.results };
      };
      const before = await tableRows();
      const pages = await pageThrough(workspace, pageOwnerId, 2);
      expect(pages.flatMap(page => page.items).map(item => item.eventId))
        .toEqual(['read-a4', 'read-a3', 'read-b2', 'read-b1', 'read-a2', 'read-a1']);
      expect(await tableRows()).toEqual(before);

      const page1Cursor = pages[0]?.nextCursor;
      if (!page1Cursor) throw new Error('Expected read fixture first-page cursor.');
      const snapshot = await store.listPage({ workspaceId: workspace, fileId: 'paging-alpha', userId: pageOwnerId, limit: 50 });
      const marked = await store.markRead({ userId: pageOwnerId, snapshot: snapshot.snapshot, positions: [4, 3] });
      expect(marked.insertedCount).toBe(2);
      const afterMark = await tableRows();
      expect(afterMark.workflow).toEqual(before.workflow);
      expect(afterMark.receipts).toHaveLength(2);

      const ownerFirst = await readWorkspaceInbox(database, owner, { limit: 2 });
      // Marking position 4 moves the member's high-water for alpha to 4, so alpha's lower positions are read too.
      expect(ownerFirst.unreadTotal).toBe(2);
      expect(ownerFirst.unreadFileCount).toBe(1);
      expect(file(ownerFirst, 'paging-alpha').unreadCount).toBe(0);
      expect(file(ownerFirst, 'paging-beta').unreadCount).toBe(2);
      expect(ownerFirst.items.map(item => item.eventId)).toEqual(['read-b2', 'read-b1']);
      expect(ownerFirst.truncated).toBe(false);
      expect(ownerFirst.nextCursor).toBeNull();

      // Continuing from the old page-one cursor after marking its rows read skips nothing after the cursor.
      const continuationItems = [];
      let cursor: WorkspaceInboxCursor | null = parseWorkspaceInboxCursor(
        encodeWorkspaceInboxCursor(page1Cursor), workspace);
      while (cursor) {
        const page = await readWorkspaceInbox(database, owner, { limit: 2, cursor });
        continuationItems.push(...page.items.map(item => item.eventId));
        cursor = page.nextCursor
          ? parseWorkspaceInboxCursor(encodeWorkspaceInboxCursor(page.nextCursor), workspace)
          : null;
      }
      expect(continuationItems).toEqual(['read-b2', 'read-b1']);

      const memberPages = await pageThrough(workspace, pageMemberId, 2);
      const memberItems = memberPages.flatMap(page => page.items);
      expect(memberItems.map(item => item.eventId))
        .toEqual(['read-a4', 'read-a3', 'read-b2', 'read-b1', 'read-a2', 'read-a1']);
      for (const page of memberPages) {
        expect(page.unreadTotal).toBe(6);
        expect(page.unreadFileCount).toBe(2);
        expect(file(page, 'paging-alpha').unreadCount).toBe(4);
        expect(file(page, 'paging-beta').unreadCount).toBe(2);
      }
      expect(await tableRows()).toEqual(afterMark);
    });

    it('keeps digest preview identical with and without a cursor on the home fixtures', async () => {
      const actor = { workspaceId, userId: ownerId };
      const receiptRows = () => database.prepare(`SELECT * FROM policy_file_event_read_receipt
        ORDER BY workspace_id, file_id, user_id, position`).all();
      const receiptsBefore = await receiptRows();
      const first = await readWorkspaceInbox(database, actor, { includeDigestPreview: true, limit: 2 });
      expect(first.truncated).toBe(true);
      if (!first.nextCursor) throw new Error('Expected main fixture cursor for digest preview comparison.');
      const cursor = parseWorkspaceInboxCursor(encodeWorkspaceInboxCursor(first.nextCursor), workspaceId);
      const withCursor = await readWorkspaceInbox(database, actor, {
        includeDigestPreview: true, limit: 2, cursor,
      });
      expect(withCursor.digestPreview).toEqual(first.digestPreview);
      expect(withCursor.digestPreview).toMatchObject({ state: 'ready', limit: 2 });
      expect(withCursor.items.map(item => item.eventId))
        .not.toEqual(first.items.map(item => item.eventId));
      expect(withCursor.unreadTotal).toBe(first.unreadTotal);
      expect(withCursor.unreadFileCount).toBe(first.unreadFileCount);
      expect(withCursor.files).toEqual(first.files);
      expect((await receiptRows()).results).toEqual(receiptsBefore.results);
    });

    it('bounds D1 bind parameters and clamps page size on cursor pages', async () => {
      const workspace = 'paging-bind-workspace';
      await createWorkspace(workspace, ['paging-alpha', 'paging-beta']);
      const events: SeededEvent[] = [
        { fileId: 'paging-alpha', position: 2, eventId: 'bind-e4', firstObservedAt: '2026-12-16T10:00:00.000Z' },
        { fileId: 'paging-beta', position: 2, eventId: 'bind-e3', firstObservedAt: '2026-12-15T10:00:00.000Z' },
        { fileId: 'paging-alpha', position: 1, eventId: 'bind-e2', firstObservedAt: '2026-12-14T10:00:00.000Z' },
        { fileId: 'paging-beta', position: 1, eventId: 'bind-e1', firstObservedAt: '2026-12-13T10:00:00.000Z' },
      ];
      await seedEvents(workspace, events);
      const actor = { workspaceId: workspace, userId: pageOwnerId };
      const first = await readWorkspaceInbox(database, actor, { limit: 2 });
      if (!first.nextCursor) throw new Error('Expected bind fixture continuation cursor.');
      const cursor = parseWorkspaceInboxCursor(encodeWorkspaceInboxCursor(first.nextCursor), workspace);

      const records: Array<{ sql: string; bindCount: number; placeholderMax: number }> = [];
      const counted = trackingDatabase(records);
      const clamped = await readWorkspaceInbox(counted, actor, { limit: 100, cursor });
      expect(clamped.limit).toBe(50);
      expect(clamped.items.length).toBeLessThanOrEqual(50);
      const itemQueries = records.filter(record => record.sql.includes('ORDER BY firstObservedAt DESC'));
      expect(itemQueries).toHaveLength(1);
      expect(itemQueries[0]).toMatchObject({ bindCount: 7, placeholderMax: 7 });
      expect(itemQueries[0]?.sql).toContain('event.first_observed_at < ?4');
      expect(records.every(record => record.bindCount <= 16 && record.placeholderMax <= 16)).toBe(true);

      records.length = 0;
      const fresh = await readWorkspaceInbox(counted, actor, { limit: 100 });
      expect(fresh.limit).toBe(50);
      const freshItemQueries = records.filter(record => record.sql.includes('ORDER BY firstObservedAt DESC'));
      expect(freshItemQueries).toHaveLength(1);
      expect(freshItemQueries[0]).toMatchObject({ bindCount: 3, placeholderMax: 3 });
      expect(freshItemQueries[0]?.sql).not.toContain('event.first_observed_at < ?4');
      expect(records.every(record => record.bindCount <= 16 && record.placeholderMax <= 16)).toBe(true);
    }, 30_000);
  });
});

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('workspace inbox shown-set review and undo in local Workerd D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let store: ReturnType<typeof createPolicyFileEventStore>;
  let clock = Date.parse('2026-12-16T12:00:00.000Z');

  const ownerId = 'review-owner';
  const memberId = 'review-member';
  const outsiderId = 'review-outsider';

  type SeededEvent = {
    fileId: string;
    position: number;
    eventId: string;
    firstObservedAt: string;
    nativeId?: string;
  };

  async function createReviewWorkspace(id: string, files: string[]) {
    await database.batch([
      database.prepare('INSERT INTO workspace(id, name) VALUES (?1, ?2)').bind(id, `Review ${id}`),
      database.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
        (?1, ?3, ?4, 'owner'), (?2, ?3, ?5, 'member')`)
        .bind(`${id}-owner`, `${id}-member`, id, ownerId, memberId),
      ...files.map(fileId => database.prepare(
        'INSERT INTO policy_file(workspace_id, id, title, created_by) VALUES (?1, ?2, ?3, ?4)')
        .bind(id, fileId, `Review file ${fileId}`, ownerId)),
    ]);
  }

  async function createOtherWorkspace(id: string, files: string[]) {
    await database.batch([
      database.prepare('INSERT INTO workspace(id, name) VALUES (?1, ?2)').bind(id, `Review other ${id}`),
      database.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
        (?1, ?2, ?3, 'owner')`).bind(`${id}-outsider`, id, outsiderId),
      ...files.map(fileId => database.prepare(
        'INSERT INTO policy_file(workspace_id, id, title, created_by) VALUES (?1, ?2, ?3, ?4)')
        .bind(id, fileId, `Other review file ${fileId}`, outsiderId)),
    ]);
  }

  async function seedEvents(workspaceId: string, events: readonly SeededEvent[]) {
    if (events.length === 0) return;
    await database.batch(events.map(event => database.prepare(`INSERT INTO policy_file_event (
        event_id, workspace_id, file_id, position, source, native_id, language,
        revision_fingerprint, event_kind, first_observed_at, payload_json, provenance_json
      ) VALUES (?1, ?2, ?3, ?4, 'gazette', ?5, 'en', ?6, 'added', ?7, '{"fixture":true}', '{"adapter":"review-test"}')`)
      .bind(event.eventId, workspaceId, event.fileId, event.position,
        event.nativeId ?? event.eventId, `fingerprint-${event.eventId}`, event.firstObservedAt)));
  }

  async function insertCriterionRevision(workspaceId: string, fileId: string, revisionId: string) {
    await database.prepare(`INSERT INTO policy_file_criteria_revision
      (workspace_id, file_id, revision_id, sequence, previous_revision_id, criteria_json, origin,
        actor_user_id, created_at, reason, operation_id)
      VALUES (?1, ?2, ?3, 1, NULL, ?4, 'setup', ?5, ?6, 'Review fixture', ?3)`)
      .bind(workspaceId, fileId, revisionId, JSON.stringify({ termEn: 'clean', termFr: '' }),
        ownerId, '2026-12-16T12:00:00.000Z').run();
  }

  async function commitLive(workspaceId: string, fileId: string, nativeIds: string[], ruleRevisionId: string) {
    const lane: PolicyFileSourceLane = {
      workspaceId, fileId, source: 'gazette', language: 'en', partition: 'regular',
    };
    const state = await store.readSourceLane(lane);
    const now = clock;
    const lease = await store.reserveSourcePage({ ...lane, expectedCursor: state?.cursor ?? null,
      expectedLaneVersion: state?.laneVersion ?? 0, ruleVersion: state?.ruleVersion ?? 1,
      now, leaseMilliseconds: 60_000 });
    if (!lease) throw new Error('Expected a review fixture source lease.');
    const nextCursor = `review-live-cursor-${now}`;
    const firstObservedAt = new Date(now + 500).toISOString();
    const events: PolicyFileEventInput[] = nativeIds.map(nativeId => ({
      source: 'gazette', nativeId, language: 'en', revisionFingerprint: `fingerprint-${nativeId}`,
      eventKind: 'added', jurisdiction: 'federal', session: '45-1',
      sourceUrl: `https://example.test/${nativeId}`,
      published: { value: '2026-12-10', precision: 'day', timezone: null },
      effective: null, event: null, firstObservedAt, predecessorFingerprint: null,
      payload: { label: `Source item ${nativeId}` }, before: null, after: null,
      provenance: { adapter: 'review-test' },
    }));
    const matches: PolicyFileEventMatchInput[] = nativeIds.map(nativeId => ({
      workspaceId, fileId, source: 'gazette', language: 'en', nativeId,
      revisionFingerprint: `fingerprint-${nativeId}`, eventKind: 'added',
      ruleRevisionId, reasonCodes: ['watch-term-after'], origin: 'live',
    }));
    await store.commitSourcePage({
      lease, nextCursor, events, matches,
      observation: {
        runId: `review-run-${now}`, pageId: `review-page-${now}`,
        cursorStart: state?.cursor ?? null, cursorEnd: nextCursor,
        startedAt: new Date(now).toISOString(), endedAt: new Date(now + 1000).toISOString(),
        outcome: 'success', coverageThrough: '2026-12-16', knownGaps: [],
        officialHeadEvidence: { fixture: 'source-reported head' }, runComplete: true,
      },
      now: now + 1,
    });
    clock += 60_000;
  }

  async function pageThrough(workspaceId: string, userId: string, limit: number) {
    const pages: WorkspaceInbox[] = [];
    let cursor: WorkspaceInboxCursor | null = null;
    for (let guard = 0; guard < 50; guard += 1) {
      const page = await readWorkspaceInbox(database, { workspaceId, userId }, cursor
        ? { limit, cursor: parseWorkspaceInboxCursor(encodeWorkspaceInboxCursor(cursor), workspaceId) }
        : { limit });
      pages.push(page);
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return pages;
  }

  function trackingDatabase(records: Array<{ sql: string; bindCount: number; placeholderMax: number }>) {
    const actualFor = new WeakMap<object, D1PreparedStatement>();
    const wrap = (sql: string, statement: D1PreparedStatement): D1PreparedStatement => {
      const proxy = new Proxy(statement, {
        get(target, property) {
          if (property === 'bind') {
            return (...values: unknown[]) => {
              const placeholders = [...sql.matchAll(/\?(\d+)/gu)].map(match => Number(match[1]));
              records.push({
                sql,
                bindCount: values.length,
                placeholderMax: placeholders.length ? Math.max(...placeholders) : 0,
              });
              const bound = target.bind(...values);
              const boundProxy = wrap(sql, bound);
              actualFor.set(boundProxy, bound);
              return boundProxy;
            };
          }
          const value = Reflect.get(target, property, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      actualFor.set(proxy, statement);
      return proxy;
    };
    return new Proxy(database, {
      get(target, property, receiver) {
        if (property === 'prepare') return (sql: string) => wrap(sql, target.prepare(sql));
        if (property === 'batch') return (statements: D1PreparedStatement[]) =>
          target.batch(statements.map(statement => actualFor.get(statement) ?? statement));
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as D1Database;
  }

  function missingReviewTablesProxy() {
    return new Proxy(database, {
      get(target, property, receiver) {
        if (property === 'prepare') return (sql: string) => {
          if (sql.includes('policy_file_event_read_review')) {
            throw new Error('D1_ERROR: no such table: policy_file_event_read_review: SQLITE_ERROR');
          }
          return target.prepare(sql);
        };
        const value: unknown = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as D1Database;
  }

  beforeAll(async () => {
    const name = 'workspace-inbox-review-workerd-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(database);
    store = createPolicyFileEventStore(database);
    await database.prepare(`INSERT INTO user(id, name, email, email_verified) VALUES
      (?1, 'Review owner', 'review-owner@example.test', 1),
      (?2, 'Review member', 'review-member@example.test', 1),
      (?3, 'Review outsider', 'review-outsider@example.test', 1)`)
      .bind(ownerId, memberId, outsiderId).run();
  }, 120_000);

  afterAll(async () => { await worker?.dispose(); });

  it('marks only the exact shown set read without writing legacy receipts and counts already-read events truthfully', async () => {
    const workspaceId = 'rw-exact';
    const fa = 'rw-exact-a';
    const fb = 'rw-exact-b';
    await createReviewWorkspace(workspaceId, [fa, fb]);
    await seedEvents(workspaceId, [
      { fileId: fa, position: 1, eventId: 'exact-a1', firstObservedAt: '2026-12-10T10:00:00.000Z' },
      { fileId: fa, position: 2, eventId: 'exact-a2', firstObservedAt: '2026-12-11T10:00:00.000Z' },
      { fileId: fa, position: 3, eventId: 'exact-a3', firstObservedAt: '2026-12-12T10:00:00.000Z' },
      { fileId: fa, position: 4, eventId: 'exact-a4', firstObservedAt: '2026-12-13T10:00:00.000Z' },
      { fileId: fb, position: 1, eventId: 'exact-b1', firstObservedAt: '2026-12-10T11:00:00.000Z' },
      { fileId: fb, position: 2, eventId: 'exact-b2', firstObservedAt: '2026-12-11T11:00:00.000Z' },
    ]);
    const aPage = await store.listPage({ workspaceId, fileId: fa, userId: ownerId, limit: 50 });
    await store.markRead({ userId: ownerId, snapshot: aPage.snapshot, positions: [1],
      readAt: '2026-12-14T00:00:00.000Z' });
    const receiptRows = () => database.prepare(`SELECT * FROM policy_file_event_read_receipt
      WHERE workspace_id = ?1 ORDER BY user_id, file_id, position`).bind(workspaceId).all();
    const receiptsBefore = await receiptRows();

    const ownerActor = { workspaceId, userId: ownerId };
    const before = await readWorkspaceInbox(database, ownerActor);
    expect(before.reviewAvailable).toBe(true);
    expect(before.unreadTotal).toBe(5);
    expect(file(before, fa).unreadCount).toBe(3);
    expect(file(before, fb).unreadCount).toBe(2);

    const first = await reviewWorkspaceInboxShown(database, ownerActor, {
      items: [
        { fileId: fa, position: 3, eventId: 'exact-a3' },
        { fileId: fb, position: 2, eventId: 'exact-b2' },
      ],
    }, { now: '2026-12-18T10:00:00.000Z', reviewId: 'review-exact-1' });
    expect(first).toEqual({
      state: 'success', reviewId: 'review-exact-1', capturedAt: '2026-12-18T10:00:00.000Z',
      shownCount: 2, newlyReadCount: 2, alreadyReadCount: 0,
    });

    const after = await readWorkspaceInbox(database, ownerActor);
    expect(after.unreadTotal).toBe(3);
    expect(after.unreadFileCount).toBe(2);
    expect(file(after, fa).unreadCount).toBe(2);
    expect(file(after, fb).unreadCount).toBe(1);
    expect(after.items.map(item => item.eventId).sort()).toEqual(['exact-a2', 'exact-a4', 'exact-b1']);
    expect((await receiptRows()).results).toEqual(receiptsBefore.results);
    const reviewRows = await database.prepare(`SELECT review_id, kind, shown_count, captured_at
      FROM policy_file_event_read_review WHERE review_id = 'review-exact-1'`).all();
    expect(reviewRows.results).toEqual([{
      review_id: 'review-exact-1', kind: 'inbox-shown', shown_count: 2, captured_at: '2026-12-18T10:00:00.000Z',
    }]);
    const eventRows = await database.prepare(`SELECT file_id, position, event_id
      FROM policy_file_event_read_review_event WHERE review_id = 'review-exact-1'
      ORDER BY file_id, position`).all();
    expect(eventRows.results).toEqual([
      { file_id: fa, position: 3, event_id: 'exact-a3' },
      { file_id: fb, position: 2, event_id: 'exact-b2' },
    ]);

    const second = await reviewWorkspaceInboxShown(database, ownerActor, {
      items: [
        { fileId: fa, position: 1, eventId: 'exact-a1' },
        { fileId: fb, position: 1, eventId: 'exact-b1' },
      ],
    }, { now: '2026-12-18T10:05:00.000Z', reviewId: 'review-exact-2' });
    expect(second).toEqual({
      state: 'success', reviewId: 'review-exact-2', capturedAt: '2026-12-18T10:05:00.000Z',
      shownCount: 2, newlyReadCount: 1, alreadyReadCount: 1,
    });
    const afterSecond = await readWorkspaceInbox(database, ownerActor);
    expect(afterSecond.unreadTotal).toBe(2);
    expect(file(afterSecond, fa).unreadCount).toBe(2);
    expect(file(afterSecond, fb).unreadCount).toBe(0);
    expect(afterSecond.items.map(item => item.eventId).sort()).toEqual(['exact-a2', 'exact-a4']);
    expect((await receiptRows()).results).toEqual(receiptsBefore.results);

    const member = await readWorkspaceInbox(database, { workspaceId, userId: memberId });
    expect(member.unreadTotal).toBe(6);
    expect(file(member, fa).unreadCount).toBe(4);
    expect(file(member, fb).unreadCount).toBe(2);
  });

  it('keeps events arriving after capture unread and restores only reviewed events on undo', async () => {
    const workspaceId = 'rw-arrive';
    const fa = 'rw-arrive-a';
    const fb = 'rw-arrive-b';
    await createReviewWorkspace(workspaceId, [fa, fb]);
    await seedEvents(workspaceId, [
      { fileId: fa, position: 1, eventId: 'arrive-a1', firstObservedAt: '2026-12-10T10:00:00.000Z' },
      { fileId: fa, position: 2, eventId: 'arrive-a2', firstObservedAt: '2026-12-12T10:00:00.000Z' },
      { fileId: fb, position: 1, eventId: 'arrive-b1', firstObservedAt: '2026-12-11T10:00:00.000Z' },
    ]);
    const actor = { workspaceId, userId: ownerId };
    const capturedPage = await readWorkspaceInbox(database, actor, { limit: 2 });
    expect(capturedPage.items.map(item => item.eventId)).toEqual(['arrive-a2', 'arrive-b1']);
    const capturedCursor = capturedPage.nextCursor;
    expect(capturedCursor).not.toBeNull();
    const capturedItems = capturedPage.items.map(item => ({
      fileId: item.fileId, position: item.position, eventId: item.eventId,
    }));

    await assignPolicyEvent(database, { ...actor, fileId: fa }, {
      eventId: 'arrive-a2', position: 2, assigneeUserId: memberId, dueDate: '2026-12-31',
    });
    const workflowRows = () => database.prepare(`SELECT sequence, workspace_id, file_id, event_id, position, action,
      assignee_user_id, backup_user_id, due_date, outcome, actor_user_id, created_at
      FROM policy_file_event_workflow WHERE workspace_id = ?1 ORDER BY sequence`).bind(workspaceId).all();
    const workflowBefore = await workflowRows();

    await seedEvents(workspaceId, [
      { fileId: fa, position: 3, eventId: 'arrive-a3', firstObservedAt: '2026-12-13T10:00:00.000Z' },
      { fileId: fb, position: 2, eventId: 'arrive-b2', firstObservedAt: '2026-12-09T10:00:00.000Z' },
    ]);
    const reviewed = await reviewWorkspaceInboxShown(database, actor, { items: capturedItems }, {
      now: '2026-12-18T10:00:00.000Z', reviewId: 'review-arrive-1',
    });
    expect(reviewed).toMatchObject({ state: 'success', shownCount: 2, newlyReadCount: 2, alreadyReadCount: 0 });

    const after = await readWorkspaceInbox(database, actor);
    expect(after.unreadTotal).toBe(3);
    expect(after.unreadFileCount).toBe(2);
    expect(file(after, fa).unreadCount).toBe(2);
    expect(file(after, fb).unreadCount).toBe(1);
    expect(after.items.map(item => item.eventId).sort()).toEqual(['arrive-a1', 'arrive-a3', 'arrive-b2']);

    const freshPages = await pageThrough(workspaceId, ownerId, 2);
    expect(freshPages.flatMap(page => page.items.map(item => item.eventId)))
      .toEqual(['arrive-a3', 'arrive-a1', 'arrive-b2']);
    expect(freshPages.every(page => page.unreadTotal === 3 && page.unreadFileCount === 2)).toBe(true);
    const continued = await readWorkspaceInbox(database, actor, {
      limit: 2, cursor: parseWorkspaceInboxCursor(encodeWorkspaceInboxCursor(capturedCursor!), workspaceId),
    });
    expect(continued.items.map(item => item.eventId)).toEqual(['arrive-a1', 'arrive-b2']);
    expect(continued.nextCursor).toBeNull();

    const historyA = await store.listPage({ workspaceId, fileId: fa, userId: ownerId, limit: 100 });
    expect(historyA.events.find(event => event.eventId === 'arrive-a2')?.readAt).toBe('2026-12-18T10:00:00.000Z');
    expect(historyA.events.find(event => event.eventId === 'arrive-a3')?.readAt).toBeNull();
    expect(historyA.events.find(event => event.eventId === 'arrive-a1')?.readAt).toBeNull();
    const historyB = await store.listPage({ workspaceId, fileId: fb, userId: ownerId, limit: 100 });
    expect(historyB.events.find(event => event.eventId === 'arrive-b1')?.readAt).toBe('2026-12-18T10:00:00.000Z');
    expect(historyB.events.find(event => event.eventId === 'arrive-b2')?.readAt).toBeNull();

    const undone = await undoWorkspaceInboxReview(database, actor, 'review-arrive-1', {
      now: '2026-12-18T10:05:00.000Z',
    });
    expect(undone).toEqual({
      state: 'undone', reviewId: 'review-arrive-1', undoneAt: '2026-12-18T10:05:00.000Z', restoredCount: 2,
    });
    const restored = await readWorkspaceInbox(database, actor);
    expect(restored.unreadTotal).toBe(5);
    expect(restored.unreadFileCount).toBe(2);
    expect(file(restored, fa).unreadCount).toBe(3);
    expect(file(restored, fb).unreadCount).toBe(2);
    expect(restored.items.map(item => item.eventId).sort())
      .toEqual(['arrive-a1', 'arrive-a2', 'arrive-a3', 'arrive-b1', 'arrive-b2']);
    const restoredItem = restored.items.find(item => item.eventId === 'arrive-a2');
    expect(restoredItem?.workflow).toMatchObject({
      eventId: 'arrive-a2', position: 2, status: 'open', dueDate: '2026-12-31',
      assignee: { userId: memberId, name: 'Review member' },
    });
    expect((await workflowRows()).results).toEqual(workflowBefore.results);
    expect((await store.listPage({ workspaceId, fileId: fa, userId: ownerId, limit: 100 }))
      .events.find(event => event.eventId === 'arrive-a2')?.readAt).toBeNull();
    expect((await store.listPage({ workspaceId, fileId: fb, userId: ownerId, limit: 100 }))
      .events.find(event => event.eventId === 'arrive-b1')?.readAt).toBeNull();

    const again = await undoWorkspaceInboxReview(database, actor, 'review-arrive-1', {
      now: '2026-12-18T10:10:00.000Z',
    });
    expect(again).toEqual({
      state: 'already-undone', reviewId: 'review-arrive-1', undoneAt: '2026-12-18T10:05:00.000Z', restoredCount: 0,
    });
    const undoRows = await database.prepare(
      `SELECT COUNT(*) AS count FROM policy_file_event_read_review_undo WHERE review_id = 'review-arrive-1'`,
    ).first<{ count: number }>();
    expect(Number(undoRows?.count ?? 0)).toBe(1);
  });

  it('reviews only shown cursor pages without clearing other pages or files and keeps totals exact', async () => {
    const workspaceId = 'rw-cursor';
    const ca = 'rw-cursor-a';
    const cb = 'rw-cursor-b';
    await createReviewWorkspace(workspaceId, [ca, cb]);
    await seedEvents(workspaceId, [
      { fileId: ca, position: 3, eventId: 'cursor-e1', firstObservedAt: '2026-12-16T12:00:00.000Z' },
      { fileId: cb, position: 2, eventId: 'cursor-e2', firstObservedAt: '2026-12-16T11:00:00.000Z' },
      { fileId: ca, position: 2, eventId: 'cursor-e3', firstObservedAt: '2026-12-16T10:00:00.000Z' },
      { fileId: cb, position: 1, eventId: 'cursor-e4', firstObservedAt: '2026-12-16T09:00:00.000Z' },
      { fileId: ca, position: 1, eventId: 'cursor-e5', firstObservedAt: '2026-12-16T08:00:00.000Z' },
    ]);
    const actor = { workspaceId, userId: ownerId };
    const pages = await pageThrough(workspaceId, ownerId, 2);
    expect(pages.map(page => page.items.map(item => item.eventId))).toEqual([
      ['cursor-e1', 'cursor-e2'], ['cursor-e3', 'cursor-e4'], ['cursor-e5'],
    ]);
    expect(pages.every(page => page.unreadTotal === 5 && page.unreadFileCount === 2)).toBe(true);
    const page1Cursor = pages[0]?.nextCursor;
    if (!page1Cursor) throw new Error('Expected cursor review page one cursor.');
    const page2Items = pages[1]!.items.map(item => ({
      fileId: item.fileId, position: item.position, eventId: item.eventId,
    }));

    const reviewed = await reviewWorkspaceInboxShown(database, actor, { items: page2Items }, {
      now: '2026-12-18T10:00:00.000Z', reviewId: 'review-cursor-1',
    });
    expect(reviewed).toMatchObject({ state: 'success', shownCount: 2, newlyReadCount: 2, alreadyReadCount: 0 });

    const after = await readWorkspaceInbox(database, actor);
    expect(after.unreadTotal).toBe(3);
    expect(after.unreadFileCount).toBe(2);
    expect(file(after, ca).unreadCount).toBe(2);
    expect(file(after, cb).unreadCount).toBe(1);
    expect(after.items.map(item => item.eventId)).toEqual(['cursor-e1', 'cursor-e2', 'cursor-e5']);

    const continuedPages = await pageThrough(workspaceId, ownerId, 2);
    const continuedItems = continuedPages.flatMap(page => page.items.map(item => item.eventId));
    expect(continuedItems).toEqual(['cursor-e1', 'cursor-e2', 'cursor-e5']);
    expect(new Set(continuedItems).size).toBe(continuedItems.length);
    expect(continuedPages.every(page => page.unreadTotal === 3 && page.unreadFileCount === 2)).toBe(true);

    const oldContinuation = await readWorkspaceInbox(database, actor, {
      limit: 2, cursor: parseWorkspaceInboxCursor(encodeWorkspaceInboxCursor(page1Cursor), workspaceId),
    });
    expect(oldContinuation.items.map(item => item.eventId)).toEqual(['cursor-e5']);
    expect(oldContinuation.nextCursor).toBeNull();

    await undoWorkspaceInboxReview(database, actor, 'review-cursor-1', { now: '2026-12-18T10:05:00.000Z' });
    const restoredPages = await pageThrough(workspaceId, ownerId, 2);
    expect(restoredPages.flatMap(page => page.items.map(item => item.eventId))).toEqual([
      'cursor-e1', 'cursor-e2', 'cursor-e3', 'cursor-e4', 'cursor-e5',
    ]);
  });

  it('prefers the latest active read timestamp and respects legacy and overlapping review coverage on undo', async () => {
    const workspaceId = 'rw-multi';
    const fa = 'rw-multi-a';
    await createReviewWorkspace(workspaceId, [fa]);
    await seedEvents(workspaceId, [
      { fileId: fa, position: 1, eventId: 'multi-e1', firstObservedAt: '2026-12-10T10:00:00.000Z' },
      { fileId: fa, position: 2, eventId: 'multi-e2', firstObservedAt: '2026-12-11T10:00:00.000Z' },
      { fileId: fa, position: 3, eventId: 'multi-e3', firstObservedAt: '2026-12-12T10:00:00.000Z' },
    ]);
    const actor = { workspaceId, userId: ownerId };
    const page = await store.listPage({ workspaceId, fileId: fa, userId: ownerId, limit: 50 });
    await store.markRead({ userId: ownerId, snapshot: page.snapshot, positions: [1],
      readAt: '2026-12-14T00:00:00.000Z' });

    const reviewA = await reviewWorkspaceInboxShown(database, actor, {
      items: [{ fileId: fa, position: 1, eventId: 'multi-e1' }, { fileId: fa, position: 2, eventId: 'multi-e2' }],
    }, { now: '2026-12-18T10:00:00.000Z', reviewId: 'review-multi-a' });
    expect(reviewA).toMatchObject({ state: 'success', shownCount: 2, newlyReadCount: 1, alreadyReadCount: 1 });
    const reviewB = await reviewWorkspaceInboxShown(database, actor, {
      items: [{ fileId: fa, position: 2, eventId: 'multi-e2' }, { fileId: fa, position: 3, eventId: 'multi-e3' }],
    }, { now: '2026-12-18T11:00:00.000Z', reviewId: 'review-multi-b' });
    expect(reviewB).toMatchObject({ state: 'success', shownCount: 2, newlyReadCount: 1, alreadyReadCount: 1 });

    const history = await store.listPage({ workspaceId, fileId: fa, userId: ownerId, limit: 100 });
    const readAt = (id: string) => history.events.find(event => event.eventId === id)?.readAt;
    expect(readAt('multi-e1')).toBe('2026-12-18T10:00:00.000Z');
    expect(readAt('multi-e2')).toBe('2026-12-18T11:00:00.000Z');
    expect(readAt('multi-e3')).toBe('2026-12-18T11:00:00.000Z');
    expect((await readWorkspaceInbox(database, actor)).unreadTotal).toBe(0);

    const undoB = await undoWorkspaceInboxReview(database, actor, 'review-multi-b', {
      now: '2026-12-18T12:00:00.000Z',
    });
    expect(undoB).toEqual({
      state: 'undone', reviewId: 'review-multi-b', undoneAt: '2026-12-18T12:00:00.000Z', restoredCount: 1,
    });
    const afterUndoB = await readWorkspaceInbox(database, actor);
    expect(afterUndoB.unreadTotal).toBe(1);
    expect(afterUndoB.items.map(item => item.eventId)).toEqual(['multi-e3']);
    const historyAfterB = await store.listPage({ workspaceId, fileId: fa, userId: ownerId, limit: 100 });
    expect(historyAfterB.events.find(event => event.eventId === 'multi-e2')?.readAt).toBe('2026-12-18T10:00:00.000Z');
    expect(historyAfterB.events.find(event => event.eventId === 'multi-e3')?.readAt).toBeNull();

    const undoA = await undoWorkspaceInboxReview(database, actor, 'review-multi-a', {
      now: '2026-12-18T12:05:00.000Z',
    });
    expect(undoA).toEqual({
      state: 'undone', reviewId: 'review-multi-a', undoneAt: '2026-12-18T12:05:00.000Z', restoredCount: 1,
    });
    const afterUndoA = await readWorkspaceInbox(database, actor);
    expect(afterUndoA.unreadTotal).toBe(2);
    expect(afterUndoA.items.map(item => item.eventId).sort()).toEqual(['multi-e2', 'multi-e3']);
    const historyAfterA = await store.listPage({ workspaceId, fileId: fa, userId: ownerId, limit: 100 });
    expect(historyAfterA.events.find(event => event.eventId === 'multi-e1')?.readAt).toBe('2026-12-14T00:00:00.000Z');
    expect(historyAfterA.events.find(event => event.eventId === 'multi-e2')?.readAt).toBeNull();

    await expect(database.prepare(
      "UPDATE policy_file_event_read_review SET captured_at = 'changed' WHERE review_id = 'review-multi-a'",
    ).run()).rejects.toThrow(/append-only/iu);
    await expect(database.prepare(
      "DELETE FROM policy_file_event_read_review_event WHERE review_id = 'review-multi-a'",
    ).run()).rejects.toThrow(/append-only/iu);
    await expect(database.prepare(
      "UPDATE policy_file_event_read_review_undo SET undone_at = 'changed' WHERE review_id = 'review-multi-a'",
    ).run()).rejects.toThrow(/append-only/iu);
  });

  it('excludes actively reviewed events from digest preview and includes them again after undo', async () => {
    const workspaceId = 'rw-digest';
    const da = 'rw-digest-a';
    const db = 'rw-digest-b';
    await createReviewWorkspace(workspaceId, [da, db]);
    await insertCriterionRevision(workspaceId, da, 'rule-rw-digest-a');
    await insertCriterionRevision(workspaceId, db, 'rule-rw-digest-b');
    clock = Date.parse('2026-12-16T12:00:00.000Z');
    await commitLive(workspaceId, da, ['digest-a1', 'digest-a2'], 'rule-rw-digest-a');
    await commitLive(workspaceId, db, ['digest-b1'], 'rule-rw-digest-b');
    const actor = { workspaceId, userId: ownerId };

    const before = await readWorkspaceInbox(database, actor, { includeDigestPreview: true });
    expect(before.digestPreview).toMatchObject({ state: 'ready', truncated: false });
    const top = before.items[0];
    if (!top) throw new Error('Expected a digest fixture inbox item.');
    expect(top.fileId).toBe(db);

    const reviewed = await reviewWorkspaceInboxShown(database, actor, {
      items: [{ fileId: top.fileId, position: top.position, eventId: top.eventId }],
    }, { now: '2026-12-18T10:00:00.000Z', reviewId: 'review-digest-1' });
    expect(reviewed).toMatchObject({ state: 'success', shownCount: 1, newlyReadCount: 1 });

    const after = await readWorkspaceInbox(database, actor, { includeDigestPreview: true });
    expect(after.unreadTotal).toBe(2);
    expect(after.digestPreview).toMatchObject({ state: 'ready' });
    if (after.digestPreview?.state !== 'ready') throw new Error('Expected ready digest preview');
    expect(after.digestPreview.groups.map(group => ({
      fileId: group.fileId, nativeIds: group.items.map(item => item.nativeId),
    }))).toEqual([{ fileId: da, nativeIds: ['digest-a2', 'digest-a1'] }]);
    expect(after.digestPreview.groups.some(group => group.fileId === db)).toBe(false);

    await undoWorkspaceInboxReview(database, actor, 'review-digest-1', { now: '2026-12-18T10:05:00.000Z' });
    const restored = await readWorkspaceInbox(database, actor, { includeDigestPreview: true });
    expect(restored.unreadTotal).toBe(3);
    if (restored.digestPreview?.state !== 'ready') throw new Error('Expected restored digest preview');
    expect(restored.digestPreview.groups.map(group => ({
      fileId: group.fileId, nativeIds: group.items.map(item => item.nativeId),
    }))).toEqual([
      { fileId: db, nativeIds: ['digest-b1'] },
      { fileId: da, nativeIds: ['digest-a2', 'digest-a1'] },
    ]);
  });

  it('keeps legacy read behavior and reports review unavailable when migration 0030 tables are absent', async () => {
    const workspaceId = 'rw-fallback';
    const fa = 'rw-fallback-a';
    await createReviewWorkspace(workspaceId, [fa]);
    await seedEvents(workspaceId, [
      { fileId: fa, position: 1, eventId: 'fallback-e1', firstObservedAt: '2026-12-10T10:00:00.000Z' },
      { fileId: fa, position: 2, eventId: 'fallback-e2', firstObservedAt: '2026-12-11T10:00:00.000Z' },
    ]);
    const page = await store.listPage({ workspaceId, fileId: fa, userId: ownerId, limit: 50 });
    await store.markRead({ userId: ownerId, snapshot: page.snapshot, positions: [1],
      readAt: '2026-12-14T00:00:00.000Z' });
    const actor = { workspaceId, userId: ownerId };
    const missing = missingReviewTablesProxy();
    const fallbackStore = createPolicyFileEventStore(missing);

    const inbox = await readWorkspaceInbox(missing, actor, { includeDigestPreview: true });
    expect(inbox.reviewAvailable).toBe(false);
    expect(inbox.assignmentsAvailable).toBe(true);
    expect(inbox.workflowAvailable).toBe(true);
    expect(inbox.unreadTotal).toBe(1);
    expect(inbox.unreadFileCount).toBe(1);
    expect(file(inbox, fa).unreadCount).toBe(1);
    expect(inbox.items.map(item => item.eventId)).toEqual(['fallback-e2']);
    expect(inbox.digestPreview).toMatchObject({ state: 'ready', groups: [] });

    const normal = await readWorkspaceInbox(database, actor);
    expect(normal.reviewAvailable).toBe(true);
    expect(normal.unreadTotal).toBe(inbox.unreadTotal);
    expect(normal.items.map(item => item.eventId)).toEqual(inbox.items.map(item => item.eventId));

    const review = await reviewWorkspaceInboxShown(missing, actor, {
      items: [{ fileId: fa, position: 2, eventId: 'fallback-e2' }],
    }, { now: '2026-12-18T10:00:00.000Z', reviewId: 'review-fallback-1' });
    expect(review).toEqual({ state: 'unavailable' });
    expect(await undoWorkspaceInboxReview(missing, actor, 'review-fallback-1', {
      now: '2026-12-18T10:05:00.000Z',
    })).toEqual({ state: 'unavailable' });

    const history = await fallbackStore.listPage({ workspaceId, fileId: fa, userId: ownerId, limit: 50 });
    expect(history.events.find(event => event.eventId === 'fallback-e1')?.readAt).toBe('2026-12-14T00:00:00.000Z');
    expect(history.events.find(event => event.eventId === 'fallback-e2')?.readAt).toBeNull();
  });

  it('validates exact identities, unique input, tenant isolation, access, review ids and bounded binds', async () => {
    const workspaceId = 'rw-validate';
    const otherWorkspaceId = 'rw-validate-other';
    const fa = 'rw-validate-a';
    const fb = 'rw-validate-b';
    await createReviewWorkspace(workspaceId, [fa, fb]);
    await createOtherWorkspace(otherWorkspaceId, ['rw-validate-foreign']);
    await seedEvents(workspaceId, [
      { fileId: fa, position: 1, eventId: 'validate-a1', firstObservedAt: '2026-12-10T10:00:00.000Z' },
      { fileId: fa, position: 2, eventId: 'validate-a2', firstObservedAt: '2026-12-11T10:00:00.000Z' },
      { fileId: fb, position: 1, eventId: 'validate-b1', firstObservedAt: '2026-12-12T10:00:00.000Z' },
    ]);
    await seedEvents(otherWorkspaceId, [
      { fileId: 'rw-validate-foreign', position: 1, eventId: 'validate-foreign-1',
        firstObservedAt: '2026-12-12T10:00:00.000Z' },
    ]);
    const actor = { workspaceId, userId: ownerId };
    const validItem = { fileId: fa, position: 1, eventId: 'validate-a1' };
    const valid = await reviewWorkspaceInboxShown(database, actor, { items: [validItem] }, {
      now: '2026-12-18T10:00:00.000Z', reviewId: 'review-validate-1',
    });
    expect(valid).toMatchObject({ state: 'success', shownCount: 1, newlyReadCount: 1, alreadyReadCount: 0 });

    await expect(reviewWorkspaceInboxShown(database, actor, {
      items: [{ fileId: fb, position: 1, eventId: 'validate-b1' }],
    }, { now: '2026-12-18T10:01:00.000Z', reviewId: 'review-validate-1' }))
      .resolves.toEqual({ state: 'invalid' });
    const reviewEventCount = await database.prepare(
      `SELECT COUNT(*) AS count FROM policy_file_event_read_review_event WHERE review_id = 'review-validate-1'`,
    ).first<{ count: number }>();
    expect(Number(reviewEventCount?.count ?? 0)).toBe(1);
    expect((await readWorkspaceInbox(database, actor)).items.map(item => item.eventId).sort())
      .toEqual(['validate-a2', 'validate-b1']);

    const invalidInputs: unknown[] = [
      null,
      { items: [] },
      { items: Array.from({ length: 51 }, (_, index) => ({
        fileId: `bounded-${index}`, position: index + 1, eventId: `bounded-e-${index}`,
      })) },
      { items: [validItem, validItem] },
      { items: [
        { fileId: fa, position: 2, eventId: 'validate-a2' },
        { fileId: fb, position: 1, eventId: 'validate-a2' },
      ] },
      { items: [{ fileId: fa, position: 0, eventId: 'validate-a1' }] },
      { items: [{ fileId: fa, position: 1.5, eventId: 'validate-a1' }] },
      { items: [{ fileId: fa, position: 1, eventId: 'wrong-event-id' }] },
      { items: [{ fileId: 'missing-file', position: 1, eventId: 'validate-a1' }] },
      { items: [{ fileId: 'rw-validate-foreign', position: 1, eventId: 'validate-foreign-1' }] },
    ];
    for (const input of invalidInputs) {
      await expect(reviewWorkspaceInboxShown(database, actor,
        input as Parameters<typeof reviewWorkspaceInboxShown>[2],
        { now: '2026-12-18T10:02:00.000Z', reviewId: `review-invalid-${Math.random().toString(36).slice(2)}` }))
        .resolves.toEqual({ state: 'invalid' });
    }
    await expect(reviewWorkspaceInboxShown(database, actor, { items: [validItem] }, {
      now: '2026-12-18 10:00', reviewId: 'review-bad-time',
    })).resolves.toEqual({ state: 'invalid' });
    await expect(reviewWorkspaceInboxShown(database, actor, { items: [validItem] }, {
      now: '2026-12-18T10:00:00.000Z', reviewId: ' bad-review-id ',
    })).resolves.toEqual({ state: 'invalid' });

    await expect(reviewWorkspaceInboxShown(database, { workspaceId, userId: outsiderId }, {
      items: [validItem],
    }, { now: '2026-12-18T10:03:00.000Z', reviewId: 'review-outsider' }))
      .rejects.toMatchObject({ code: 'not-found' });
    await expect(undoWorkspaceInboxReview(database, { workspaceId, userId: memberId }, 'review-validate-1'))
      .resolves.toEqual({ state: 'not-found' });
    await expect(undoWorkspaceInboxReview(database, { workspaceId: otherWorkspaceId, userId: outsiderId },
      'review-validate-1')).resolves.toEqual({ state: 'not-found' });
    await expect(undoWorkspaceInboxReview(database, actor, 'unknown-review-id'))
      .resolves.toEqual({ state: 'not-found' });
    await expect(undoWorkspaceInboxReview(database, actor, ''))
      .resolves.toEqual({ state: 'invalid' });
    await expect(undoWorkspaceInboxReview(database, actor, 'review-validate-1', { now: 'not-a-time' }))
      .resolves.toEqual({ state: 'invalid' });

    const foreign = await reviewWorkspaceInboxShown(database,
      { workspaceId: otherWorkspaceId, userId: outsiderId },
      { items: [{ fileId: 'rw-validate-foreign', position: 1, eventId: 'validate-foreign-1' }] },
      { now: '2026-12-18T10:04:00.000Z', reviewId: 'review-foreign-1' });
    expect(foreign).toMatchObject({ state: 'success', shownCount: 1 });
    await expect(undoWorkspaceInboxReview(database, actor, 'review-foreign-1'))
      .resolves.toEqual({ state: 'not-found' });
    const foreignInbox = await readWorkspaceInbox(database,
      { workspaceId: otherWorkspaceId, userId: outsiderId });
    expect(foreignInbox.unreadTotal).toBe(0);

    const bindWorkspace = 'rw-bind';
    const bindFile = 'rw-bind-a';
    await createReviewWorkspace(bindWorkspace, [bindFile]);
    const bindEvents: SeededEvent[] = Array.from({ length: 50 }, (_, index) => ({
      fileId: bindFile, position: index + 1, eventId: `bind-e${index + 1}`,
      firstObservedAt: new Date(Date.parse('2026-12-10T10:00:00.000Z') + index * 60_000).toISOString(),
    }));
    await seedEvents(bindWorkspace, bindEvents);
    const records: Array<{ sql: string; bindCount: number; placeholderMax: number }> = [];
    const counted = trackingDatabase(records);
    const bindResult = await reviewWorkspaceInboxShown(counted,
      { workspaceId: bindWorkspace, userId: ownerId },
      { items: bindEvents.map(event => ({
        fileId: event.fileId, position: event.position, eventId: event.eventId,
      })) },
      { now: '2026-12-18T10:00:00.000Z', reviewId: 'review-bind-1' });
    expect(bindResult).toMatchObject({ state: 'success', shownCount: 50, newlyReadCount: 50, alreadyReadCount: 0 });
    expect(records.length).toBeGreaterThan(0);
    expect(records.every(record => record.bindCount <= 16 && record.placeholderMax <= 16)).toBe(true);
  });
});
