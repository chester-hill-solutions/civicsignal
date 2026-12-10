import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { briefCheckKeySchema, briefSourceKeySchema } from '../src/web/brief-citation';
import { BRIEF_PROMPT_VERSION, briefModelConfig } from '../src/web/brief-prompts';
import {
  UnsupportedBriefDocumentVersion, briefDocumentFingerprint, briefDocumentText,
  migrateBriefDocument, validateBriefDocument, type BriefDocument,
} from '../src/web/brief-document';
import { briefDraftRetentionDays, createPolicyBriefs } from '../src/web/policy-briefs.server';
import { workerdAuthD1 } from './helpers/workerd-auth-d1';

const fixture: unknown = JSON.parse(readFileSync(new URL('./fixtures/brief-document/v1.json', import.meta.url), 'utf8'));
const title = 'Authored brief fixture';
const language = 'en' as const;
const owner = { workspaceId: 'brief-workspace', userId: 'owner', fileId: 'file' };
const writer = { ...owner, userId: 'writer' };
const viewer = { ...owner, userId: 'viewer' };
const outsider = { ...owner, userId: 'outsider' };
const otherWorkspace = { ...owner, workspaceId: 'other-workspace' };
const day = 24 * 60 * 60 * 1000;
const proposalEvidenceId = 'statutes-canada:proposal-act';
const proposalCitation = 'Proposal Act, s. 2';
const proposalUrl = 'https://laws-lois.justice.gc.ca/eng/acts/P-1/section-2.html';
const proposalSourceKey = JSON.stringify([false, proposalEvidenceId, 'en']);
const fixtureCitedBlock = '1c7b2e3d-4e5f-4061-9b2c-3d4e5f6a7b81';

function uuid(index: number): string {
  return '00000000-0000-4000-8000-' + String(index).padStart(12, '0');
}

function append(document: BriefDocument, index: number, text: string): BriefDocument {
  return validateBriefDocument({ ...document, blocks: [...document.blocks,
    { type: 'paragraph', id: uuid(index), content: [{ type: 'text', text }] }] });
}

const document1 = migrateBriefDocument(fixture);
const document2 = append(document1, 901, 'Second saved version.');
const document3 = append(document2, 902, 'Third saved version.');

/** A final candidate with no citations and no unverified markers. */
const cleanFinalDocument = validateBriefDocument({ schemaVersion: 1, blocks: [
  { type: 'paragraph', id: uuid(903), content: [{ type: 'text', text: 'Ready for the principal.' }] },
] });
const brokenCitationDocument = validateBriefDocument({ schemaVersion: 1, blocks: [
  { type: 'paragraph', id: uuid(911), content: [
    { type: 'text', text: 'See ' },
    { type: 'citation', id: uuid(912), sourceKey: briefSourceKeySchema.parse([false, 'missing-source', 'en']),
      snapshot: { citation: 'Missing Act, s. 1', sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/M-1/section-1.html',
        language: 'en', origin: 'official' } },
  ] },
] });
const unverifiedDocument = validateBriefDocument({ schemaVersion: 1, blocks: [
  { type: 'paragraph', id: uuid(913), content: [
    { type: 'unverified', id: uuid(914), text: 'Officials expect the guidance to change.' },
  ] },
] });
const verifiedDocument = validateBriefDocument({ schemaVersion: 1, blocks: [
  { type: 'paragraph', id: uuid(915), content: [
    { type: 'text', text: 'Per the record ' },
    { type: 'citation', id: uuid(916), sourceKey: briefSourceKeySchema.parse([false, proposalEvidenceId, 'en']),
      snapshot: { citation: proposalCitation, sourceUrl: proposalUrl, language: 'en', origin: 'official' } },
    { type: 'text', text: ' the point is settled.' },
  ] },
] });

function fingerprint(document: BriefDocument): Promise<string> {
  return briefDocumentFingerprint(document, { title, language });
}

function request(document: unknown, operationId = crypto.randomUUID()) {
  return { operationId, title, language, document };
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('authored brief persistence in D1', () => {
  let harness: Awaited<ReturnType<typeof workerdAuthD1>>;
  let db: D1Database;
  let briefs: ReturnType<typeof createPolicyBriefs>;

  beforeAll(async () => {
    harness = await workerdAuthD1('policy-briefs-test');
    db = harness.db;
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('brief-workspace','Briefs'), ('other-workspace','Elsewhere')"),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@example.test',1), ('writer','Writer','writer@example.test',1),
        ('viewer','Viewer','viewer@example.test',1), ('outsider','Outsider','outsider@example.test',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner-brief','brief-workspace','owner','owner'), ('writer-brief','brief-workspace','writer','member'),
        ('viewer-brief','brief-workspace','viewer','viewer'), ('owner-other','other-workspace','owner','owner')`),
      db.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES
        ('brief-workspace','file',?1,'owner'), ('other-workspace','foreign-file',?1,'owner'), ('brief-workspace','other-file',?1,'owner')`).bind(title),
      db.prepare(`INSERT INTO policy_file_evidence(workspace_id, file_id, corpus_id, source_id, language, act, section,
          citation, source_url, attribution, excerpt, observed_at, saved_by)
        VALUES ('brief-workspace', 'file', 'statutes-canada', ?1, 'en', 'Proposal Act', '2', ?2, ?3, 'Justice Laws', NULL,
          '2026-12-01T00:00:00Z', 'owner')`).bind(proposalEvidenceId, proposalCitation, proposalUrl),
    ]);
    briefs = createPolicyBriefs(db);
  });
  afterAll(async () => { await harness?.dispose(); });
  beforeEach(async () => {
    await db.batch([
      db.prepare('DELETE FROM policy_file_brief_proposal_decision'),
      db.prepare('DELETE FROM policy_file_brief_proposal'),
      db.prepare('DELETE FROM policy_file_brief_version'),
      db.prepare('DELETE FROM policy_file_brief'),
    ]);
  });

  async function createBrief(document: BriefDocument = document1): Promise<string> {
    const briefId = crypto.randomUUID();
    await briefs.create(owner, request(document, briefId));
    return briefId;
  }

  async function proposalCount(): Promise<number> {
    const row = await db.prepare('SELECT count(*) AS n FROM policy_file_brief_proposal').first<{ n: number }>();
    return row?.n ?? 0;
  }

  async function count(table: 'policy_file_brief' | 'policy_file_brief_version'): Promise<number> {
    const row = await db.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>();
    return row?.n ?? 0;
  }

  it('creates the head and version 1 from one document', async () => {
    const operationId = crypto.randomUUID();
    expect(await briefs.create(owner, request(document1, operationId))).toEqual({ id: operationId, outcome: 'created' });
    expect(await db.prepare(`SELECT current_version AS currentVersion, status, title, language, author_id AS authorId
      FROM policy_file_brief WHERE id = ?`).bind(operationId).first())
      .toEqual({ currentVersion: 1, status: 'draft', title, language: 'en', authorId: 'owner' });
    expect(await db.prepare(`SELECT schema_version AS schemaVersion, text, fingerprint, author_id AS authorId,
        parent_version AS parentVersion, operation_id AS operationId
      FROM policy_file_brief_version WHERE brief_id = ? AND version = 1`).bind(operationId).first())
      .toEqual({ schemaVersion: 1, text: briefDocumentText(document1), fingerprint: await fingerprint(document1),
        authorId: 'owner', parentVersion: null, operationId });
    expect(await briefs.read(writer, operationId)).toMatchObject({
      id: operationId, title, language: 'en', status: 'draft', author: 'Owner', currentVersion: 1,
      version: { version: 1, schemaVersion: 1, author: 'Owner', parentVersion: null, document: document1 },
    });
  });

  it('replays a create by operation id and rejects the same id with a different request', async () => {
    const operationId = crypto.randomUUID();
    const input = request(document1, operationId);
    await briefs.create(owner, input);
    expect(await briefs.create(owner, input)).toEqual({ id: operationId, outcome: 'existing' });
    expect(await count('policy_file_brief')).toBe(1);
    expect(await count('policy_file_brief_version')).toBe(1);
    await expect(briefs.create(owner, { ...input, title: 'Different title' }))
      .rejects.toMatchObject({ status: 409, code: 'already-submitted' });
  });

  it('appends version 2 and 3 and keeps each version author', async () => {
    const briefId = crypto.randomUUID();
    await briefs.create(owner, request(document1, briefId));
    expect(await briefs.save(writer, { briefId, expectedVersion: 1, expectedFingerprint: await fingerprint(document2),
      operationId: crypto.randomUUID(), document: document2 })).toEqual({ id: briefId, version: 2, outcome: 'saved' });
    expect(await briefs.save(owner, { briefId, expectedVersion: 2, expectedFingerprint: await fingerprint(document3),
      operationId: crypto.randomUUID(), document: document3 })).toEqual({ id: briefId, version: 3, outcome: 'saved' });
    const read = await briefs.read(owner, briefId);
    expect(read.currentVersion).toBe(3);
    expect(read.version.document).toEqual(document3);
    expect((await briefs.versions(owner, briefId)).map(({ version, author }) => ({ version, author }))).toEqual([
      { version: 3, author: 'Owner' }, { version: 2, author: 'Writer' }, { version: 1, author: 'Owner' },
    ]);
  });

  it('deduplicates a double submit and rejects a reused operation id with a different request', async () => {
    const briefId = crypto.randomUUID();
    await briefs.create(owner, request(document1, briefId));
    const save = { briefId, expectedVersion: 1, expectedFingerprint: await fingerprint(document2),
      operationId: crypto.randomUUID(), document: document2 };
    expect((await Promise.all([briefs.save(writer, save), briefs.save(writer, save)]))
      .map(result => result.outcome).sort()).toEqual(['existing', 'saved']);
    expect(await count('policy_file_brief_version')).toBe(2);
    expect(await briefs.save(writer, save)).toEqual({ id: briefId, version: 2, outcome: 'existing' });
    expect(await db.prepare('SELECT current_version AS currentVersion FROM policy_file_brief WHERE id = ?').bind(briefId).first())
      .toEqual({ currentVersion: 2 });
    await expect(briefs.save(writer, { ...save, document: document3, expectedFingerprint: await fingerprint(document3) }))
      .rejects.toMatchObject({ status: 409, code: 'already-submitted' });
    expect(await count('policy_file_brief_version')).toBe(2);
  });

  it('rejects a stale expected version or fingerprint without writing or moving the head', async () => {
    const briefId = crypto.randomUUID();
    await briefs.create(owner, request(document1, briefId));
    await briefs.save(owner, { briefId, expectedVersion: 1, expectedFingerprint: await fingerprint(document2),
      operationId: crypto.randomUUID(), document: document2 });
    await expect(briefs.save(writer, { briefId, expectedVersion: 1, expectedFingerprint: await fingerprint(document3),
      operationId: crypto.randomUUID(), document: document3 })).rejects.toMatchObject({ status: 409 });
    await expect(briefs.save(writer, { briefId, expectedVersion: 2, expectedFingerprint: '0'.repeat(64),
      operationId: crypto.randomUUID(), document: document3 })).rejects.toMatchObject({ status: 409 });
    expect(await count('policy_file_brief_version')).toBe(2);
    expect(await db.prepare('SELECT current_version AS currentVersion FROM policy_file_brief WHERE id = ?').bind(briefId).first())
      .toEqual({ currentVersion: 2 });
  });

  it('keeps one winner across two sessions: the stale save is 409, the head and versions stay, and a retry replays', async () => {
    const briefId = await createBrief();
    // Both sessions read the same head at version 1.
    const sessionOne = await briefs.read(owner, briefId);
    const sessionTwo = await briefs.read(writer, briefId);
    expect([sessionOne.currentVersion, sessionTwo.currentVersion]).toEqual([1, 1]);
    const sessionOneSave = { briefId, expectedVersion: sessionOne.currentVersion,
      expectedFingerprint: await fingerprint(document2), operationId: crypto.randomUUID(), document: document2 };
    expect(await briefs.save(writer, sessionOneSave)).toEqual({ id: briefId, version: 2, outcome: 'saved' });
    // Session two still holds version 1: the guarded write appends nothing.
    await expect(briefs.save(owner, { briefId, expectedVersion: sessionTwo.currentVersion,
      expectedFingerprint: await fingerprint(document3), operationId: crypto.randomUUID(), document: document3 }))
      .rejects.toMatchObject({ status: 409, code: 'already-submitted' });
    expect(await db.prepare('SELECT current_version AS currentVersion FROM policy_file_brief WHERE id = ?')
      .bind(briefId).first()).toEqual({ currentVersion: 2 });
    expect(await count('policy_file_brief_version')).toBe(2);
    // Session two reloads the winner's version rather than losing its text silently.
    const reloaded = await briefs.read(owner, briefId);
    expect(reloaded.currentVersion).toBe(2);
    expect(reloaded.version.document).toEqual(document2);
    // A retried operation id from session one replays its stored version.
    expect(await briefs.save(writer, sessionOneSave)).toEqual({ id: briefId, version: 2, outcome: 'existing' });
    expect(await count('policy_file_brief_version')).toBe(2);
  });

  it('refuses a save on a final head and forks a new draft instead (D1)', async () => {
    const briefId = await createBrief();
    await briefs.save(owner, { briefId, expectedVersion: 1, expectedFingerprint: await fingerprint(cleanFinalDocument),
      operationId: crypto.randomUUID(), status: 'final', document: cleanFinalDocument });
    const final = await briefs.read(owner, briefId);
    expect(final.status).toBe('final');
    await expect(briefs.save(writer, { briefId, expectedVersion: final.currentVersion,
      expectedFingerprint: await fingerprint(document3), operationId: crypto.randomUUID(), document: document3 }))
      .rejects.toMatchObject({ status: 409 });
    expect(await db.prepare('SELECT status, current_version AS currentVersion FROM policy_file_brief WHERE id = ?')
      .bind(briefId).first()).toEqual({ status: 'final', currentVersion: 2 });
    expect(await count('policy_file_brief_version')).toBe(2);
    // D1: revising a final is a new brief, not an edit of the final head.
    const forkId = crypto.randomUUID();
    expect(await briefs.create(writer, request(final.version.document, forkId))).toEqual({ id: forkId, outcome: 'created' });
    const fork = await briefs.read(writer, forkId);
    expect(fork).toMatchObject({ id: forkId, status: 'draft', currentVersion: 1,
      version: { version: 1, parentVersion: null } });
    expect(fork.version.document).toEqual(final.version.document);
  });

  it('rejects documents over the 256 KiB stored bound', async () => {
    const big = validateBriefDocument({ schemaVersion: 1, blocks: Array.from({ length: 40 }, (_, index) => ({
      type: 'paragraph', id: uuid(index + 1), content: [{ type: 'text', text: 'a'.repeat(4000) }],
    })) });
    await expect(briefs.create(owner, request(big))).rejects.toMatchObject({ status: 400, code: 'invalid' });
    const tooLarge = { schemaVersion: 1, blocks: Array.from({ length: 70 }, (_, index) => ({
      type: 'paragraph', id: uuid(index + 1), content: [{ type: 'text', text: 'a'.repeat(4000) }],
    })) };
    await expect(briefs.create(owner, request(tooLarge))).rejects.toMatchObject({ status: 400, code: 'invalid' });
    expect(await count('policy_file_brief')).toBe(0);
  });

  it('migrates the current document on read and rejects an unknown stored schema version', async () => {
    const briefId = crypto.randomUUID();
    await briefs.create(owner, request(document1, briefId));
    expect((await briefs.read(owner, briefId)).version.document).toEqual(document1);
    await db.prepare('UPDATE policy_file_brief_version SET document_json = ? WHERE brief_id = ? AND version = 1')
      .bind(JSON.stringify({ schemaVersion: 2, blocks: [] }), briefId).run();
    await expect(briefs.read(owner, briefId)).rejects.toBeInstanceOf(UnsupportedBriefDocumentVersion);
  });

  it('shows drafts to writers only and finals to viewers', async () => {
    const briefId = crypto.randomUUID();
    await briefs.create(owner, request(document1, briefId));
    await expect(briefs.read(viewer, briefId)).rejects.toMatchObject({ status: 404 });
    expect((await briefs.read(writer, briefId)).id).toBe(briefId);
    await expect(briefs.save(viewer, { briefId, expectedVersion: 1, expectedFingerprint: await fingerprint(document2),
      operationId: crypto.randomUUID(), document: document2 })).rejects.toMatchObject({ status: 403 });
    await expect(briefs.read(outsider, briefId)).rejects.toMatchObject({ status: 404 });
    await expect(briefs.read(otherWorkspace, briefId)).rejects.toMatchObject({ status: 404 });
    await expect(briefs.read({ ...owner, fileId: 'other-file' }, briefId)).rejects.toMatchObject({ status: 404 });
    expect((await briefs.list(viewer)).briefs).toEqual([]);
    expect((await briefs.list(writer)).briefs.map(brief => brief.id)).toEqual([briefId]);
    await briefs.save(owner, { briefId, expectedVersion: 1, expectedFingerprint: await fingerprint(cleanFinalDocument),
      operationId: crypto.randomUUID(), status: 'final', document: cleanFinalDocument });
    expect((await briefs.read(viewer, briefId)).status).toBe('final');
    expect((await briefs.list(viewer)).briefs.map(brief => brief.id)).toEqual([briefId]);
    await expect(briefs.save(owner, { briefId, expectedVersion: 2, expectedFingerprint: await fingerprint(document3),
      operationId: crypto.randomUUID(), document: document3 })).rejects.toMatchObject({ status: 409 });
  });

  it('prunes only drafts older than the retention period', async () => {
    const now = Date.now();
    const oldDraft = crypto.randomUUID();
    const youngDraft = crypto.randomUUID();
    const oldFinal = crypto.randomUUID();
    for (const id of [oldDraft, youngDraft, oldFinal]) await briefs.create(owner, request(document1, id));
    await briefs.save(owner, { briefId: oldFinal, expectedVersion: 1, expectedFingerprint: await fingerprint(cleanFinalDocument),
      operationId: crypto.randomUUID(), status: 'final', document: cleanFinalDocument });
    await db.batch([
      db.prepare('UPDATE policy_file_brief SET updated_at = ? WHERE id IN (?, ?)')
        .bind(now - (briefDraftRetentionDays + 1) * day, oldDraft, oldFinal),
      db.prepare('UPDATE policy_file_brief SET updated_at = ? WHERE id = ?')
        .bind(now - (briefDraftRetentionDays - 1) * day, youngDraft),
    ]);
    expect(await briefs.pruneDrafts(now)).toBe(1);
    const remaining = await db.prepare('SELECT id FROM policy_file_brief ORDER BY id').all<{ id: string }>();
    expect(remaining.results.map(row => row.id).sort()).toEqual([youngDraft, oldFinal].sort());
    expect(await db.prepare('SELECT count(*) AS n FROM policy_file_brief_version WHERE brief_id = ?')
      .bind(oldDraft).first()).toEqual({ n: 0 });
    expect(await db.prepare('SELECT count(*) AS n FROM policy_file_brief_version WHERE brief_id = ?')
      .bind(oldFinal).first()).toEqual({ n: 2 });
  });

  it('resolves a document’s citation keys against the file’s records in batched reads', async () => {
    const evidenceId = 'statutes-canada:act-eng-test';
    const evidenceCitation = 'Test Act, s. 1';
    const evidenceUrl = 'https://laws-lois.justice.gc.ca/eng/acts/T-1/section-1.html';
    const gazetteKey = 'a'.repeat(64);
    const gazetteLabel = 'Avis de la Gazette';
    const gazetteUrl = 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors65-fra.html';
    const watchId = uuid(777);
    const checkedAt = '2026-12-01T12:00:00Z';
    await db.batch([
      db.prepare(`INSERT INTO policy_file_evidence(workspace_id, file_id, corpus_id, source_id, language, act, section,
          citation, source_url, attribution, excerpt, observed_at, saved_by)
        VALUES ('brief-workspace', 'file', 'statutes-canada', ?1, 'en', 'Test Act', '1', ?2, ?3, 'Justice Laws', NULL,
          '2026-12-01T00:00:00Z', 'owner')`).bind(evidenceId, evidenceCitation, evidenceUrl),
      db.prepare(`INSERT INTO policy_file_gazette_reference(workspace_id, file_id, event_key, language, label, source_url,
          part, kind, publication_date, observed_at)
        VALUES ('brief-workspace', 'file', ?1, 'fr', ?2, ?3, 'II', 'added', '2026-04-22', '2026-12-01T00:00:00Z')`)
        .bind(gazetteKey, gazetteLabel, gazetteUrl),
      db.prepare(`INSERT INTO policy_file_watch(id, workspace_id, file_id, corpus_id, source_id, language, followed_at,
          last_started_at, last_result)
        VALUES (?1, 'brief-workspace', 'file', 'statutes-canada', ?2, 'en', 1, 1, ?3)`).bind(watchId, evidenceId,
        JSON.stringify({ scope: { sourceId: evidenceId, language: 'en' },
          recordedWindow: { since: '2026-11-26T18:00:00Z', until: '2026-12-03T18:00:00Z' },
          coverage: { status: 'observed-only', revision: 'abcdef1', asOf: '2026-11-16', lastRunAt: '2026-12-01T00:47:45Z' },
          checkedAt, items: [] })),
    ]);
    try {
      const citation = (citation: string, sourceUrl: string, language: 'en' | 'fr') =>
        ({ citation, sourceUrl, language, origin: 'official' as const });
      const document = validateBriefDocument({ schemaVersion: 1, blocks: [
        { type: 'paragraph', id: uuid(1), content: [
          { type: 'text', text: 'See ' },
          { type: 'citation', id: uuid(2), sourceKey: briefSourceKeySchema.parse([false, evidenceId, 'en']),
            checkKey: briefCheckKeySchema.parse([watchId, checkedAt]), snapshot: citation(evidenceCitation, evidenceUrl, 'en') },
          { type: 'citation', id: uuid(3), sourceKey: briefSourceKeySchema.parse([true, gazetteKey, 'fr']),
            snapshot: citation(gazetteLabel, gazetteUrl, 'fr') },
          { type: 'citation', id: uuid(4), sourceKey: briefSourceKeySchema.parse([false, 'missing-source', 'en']),
            snapshot: citation('Missing Act, s. 1', 'https://laws-lois.justice.gc.ca/eng/acts/M-1/section-1.html', 'en') },
        ] },
      ] });
      const resolution = await briefs.resolveCitations(owner, document);
      expect(resolution.references.map(({ number, status }) => ({ number, status }))).toEqual([
        { number: 1, status: 'ok' }, { number: 2, status: 'ok' }, { number: 3, status: 'broken' },
      ]);
      expect(resolution.references[0]?.display).toMatchObject({ citation: evidenceCitation, sourceUrl: evidenceUrl,
        language: 'en', origin: 'official', official: true, status: 'ok' });
      expect(resolution.checks.map(({ watchId: id, citedAt, status, live }) =>
        ({ watchId: id, citedAt, status, live: live?.checkedAt })))
        .toEqual([{ watchId, citedAt: checkedAt, status: 'ok', live: checkedAt }]);
      // Resolution is a read: a viewer may resolve, an outsider may not.
      expect((await briefs.resolveCitations(viewer, document)).references).toHaveLength(3);
      await expect(briefs.resolveCitations(outsider, document)).rejects.toMatchObject({ status: 404 });
    } finally {
      await db.batch([
        db.prepare('DELETE FROM policy_file_watch WHERE id = ?').bind(watchId),
        db.prepare('DELETE FROM policy_file_gazette_reference WHERE event_key = ?').bind(gazetteKey),
        db.prepare('DELETE FROM policy_file_evidence WHERE source_id = ?').bind(evidenceId),
      ]);
    }
  });

  it('blocks a final save with a broken citation and writes no version', async () => {
    const briefId = await createBrief();
    await expect(briefs.save(owner, { briefId, expectedVersion: 1,
      expectedFingerprint: await fingerprint(brokenCitationDocument),
      operationId: crypto.randomUUID(), status: 'final', document: brokenCitationDocument }))
      .rejects.toMatchObject({ status: 409, code: 'final-blocked' });
    expect(await count('policy_file_brief_version')).toBe(1);
    expect(await db.prepare('SELECT status, current_version AS currentVersion FROM policy_file_brief WHERE id = ?')
      .bind(briefId).first()).toEqual({ status: 'draft', currentVersion: 1 });
  });

  it('blocks a final save with an unverified marker and writes no version', async () => {
    const briefId = await createBrief();
    await expect(briefs.save(owner, { briefId, expectedVersion: 1,
      expectedFingerprint: await fingerprint(unverifiedDocument),
      operationId: crypto.randomUUID(), status: 'final', document: unverifiedDocument }))
      .rejects.toMatchObject({ status: 409, code: 'final-blocked' });
    expect(await count('policy_file_brief_version')).toBe(1);
    expect(await db.prepare('SELECT status, current_version AS currentVersion FROM policy_file_brief WHERE id = ?')
      .bind(briefId).first()).toEqual({ status: 'draft', currentVersion: 1 });
  });

  it('allows a final save when every citation resolves and no marker is unverified', async () => {
    const briefId = await createBrief();
    expect(await briefs.save(owner, { briefId, expectedVersion: 1,
      expectedFingerprint: await fingerprint(verifiedDocument),
      operationId: crypto.randomUUID(), status: 'final', document: verifiedDocument }))
      .toEqual({ id: briefId, version: 2, outcome: 'saved' });
    const read = await briefs.read(owner, briefId);
    expect(read.status).toBe('final');
    expect(read.version.document).toEqual(verifiedDocument);
  });

  it('allows a draft save with a broken citation and an unverified marker', async () => {
    const briefId = await createBrief();
    expect(await briefs.save(owner, { briefId, expectedVersion: 1, expectedFingerprint: await fingerprint(document2),
      operationId: crypto.randomUUID(), status: 'draft', document: document2 }))
      .toEqual({ id: briefId, version: 2, outcome: 'saved' });
    expect((await briefs.read(owner, briefId)).version.document).toEqual(document2);
  });

  it('keeps unverified markers across a save and read round trip', async () => {
    const briefId = await createBrief();
    await briefs.save(owner, { briefId, expectedVersion: 1, expectedFingerprint: await fingerprint(unverifiedDocument),
      operationId: crypto.randomUUID(), document: unverifiedDocument });
    const saved = (await briefs.read(owner, briefId)).version.document;
    expect(saved).toEqual(unverifiedDocument);
    expect(saved.blocks[0]?.content).toContainEqual({ type: 'unverified', id: uuid(914),
      text: 'Officials expect the guidance to change.' });
  });

  it('keeps reference numbers stable when a source breaks', async () => {
    const stableEvidenceId = 'statutes-canada:stable-source';
    const stableCitation = 'Stable Act, s. 3';
    const stableUrl = 'https://laws-lois.justice.gc.ca/eng/acts/S-1/section-3.html';
    await db.prepare(`INSERT INTO policy_file_evidence(workspace_id, file_id, corpus_id, source_id, language, act, section,
        citation, source_url, attribution, excerpt, observed_at, saved_by)
      VALUES ('brief-workspace', 'file', 'statutes-canada', ?1, 'en', 'Stable Act', '3', ?2, ?3, 'Justice Laws', NULL,
        '2026-12-01T00:00:00Z', 'owner')`).bind(stableEvidenceId, stableCitation, stableUrl).run();
    try {
      const document = validateBriefDocument({ schemaVersion: 1, blocks: [
        { type: 'paragraph', id: uuid(920), content: [
          { type: 'citation', id: uuid(921), sourceKey: briefSourceKeySchema.parse([false, proposalEvidenceId, 'en']),
            snapshot: { citation: proposalCitation, sourceUrl: proposalUrl, language: 'en', origin: 'official' } },
          { type: 'text', text: ' then ' },
          { type: 'citation', id: uuid(922), sourceKey: briefSourceKeySchema.parse([false, 'missing-source', 'en']),
            snapshot: { citation: 'Missing Act, s. 1', sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/M-1/section-1.html',
              language: 'en', origin: 'official' } },
          { type: 'text', text: ' then ' },
          { type: 'citation', id: uuid(923), sourceKey: briefSourceKeySchema.parse([false, stableEvidenceId, 'en']),
            snapshot: { citation: stableCitation, sourceUrl: stableUrl, language: 'en', origin: 'official' } },
        ] },
      ] });
      const resolution = await briefs.resolveCitations(owner, document);
      expect(resolution.references.map(({ number, status }) => ({ number, status }))).toEqual([
        { number: 1, status: 'ok' }, { number: 2, status: 'broken' }, { number: 3, status: 'ok' },
      ]);
      // The broken entry keeps number 2; nothing after it is renumbered.
      expect(resolution.byKey.get(JSON.stringify([false, 'missing-source', 'en']))?.number).toBe(2);
    } finally {
      await db.prepare('DELETE FROM policy_file_evidence WHERE source_id = ?').bind(stableEvidenceId).run();
    }
  });

  it('generates one proposal with the exact runner call and records its full identity', async () => {
    const calls: { model: string; input: unknown }[] = [];
    const stub = { run: async (model: string, input: unknown) => {
      calls.push({ model, input });
      return { response: JSON.stringify({ blocks: [{ type: 'paragraph', runs: [{ text: 'Drafted. ' }, { citation: 1 }] }] }) };
    } };
    const proposing = createPolicyBriefs(db, { ai: stub });
    const briefId = await createBrief();
    const operationId = crypto.randomUUID();
    const input = { briefId, operationId, mode: 'draft' as const, blockIds: [], sourceKeys: [proposalSourceKey],
      noteIds: [], checkKeys: [] };
    const result = await proposing.generate(writer, input);
    expect(result.state).toBe('proposed');
    if (result.state !== 'proposed') return;
    expect(result.outcome).toBe('created');
    expect(result.proposal.generationMode).toBe('ai');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({ model: briefModelConfig.modelId, input: {
      messages: [{ role: 'system', content: expect.stringContaining('Canadian policy brief') },
        { role: 'user', content: expect.stringContaining(proposalCitation) }],
      temperature: briefModelConfig.temperature, seed: briefModelConfig.seed, max_tokens: briefModelConfig.maxTokens,
    } });
    const head = await db.prepare('SELECT fingerprint FROM policy_file_brief_version WHERE brief_id = ? AND version = 1')
      .bind(briefId).first<{ fingerprint: string }>();
    const row = await db.prepare(`SELECT mode, operation_id AS operationId, prompt_version AS promptVersion,
        model_id AS modelId, model_params_json AS modelParamsJson, input_version AS inputVersion,
        input_fingerprint AS inputFingerprint, selection_fingerprint AS selectionFingerprint,
        output_json AS outputJson, generation_mode AS generationMode, status, created_by AS createdBy
      FROM policy_file_brief_proposal WHERE id = ?`).bind(result.proposal.id)
      .first<Record<string, string | number>>();
    expect(row).toMatchObject({ mode: 'draft', operationId, promptVersion: BRIEF_PROMPT_VERSION,
      modelId: briefModelConfig.modelId, inputVersion: 1, inputFingerprint: head?.fingerprint,
      selectionFingerprint: result.proposal.selectionFingerprint, generationMode: 'ai', status: 'pending',
      createdBy: 'writer' });
    expect(JSON.parse(String(row?.modelParamsJson))).toEqual(briefModelConfig);
    expect(JSON.parse(String(row?.outputJson))).toEqual(result.proposal.output);
  }, 20_000);

  it('replays generate by operation id without calling the model again and rejects a different request', async () => {
    let calls = 0;
    const stub = { run: async () => { calls += 1; return { response: JSON.stringify({ blocks: [
      { type: 'paragraph', runs: [{ text: 'Drafted. ' }, { citation: 1 }] }] }) }; } };
    const proposing = createPolicyBriefs(db, { ai: stub });
    const briefId = await createBrief();
    const operationId = crypto.randomUUID();
    const input = { briefId, operationId, mode: 'draft' as const, blockIds: [], sourceKeys: [proposalSourceKey],
      noteIds: [], checkKeys: [] };
    const first = await proposing.generate(writer, input);
    const replay = await proposing.generate(writer, input);
    expect(first.state === 'proposed' && first.outcome).toBe('created');
    expect(replay).toMatchObject({ state: 'proposed', outcome: 'existing',
      proposal: { id: first.state === 'proposed' ? first.proposal.id : '' } });
    expect(calls).toBe(1);
    expect(await proposalCount()).toBe(1);
    await expect(proposing.generate(writer, { ...input, mode: 'sections' }))
      .rejects.toMatchObject({ status: 409, code: 'already-submitted' });
    expect(await proposalCount()).toBe(1);
  }, 20_000);

  it('falls back deterministically when AI is absent, throwing or unparseable, and rewrite is unavailable', async () => {
    const briefId = await createBrief();
    const input = (operationId = crypto.randomUUID()) => ({ briefId, operationId, mode: 'draft' as const,
      blockIds: [], sourceKeys: [proposalSourceKey], noteIds: [], checkKeys: [] });
    const absent = await createPolicyBriefs(db).generate(writer, input());
    expect(absent).toMatchObject({ state: 'proposed', proposal: { generationMode: 'deterministic' } });
    if (absent.state === 'proposed') {
      expect(absent.proposal.output.mode).toBe('draft');
      if (absent.proposal.output.mode === 'draft') {
        expect(absent.proposal.output.blocks.some(block => block.type === 'heading')).toBe(true);
      }
    }
    const failing = await createPolicyBriefs(db, { ai: { run: async () => { throw new Error('provider down'); } } })
      .generate(writer, input());
    expect(failing).toMatchObject({ state: 'proposed', proposal: { generationMode: 'deterministic' } });
    const unparseable = await createPolicyBriefs(db, { ai: { run: async () => ({ response: 'not json' }) } })
      .generate(writer, input());
    expect(unparseable).toMatchObject({ state: 'proposed', proposal: { generationMode: 'deterministic' } });
    const rewrite = await createPolicyBriefs(db).generate(writer, { briefId, operationId: crypto.randomUUID(),
      mode: 'rewrite', blockIds: [fixtureCitedBlock], sourceKeys: [], noteIds: [], checkKeys: [] });
    expect(rewrite).toEqual({ state: 'unavailable', mode: 'rewrite' });
    expect(await proposalCount()).toBe(3);
  }, 20_000);

  it('accepts a proposal once, returns the merged document for editor state and writes no version', async () => {
    const proposing = createPolicyBriefs(db, { ai: { run: async () => ({ response: JSON.stringify({ blocks: [
      { type: 'paragraph', runs: [{ text: 'Accepted. ' }, { citation: 1 }] }] }) }) } });
    const briefId = await createBrief();
    const generated = await proposing.generate(writer, { briefId, operationId: crypto.randomUUID(), mode: 'draft',
      blockIds: [], sourceKeys: [proposalSourceKey], noteIds: [], checkKeys: [] });
    if (generated.state !== 'proposed') throw new Error('expected a proposal');
    const versionsBefore = await count('policy_file_brief_version');
    const operationId = crypto.randomUUID();
    const decided = await proposing.decide(writer, { proposalId: generated.proposal.id, operationId,
      decision: 'accept', blockIds: [] });
    expect(decided).toMatchObject({ state: 'decided', outcome: 'decided', proposalId: generated.proposal.id,
      decision: 'accept', status: 'accepted' });
    expect(decided.document?.blocks).toHaveLength(document1.blocks.length + 1);
    expect(decided.document?.blocks.at(-1)?.content.map(run => run.type)).toEqual(['text', 'citation']);
    // Editor state only: the accept never appends a version.
    expect(await count('policy_file_brief_version')).toBe(versionsBefore);
    const replay = await proposing.decide(writer, { proposalId: generated.proposal.id, operationId,
      decision: 'accept', blockIds: [] });
    expect(replay).toMatchObject({ outcome: 'existing', decision: 'accept', status: 'accepted' });
    const decisions = await db.prepare('SELECT count(*) AS n FROM policy_file_brief_proposal_decision').first<{ n: number }>();
    expect(decisions?.n).toBe(1);
    expect(await db.prepare('SELECT status FROM policy_file_brief_proposal WHERE id = ?')
      .bind(generated.proposal.id).first()).toEqual({ status: 'accepted' });
    await expect(proposing.decide(writer, { proposalId: generated.proposal.id, operationId: crypto.randomUUID(),
      decision: 'reject', blockIds: [] })).rejects.toMatchObject({ status: 409 });
  }, 20_000);

  it('deduplicates concurrent rejects and returns the prior outcome', async () => {
    const proposing = createPolicyBriefs(db);
    const briefId = await createBrief();
    const generated = await proposing.generate(writer, { briefId, operationId: crypto.randomUUID(), mode: 'sections',
      blockIds: [], sourceKeys: [proposalSourceKey], noteIds: [], checkKeys: [] });
    if (generated.state !== 'proposed') throw new Error('expected a proposal');
    const operationId = crypto.randomUUID();
    const results = await Promise.all([
      proposing.decide(writer, { proposalId: generated.proposal.id, operationId, decision: 'reject', blockIds: [] }),
      proposing.decide(writer, { proposalId: generated.proposal.id, operationId, decision: 'reject', blockIds: [] }),
    ]);
    expect(results.map(result => result.outcome).sort()).toEqual(['decided', 'existing']);
    expect(results.every(result => result.decision === 'reject' && result.status === 'rejected'
      && result.document === undefined)).toBe(true);
    const decisions = await db.prepare('SELECT count(*) AS n FROM policy_file_brief_proposal_decision').first<{ n: number }>();
    expect(decisions?.n).toBe(1);
  }, 20_000);

  it('refuses a stale proposal and marks it superseded on the next save', async () => {
    const proposing = createPolicyBriefs(db);
    const briefId = await createBrief();
    const generated = await proposing.generate(writer, { briefId, operationId: crypto.randomUUID(), mode: 'draft',
      blockIds: [], sourceKeys: [proposalSourceKey], noteIds: [], checkKeys: [] });
    if (generated.state !== 'proposed') throw new Error('expected a proposal');
    await briefs.save(owner, { briefId, expectedVersion: 1, expectedFingerprint: await fingerprint(document2),
      operationId: crypto.randomUUID(), document: document2 });
    expect(await db.prepare('SELECT status FROM policy_file_brief_proposal WHERE id = ?')
      .bind(generated.proposal.id).first()).toEqual({ status: 'superseded' });
    await expect(proposing.decide(writer, { proposalId: generated.proposal.id, operationId: crypto.randomUUID(),
      decision: 'accept', blockIds: [] })).rejects.toMatchObject({ status: 409, code: 'already-submitted' });
    const decisions = await db.prepare('SELECT count(*) AS n FROM policy_file_brief_proposal_decision').first<{ n: number }>();
    expect(decisions?.n).toBe(0);
  }, 20_000);

  it('refuses a selection key that does not resolve in the file', async () => {
    const briefId = await createBrief();
    await expect(createPolicyBriefs(db).generate(writer, { briefId, operationId: crypto.randomUUID(), mode: 'draft',
      blockIds: [], sourceKeys: [JSON.stringify([false, 'missing-source', 'en'])], noteIds: [], checkKeys: [] }))
      .rejects.toMatchObject({ status: 409, code: 'already-submitted' });
    await expect(createPolicyBriefs(db).generate(writer, { briefId, operationId: crypto.randomUUID(), mode: 'draft',
      blockIds: [], sourceKeys: [], noteIds: [uuid(999)], checkKeys: [] }))
      .rejects.toMatchObject({ status: 409, code: 'already-submitted' });
    expect(await proposalCount()).toBe(0);
  });

  it('paginates heads with a stable cursor', async () => {
    const ids: string[] = [];
    for (let index = 0; index < 21; index += 1) {
      const operationId = crypto.randomUUID();
      ids.push(operationId);
      await briefs.create(owner, request(document1, operationId));
    }
    const first = await briefs.list(owner);
    expect(first.briefs).toHaveLength(20);
    expect(first.nextCursor).toBe(first.briefs[19]?.id);
    const second = await briefs.list(owner, first.nextCursor ?? undefined);
    expect(second.briefs).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.briefs, ...second.briefs].map(brief => brief.id))).toEqual(new Set(ids));
    await expect(briefs.list(owner, 'not-a-uuid')).rejects.toMatchObject({ status: 400 });
  }, 20_000);
});
