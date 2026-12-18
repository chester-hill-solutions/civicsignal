import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRuntimeSettings } from '../src/admin/settings.server';
import { runGazetteManualCheck, sourceFeedEventKeyV1, workspaceGazetteRequest } from '../services/home/app/workspace-gazette.server';
import { createPolicyFileEventStore } from '../src/web/policy-file-events.server';
import { assemblePolicyBrief, policyBriefFingerprint, policyBriefSourceKey } from '../src/web/policy-brief';
import { createPolicyGazette } from '../src/web/policy-gazette.server';
import { createSavedPolicyBriefs } from '../src/web/policy-saved-briefs.server';
import { createPolicySetups } from '../src/web/policy-setup.server';
import type { SourceFeedResponse } from '../src/routes/source-feed-contract';
import { splitSqlStatements } from './helpers/home-migrations';

const workspaceId = 'gazette-durable-brief-workspace';
const ownerId = 'gazette-durable-brief-owner';
const citationUrl = 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors65-fra.html';
const sourceObservedAt = '2026-12-03T18:00:00Z';
const correctedObservedAt = '2026-12-04T18:00:00Z';

function feedEvent(id: number, kind: 'added' | 'corrected', label: string, observedAt: string) {
  return { id, kind, recordId: 'record-durable-brief', editionId: 'ii', part: 'II' as const, label,
    publicationDate: '2026-04-22', observedAt, citationUrl, matches: { before: true, after: true } };
}

function sourcePage(events: SourceFeedResponse['events'], nextCursor: string): SourceFeedResponse {
  return { scope: { source: 'gazette', language: 'fr', publisher: 'Government of Canada',
    redistribution: 'metadata-only', attribution: 'Source: Canada Gazette, Government of Canada.', editions: [
      { editionId: 'i', part: 'I', publicationDate: '2026-04-18', observedAt: sourceObservedAt },
      { editionId: 'ii', part: 'II', publicationDate: '2026-04-22', observedAt: sourceObservedAt },
    ] }, events, hasMore: false, nextCursor };
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('durable Gazette references in immutable brief snapshots', () => {
  let worker: Miniflare;
  let database: D1Database;
  let seedNumber = 0;

  beforeAll(async () => {
    const name = 'gazette-durable-brief-test';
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
      database.prepare('INSERT INTO workspace(id,name) VALUES (?1,?2)').bind(workspaceId, 'Gazette durable brief fixture'),
      database.prepare('INSERT INTO user(id,name,email,email_verified) VALUES (?1,?2,?3,1)')
        .bind(ownerId, 'Gazette brief owner', 'gazette-durable-brief@example.test'),
      database.prepare("INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES ('gazette-brief-owner-member',?1,?2,'owner')")
        .bind(workspaceId, ownerId),
    ]);
  }, 30_000);

  afterAll(async () => { await worker?.dispose(); });

  it('links only the committed event, snapshots its exact identity, and leaves direct references unlinked', async () => {
    const setups = createPolicySetups(database);
    const draftId = crypto.randomUUID();
    const title = `Durable Gazette brief ${++seedNumber}`;
    await setups.save({ workspaceId, userId: ownerId, draftId, expectedVersion: null,
      draft: { title, question: 'Monitor a Gazette instrument',
        termEn: '', termFr: 'private-query-needle', exclusionsEn: [], exclusionsFr: [] } });
    const created = await setups.confirm({ workspaceId, userId: ownerId, draftId, expectedVersion: 1,
      gazetteAvailable: true, reviewedGazetteAvailable: true });
    const fileActor = { workspaceId, fileId: created.fileId, userId: ownerId };
    const gazette = createPolicyGazette(database);
    const savedBriefs = createSavedPolicyBriefs(database);
    const record = await gazette.read(fileActor);
    const watch = record.watches.find(item => item.language === 'fr');
    if (!watch) throw new Error('test expected a French Gazette watch');
    const laneActor = { ...fileActor, language: 'fr' as const, version: watch.version };

    const legacyEventKey = 'a'.repeat(64);
    await database.prepare(`INSERT INTO policy_file_gazette_reference(
        workspace_id,file_id,event_key,language,label,source_url,part,kind,publication_date,observed_at)
      VALUES (?1,?2,?3,'fr','Legacy direct Gazette reference',?4,'II','added','2026-04-22',?5)`)
      .bind(workspaceId, created.fileId, legacyEventKey, citationUrl, sourceObservedAt).run();

    const pages = [
      sourcePage([feedEvent(12, 'added', 'Gazette durable instrument', sourceObservedAt)], 'cursor-one'),
      sourcePage([feedEvent(13, 'added', 'Gazette durable instrument', correctedObservedAt)], 'cursor-two'),
    ];
    const fetch = vi.fn(async () => Response.json(pages.shift()));
    await createRuntimeSettings(database).applyDocument('test-admin', {
      group: 'feature-gates', scope: { type: 'workspace', workspaceId }, key: 'overrides',
    } as const, { features: { 'workspace.gazette_watch': true } }, {
      expectedVersion: 1, reason: 'enable Gazette watch for this disposable fixture',
    });
    const request = await workspaceGazetteRequest({ APP_AUTH_DB: database, CIVICSIGNAL_API: { fetch },
      WORKSPACE_STATUTE_LOOKUP_ID: workspaceId, WORKSPACE_STATUTE_LOOKUP_KEY: 'test-local-key' },
      { workspaceId, role: 'owner', canWritePolicy: true, canManageMembers: true });
    if (!request) throw new Error('the local Gazette fixture needs its fake service binding');
    let clockValue = Date.parse('2026-12-16T10:00:00Z');
    const now = () => clockValue++;

    expect(await runGazetteManualCheck(database, gazette, laneActor, request, now)).toEqual({ state: 'pageSaved' });
    const page = (await gazette.read(fileActor)).watches.find(item => item.language === 'fr');
    const display = page?.page?.events[0];
    if (!page?.pageId || !display?.durableIdentity) throw new Error('test expected a committed Gazette event pointer');
    const position = display.durableIdentity.position;
    const nativeSourceId = 'record-durable-brief';
    const metadataFingerprint = await sourceFeedEventKeyV1({ source: 'gazette', language: 'fr',
      recordId: nativeSourceId, kind: 'added', publicationDate: '2026-04-22', citationUrl,
      editionId: 'ii', part: 'II', label: 'Gazette durable instrument' });
    expect(display.eventKey).not.toBe(nativeSourceId);
    const expectedSourceKey = JSON.stringify([
      'gazette', nativeSourceId, metadataFingerprint, 'source-feed-metadata-fingerprint-v1', 'fr',
    ]);
    const addToBrief = await gazette.addReferenceToBrief({ ...laneActor, pageId: page.pageId, eventKey: display.eventKey });
    expect(addToBrief).toEqual({ state: 'saved', sourceKey: expectedSourceKey });
    expect(await gazette.addReferenceToBrief({ ...laneActor, pageId: page.pageId, eventKey: display.eventKey }))
      .toEqual({ state: 'already-saved', sourceKey: expectedSourceKey });
    expect(await savedBriefs.resolveAddToBrief(fileActor, expectedSourceKey)).toBe(expectedSourceKey);

    await gazette.saveReference({ ...laneActor, pageId: page.pageId, eventKey: display.eventKey });
    await gazette.saveReference({ ...laneActor, pageId: page.pageId, eventKey: display.eventKey });

    const eventRows = await createPolicyFileEventStore(database).listPage({ ...laneActor, userId: ownerId, limit: 20 });
    const durableEvent = eventRows.events.find(item => item.position === position);
    expect(durableEvent).toMatchObject({ position, source: 'gazette', nativeId: nativeSourceId, language: 'fr',
      eventKind: 'added', revisionFingerprint: metadataFingerprint });
    expect(JSON.stringify({ payload: durableEvent?.payload, provenance: durableEvent?.provenance }))
      .not.toContain('private-query-needle');

    const counts = await database.prepare(`SELECT
        (SELECT COUNT(*) FROM policy_file_gazette_reference WHERE workspace_id=?1 AND file_id=?2) AS reference_count,
        (SELECT COUNT(*) FROM policy_file_gazette_reference_event_link WHERE workspace_id=?1 AND file_id=?2) AS links`)
      .bind(workspaceId, created.fileId).first<{ reference_count: number; links: number }>();
    expect(counts).toEqual({ reference_count: 2, links: 1 });

    const references = await gazette.references(fileActor);
    const linked = references.find(reference => reference.sourceId === display.eventKey);
    const legacy = references.find(reference => reference.citation === 'Legacy direct Gazette reference');
    expect(linked?.sourceId).toBe(display.eventKey);
    expect(linked?.sourceId).not.toBe(nativeSourceId);
    expect(linked?.sourceEvent).toEqual({ position, nativeId: nativeSourceId,
      metadataFingerprint, eventKind: 'added' });
    expect(legacy?.sourceEvent).toBeUndefined();
    expect(legacy?.sourceId).toBe(legacyEventKey);

    const typedReferences = await gazette.typedReferences(fileActor);
    const typedLinked = typedReferences.find(reference => reference.sourceEvent?.position === position);
    const typedLegacy = typedReferences.find(reference => reference.citation === 'Legacy direct Gazette reference');
    expect(typedLinked).toMatchObject({ source: 'gazette', sourceId: nativeSourceId,
      revisionId: metadataFingerprint, revisionBasis: 'source-feed-metadata-fingerprint-v1', language: 'fr',
      sourceEvent: { position, nativeId: nativeSourceId, metadataFingerprint, eventKind: 'added' } });
    expect(typedLinked?.sourceId).not.toBe(display.eventKey);
    expect(typedLegacy).toMatchObject({ source: 'gazette', sourceId: legacyEventKey,
      revisionBasis: 'legacy-opaque-gazette-key-metadata-fingerprint-v1', language: 'fr' });
    expect(typedLegacy?.sourceEvent).toBeUndefined();
    const linkedSourceKey = policyBriefSourceKey(typedLinked!);
    expect(linkedSourceKey).toBe(expectedSourceKey);
    await expect(savedBriefs.resolveAddToBrief(fileActor, policyBriefSourceKey(typedLegacy!)))
      .rejects.toMatchObject({ status: 400 });

    const briefContent = assemblePolicyBrief({ title, language: 'fr', sources: typedReferences, notes: [] });
    const briefInput = { operationId: crypto.randomUUID(), language: 'fr' as const,
      sourceKeys: typedReferences.map(policyBriefSourceKey), noteIds: [], checkKeys: [],
      expectedFingerprint: await policyBriefFingerprint(briefContent.text) };
    expect(await savedBriefs.save({ ...fileActor, ...briefInput })).toEqual({ id: briefInput.operationId, outcome: 'saved' });
    expect(await savedBriefs.save({ ...fileActor, ...briefInput })).toEqual({ id: briefInput.operationId, outcome: 'existing' });
    const saved = await savedBriefs.read({ ...fileActor, briefId: briefInput.operationId });
    const snapshotReference = saved.snapshot.references.find(reference => reference.source.sourceEvent?.position === position);
    expect(snapshotReference?.source).toMatchObject({ source: 'gazette', sourceId: nativeSourceId,
      revisionId: metadataFingerprint, revisionBasis: 'source-feed-metadata-fingerprint-v1',
      language: 'fr', citation: 'Gazette durable instrument', sourceUrl: citationUrl,
      gazette: { part: 'II', kind: 'added', publicationDate: '2026-04-22', observedAt: sourceObservedAt } });
    expect(snapshotReference?.source.sourceEvent).toEqual({ position, nativeId: nativeSourceId,
      metadataFingerprint, eventKind: 'added' });
    expect(policyBriefSourceKey(snapshotReference!.source)).toBe(linkedSourceKey);
    expect(saved.text).toContain('Empreinte de métadonnées du fil v1 (pas une révision du contenu)');
    expect(saved.snapshot.references.find(reference => reference.source.citation === 'Legacy direct Gazette reference')
      ?.source.sourceEvent).toBeUndefined();
    expect(Object.keys(snapshotReference?.source.sourceEvent ?? {}).sort())
      .toEqual(['eventKind', 'metadataFingerprint', 'nativeId', 'position']);
    expect(JSON.stringify(saved.snapshot)).not.toContain('private-query-needle');
    expect(JSON.stringify(saved.snapshot)).not.toContain('source body');

    const frozenSnapshot = saved.snapshot;
    const frozenText = saved.text;

    expect(await runGazetteManualCheck(database, gazette, laneActor, request, now)).toEqual({ state: 'pageSaved' });
    const reobservedState = await gazette.read(fileActor);
    const reobservedPage = reobservedState.watches.find(item => item.language === 'fr');
    const reobserved = reobservedPage?.page?.events[0];
    expect(reobserved).toMatchObject({ observedAt: correctedObservedAt, durableIdentity: { position } });
    expect(reobserved?.eventKey).not.toBe(display.eventKey);
    if (!reobservedPage?.pageId || !reobserved) throw new Error('test expected a re-observed Gazette event pointer');
    expect(reobservedState.savedKeys).toContain(reobserved.eventKey);
    await gazette.saveReference({ ...laneActor, pageId: reobservedPage.pageId, eventKey: reobserved.eventKey });
    const reobservedReferences = await gazette.references(fileActor);
    const originalReference = reobservedReferences.find(reference => reference.sourceId === display.eventKey);
    expect(originalReference?.gazette.observedAt).toBe(sourceObservedAt);
    expect(originalReference?.sourceEvent).toEqual({ position, nativeId: 'record-durable-brief',
      metadataFingerprint: durableEvent!.revisionFingerprint, eventKind: 'added' });
    const reobservedCounts = await database.prepare(`SELECT
        (SELECT COUNT(*) FROM policy_file_gazette_reference WHERE workspace_id=?1 AND file_id=?2) AS reference_count,
        (SELECT COUNT(*) FROM policy_file_gazette_reference_event_link WHERE workspace_id=?1 AND file_id=?2) AS links,
        (SELECT COUNT(*) FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2) AS events`)
      .bind(workspaceId, created.fileId).first<{ reference_count: number; links: number; events: number }>();
    expect(reobservedCounts).toEqual({ reference_count: 2, links: 1, events: 1 });
    const reobservedTyped = (await gazette.typedReferences(fileActor))
      .find(reference => reference.sourceEvent?.position === position);
    expect(reobservedTyped).toMatchObject({ source: 'gazette', sourceId: nativeSourceId,
      revisionId: metadataFingerprint, revisionBasis: 'source-feed-metadata-fingerprint-v1', language: 'fr',
      sourceEvent: { position, nativeId: nativeSourceId, metadataFingerprint, eventKind: 'added' } });
    expect((await savedBriefs.read({ ...fileActor, briefId: briefInput.operationId })).snapshot).toEqual(frozenSnapshot);

    // A later committed correction gets its own event position but cannot rewrite this saved snapshot.
    const sourceLane = { workspaceId, fileId: created.fileId, source: 'gazette', language: 'fr' as const,
      partition: `both:${laneActor.version}` };
    const eventStore = createPolicyFileEventStore(database);
    const laneState = await eventStore.readSourceLane(sourceLane);
    if (!laneState) throw new Error('test expected a durable Gazette source lane');
    const correctionAt = '2026-12-05T18:00:00Z';
    const correctionLabel = 'Gazette corrected instrument';
    const correctionFingerprint = await sourceFeedEventKeyV1({ source: 'gazette', language: 'fr',
      recordId: 'record-durable-brief', kind: 'corrected', publicationDate: '2026-04-22', citationUrl,
      editionId: 'ii', part: 'II', label: correctionLabel });
    const correctionLease = await eventStore.reserveSourcePage({ ...sourceLane, expectedCursor: laneState.cursor,
      expectedLaneVersion: laneState.laneVersion, ruleVersion: laneState.ruleVersion,
      authorizedUserId: ownerId, now: clockValue + 10 });
    if (!correctionLease) throw new Error('test expected to reserve a correction page');
    const correctionStartedAt = new Date(clockValue + 11).toISOString();
    const correctionEndedAt = new Date(clockValue + 12).toISOString();
    await eventStore.commitSourcePage({ lease: correctionLease, nextCursor: 'cursor-three', events: [{
      source: 'gazette', nativeId: 'record-durable-brief', language: 'fr', revisionFingerprint: correctionFingerprint,
      eventKind: 'corrected', sourceUrl: citationUrl,
      published: { value: '2026-04-22', precision: 'day', timezone: null },
      event: { value: correctionAt, precision: 'instant', timezone: 'UTC' }, firstObservedAt: correctionStartedAt,
      payload: { label: correctionLabel, editionId: 'ii', part: 'II', publicationDate: '2026-04-22', citationUrl },
      provenance: { adapter: 'source-feed-fingerprint-v1', sourceObservations: [
        { feedSequenceId: 14, rawSourceKind: 'corrected', sourceObservedAt: correctionAt },
      ], publisher: 'Government of Canada', attribution: 'Source: Canada Gazette, Government of Canada.' },
    }], observation: { runId: crypto.randomUUID(), pageId: crypto.randomUUID(), cursorStart: laneState.cursor,
      cursorEnd: 'cursor-three', startedAt: correctionStartedAt, endedAt: correctionEndedAt, outcome: 'success',
      coverageThrough: null, knownGaps: [], officialHeadEvidence: null, runComplete: false }, now: clockValue + 13 });
    expect(await savedBriefs.save({ ...fileActor, ...briefInput })).toEqual({ id: briefInput.operationId, outcome: 'existing' });
    const afterCorrection = await savedBriefs.read({ ...fileActor, briefId: briefInput.operationId });
    expect(afterCorrection.snapshot).toEqual(frozenSnapshot);
    expect(afterCorrection.text).toBe(frozenText);
    expect((await gazette.references(fileActor)).find(reference => reference.sourceId === display.eventKey)?.sourceEvent)
      .toEqual({ position, nativeId: 'record-durable-brief', metadataFingerprint: durableEvent!.revisionFingerprint, eventKind: 'added' });

    const finalCounts = await database.prepare(`SELECT
        (SELECT COUNT(*) FROM policy_file_gazette_reference WHERE workspace_id=?1 AND file_id=?2) AS reference_count,
        (SELECT COUNT(*) FROM policy_file_gazette_reference_event_link WHERE workspace_id=?1 AND file_id=?2) AS links,
        (SELECT COUNT(*) FROM policy_file_event WHERE workspace_id=?1 AND file_id=?2) AS events`)
      .bind(workspaceId, created.fileId).first<{ reference_count: number; links: number; events: number }>();
    expect(finalCounts).toEqual({ reference_count: 2, links: 1, events: 2 });
  }, 60_000);
});
