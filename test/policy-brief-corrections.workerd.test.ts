import { readdir, readFile } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRuntimeSettings } from '../src/admin/settings.server';
import { runGazetteManualCheck, workspaceGazetteRequest } from '../services/home/app/workspace-gazette.server';
import type { SourceFeedResponse } from '../src/routes/source-feed-contract';
import { briefCorrectionReplacementComplete, briefNeedsCorrection, createPolicyBriefCorrections } from '../src/web/policy-brief-corrections.server';
import { assemblePolicyBrief, policyBriefFingerprint, policyBriefSourceKey } from '../src/web/policy-brief';
import { createPolicyFileEventStore } from '../src/web/policy-file-events.server';
import { createPolicyGazette } from '../src/web/policy-gazette.server';
import { createSavedPolicyBriefs } from '../src/web/policy-saved-briefs.server';
import { createPolicySetups } from '../src/web/policy-setup.server';
import type { PolicyEvidenceReference } from '../src/web/policy-source-evidence';
import { splitSqlStatements } from './helpers/home-migrations';

const owner = { workspaceId: 'review-workspace', userId: 'correction-owner' };
const writer = { ...owner, userId: 'correction-writer' };
const viewer = { ...owner, userId: 'correction-viewer' };
const outsider = { workspaceId: 'other-workspace', userId: 'correction-outsider' };
const sourceUrl = 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors65-fra.html';
const proofUrl = 'https://gazette.gc.ca/rp-pr/p2/2026/2026-05-06/html/erratum-errata-fra.html#notice';
const reason = 'The official notice explicitly corrects the cited French entry.';
const firstDate = '2026-12-03T18:00:00Z';
const laterDate = '2026-12-04T18:00:00Z';
const migration = '0026_policy_file_gazette_supersession.sql';
const d1TestTimeout = 30_000;

function event(id: number, recordId: string, kind: 'added' | 'corrected' | 'removed', label: string) {
  return { id, kind, recordId, label, editionId: 'ii', part: 'II' as const,
    publicationDate: '2026-04-22', observedAt: kind === 'added' ? firstDate : laterDate,
    citationUrl: sourceUrl, matches: { before: true, after: true } };
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('Gazette reviewer-attested brief corrections in disposable D1', () => {
  let worker: Miniflare;
  let db: D1Database;
  let key: { fileId: string; briefId: string };
  let firstSnapshot: string;
  let evidence: PolicyEvidenceReference;
  let oldPosition: number;
  let ambiguousOld: PolicyEvidenceReference;
  let secondOld: PolicyEvidenceReference;
  const positions = new Map<string, number>();

  async function migrate(filename: string) {
    const sql = await readFile(`services/home/auth-migrations/${filename}`, 'utf8');
    await db.batch(splitSqlStatements(sql).map(statement => db.prepare(statement)));
  }

  async function frozenSnapshot() {
    return (await db.prepare(`SELECT snapshot_json FROM policy_file_saved_brief
      WHERE workspace_id = ?1 AND file_id = ?2 AND id = ?3`)
      .bind(owner.workspaceId, key.fileId, key.briefId).first<string>('snapshot_json'))!;
  }

  function audit() {
    return db.prepare('SELECT * FROM policy_file_gazette_supersession').all().then(result => result.results);
  }

  function input(label = 'Exact correction', extra: Record<string, unknown> = {}) {
    return { ...key, oldPosition, correctionPosition: positions.get(label)!, proofUrl, reason, ...extra };
  }

  async function cloneSnapshot(snapshot: unknown, fileId = key.fileId, workspaceId = owner.workspaceId) {
    const briefId = crypto.randomUUID();
    await db.prepare(`INSERT INTO policy_file_saved_brief
      (workspace_id,file_id,id,title,language,author_id,author_name,saved_at,request_fingerprint,copy_text,snapshot_json)
      SELECT ?1,?2,?3,title,language,author_id,author_name,saved_at,request_fingerprint,copy_text,?4
      FROM policy_file_saved_brief WHERE workspace_id=?5 AND file_id=?6 AND id=?7`)
      .bind(workspaceId, fileId, briefId, JSON.stringify(snapshot), owner.workspaceId, key.fileId, key.briefId).run();
    return { fileId, briefId };
  }

  async function notice(actor: { workspaceId: string }, brief: typeof key) {
    return db.prepare(`SELECT ${briefNeedsCorrection('brief.snapshot_json', 'brief.workspace_id', 'brief.file_id')} AS needsCorrection
      FROM policy_file_saved_brief AS brief WHERE brief.workspace_id=?1 AND brief.file_id=?2 AND brief.id=?3`)
      .bind(actor.workspaceId, brief.fileId, brief.briefId).first();
  }

  function referenceRows() {
    return db.batch([
      db.prepare('SELECT * FROM policy_file_gazette_reference ORDER BY workspace_id,file_id,event_key'),
      db.prepare('SELECT * FROM policy_file_gazette_reference_event_link ORDER BY workspace_id,file_id,position'),
    ]).then(results => results.map(result => result.results));
  }

  function demoteBeforeBatch() {
    let demoted = false;
    const database = new Proxy(db, {
      get(target, property) {
        if (property === 'batch') {
          return async (statements: D1PreparedStatement[]) => {
            await target.prepare(`UPDATE workspace_member SET role_id='viewer' WHERE id='review-writer'`).run();
            demoted = true;
            return target.batch(statements);
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    return { database, wasDemoted: () => demoted,
      restore: () => db.prepare(`UPDATE workspace_member SET role_id='member' WHERE id='review-writer'`).run() };
  }

  beforeAll(async () => {
    const name = 'gazette-brief-corrections-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    const migrations = (await readdir('services/home/auth-migrations')).filter(file => file.endsWith('.sql')).sort();
    for (const filename of migrations.filter(file => file < migration)) await migrate(filename);
    await db.batch([
      db.prepare(`INSERT INTO workspace(id,name) VALUES ('review-workspace','Correction review'),('other-workspace','Other tenant')`),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('correction-owner','Owner','gazette-owner@example.test',1),('correction-writer','Writer','gazette-writer@example.test',1),
        ('correction-viewer','Viewer','gazette-viewer@example.test',1),('correction-outsider','Outsider','gazette-other@example.test',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('review-owner','review-workspace','correction-owner','owner'),('review-writer','review-workspace','correction-writer','member'),
        ('review-viewer','review-workspace','correction-viewer','viewer'),('other-owner','other-workspace','correction-outsider','owner')`),
    ]);

    const setups = createPolicySetups(db);
    const draftId = crypto.randomUUID();
    const title = 'Retained Gazette correction';
    await setups.save({ ...owner, draftId, expectedVersion: null, draft: { title, question: 'Monitor the Gazette',
      termEn: 'English term', termFr: 'Terme français', exclusionsEn: [], exclusionsFr: [] } });
    const created = await setups.confirm({ ...owner, draftId, expectedVersion: 1,
      gazetteAvailable: true, reviewedGazetteAvailable: true });
    const actor = { ...owner, fileId: created.fileId };
    const gazette = createPolicyGazette(db);
    const brief = createSavedPolicyBriefs(db);

    await createRuntimeSettings(db).applyDocument('test-admin', {
      group: 'feature-gates', scope: { type: 'workspace', workspaceId: owner.workspaceId }, key: 'overrides',
    } as const, { features: { 'workspace.gazette_watch': true } }, {
      expectedVersion: 1, reason: 'enable Gazette watch for this disposable fixture',
    });

    let clock = Date.parse('2026-12-16T10:00:00Z');
    const now = () => clock++;
    async function commit(language: 'en' | 'fr', cursor: string, events: SourceFeedResponse['events']) {
      const watch = (await gazette.read(actor)).watches.find(item => item.language === language)!;
      const lane = { ...actor, language, version: watch.version };
      const page: SourceFeedResponse = { scope: { source: 'gazette', language, publisher: 'Government of Canada',
        redistribution: 'metadata-only', attribution: 'Source: Canada Gazette, Government of Canada.', editions: [
          { editionId: 'i', part: 'I', publicationDate: '2026-04-18', observedAt: firstDate },
          { editionId: 'ii', part: 'II', publicationDate: '2026-04-22', observedAt: firstDate },
        ] }, events, hasMore: false, nextCursor: cursor };
      const request = await workspaceGazetteRequest({ APP_AUTH_DB: db, CIVICSIGNAL_API: { fetch: async () => Response.json(page) },
        WORKSPACE_STATUTE_LOOKUP_ID: actor.workspaceId, WORKSPACE_STATUTE_LOOKUP_KEY: 'disposable-test' },
        { workspaceId: actor.workspaceId, role: 'owner', canWritePolicy: true, canManageMembers: true })!;
      const result = await runGazetteManualCheck(db, gazette, lane, request, now);
      const displayed = (await gazette.read(actor)).watches.find(item => item.language === language)!;
      for (const item of displayed.page?.events ?? []) positions.set(item.label, item.durableIdentity!.position);
      return { result, displayed, lane };
    }

    const first = await commit('fr', 'first', [
      event(1, '123', 'added', 'Frozen original'),
      event(2, '123', 'added', 'Unsaved original'),
      event(20, 'ambiguous-record', 'added', 'Ambiguous original'),
      event(30, 'second-record', 'added', 'Second original'),
    ]);
    expect(first.result.state).toBe('pageSaved');
    oldPosition = positions.get('Frozen original')!;
    for (const item of first.displayed.page!.events.filter(item => item.label !== 'Unsaved original')) {
      await gazette.saveReference({ ...first.lane, pageId: first.displayed.pageId!, eventKey: item.eventKey });
    }
    const savedReferences = await gazette.typedReferences(actor);
    ambiguousOld = savedReferences.find(item => item.citation === 'Ambiguous original')!;
    secondOld = savedReferences.find(item => item.citation === 'Second original')!;
    const references = savedReferences.filter(item => item.citation === 'Frozen original');
    const content = assemblePolicyBrief({ title, language: 'fr', sources: references, notes: [] });
    const saved = await brief.save({ ...actor, operationId: crypto.randomUUID(), language: 'fr',
      sourceKeys: references.map(policyBriefSourceKey), noteIds: [], checkKeys: [],
      expectedFingerprint: await policyBriefFingerprint(content.text) });
    key = { fileId: actor.fileId, briefId: saved.id };
    firstSnapshot = await frozenSnapshot();
    evidence = JSON.parse(firstSnapshot).references[0].source;

    expect((await commit('fr', 'corrections', [
      event(3, '123', 'corrected', 'Exact correction'),
      event(4, 'other-instrument', 'corrected', 'Unrelated correction'),
      event(5, '123', 'corrected', 'Other correction'),
      event(6, '123', 'corrected', 'Coalesced correction'),
      event(7, '123', 'corrected', 'Coalesced correction'),
      event(8, '123', 'corrected', 'Repeated correction'),
      event(9, '123', 'removed', 'Removed'),
      event(21, 'ambiguous-record', 'corrected', 'Ambiguous record later correction'),
      event(31, 'second-record', 'corrected', 'Second correction'),
    ])).result.state).toBe('uncertain');
    expect((await commit('fr', 'repeat', [
      event(10, '123', 'corrected', 'Repeated correction'),
      event(11, '123', 'corrected', 'Successor correction'),
    ])).result.state).toBe('pageSaved');
    expect((await commit('en', 'translation', [
      event(11, '123', 'corrected', 'English correction'),
    ])).result.state).toBe('pageSaved');

    await db.batch([
      db.prepare('INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES (?1,?2,?3,?4)')
        .bind(outsider.workspaceId, key.fileId, 'Other tenant, same ID', outsider.userId),
      db.prepare('INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES (?1,?2,?3,?4)')
        .bind(owner.workspaceId, 'other-file', 'Same tenant, different file', owner.userId),
    ]);
    await migrate(migration);
  }, 90_000);

  afterAll(async () => { await worker?.dispose(); }, 30_000);

  it('keeps a frozen citation current until an exact review and refuses unsafe inputs without writing', async () => {
    const corrections = createPolicyBriefCorrections(db);
    expect(await frozenSnapshot()).toBe(firstSnapshot);
    expect(await notice(owner, key)).toEqual({ needsCorrection: 0 });
    expect(await corrections.readBriefReview(owner, key)).toMatchObject({
      canAttest: true, needsCorrection: false, corrections: [], citedEvents: [{ position: oldPosition }],
    });
    expect(await corrections.readBriefReview(viewer, key)).toEqual({
      canAttest: false, needsCorrection: false, corrections: [], citedEvents: [],
    });
    const priorReferences = await referenceRows();
    await expect(createPolicyGazette(db).saveAttestedReference({ ...writer, fileId: key.fileId }, input()))
      .rejects.toMatchObject({ status: 400 });
    expect(await referenceRows()).toEqual(priorReferences);
    await expect(corrections.attest(viewer, input())).rejects.toMatchObject({ status: 403 });
    await expect(corrections.readBriefReview(outsider, key)).rejects.toMatchObject({ status: 404 });
    await expect(corrections.attest({ ...outsider, workspaceId: owner.workspaceId }, input()))
      .rejects.toMatchObject({ status: 404 });
    for (const label of ['Unrelated correction', 'Coalesced correction', 'Repeated correction', 'English correction', 'Removed']) {
      await expect(corrections.attest(writer, input(label))).rejects.toMatchObject({ status: 400 });
    }
    for (const extra of [{ proofUrl: 'https://gazette.gc.ca.evil.test/rp-pr/p2/proof.html' },
      { proofUrl: 'https://evil.test@gazette.gc.ca/rp-pr/p2/proof.html' }, { proofUrl: 'https://gazette.gc.ca/' },
      { reason: '   ' }, { reason: 'x'.repeat(501) }, { correctionPosition: oldPosition }, { correctionPosition: 999 }]) {
      await expect(corrections.attest(writer, input('Exact correction', extra))).rejects.toMatchObject({ status: 400 });
    }
    const wrongFile = await cloneSnapshot(JSON.parse(firstSnapshot), 'other-file');
    const wrongTenant = await cloneSnapshot(JSON.parse(firstSnapshot), key.fileId, outsider.workspaceId);
    await expect(corrections.attest(owner, input('Exact correction', wrongFile))).rejects.toMatchObject({ status: 400 });
    await expect(corrections.attest(outsider, input('Exact correction', wrongTenant))).rejects.toMatchObject({ status: 400 });
    const unsavedPosition = positions.get('Unsaved original')!;
    const unsaved = (await createPolicyFileEventStore(db).listPage({ ...owner, fileId: key.fileId }))
      .events.find(item => item.position === unsavedPosition)!;
    const unlinked = await cloneSnapshot({ references: [{ source: { ...evidence, revisionId: unsaved.revisionFingerprint,
      sourceEvent: { ...evidence.sourceEvent, position: unsavedPosition, metadataFingerprint: unsaved.revisionFingerprint } } }] });
    expect((await corrections.readBriefReview(writer, unlinked)).citedEvents).toEqual([]);
    await expect(corrections.attest(writer, input('Exact correction', { ...unlinked, oldPosition: unsavedPosition })))
      .rejects.toMatchObject({ status: 400 });
    expect(await audit()).toEqual([]);
  }, d1TestTimeout);

  it('rechecks exact-file write authority inside the transaction after a concurrent demotion', async () => {
    const race = demoteBeforeBatch();
    try {
      await expect(createPolicyBriefCorrections(race.database).attest(writer, input())).rejects.toMatchObject({ status: 403 });
      expect(race.wasDemoted()).toBe(true);
      expect(await audit()).toEqual([]);
      expect(await notice(owner, key)).toEqual({ needsCorrection: 0 });
    } finally {
      await race.restore();
    }
  }, d1TestTimeout);

  it('rejects a same-fingerprint correction and a cited old endpoint with an ambiguous fingerprint', async () => {
    const original = ambiguousOld.sourceEvent!.position;
    // Model a historical duplicate revision fingerprint across distinct kinds.
    // The ordinary adapter hashes the kind; the database identity allows this
    // combination and the attestation service must still fail closed.
    const duplicate = await db.prepare(`INSERT INTO policy_file_event (
        event_id,workspace_id,file_id,position,source,native_id,language,revision_fingerprint,event_kind,
        source_url,published_at,published_precision,event_at,event_precision,event_timezone,first_observed_at,payload_json,provenance_json
      )
      SELECT 'duplicate-fingerprint',workspace_id,file_id,
        (SELECT MAX(position)+1 FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2),
        source,native_id,language,revision_fingerprint,'corrected',source_url,published_at,published_precision,
        event_at,event_precision,event_timezone,first_observed_at,payload_json,
        json_set(provenance_json,'$.sourceObservations[0].rawSourceKind','corrected')
      FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2 AND position=?3 RETURNING position`)
      .bind(owner.workspaceId, key.fileId, original).first<number>('position');
    await db.prepare(`INSERT INTO policy_file_event_match
        (workspace_id,file_id,event_position,observation_id,rule_revision_id,reason_codes_json,origin)
      SELECT workspace_id,file_id,?4,observation_id,rule_revision_id,reason_codes_json,origin
      FROM policy_file_event_match WHERE workspace_id=?1 AND file_id=?2 AND event_position=?3`)
      .bind(owner.workspaceId, key.fileId, original, duplicate).run();

    const corrections = createPolicyBriefCorrections(db);
    const brief = await cloneSnapshot({ references: [{ source: ambiguousOld }] });
    expect((await corrections.readBriefReview(writer, brief)).citedEvents).toEqual([]);
    await expect(corrections.attest(writer, input('Exact correction', {
      ...brief, oldPosition: original, correctionPosition: duplicate,
    }))).rejects.toMatchObject({ status: 400 });
    await expect(corrections.attest(writer, input('Ambiguous record later correction', {
      ...brief, oldPosition: original,
    }))).rejects.toMatchObject({ status: 400 });
    expect(await audit()).toEqual([]);
  }, d1TestTimeout);

  it('atomically records one actor audit, idempotently retries, and links both exact history positions', async () => {
    const corrections = createPolicyBriefCorrections(db);
    const results = await Promise.all([corrections.attest(writer, input()), corrections.attest(writer, input())]);
    expect(results.map(row => row.state).sort()).toEqual(['already-attested', 'attested']);
    await expect(corrections.attest(owner, input())).rejects.toMatchObject({ status: 409 });
    await expect(corrections.attest(writer, input('Other correction'))).rejects.toMatchObject({ status: 409 });
    await expect(corrections.attest(writer, input('Exact correction', { reason: 'Different interpretation' })))
      .rejects.toMatchObject({ status: 409 });
    expect(await audit()).toEqual([{
      workspace_id: owner.workspaceId, file_id: key.fileId, old_position: oldPosition,
      correction_position: positions.get('Exact correction'), brief_id: key.briefId, actor_user_id: writer.userId,
      proof_url: proofUrl, reason, attested_at: expect.any(Number),
    }]);
    const review = await corrections.readBriefReview(viewer, key);
    expect(review).toMatchObject({ canAttest: false, needsCorrection: true, citedEvents: [],
      corrections: [{ basis: 'reviewer-attested', reason, proofUrl, actorUserId: writer.userId,
        oldEvent: { position: oldPosition, revisionId: evidence.revisionId, eventKind: 'added' },
        newEvent: { position: positions.get('Exact correction'), eventKind: 'corrected' } }] });
    for (const item of [review.corrections[0]!.oldEvent, review.corrections[0]!.newEvent]) {
      const page = await createPolicyFileEventStore(db).listPage({ ...viewer, fileId: key.fileId, cursor: item.historyCursor });
      expect(page.events[0]).toMatchObject({ position: item.position, revisionFingerprint: item.revisionId, sourceUrl });
    }
    expect(await notice(viewer, key)).toEqual({ needsCorrection: 1 });
    expect(await frozenSnapshot()).toBe(firstSnapshot);
  }, d1TestTimeout);

  it('projects only a boolean for the exact frozen typed tuple and isolates files and tenants', async () => {
    const corrections = createPolicyBriefCorrections(db);
    const correctionsCopy = await cloneSnapshot({ references: [{ source: evidence }] });
    expect(await notice(owner, correctionsCopy)).toEqual({ needsCorrection: 1 });
    expect((await corrections.readBriefReview(owner, correctionsCopy)).needsCorrection).toBe(true);
    const wrongIdentity = [
      { source: 'bill' }, { revisionBasis: 'legacy-opaque-gazette-key-metadata-fingerprint-v1' }, { language: 'en' },
      { sourceId: 'unrelated' }, { sourceId: 123 }, { revisionId: 'b'.repeat(64) }, { sourceEvent: undefined },
      ...[{ position: String(oldPosition) }, { position: oldPosition + 1 }, { nativeId: 'unrelated' }, { nativeId: 123 },
        { metadataFingerprint: 'b'.repeat(64) }, { eventKind: 'corrected' }]
        .map(change => ({ sourceEvent: { ...evidence.sourceEvent, ...change } })),
    ];
    for (const change of wrongIdentity) {
      const altered = await cloneSnapshot({ references: ['legacy', { source: { ...evidence, ...change } }] });
      expect(await notice(owner, altered)).toEqual({ needsCorrection: 0 });
      expect((await corrections.readBriefReview(owner, altered)).needsCorrection).toBe(false);
    }
    const wrongFile = await cloneSnapshot(JSON.parse(firstSnapshot), 'other-file');
    const wrongTenant = await cloneSnapshot(JSON.parse(firstSnapshot), key.fileId, outsider.workspaceId);
    expect(await notice(owner, wrongFile)).toEqual({ needsCorrection: 0 });
    expect(await notice(outsider, wrongTenant)).toEqual({ needsCorrection: 0 });
    expect((await corrections.readBriefReview(outsider, wrongTenant)).corrections).toEqual([]);
    expect(await audit()).toHaveLength(1);
  }, d1TestTimeout);

  it('enforces append-only edges, durable reference/brief anchors and both scoped foreign keys', async () => {
    for (const sql of [
      `UPDATE policy_file_gazette_supersession SET reason='changed'`,
      `DELETE FROM policy_file_gazette_supersession`,
      `INSERT OR REPLACE INTO policy_file_gazette_supersession SELECT * FROM policy_file_gazette_supersession`,
    ]) {
      await expect(db.prepare(sql).run()).rejects.toThrow('append-only');
    }
    await expect(db.prepare(`DELETE FROM policy_file_gazette_reference_event_link WHERE workspace_id=?1 AND file_id=?2
      AND position=?3`).bind(owner.workspaceId, key.fileId, oldPosition).run()).rejects.toThrow('FOREIGN KEY');
    await expect(db.prepare(`DELETE FROM policy_file_saved_brief WHERE workspace_id=?1 AND file_id=?2 AND id=?3`)
      .bind(owner.workspaceId, key.fileId, key.briefId).run()).rejects.toThrow('FOREIGN KEY');
    await expect(db.prepare(`INSERT INTO policy_file_gazette_supersession
        (workspace_id,file_id,old_position,correction_position,brief_id,actor_user_id,proof_url,reason,attested_at)
      VALUES (?1,?2,?3,999,?4,?5,?6,?7,?8)`)
      .bind(owner.workspaceId, key.fileId, ambiguousOld.sourceEvent!.position, key.briefId,
        writer.userId, proofUrl, reason, Date.now()).run()).rejects.toThrow('FOREIGN KEY');
    expect((await db.prepare('PRAGMA foreign_key_list(policy_file_gazette_supersession)').all()).results)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ table: 'policy_file_event', from: 'correction_position', to: 'position' }),
        expect.objectContaining({ table: 'policy_file_gazette_reference_event_link', from: 'old_position', to: 'position' }),
      ]));
    expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
    expect(await audit()).toHaveLength(1);
  }, d1TestTimeout);

  it('saves only the attested off-page reference, rechecks roles and scope, and does not select it automatically', async () => {
    const gazette = createPolicyGazette(db);
    const actor = { ...writer, fileId: key.fileId };
    const selection = input();
    const prior = await referenceRows();
    const watch = (await gazette.read(actor)).watches.find(item => item.language === 'fr')!;
    expect(watch.page?.events.some(item => item.durableIdentity?.position === selection.correctionPosition)).toBe(false);

    const wrongFile = await cloneSnapshot(JSON.parse(firstSnapshot), 'other-file');
    const wrongTenant = await cloneSnapshot(JSON.parse(firstSnapshot), key.fileId, outsider.workspaceId);
    const wrongCitation = await cloneSnapshot({ references: [{ source: { ...evidence, language: 'en' } }] });
    await expect(gazette.saveAttestedReference({ ...viewer, fileId: key.fileId }, selection))
      .rejects.toMatchObject({ status: 403 });
    await expect(gazette.saveAttestedReference({ ...writer, fileId: wrongFile.fileId }, { ...selection, ...wrongFile }))
      .rejects.toMatchObject({ status: 400 });
    await expect(gazette.saveAttestedReference({ ...outsider, fileId: key.fileId }, { ...selection, ...wrongTenant }))
      .rejects.toMatchObject({ status: 400 });
    await expect(gazette.saveAttestedReference(actor, { ...selection, ...wrongCitation }))
      .rejects.toMatchObject({ status: 400 });
    await expect(gazette.saveAttestedReference(actor, input('Other correction'))).rejects.toMatchObject({ status: 400 });
    await expect(gazette.saveAttestedReference(actor, { correctionPosition: selection.correctionPosition }))
      .rejects.toMatchObject({ status: 400 });

    const race = demoteBeforeBatch();
    try {
      await expect(createPolicyGazette(race.database).saveAttestedReference(actor, selection)).rejects.toMatchObject({ status: 403 });
      expect(race.wasDemoted()).toBe(true);
    } finally {
      await race.restore();
    }
    expect(await referenceRows()).toEqual(prior);
    expect(await audit()).toHaveLength(1);

    const results = await Promise.all([
      gazette.saveAttestedReference(actor, selection),
      gazette.saveAttestedReference(actor, { ...selection, label: 'Forged title', sourceUrl: 'https://not-the-gazette.test' }),
    ]);
    expect(results.map(result => result.state).sort()).toEqual(['already-saved', 'saved']);
    expect((await referenceRows()).map(rows => rows.length)).toEqual(prior.map(rows => rows.length + 1));
    expect(await audit()).toHaveLength(1);
    expect(await frozenSnapshot()).toBe(firstSnapshot);

    const exactCopy = await cloneSnapshot(JSON.parse(firstSnapshot));
    expect(await gazette.saveAttestedReference(actor, { ...selection, briefId: exactCopy.briefId }))
      .toEqual({ state: 'already-saved' });
    const saved = (await gazette.typedReferences(actor)).find(reference =>
      reference.sourceEvent?.position === selection.correctionPosition)!;
    expect(saved).toMatchObject({ citation: 'Exact correction', sourceUrl, source: 'gazette', sourceId: '123',
      revisionBasis: 'source-feed-metadata-fingerprint-v1', language: 'fr', excerpt: null, anchors: null,
      sourceEvent: { position: selection.correctionPosition, nativeId: '123', eventKind: 'corrected' } });
    expect(await createSavedPolicyBriefs(db).resolveAddToBrief(actor, policyBriefSourceKey(saved)))
      .toBe(policyBriefSourceKey(saved));
  }, d1TestTimeout);

  it('requires every exact immediate replacement, and refuses to save a correction that is itself superseded', async () => {
    const gazette = createPolicyGazette(db);
    const corrections = createPolicyBriefCorrections(db);
    const actor = { ...writer, fileId: key.fileId };
    const secondKey = await cloneSnapshot({ references: [{ source: secondOld }] });
    const second = { ...input('Second correction'), ...secondKey, oldPosition: secondOld.sourceEvent!.position };
    await corrections.attest(writer, second);
    expect(await gazette.saveAttestedReference(actor, second)).toEqual({ state: 'saved' });
    const saved = await gazette.typedReferences(actor);
    const firstReplacement = saved.find(item => item.citation === 'Exact correction')!;
    const secondReplacement = saved.find(item => item.citation === 'Second correction')!;

    const replacementKey = await cloneSnapshot({ references: [{ source: firstReplacement }] });
    const successor = { ...input('Successor correction'), ...replacementKey, oldPosition: firstReplacement.sourceEvent!.position };
    await corrections.attest(writer, successor);
    const before = await referenceRows();
    await expect(gazette.saveAttestedReference(actor, input())).rejects.toMatchObject({ status: 400 });
    expect(await referenceRows()).toEqual(before);
    expect(await gazette.saveAttestedReference(actor, successor)).toEqual({ state: 'saved' });
    const latest = (await gazette.typedReferences(actor)).find(item => item.citation === 'Successor correction')!;

    const frozen = (...sources: PolicyEvidenceReference[]) => JSON.stringify({ references: sources.map(source => ({ source })) });
    const bothOld = frozen(evidence, secondOld);
    const bothNew = frozen(firstReplacement, secondReplacement);
    async function complete(oldSnapshot: string, newSnapshot: string, workspaceId = owner.workspaceId, fileId = key.fileId) {
      return db.prepare(`SELECT ${briefCorrectionReplacementComplete('?1','?2','?3','?4')} AS complete`)
        .bind(oldSnapshot, newSnapshot, workspaceId, fileId).first<number>('complete');
    }
    expect(await complete(bothOld, bothNew)).toBe(1);
    expect(await complete(frozen(evidence), frozen(firstReplacement))).toBe(1);
    for (const missingOrWrong of [frozen(), frozen(firstReplacement), frozen(secondReplacement),
      frozen(firstReplacement, secondReplacement, evidence), frozen(latest, secondReplacement),
      frozen({ ...firstReplacement, sourceEvent: undefined }, secondReplacement),
      frozen({ ...firstReplacement, language: 'en' }, secondReplacement)]) {
      expect(await complete(bothOld, missingOrWrong)).toBe(0);
    }
    expect(await complete(frozen(ambiguousOld), bothNew)).toBe(0);
    expect(await complete(bothOld, bothNew, outsider.workspaceId)).toBe(0);
    expect(await complete(bothOld, bothNew, owner.workspaceId, 'other-file')).toBe(0);
  }, d1TestTimeout);
});
