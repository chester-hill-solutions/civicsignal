import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPolicyFiles, policyNoteForm, type PolicySourceEvidence } from '../src/web/policy-files.server';
import { createPolicyGazette } from '../src/web/policy-gazette.server';
import type { GazettePage } from '../src/web/policy-gazette';
import { createWorkspaceAccess } from '../src/web/workspace-access.server';
import { watchWindow, type SavedWatchCheck } from '../src/web/policy-watch';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

const owner = { workspaceId: 'workspace-a', userId: 'owner' };
const writer = { workspaceId: 'workspace-a', userId: 'writer' };
const viewer = { workspaceId: 'workspace-a', userId: 'viewer' };
const outsider = { workspaceId: 'workspace-a', userId: 'outsider' };
const other = { workspaceId: 'workspace-b', userId: 'owner' };
const evidenceSecret = 'local-only-policy-evidence-proof-secret-01234';
const evidenceDate = Date.parse('2026-12-03T18:00:00Z');
const evidence: PolicySourceEvidence = {
  sourceId: 'acts-eng-verified-fixture', language: 'en', act: 'Canada Health Act', section: '8',
  citation: 'Canada Health Act, s. 8', sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/C-6/section-8.html',
  attribution: 'Justice Laws Website, Government of Canada', excerpt: 'Bounded source excerpt …',
};

async function proofFor(files: ReturnType<typeof createPolicyFiles>, actor: typeof owner & { fileId: string },
  source: PolicySourceEvidence = evidence) {
  const proof = await files.issueEvidenceProof(actor, source);
  if (!proof) throw new Error('The fixture could not sign its source evidence.');
  return proof;
}

function beforeEvidenceInsert(db: D1Database, interleave: () => Promise<unknown>): D1Database {
  const evidenceStatements = new WeakSet<object>();
  return new Proxy(db, {
    get(database, property) {
      if (property === 'prepare') return (query: string) => {
        const statement = database.prepare(query);
        if (!query.includes('INSERT INTO policy_file_evidence')) return statement;
        evidenceStatements.add(statement);
        return new Proxy(statement, {
          get(prepared, name) {
            if (name !== 'bind') return Reflect.get(prepared, name, prepared);
            return (...values: Parameters<D1PreparedStatement['bind']>) => {
              const bound = prepared.bind(...values);
              evidenceStatements.add(bound);
              return bound;
            };
          },
        });
      };
      if (property === 'batch') return async (statements: D1PreparedStatement[]) => {
        if (statements.some(statement => evidenceStatements.has(statement))) await interleave();
        return database.batch(statements);
      };
      const value = Reflect.get(database, property, database);
      return typeof value === 'function' ? value.bind(database) : value;
    },
  });
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('shared workspace policy files in D1', () => {
  const name = 'civicsignal-workspace-policy-files';
  let worker: Miniflare;
  let db: D1Database;
  let files: ReturnType<typeof createPolicyFiles>;

  beforeAll(async () => {
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(db);
    await db.batch([
      db.prepare("INSERT INTO workspace(id, name) VALUES ('workspace-a', 'Research'), ('workspace-b', 'Other')"),
      db.prepare(`INSERT INTO user(id, name, email, email_verified) VALUES
        ('owner','Owner','owner@chsolutions.ca',1), ('writer','Writer','writer@chsolutions.ca',1),
        ('viewer','Viewer','viewer@chsolutions.ca',1), ('outsider','Staff outsider','outsider@chsolutions.ca',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner-a','workspace-a','owner','owner'), ('writer-a','workspace-a','writer','member'),
        ('viewer-a','workspace-a','viewer','viewer'), ('owner-b','workspace-b','owner','owner')`),
    ]);
    files = createPolicyFiles(db, { evidenceSecret, evidenceClock: () => evidenceDate });
  });
  afterAll(async () => { await worker?.dispose(); });

  it('preserves author and source for notes shared by members and deduplicates retried submissions', async () => {
    const operationId = crypto.randomUUID();
    const create = { ...owner, operationId, title: 'Cosmetics policy' };
    const [fileId, sameFile] = await Promise.all([files.create(create), files.create(create)]);
    expect(sameFile).toBe(fileId);
    await expect(files.create({ ...create, title: 'Another title' })).rejects.toMatchObject({ status: 409 });
    const first = { ...owner, fileId, operationId: crypto.randomUUID(), body: 'Owner’s first note', citation: '', sourceUrl: '' };
    const second = { ...writer, fileId, operationId: crypto.randomUUID(), body: 'Writer’s cited note',
      citation: 'Canada Health Act, s. 8', sourceUrl: 'https://laws-lois.justice.gc.ca/en/acts/C-6/section-8.html' };
    await files.addNote(first);
    await Promise.all([files.addNote(second), files.addNote(second)]);
    const result = await files.read({ ...owner, fileId });
    expect(result.notes).toHaveLength(2);
    expect(result.notes).toEqual(expect.arrayContaining([
      expect.objectContaining({ author: 'Owner', body: first.body }),
      expect.objectContaining({ author: 'Writer', body: second.body, citation: second.citation, sourceUrl: second.sourceUrl }),
    ]));
    expect(await files.read({ ...writer, fileId })).toMatchObject({ notes: result.notes });
    await expect(files.addNote({ ...second, sourceUrl: 'javascript:alert(1)' })).rejects.toMatchObject({ status: 400 });
    await expect(files.addNote({ ...second, body: 'Different retry' })).rejects.toMatchObject({ status: 409 });
  });

  it('checks workspace and role for reads and writes even when file IDs are the same', async () => {
    const operationId = crypto.randomUUID();
    const fileId = await files.create({ ...owner, operationId, title: 'Protected policy' });
    await expect(files.read({ ...other, fileId })).rejects.toMatchObject({ status: 404 });
    await files.create({ ...other, operationId, title: 'Separate policy' });
    expect(await files.read({ ...other, fileId })).toMatchObject({ file: { title: 'Separate policy' }, notes: [] });
    expect(await files.read({ ...viewer, fileId })).toMatchObject({ file: { title: 'Protected policy' } });
    await expect(files.requireLookupAccess({ ...writer, fileId })).resolves.toBeUndefined();
    await expect(files.requireLookupAccess({ ...viewer, fileId })).rejects.toMatchObject({ status: 403 });
    await expect(files.requireLookupAccess({ ...outsider, fileId })).rejects.toMatchObject({ status: 404 });
    await expect(files.requireLookupAccess({ ...writer, fileId: crypto.randomUUID() })).rejects.toMatchObject({ status: 404 });
    await expect(files.addNote({ ...viewer, fileId, operationId: crypto.randomUUID(), body: 'Viewer denied', citation: '', sourceUrl: '' }))
      .rejects.toMatchObject({ status: 403 });
    await expect(files.read({ ...outsider, fileId })).rejects.toMatchObject({ status: 404 });
    await expect(files.create({ ...outsider, operationId: crypto.randomUUID(), title: 'Denied' })).rejects.toMatchObject({ status: 404 });
  });
  it('fails closed on invalid sources, altered or expired proof, and mismatched identity', async () => {
    const fileId = await files.create({ ...owner, operationId: crypto.randomUUID(), title: 'Evidence identity' });
    await files.create({ ...other, operationId: fileId, title: 'Same ID in another workspace' });
    const alternateId = await files.create({ ...owner, operationId: crypto.randomUUID(), title: 'Different file' });
    const target = { ...owner, fileId };
    const proof = await proofFor(files, target);
    const mutated = (proof[0] === 'A' ? 'B' : 'A') + proof.slice(1);
    await expect(files.saveEvidence({ ...target, proof: mutated })).rejects.toMatchObject({ status: 400 });
    await expect(files.saveEvidence({ ...writer, fileId, proof })).rejects.toMatchObject({ status: 400 });
    await expect(files.saveEvidence({ ...other, fileId, proof })).rejects.toMatchObject({ status: 400 });
    await expect(files.saveEvidence({ ...owner, fileId: alternateId, proof })).rejects.toMatchObject({ status: 400 });
    await expect(files.saveEvidence({ ...viewer, fileId, proof })).rejects.toMatchObject({ status: 403 });
    await expect(files.saveEvidence({ ...outsider, fileId, proof })).rejects.toMatchObject({ status: 404 });
    const afterExpiry = createPolicyFiles(db, { evidenceSecret, evidenceClock: () => evidenceDate + 30 * 60_000 + 1 });
    await expect(afterExpiry.saveEvidence({ ...target, proof })).rejects.toMatchObject({ status: 400 });
    await expect(files.issueEvidenceProof(target, { ...evidence, sourceUrl: 'https://laws-lois.justice.gc.ca@elsewhere.test/' })).resolves.toBeNull();
    await expect(files.issueEvidenceProof(target, { ...evidence, sourceUrl: 'https://user@laws-lois.justice.gc.ca/' })).resolves.toBeNull();
    await expect(createPolicyFiles(db).issueEvidenceProof(target, evidence)).resolves.toBeNull();
    expect(await files.read(target)).toMatchObject({ notes: [], evidence: [] });
    expect(await files.read({ ...other, fileId })).toMatchObject({ evidence: [] });
  });

  it('rechecks live write authorization in the insert after a valid source proof is issued', async () => {
    const fileId = await files.create({ ...owner, operationId: crypto.randomUUID(), title: 'Change permission during save' });
    const target = { ...writer, fileId };
    const proof = await proofFor(files, target);
    let demotedBeforeInsert = false;
    const changed = beforeEvidenceInsert(db, async () => {
      await db.prepare("UPDATE workspace_member SET role_id = 'viewer' WHERE id = 'writer-a'").run();
      demotedBeforeInsert = true;
    });
    const afterDemotion = createPolicyFiles(changed, { evidenceSecret, evidenceClock: () => evidenceDate });
    try {
      await expect(afterDemotion.saveEvidence({ ...target, proof })).rejects.toMatchObject({ status: 403 });
      expect(demotedBeforeInsert).toBe(true);
      expect(await files.read({ ...owner, fileId })).toMatchObject({ evidence: [] });
    } finally {
      await db.prepare("UPDATE workspace_member SET role_id = 'member' WHERE id = 'writer-a'").run();
    }
  });

  it('shares only completed follow checks and fences prior follow instances and slower requests', async () => {
    const fileId = await files.create({ ...owner, operationId: crypto.randomUUID(), title: 'Observed changes' });
    await files.create({ ...other, operationId: fileId, title: 'Other workspace' });
    const source = { ...evidence, sourceId: 'acts-en-998817' };
    const target = { ...owner, fileId };
    const { sourceId, language } = source;
    const scope = { sourceId, language };
    await files.saveEvidence({ ...target, proof: await proofFor(files, target, source) });
    const fallback = { ...source, sourceId: 'acts-en-c-6-8-5' };
    await files.saveEvidence({ ...target, proof: await proofFor(files, target, fallback) });
    await expect(files.followEvidence({ ...target, sourceId: fallback.sourceId, language })).rejects.toMatchObject({ status: 400 });
    await expect(files.followEvidence({ ...viewer, fileId, ...scope })).rejects.toMatchObject({ status: 403 });
    await expect(files.followEvidence({ ...other, fileId, ...scope })).rejects.toMatchObject({ status: 404 });
    await Promise.all([files.followEvidence({ ...target, ...scope }), files.followEvidence({ ...writer, fileId, ...scope })]);
    const page = await files.readWatches({ ...viewer, fileId });
    expect(page.watches).toHaveLength(1);
    const [watch] = page.watches;
    expect(watch).toMatchObject({ ...scope, lastCheck: null });
    if (!watch) throw new Error('The fixture was not followed.');
    const watchId = watch.id;
    await expect(files.watchForCheck({ ...viewer, fileId, watchId })).rejects.toMatchObject({ status: 403 });
    await expect(files.watchForCheck({ ...outsider, fileId, watchId })).rejects.toMatchObject({ status: 404 });
    await expect(files.watchForCheck({ ...other, fileId, watchId })).rejects.toMatchObject({ status: 404 });
    await expect(files.watchForCheck({ ...writer, fileId, watchId })).resolves.toEqual(scope);

    const result: SavedWatchCheck = { scope, recordedWindow: watchWindow('7', evidenceDate), checkedAt: new Date(evidenceDate).toISOString(),
      coverage: { status: 'observed-only', revision: '855cdfc6', asOf: '2026-11-16', lastRunAt: '2026-12-01T00:47:45Z' }, items: [] };
    await expect(files.recordWatchCheck({ ...target, watchId, startedAt: evidenceDate, result })).resolves.toBe(true);
    await expect(files.recordWatchCheck({ ...target, watchId, startedAt: evidenceDate - 10, result })).resolves.toBe(false);
    await expect(files.recordWatchCheck({ ...viewer, fileId, watchId, startedAt: evidenceDate + 10, result })).resolves.toBe(false);
    expect((await files.readWatches({ ...viewer, fileId })).watches[0]?.lastCheck).toEqual(result);

    await files.unfollowEvidence({ ...target, watchId });
    await files.followEvidence({ ...target, ...scope });
    await files.unfollowEvidence({ ...target, watchId });
    await expect(files.recordWatchCheck({ ...target, watchId, startedAt: evidenceDate + 1, result })).resolves.toBe(false);
    const refollowed = (await files.readWatches({ ...viewer, fileId })).watches;
    expect(refollowed).toEqual([expect.objectContaining({ ...scope, lastCheck: null })]);
    expect(refollowed[0]?.id).not.toBe(watchId);
    expect((await files.read(target)).evidence).toHaveLength(2);
  });

  it('persists independent Gazette terms, fences active lanes, and keeps explicitly saved brief references', async () => {
    const fileId = await files.create({ ...owner, operationId: crypto.randomUUID(), title: 'Gazette research' });
    await files.create({ ...other, operationId: fileId, title: 'Unrelated file' });
    const actor = { ...owner, fileId };
    const gazette = createPolicyGazette(db);
    const terms = { en: 'Turkey marketing quota', fr: 'du dindon' };
    await expect(gazette.saveTerms({ ...viewer, fileId }, terms)).rejects.toMatchObject({ status: 403 });
    await gazette.saveTerms(actor, terms);
    const [english, french] = (await gazette.read({ ...viewer, fileId })).watches;
    if (!english || !french) throw new Error('Gazette terms were not saved.');
    const lane = { ...actor, language: english.language, version: english.version };
    await expect(gazette.acquire({ ...lane, ...viewer }, evidenceDate)).rejects.toMatchObject({ status: 403 });
    await expect(gazette.read({ ...outsider, fileId })).rejects.toMatchObject({ status: 404 });
    expect((await gazette.read({ ...other, fileId })).watches).toEqual([]);
    const claims = await Promise.all([gazette.acquire(lane, evidenceDate), gazette.acquire(lane, evidenceDate)]);
    const [claim] = claims.filter(Boolean);
    if (!claim) throw new Error('Gazette lease was not acquired.');
    expect(claims.filter(Boolean)).toHaveLength(1);
    const { leaseId } = claim;
    const eventKey = 'e'.repeat(64);
    const sourceUrl = 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors65-eng.html';
    const page: GazettePage = { language: 'en', term: terms.en, baseline: true, hasMore: false, checkedAt: '2026-12-03T18:00:00Z',
      editions: [{ part: 'I', editionCount: 1, latest: '2026-04-18' }, { part: 'II', editionCount: 1, latest: '2026-04-22' }],
      events: [{ eventKey, label: 'Updated turkey regulations', citationUrl: sourceUrl, kind: 'corrected', part: 'II', editionId: 'part-ii',
        publicationDate: '2026-04-22', observedAt: '2026-12-03T18:00:00Z', matches: { before: true, after: false },
        durableIdentity: { position: 1 } }],
      attribution: 'Source: Canada Gazette, Government of Canada.' };
    expect(await gazette.finish({ ...lane, leaseId }, 'NextPage', page)).toBe(true);
    await db.prepare(`INSERT INTO policy_file_event(event_id,workspace_id,file_id,position,source,native_id,language,
        revision_fingerprint,event_kind,source_url,published_at,published_precision,first_observed_at,payload_json,provenance_json)
      VALUES (?1,?2,?3,1,'gazette','gazette-event-1','en',?4,'corrected',?5,'2026-04-22','day',
        '2026-12-03T18:00:00Z',?6,?7)`)
      .bind(crypto.randomUUID(), owner.workspaceId, fileId, 'a'.repeat(64), sourceUrl,
        JSON.stringify({ citationUrl: sourceUrl, editionId: 'part-ii', label: 'Updated turkey regulations',
          part: 'II', publicationDate: '2026-04-22' }), JSON.stringify({ adapter: 'fixture' })).run();
    const saved = { ...lane, pageId: leaseId, eventKey };
    await expect(gazette.saveReference({ ...saved, eventKey: 'f'.repeat(64) })).rejects.toMatchObject({ status: 409 });
    await Promise.all([gazette.saveReference(saved), gazette.saveReference(saved)]);
    const [reference] = await gazette.references({ ...viewer, fileId });
    expect(reference).toMatchObject({ sourceId: eventKey, sourceUrl, gazette: { kind: 'corrected', publicationDate: '2026-04-22' } });
    expect(await gazette.references({ ...other, fileId })).toEqual([]);

    const pending = await gazette.acquire(lane, evidenceDate + 1);
    expect(pending?.cursor).toBe('NextPage');
    if (!pending) throw new Error('Gazette continuation was not acquired.');
    await gazette.saveTerms(actor, { ...terms, en: 'Animal testing' });
    expect(await gazette.finish({ ...lane, leaseId: pending.leaseId }, 'UncommittedPage', page)).toBe(false);
    const [reset, kept] = (await gazette.read(actor)).watches;
    expect(reset).toMatchObject({ term: 'Animal testing', page: null });
    expect(reset?.version).not.toBe(english.version);
    expect(kept?.version).toBe(french.version);
    expect(await gazette.references(actor)).toEqual([reference]);
  });

  it('saves one exact shared snapshot per source and language, preserving attribution after revocation', async () => {
    const fileId = await files.create({ ...owner, operationId: crypto.randomUUID(), title: 'Shared policy evidence' });
    const contributor = { ...writer, fileId };
    const proof = await proofFor(files, contributor);
    const requests = await Promise.all([files.saveEvidence({ ...contributor, proof }), files.saveEvidence({ ...contributor, proof })]);
    expect(requests.sort()).toEqual(['already-saved', 'saved']);

    const sameSource = await proofFor(files, { ...owner, fileId }, { ...evidence, excerpt: 'A later snapshot never replaces saved evidence.' });
    await expect(files.saveEvidence({ ...owner, fileId, proof: sameSource })).resolves.toBe('already-saved');
    const french: PolicySourceEvidence = { ...evidence, language: 'fr', act: 'Loi canadienne sur la santé',
      citation: 'Loi canadienne sur la santé, art. 8', sourceUrl: 'https://laws-lois.justice.gc.ca/fra/lois/C-6/article-8.html',
      excerpt: null };
    const otherLanguage = await proofFor(files, { ...owner, fileId }, french);
    await expect(files.saveEvidence({ ...owner, fileId, proof: otherLanguage })).resolves.toBe('saved');

    const captured = { observedAt: new Date(evidenceDate).toISOString(), savedAt: expect.any(Number) };
    const expected = [
      expect.objectContaining({ ...evidence, ...captured, author: 'Writer' }),
      expect.objectContaining({ ...french, ...captured, author: 'Owner' }),
    ];
    const visible = await files.read({ ...viewer, fileId });
    expect(visible.notes).toEqual([]);
    expect(visible.evidence).toHaveLength(2);
    expect(visible.evidence).toEqual(expect.arrayContaining(expected));

    await createWorkspaceAccess(db).removeMember({ ...owner, membershipId: 'writer-a' });
    await expect(files.read(contributor)).rejects.toMatchObject({ status: 404 });
    await expect(files.saveEvidence({ ...contributor, proof })).rejects.toMatchObject({ status: 404 });
    expect((await files.read({ ...owner, fileId })).evidence).toEqual(expect.arrayContaining(expected));
  });

});

describe('policy note source validation', () => {
  const base = { operationId: crypto.randomUUID(), body: 'A note', citation: 'Canada Health Act, s. 8' };

  it('names the source field for a non-HTTPS URL', () => {
    const result = policyNoteForm.safeParse({ ...base, sourceUrl: 'http://laws-lois.justice.gc.ca/eng/acts/C-6/' });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toContainEqual(expect.objectContaining({ path: ['sourceUrl'], message: 'https-required' }));
  });

  it('accepts an HTTPS URL with a citation and rejects a citation without a URL', () => {
    expect(policyNoteForm.safeParse({ ...base, sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/C-6/' }).success).toBe(true);
    const missingUrl = policyNoteForm.safeParse({ ...base, sourceUrl: '' });
    expect(missingUrl.success).toBe(false);
    expect(missingUrl.error?.issues).toContainEqual(expect.objectContaining({ path: ['sourceUrl'], message: 'source-required' }));
  });

  it('allows a note with no citation at all', () => {
    expect(policyNoteForm.safeParse({ ...base, citation: '', sourceUrl: '' }).success).toBe(true);
  });
});
