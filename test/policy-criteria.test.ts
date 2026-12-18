import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { gazetteLiveMatchesForCriteria } from '../services/home/app/workspace-gazette.server';
import { createPolicyFileCriteria } from '../src/web/policy-criteria.server';
import type { PolicyCriteria } from '../src/web/policy-criteria';
import { createPolicyFileEventStore, type PolicyFileEventInput, type PolicyFileSourceLane,
  type PolicyFileSourcePageObservation } from '../src/web/policy-file-events.server';
import { createPolicySetups } from '../src/web/policy-setup.server';
import type { PolicySetupDraft } from '../src/web/policy-setup';

const migrationWorkspace = 'criteria-migration';
const ownerId = 'criteria-owner';
const editorId = 'criteria-editor';
const viewerId = 'criteria-viewer';
const auditActorId = 'criteria-audit-delete-actor';
const migrationSetupFileId = crypto.randomUUID();
const migrationLegacyFileId = crypto.randomUUID();
const migrationEmptyFileId = crypto.randomUUID();
const migrationAuditFileId = crypto.randomUUID();
const migrationEventId = crypto.randomUUID();
const migrationObservationId = crypto.randomUUID();

function migrationStatements(sql: string): string[] {
  const triggers: string[] = [];
  const commentFree = sql.replace(/--[^\n]*/gu, '');
  const withoutTriggers = commentFree.replace(/CREATE TRIGGER[\s\S]*?\bEND;/giu, trigger => {
    const marker = `__TRIGGER_BLOCK_${triggers.length}__`;
    triggers.push(trigger);
    return `${marker};`;
  });
  return withoutTriggers.split(';').map(statement => {
    let restored = statement;
    triggers.forEach((trigger, index) => { restored = restored.replace(`__TRIGGER_BLOCK_${index}__`, trigger); });
    return restored.trim();
  }).filter(statement => statement.replace(/--[^\n]*/gu, '').trim().length > 0);
}

async function applyMigration(database: D1Database, file: string) {
  const sql = await readFile(`services/home/auth-migrations/${file}`, 'utf8');
  await database.batch(migrationStatements(sql).map(statement => database.prepare(statement)));
}

function sourceEvent(nativeId: string, firstObservedAt: string): PolicyFileEventInput {
  return {
    source: 'gazette', nativeId, language: 'en', revisionFingerprint: `fingerprint-${nativeId}`,
    eventKind: 'added', sourceUrl: `https://gazette.gc.ca/${nativeId}`,
    published: { value: '2026-12-10', precision: 'day', timezone: null },
    effective: null, event: null, firstObservedAt, predecessorFingerprint: null,
    payload: { label: 'Metadata-only Gazette label' }, provenance: { adapter: 'criteria-test' },
  };
}

function observation(cursorStart: string | null, cursorEnd: string,
  runId: string, pageId: string, startedAt: string): PolicyFileSourcePageObservation {
  return { runId, pageId, cursorStart, cursorEnd, startedAt, endedAt: new Date(Date.parse(startedAt) + 1).toISOString(),
    outcome: 'partial', coverageThrough: null,
    knownGaps: [{ kind: 'other', detail: 'Disposable test has no independent official head.' }],
    officialHeadEvidence: null, runComplete: false };
}

async function fileState(database: D1Database, workspaceId: string, fileId: string) {
  const [file, setup, revisions, head, watches, references, events, observations, matches, receipts, eventLanes] = await Promise.all([
    database.prepare(`SELECT * FROM policy_file WHERE workspace_id=?1 AND id=?2`)
      .bind(workspaceId, fileId).first(),
    database.prepare(`SELECT * FROM policy_file_setup WHERE workspace_id=?1 AND id=?2`)
      .bind(workspaceId, fileId).first(),
    database.prepare(`SELECT * FROM policy_file_criteria_revision WHERE workspace_id=?1 AND file_id=?2 ORDER BY sequence`)
      .bind(workspaceId, fileId).all(),
    database.prepare(`SELECT * FROM policy_file_criteria_head WHERE workspace_id=?1 AND file_id=?2`)
      .bind(workspaceId, fileId).first(),
    database.prepare(`SELECT * FROM policy_file_gazette_watch WHERE workspace_id=?1 AND file_id=?2 ORDER BY language`)
      .bind(workspaceId, fileId).all(),
    database.prepare(`SELECT * FROM policy_file_gazette_reference WHERE workspace_id=?1 AND file_id=?2 ORDER BY event_key`)
      .bind(workspaceId, fileId).all(),
    database.prepare(`SELECT * FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2 ORDER BY position`)
      .bind(workspaceId, fileId).all(),
    database.prepare(`SELECT * FROM policy_file_event_source_observation WHERE workspace_id=?1 AND file_id=?2 ORDER BY ended_at`)
      .bind(workspaceId, fileId).all(),
    database.prepare(`SELECT * FROM policy_file_event_match WHERE workspace_id=?1 AND file_id=?2 ORDER BY match_position`)
      .bind(workspaceId, fileId).all(),
    database.prepare(`SELECT * FROM policy_file_event_read_receipt WHERE workspace_id=?1 AND file_id=?2 ORDER BY position`)
      .bind(workspaceId, fileId).all(),
    database.prepare(`SELECT * FROM policy_file_event_lane WHERE workspace_id=?1 AND file_id=?2 ORDER BY source,language,partition_key`)
      .bind(workspaceId, fileId).all(),
  ]);
  return { file, setup, revisions: revisions.results, head, watches: watches.results,
    references: references.results, events: events.results, observations: observations.results,
    matches: matches.results, receipts: receipts.results, eventLanes: eventLanes.results };
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('policy criteria revisions in disposable Home D1', () => {
  let worker: Miniflare;
  let database: D1Database;

  beforeAll(async () => {
    const name = 'policy-criteria-workerd-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    for (const migration of (await readdir('services/home/auth-migrations')).filter(path =>
      path.endsWith('.sql') && path < '0018_policy_file_criteria_revision.sql').sort()) {
      try {
        await applyMigration(database, migration);
      } catch (error) {
        throw new Error(`Disposable criteria migration ${migration} failed: ${String(error)}`);
      }
    }

    await database.batch([
      database.prepare('INSERT INTO workspace(id,name) VALUES (?1,?1), (?2,?2), (?3,?3), (?4,?4), (?5,?5)')
        .bind(migrationWorkspace, 'criteria-setup', 'criteria-edit', 'criteria-origin', 'criteria-audit-delete'),
      database.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        (?1,'Criteria owner','criteria-owner@example.test',1),
        (?2,'Criteria editor','criteria-editor@example.test',1),
        (?3,'Criteria viewer','criteria-viewer@example.test',1),
        (?4,'Audit actor','criteria-audit-delete@example.test',1)`).bind(ownerId, editorId, viewerId, auditActorId),
      ...[migrationWorkspace, 'criteria-setup', 'criteria-edit', 'criteria-origin', 'criteria-audit-delete'].map(workspaceId =>
        database.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id)
          VALUES (?1,?2,?3,'owner')`).bind(`owner-${workspaceId}`, workspaceId, ownerId)),
      database.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id)
        VALUES ('criteria-audit-delete-actor-member','criteria-audit-delete',?1,'member')`).bind(auditActorId),
      database.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('criteria-editor-member','criteria-edit',?1,'member'),
        ('criteria-viewer-member','criteria-edit',?2,'viewer')`).bind(editorId, viewerId),
      database.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES
        (?1,?2,'Confirmed setup criteria',?3),
        (?1,?4,'Legacy lanes',?3),
        (?1,?5,'Legacy empty file',?3)`).bind(migrationWorkspace, migrationSetupFileId, ownerId,
        migrationLegacyFileId, migrationEmptyFileId),
      database.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by)
        VALUES ('criteria-audit-delete',?1,'Immutable actor audit',?2)`).bind(migrationAuditFileId, auditActorId),
      database.prepare(`INSERT INTO policy_file_setup(
        workspace_id,id,created_by,draft_json,version,updated_at,confirmed_at,confirmation_token,created_locales)
        VALUES (?1,?2,?3,?4,1,100,100,'confirmed-token','["en","fr"]')`)
        .bind(migrationWorkspace, migrationSetupFileId, ownerId, JSON.stringify({
          title: 'Confirmed setup criteria', question: 'What changes affect the instrument?',
          termEn: 'draft english', termFr: 'draft français', exclusionsEn: ['avoid this'], exclusionsFr: [],
        } satisfies PolicySetupDraft)),
      database.prepare(`INSERT INTO policy_file_gazette_watch(
        workspace_id,file_id,language,term,version,cursor,page_id,latest_page,lease_id,lease_until)
        VALUES (?1,?2,'en','current English lane','generation-en','cursor-en',?3,'{"page":"en"}','lease-en',5000),
          (?1,?2,'fr','terme actuel','generation-fr','cursor-fr',?4,'{"page":"fr"}','lease-fr',5000),
          (?1,?5,'en','legacy English','legacy-generation',NULL,NULL,NULL,NULL,NULL)`)
        .bind(migrationWorkspace, migrationSetupFileId, crypto.randomUUID(), crypto.randomUUID(), migrationLegacyFileId),
      database.prepare(`INSERT INTO policy_file_gazette_reference(
        workspace_id,file_id,event_key,language,label,source_url,part,kind,publication_date,observed_at)
        VALUES (?1,?2,?3,'en','Retained Gazette reference','https://gazette.gc.ca/reference','II','added','2026-12-10','2026-12-11T00:00:00.000Z')`)
        .bind(migrationWorkspace, migrationSetupFileId, 'a'.repeat(64)),
      database.prepare(`INSERT INTO policy_file_event(
        event_id,workspace_id,file_id,position,source,native_id,language,revision_fingerprint,event_kind,
        published_at,published_precision,first_observed_at,payload_json,provenance_json)
        VALUES (?1,?2,?3,1,'gazette','legacy-event','en','legacy-fingerprint','added',
          '2026-12-10','day','2026-12-11T00:00:00.000Z','{"label":"old metadata"}','{"adapter":"old"}')`)
        .bind(migrationEventId, migrationWorkspace, migrationSetupFileId),
      database.prepare(`INSERT INTO policy_file_event_source_observation(
        observation_id,workspace_id,file_id,source,language,partition_key,run_id,page_id,page_fingerprint,
        cursor_start,cursor_end,started_at,ended_at,outcome,coverage_through,known_gaps_json,official_head_evidence_json,run_complete)
        VALUES (?1,?2,?3,'gazette','en','legacy-partition','legacy-run','legacy-page',?4,
          NULL,NULL,'2026-12-11T00:00:00.000Z','2026-12-11T00:00:01.000Z','success',NULL,'[]',NULL,0)`)
        .bind(migrationObservationId, migrationWorkspace, migrationSetupFileId, 'b'.repeat(64)),
      database.prepare(`INSERT INTO policy_file_event_match(
        workspace_id,file_id,event_position,observation_id,rule_revision_id,reason_codes_json)
        VALUES (?1,?2,1,?3,'opaque-legacy-rule-revision','["watch-term-before"]')`)
        .bind(migrationWorkspace, migrationSetupFileId, migrationObservationId),
      database.prepare(`INSERT INTO policy_file_event_read_receipt(workspace_id,user_id,file_id,position,read_at)
        VALUES (?1,?2,?3,1,'2026-12-12T00:00:00.000Z')`)
        .bind(migrationWorkspace, ownerId, migrationSetupFileId),
    ]);

    await applyMigration(database, '0018_policy_file_criteria_revision.sql');
  }, 120_000);

  afterAll(async () => { await worker?.dispose(); });

  it('seeds confirmed setup and legacy files without changing file, Gazette, event, reference, or receipt identity', async () => {
    const setupCriteria = await createPolicyFileCriteria(database).read({
      workspaceId: migrationWorkspace, userId: ownerId, fileId: migrationSetupFileId,
    });
    expect(setupCriteria).toMatchObject({ headVersion: 1, revision: {
      sequence: 1, previousRevisionId: null, origin: 'setup', actorUserId: ownerId,
      criteria: { question: 'What changes affect the instrument?', termEn: 'current English lane',
        termFr: 'terme actuel', exclusionsEn: ['avoid this'], exclusionsFr: [] },
    } });
    const lanes = await database.prepare(`SELECT language,term,version,cursor,page_id AS pageId,latest_page AS latestPage,
        lease_id AS leaseId,lease_until AS leaseUntil,criteria_revision_id AS criteriaRevisionId
      FROM policy_file_gazette_watch WHERE workspace_id=?1 AND file_id=?2 ORDER BY language`)
      .bind(migrationWorkspace, migrationSetupFileId).all();
    expect(lanes.results).toHaveLength(2);
    expect(lanes.results).toEqual(expect.arrayContaining([
      expect.objectContaining({ language: 'en', term: 'current English lane', version: 'generation-en',
        cursor: 'cursor-en', latestPage: '{"page":"en"}', leaseId: 'lease-en', criteriaRevisionId: setupCriteria!.revision.revisionId }),
      expect.objectContaining({ language: 'fr', term: 'terme actuel', version: 'generation-fr',
        cursor: 'cursor-fr', latestPage: '{"page":"fr"}', leaseId: 'lease-fr', criteriaRevisionId: setupCriteria!.revision.revisionId }),
    ]));

    const legacy = await createPolicyFileCriteria(database).read({
      workspaceId: migrationWorkspace, userId: ownerId, fileId: migrationLegacyFileId,
    });
    expect(legacy?.revision).toMatchObject({ origin: 'legacy-seed', criteria: {
      question: '', termEn: 'legacy English', termFr: '', exclusionsEn: [], exclusionsFr: [],
    } });
    const empty = await createPolicyFileCriteria(database).read({
      workspaceId: migrationWorkspace, userId: ownerId, fileId: migrationEmptyFileId,
    });
    expect(empty?.revision.criteria).toEqual({ question: '', termEn: '', termFr: '', exclusionsEn: [], exclusionsFr: [] });
    const emptyPreview = await createPolicyFileCriteria(database).preview({
      workspaceId: migrationWorkspace, userId: ownerId, fileId: migrationEmptyFileId,
      criteria: { question: 'New question', termEn: '', termFr: '', exclusionsEn: [], exclusionsFr: [] },
    }, Date.parse('2026-12-16T12:00:00.000Z'));
    expect(emptyPreview).toMatchObject({ complete: false, retrievalUnits: 0, window: { days: 0,
      from: '2026-12-16T12:00:00.000Z', retainedHistoryFrom: null },
      delta: { status: 'unknown', addedCount: null, removedCount: null } });

    const retained = await database.prepare(`SELECT
        (SELECT COUNT(*) FROM policy_file WHERE workspace_id=?1 AND id IN (?2,?3,?4)) AS fileCount,
        (SELECT COUNT(*) FROM policy_file_gazette_reference WHERE workspace_id=?1 AND file_id=?2) AS referenceCount,
        (SELECT COUNT(*) FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2) AS eventCount,
        (SELECT COUNT(*) FROM policy_file_event_read_receipt WHERE workspace_id=?1 AND file_id=?2) AS receiptCount,
        (SELECT rule_revision_id FROM policy_file_event_match WHERE workspace_id=?1 AND file_id=?2) AS legacyRuleRevisionId,
        (SELECT origin FROM policy_file_event_match WHERE workspace_id=?1 AND file_id=?2) AS matchOrigin`)
      .bind(migrationWorkspace, migrationSetupFileId, migrationLegacyFileId, migrationEmptyFileId)
      .first<{ fileCount: number; referenceCount: number; eventCount: number; receiptCount: number;
        legacyRuleRevisionId: string; matchOrigin: string }>();
    expect(retained).toEqual({ fileCount: 3, referenceCount: 1, eventCount: 1, receiptCount: 1,
      legacyRuleRevisionId: 'opaque-legacy-rule-revision', matchOrigin: 'live' });
    expect(await database.prepare(`SELECT event_id,position FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2`)
      .bind(migrationWorkspace, migrationSetupFileId).first()).toEqual({ event_id: migrationEventId, position: 1 });
  });

  it('writes one setup revision and replays confirmation without duplicating the file or revision', async () => {
    const workspaceId = 'criteria-setup';
    const draftId = crypto.randomUUID();
    const draft: PolicySetupDraft = { title: 'Setup revision', question: 'What changed?', termEn: 'change',
      termFr: 'changement', exclusionsEn: [], exclusionsFr: [] };
    const setups = createPolicySetups(database);
    const actor = { workspaceId, userId: ownerId, draftId };
    await setups.save({ ...actor, expectedVersion: null, draft });
    const input = { ...actor, expectedVersion: 1, gazetteAvailable: true, reviewedGazetteAvailable: true };
    const first = await setups.confirm(input);
    const retry = await setups.confirm(input);
    expect(retry).toEqual(first);
    expect(first.fileId).toBe(draftId);
    expect(await database.prepare(`SELECT COUNT(*) AS count FROM policy_file WHERE workspace_id=?1 AND id=?2`)
      .bind(workspaceId, draftId).first()).toEqual({ count: 1 });
    expect(await database.prepare(`SELECT COUNT(*) AS count FROM policy_file_criteria_revision WHERE workspace_id=?1 AND file_id=?2`)
      .bind(workspaceId, draftId).first()).toEqual({ count: 1 });
    const head = await createPolicyFileCriteria(database).read({ workspaceId, userId: ownerId, fileId: draftId });
    expect(head).toMatchObject({ headVersion: 1, revision: {
      origin: 'setup', sequence: 1, criteria: { question: draft.question, termEn: draft.termEn, termFr: draft.termFr },
    } });
    const laneRows = await database.prepare(`SELECT criteria_revision_id AS criteriaRevisionId FROM policy_file_gazette_watch
      WHERE workspace_id=?1 AND file_id=?2`).bind(workspaceId, draftId).all();
    expect(laneRows.results).toHaveLength(2);
    expect(laneRows.results.every(row => row.criteriaRevisionId === head!.revision.revisionId)).toBe(true);
  });

  it('keeps opaque actor attribution immutable when the referenced auth user is deleted', async () => {
    const revision = await database.prepare(`SELECT revision_id AS revisionId,actor_user_id AS actorUserId,operation_id AS operationId
      FROM policy_file_criteria_revision WHERE workspace_id='criteria-audit-delete' AND file_id=?1`)
      .bind(migrationAuditFileId).first<{ revisionId: string; actorUserId: string; operationId: string }>();
    expect(revision).toMatchObject({ actorUserId: auditActorId });

    await database.prepare(`DELETE FROM user WHERE id=?1`).bind(auditActorId).run();

    expect(await database.prepare(`SELECT revision_id AS revisionId,actor_user_id AS actorUserId,operation_id AS operationId
      FROM policy_file_criteria_revision WHERE workspace_id='criteria-audit-delete' AND file_id=?1`)
      .bind(migrationAuditFileId).first()).toEqual(revision);
    expect(await database.prepare(`SELECT created_by AS createdBy FROM policy_file
      WHERE workspace_id='criteria-audit-delete' AND id=?1`).bind(migrationAuditFileId).first())
      .toEqual({ createdBy: null });
    expect(await database.prepare(`SELECT current_revision_id AS revisionId,version FROM policy_file_criteria_head
      WHERE workspace_id='criteria-audit-delete' AND file_id=?1`).bind(migrationAuditFileId).first())
      .toEqual({ revisionId: revision!.revisionId, version: 1 });
    expect((await database.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
  });

  it('saves in place with CAS, idempotency, truthful local preview, per-language watch sync, and live criteria IDs', async () => {
    const workspaceId = 'criteria-edit';
    const fileId = crypto.randomUUID();
    const actor = { workspaceId, userId: ownerId, fileId };
    await database.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES (?1,?2,'Criteria edit file',?3)`)
      .bind(workspaceId, fileId, ownerId).run();
    const criteriaStore = createPolicyFileCriteria(database);
    const seed = await criteriaStore.seedLegacy(actor, Date.parse('2026-12-01T00:00:00.000Z'));
    if (!seed) throw new Error('Legacy criteria seed was not created.');

    const initial: PolicyCriteria = { question: 'Initial question', termEn: 'alpha', termFr: 'bêta',
      exclusionsEn: [], exclusionsFr: [] };
    const initialOperationId = crypto.randomUUID();
    const initialSave = { ...actor, expectedRevisionId: seed.revision.revisionId, expectedVersion: seed.headVersion,
      operationId: initialOperationId, reason: 'Configure the first explicit criteria.', criteria: initial };
    const created = await criteriaStore.save(initialSave);
    expect(created).toMatchObject({ changed: true, replayed: false, headVersion: 2,
      revision: { fileId, sequence: 2, previousRevisionId: seed.revision.revisionId, origin: 'edit', actorUserId: ownerId } });
    expect(await criteriaStore.save(initialSave)).toMatchObject({ replayed: true, revision: { revisionId: created.revision.revisionId } });
    expect(await database.prepare(`SELECT id FROM policy_file WHERE workspace_id=?1 AND id=?2`)
      .bind(workspaceId, fileId).first()).toEqual({ id: fileId });
    expect(await database.prepare(`SELECT COUNT(*) AS count FROM policy_file_criteria_revision WHERE workspace_id=?1 AND file_id=?2`)
      .bind(workspaceId, fileId).first()).toEqual({ count: 2 });

    const noOp = { ...actor, expectedRevisionId: created.revision.revisionId, expectedVersion: created.headVersion,
      operationId: crypto.randomUUID(), reason: 'Confirm the current criteria without changing it.', criteria: initial };
    expect(await criteriaStore.save(noOp)).toMatchObject({ changed: false, replayed: false, headVersion: 2 });
    expect(await criteriaStore.save(noOp)).toMatchObject({ changed: false, replayed: false, headVersion: 2 });

    const watchBefore = await database.prepare(`SELECT language,term,version,cursor,page_id AS pageId,latest_page AS latestPage,
        lease_id AS leaseId,lease_until AS leaseUntil,criteria_revision_id AS criteriaRevisionId
      FROM policy_file_gazette_watch WHERE workspace_id=?1 AND file_id=?2 ORDER BY language`)
      .bind(workspaceId, fileId).all();
    const english = watchBefore.results.find(row => row.language === 'en')!;
    const french = watchBefore.results.find(row => row.language === 'fr')!;
    await database.batch([
      database.prepare(`UPDATE policy_file_gazette_watch SET cursor='en-cursor',page_id=?3,latest_page='{"cached":"en"}',
        lease_id='en-lease',lease_until=9000 WHERE workspace_id=?1 AND file_id=?2 AND language='en'`)
        .bind(workspaceId, fileId, crypto.randomUUID()),
      database.prepare(`UPDATE policy_file_gazette_watch SET cursor='fr-cursor',page_id=?3,latest_page='{"cached":"fr"}',
        lease_id='fr-lease',lease_until=9000 WHERE workspace_id=?1 AND file_id=?2 AND language='fr'`)
        .bind(workspaceId, fileId, crypto.randomUUID()),
    ]);

    const liveLaneVersion = String(english.version);
    const liveLane: PolicyFileSourceLane = { workspaceId, fileId, source: 'gazette', language: 'en',
      partition: `both:${liveLaneVersion}` };
    const eventStore = createPolicyFileEventStore(database);
    const laneState = await eventStore.readSourceLane(liveLane);
    const now = Date.parse('2026-12-16T12:00:00.000Z');
    const lease = await eventStore.reserveSourcePage({ ...liveLane, expectedCursor: laneState?.cursor ?? null,
      expectedLaneVersion: laneState?.laneVersion ?? 0, ruleVersion: laneState?.ruleVersion ?? 1,
      authorizedUserId: ownerId, now });
    if (!lease) throw new Error('Expected the disposable live match lease.');
    const event = sourceEvent('criteria-local-match', '2026-12-10T12:00:00.000Z');
    const manualMatches = gazetteLiveMatchesForCriteria(actor, created.revision.revisionId,
      [{ event, reasonCodes: ['watch-term-before'] }]);
    const savedPage = await eventStore.commitSourcePage({ lease, nextCursor: 'criteria-cursor', events: [event],
      matches: manualMatches,
      observation: observation(laneState?.cursor ?? null, 'criteria-cursor', 'criteria-run', 'criteria-page',
        new Date(now).toISOString()), now: now + 2 });
    expect(savedPage.positions).toHaveLength(1);
    const matchRow = await database.prepare(`SELECT rule_revision_id AS ruleRevisionId,origin
      FROM policy_file_event_match WHERE workspace_id=?1 AND file_id=?2`).bind(workspaceId, fileId).first();
    expect(matchRow).toEqual({ ruleRevisionId: created.revision.revisionId, origin: 'live' });
    expect(matchRow?.ruleRevisionId).not.toBe(liveLaneVersion);
    const eventPage = await eventStore.listPage({ ...actor, limit: 10 });
    await eventStore.markRead({ userId: ownerId, snapshot: eventPage.snapshot,
      positions: eventPage.events.map(row => row.position) });

    const changed: PolicyCriteria = { ...initial, termFr: 'nouveau terme' };
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    let preview;
    try {
      preview = await criteriaStore.preview({ ...actor, criteria: changed, windowDays: 30 }, now);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
    expect(preview).toMatchObject({ complete: false, retrievalUnits: 0,
      window: { days: 6, from: '2026-12-10T12:00:00.000Z', through: '2026-12-16T12:00:00.000Z' },
      retainedEventCount: 1, knownCurrentRevisionMatches: 1,
      delta: { status: 'unknown', addedCount: null, removedCount: null },
      gaps: expect.arrayContaining([expect.stringContaining('Nonmatching source candidates'),
        expect.stringContaining('Source content is not retained')]),
    });

    const beforeChangedSave = await fileState(database, workspaceId, fileId);
    const changedSaveInput = { ...actor, expectedRevisionId: created.revision.revisionId, expectedVersion: created.headVersion,
      operationId: crypto.randomUUID(), reason: 'Update the French-language term.', criteria: changed };
    const changedSave = await criteriaStore.save(changedSaveInput);
    expect(changedSave).toMatchObject({ changed: true, headVersion: 3, revision: { sequence: 3 } });
    expect(await criteriaStore.save(changedSaveInput)).toMatchObject({ replayed: true,
      revision: { revisionId: changedSave.revision.revisionId } });
    expect(await database.prepare(`SELECT COUNT(*) AS count FROM policy_file_criteria_revision WHERE workspace_id=?1 AND file_id=?2`)
      .bind(workspaceId, fileId).first()).toEqual({ count: 3 });
    const watchAfter = await database.prepare(`SELECT language,term,version,cursor,page_id AS pageId,latest_page AS latestPage,
        lease_id AS leaseId,lease_until AS leaseUntil,criteria_revision_id AS criteriaRevisionId
      FROM policy_file_gazette_watch WHERE workspace_id=?1 AND file_id=?2 ORDER BY language`)
      .bind(workspaceId, fileId).all();
    const englishAfter = watchAfter.results.find(row => row.language === 'en')!;
    const frenchAfter = watchAfter.results.find(row => row.language === 'fr')!;
    expect(englishAfter).toMatchObject({ term: 'alpha', version: english.version, cursor: 'en-cursor',
      pageId: expect.any(String), latestPage: '{"cached":"en"}', leaseId: 'en-lease', leaseUntil: 9000,
      criteriaRevisionId: changedSave.revision.revisionId });
    expect(frenchAfter).toMatchObject({ term: 'nouveau terme', cursor: null, pageId: null, latestPage: null,
      leaseId: null, leaseUntil: null, criteriaRevisionId: changedSave.revision.revisionId });
    expect(frenchAfter.version).not.toBe(french.version);
    expect(beforeChangedSave.events).toHaveLength(1);
    expect(beforeChangedSave.receipts).toHaveLength(1);
    expect(beforeChangedSave.matches[0]).toMatchObject({ rule_revision_id: created.revision.revisionId, origin: 'live' });
    expect(await fileState(database, workspaceId, fileId)).toMatchObject({
      events: beforeChangedSave.events, matches: beforeChangedSave.matches, receipts: beforeChangedSave.receipts,
      eventLanes: beforeChangedSave.eventLanes,
    });

    const concurrentBase = await criteriaStore.read(actor);
    if (!concurrentBase) throw new Error('Expected current criteria head.');
    const concurrent = await Promise.allSettled([
      criteriaStore.save({ ...actor, expectedRevisionId: concurrentBase.revision.revisionId,
        expectedVersion: concurrentBase.headVersion, operationId: crypto.randomUUID(), reason: 'First concurrent question edit.',
        criteria: { ...changed, question: 'First concurrent question.' } }),
      criteriaStore.save({ ...actor, expectedRevisionId: concurrentBase.revision.revisionId,
        expectedVersion: concurrentBase.headVersion, operationId: crypto.randomUUID(), reason: 'Second concurrent question edit.',
        criteria: { ...changed, question: 'Second concurrent question.' } }),
    ]);
    expect(concurrent.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const afterConcurrent = await criteriaStore.read(actor);
    expect(afterConcurrent?.headVersion).toBe(concurrentBase.headVersion + 1);
    await expect(criteriaStore.save({ ...actor, expectedRevisionId: created.revision.revisionId,
      expectedVersion: created.headVersion, operationId: crypto.randomUUID(), reason: 'Stale criteria edit.',
      criteria: { ...initial, question: 'Stale update' } })).rejects.toMatchObject({ status: 409 });

    const latest = await criteriaStore.read(actor);
    if (!latest) throw new Error('Expected latest criteria head.');
    const removedEnglish = await criteriaStore.save({ ...actor, expectedRevisionId: latest.revision.revisionId,
      expectedVersion: latest.headVersion, operationId: crypto.randomUUID(), reason: 'Stop English Gazette monitoring.',
      criteria: { ...latest.revision.criteria, termEn: '' } });
    expect(removedEnglish.changed).toBe(true);
    expect(await database.prepare(`SELECT language FROM policy_file_gazette_watch WHERE workspace_id=?1 AND file_id=?2`)
      .bind(workspaceId, fileId).all()).toMatchObject({ results: [{ language: 'fr' }] });
    expect(await fileState(database, workspaceId, fileId)).toMatchObject({
      events: beforeChangedSave.events, matches: beforeChangedSave.matches, receipts: beforeChangedSave.receipts,
      eventLanes: beforeChangedSave.eventLanes,
    });
  }, 120_000);

  it('rejects a workspace member without policy-write permission before changing any rows', async () => {
    const workspaceId = 'criteria-edit';
    const fileId = (await database.prepare(`SELECT id FROM policy_file WHERE workspace_id=?1 AND title='Criteria edit file'`)
      .bind(workspaceId).first<{ id: string }>())!.id;
    const criteriaStore = createPolicyFileCriteria(database);
    const head = await criteriaStore.read({ workspaceId, userId: ownerId, fileId });
    if (!head) throw new Error('Expected criteria head.');
    const before = await fileState(database, workspaceId, fileId);
    await expect(criteriaStore.save({ workspaceId, userId: viewerId, fileId,
      expectedRevisionId: head.revision.revisionId, expectedVersion: head.headVersion,
      operationId: crypto.randomUUID(), reason: 'Unauthorized edit attempt.',
      criteria: { ...head.revision.criteria, question: 'Should not be saved.' } })).rejects.toMatchObject({ status: 403 });
    expect(await fileState(database, workspaceId, fileId)).toEqual(before);
  });
});
