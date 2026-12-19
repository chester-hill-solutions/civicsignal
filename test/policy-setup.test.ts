import { splitSqlStatements } from './helpers/home-migrations';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPolicyGazette } from '../src/web/policy-gazette.server';
import type { PolicySetupDraft } from '../src/web/policy-setup';
import { createPolicySetups, PolicySetupAvailabilityError } from '../src/web/policy-setup.server';
import { discardWorkspacePolicySetupDraft } from '../services/home/app/workspace-draft-discard.server';

vi.mock('../services/home/app/workspace.server', () => ({
  workspaceRequest: async () => ({ user: { id: 'writer' }, headers: new Headers(), database: undefined }),
  readWorkspaceForm: async (request: Request) => request.formData(),
}));

const owner = { workspaceId: 'setup', userId: 'owner' };
const writer = { ...owner, userId: 'writer' };
const viewer = { ...owner, userId: 'viewer' };
const outsider = { ...owner, userId: 'outsider' };
const draft: PolicySetupDraft = { title: 'Cosmetics safety', question: 'What changes affect cosmetics safety?',
  termEn: 'cosmetic', termFr: 'cosmétique', exclusionsEn: [], exclusionsFr: [],
};

describe('policy-file setup entry', () => {
  it('prevents bare creation on child and parent endpoints while retaining guided setup and draft controls', async () => {
    const [filesRoute, parentRoute, discardHelper] = await Promise.all([
      readFile(new URL('../services/home/app/routes/workspace-files.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../services/home/app/routes/workspace-scope.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../services/home/app/workspace-draft-discard.server.ts', import.meta.url), 'utf8'),
    ]);
    expect(filesRoute).toContain('to={localeHref(policySetupHref(workspace.id), language)}');
    expect(filesRoute).toContain('id="create-policy-file"');
    expect(filesRoute).not.toContain('CreateFileForm');
    expect(filesRoute).not.toContain('name="title"');
    expect(filesRoute).toContain('return discardWorkspacePolicySetupDraft(args)');
    expect(discardHelper).toContain("form.get('intent') !== 'discard-draft'");
    expect(discardHelper).not.toMatch(/createPolicyFiles|createPolicyFileForm|redirect\(/u);
    expect(parentRoute).not.toMatch(/export\s+(?:async\s+)?function\s+action/u);
    expect(parentRoute).not.toContain('workspace-draft-discard.server');

    const request = new Request('https://example.test/workspaces/team/files', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ title: 'Bare file', operationId: crypto.randomUUID() }),
    });
    await expect(discardWorkspacePolicySetupDraft({ context: { get: () => ({}) } as never,
      params: { workspaceId: 'team' }, request, url: new URL(request.url), pattern: '/:lang/workspaces/:workspaceId/files' }))
      .rejects.toMatchObject({ status: 400 });

    expect(filesRoute).toContain('value="discard-draft"');
    expect(filesRoute).toContain('name="draftId" value={draft.id}');
    expect(filesRoute).toContain('to={`${policySetupHref(workspaceId)}?${params}`}');
    expect(filesRoute).toContain('<details data-disclosure="files-about">');
    expect(filesRoute).toContain('<summary>{t.about}</summary>');
    expect(filesRoute).toContain('<WorkspaceEmpty title={t.empty} />');
    expect(filesRoute).toContain('{!workspace.canWritePolicy && <p className="muted" data-files-readonly>{t.readOnly}</p>}');
    expect(filesRoute).not.toContain('workspace-files-layout');
  });
});

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('guided policy-file setup in D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let setups: ReturnType<typeof createPolicySetups>;

  beforeAll(async () => {
    const name = 'policy-setup-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    setups = createPolicySetups(database);
    const directory = 'services/home/auth-migrations';
    for (const file of (await readdir(directory)).filter(path => path.endsWith('.sql')).sort()) {
      const ddl = await readFile(`${directory}/${file}`, 'utf8');
      await database.batch(splitSqlStatements(ddl).map(statement => database.prepare(statement)));
    }
    const workspaces = ['setup', 'other', 'confirm', 'gated', 'review', 'rollback', 'revocation', 'drafts'];
    await database.batch([
      ...workspaces.map(id => database.prepare('INSERT INTO workspace(id,name) VALUES (?,?)').bind(id, id)),
      database.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@example.test',1),('writer','Writer','writer@example.test',1),
        ('viewer','Viewer','viewer@example.test',1),('outsider','Outsider','outsider@chsolutions.ca',1)`),
      ...workspaces.map(id => database.prepare("INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES (?,?,'owner','owner')")
        .bind(`owner-${id}`, id)),
      database.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('writer-setup','setup','writer','member'),('viewer-setup','setup','viewer','viewer'),
        ('viewer-confirm','confirm','viewer','viewer'),('writer-drafts','drafts','writer','member')`),
    ]);
  });

  afterAll(async () => { await worker?.dispose(); });

  async function lanes(workspaceId: string, fileId: string) {
    const result = await database.prepare(`SELECT language,term FROM policy_file_gazette_watch
      WHERE workspace_id = ? AND file_id = ? ORDER BY language`).bind(workspaceId, fileId).all();
    return result.results;
  }

  it('resumes a private partial draft, validates readiness, and fences concurrent edits', async () => {
    const draftId = crypto.randomUUID();
    const partial = { ...draft, title: '', termEn: '', exclusionsEn: ['advertising'] };
    const save = { ...owner, draftId, expectedVersion: null, draft: partial };
    expect(await setups.read(owner)).toBeNull();
    const first = await setups.save(save);
    expect(await setups.save(save)).toEqual(first);
    expect(await setups.read(owner)).toEqual(first);
    expect(first).toMatchObject({ id: draftId, version: 1, draft: partial, confirmation: null });
    expect(await setups.read(writer)).toBeNull();
    await expect(setups.read(writer, draftId)).rejects.toMatchObject({ status: 404 });
    await expect(setups.read({ ...owner, workspaceId: 'other' }, draftId)).rejects.toMatchObject({ status: 404 });
    await expect(setups.save({ ...save, ...viewer })).rejects.toMatchObject({ status: 403 });
    await expect(setups.read(outsider)).rejects.toMatchObject({ status: 404 });
    await expect(setups.save({ ...save, draftId: crypto.randomUUID() })).rejects.toMatchObject({ status: 409 });
    const confirm = { ...owner, draftId, expectedVersion: 1, gazetteAvailable: true, reviewedGazetteAvailable: true };
    await expect(setups.confirm(confirm)).rejects.toMatchObject({ status: 400 });
    const sameVersion = { ...save, expectedVersion: 1 };
    const [left, right] = await Promise.allSettled([
      setups.save({ ...sameVersion, draft }),
      setups.save({ ...sameVersion, draft: { ...draft, question: 'Another revision' } }),
    ]);
    expect([left, right].map(result => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await setups.read(owner, draftId)).toMatchObject({ version: 2, confirmation: null });
    await expect(setups.confirm(confirm)).rejects.toMatchObject({ status: 409 });
  });

  it('commits one shared file and eligible lanes, and replays exactly without changing later file settings', async () => {
    const actor = { ...owner, workspaceId: 'confirm', draftId: crypto.randomUUID() };
    const reviewed = { ...draft, exclusionsEn: ['advertising'] };
    await setups.save({ ...actor, expectedVersion: null, draft: reviewed });
    const confirm = { ...actor, expectedVersion: 1, gazetteAvailable: true, reviewedGazetteAvailable: true };
    const [first, replay] = await Promise.all([setups.confirm(confirm), setups.confirm(confirm)]);
    expect(first).toEqual(replay);
    expect(first).toMatchObject({ fileId: actor.draftId, createdLocales: ['fr'] });
    const file = await database.prepare('SELECT title, created_by AS creator FROM policy_file WHERE workspace_id = ? AND id = ?')
      .bind(actor.workspaceId, first.fileId).first();
    expect(file).toEqual({ title: reviewed.title, creator: owner.userId });
    expect(await lanes(actor.workspaceId, first.fileId)).toEqual([{ language: 'fr', term: reviewed.termFr }]);
    const target = { workspaceId: actor.workspaceId, userId: viewer.userId, fileId: first.fileId };
    expect(await setups.readFileSetup(target)).toEqual({ draft: reviewed, confirmation: first });
    await expect(setups.readFileSetup({ ...target, userId: outsider.userId })).rejects.toMatchObject({ status: 404 });
    expect(await setups.readFileSetup({ ...target, workspaceId: 'other', userId: owner.userId })).toBeNull();
    expect(await setups.read(actor)).toBeNull();
    expect(await setups.read(actor, actor.draftId)).toMatchObject({ confirmation: first });
    await expect(setups.save({ ...actor, expectedVersion: 1, draft })).rejects.toMatchObject({ status: 409 });
    await createPolicyGazette(database).saveTerms({ ...actor, fileId: first.fileId }, { en: 'New manual term', fr: 'Nouveau terme' });
    expect(await setups.confirm({ ...confirm, gazetteAvailable: false })).toEqual(first);
    expect(await lanes(actor.workspaceId, first.fileId)).toEqual([
      { language: 'en', term: 'New manual term' }, { language: 'fr', term: 'Nouveau terme' },
    ]);
    const next = await setups.save({ ...actor, draftId: crypto.randomUUID(), expectedVersion: null, draft });
    expect(await setups.read(actor)).toEqual(next);
  });

  it('lists only the caller’s unconfirmed draft with the current step', async () => {
    const actor = { ...owner, workspaceId: 'drafts' };
    const saved = await setups.save({ ...actor, draftId: crypto.randomUUID(), expectedVersion: null, draft: { ...draft, title: 'Older draft' } });
    const ready = { ...saved.draft, title: 'Ready draft', termEn: '', termFr: '' };
    const updated = await setups.save({ ...actor, draftId: saved.id, expectedVersion: saved.version, draft: ready });
    expect(await setups.listDrafts(actor)).toEqual([
      { id: saved.id, title: 'Ready draft', updatedAt: expect.any(Number), stage: 'review' },
    ]);
    expect(await setups.listDrafts({ ...actor, userId: 'writer' })).toEqual([]);
    await expect(setups.listDrafts(viewer)).rejects.toMatchObject({ status: 403 });
    expect(updated.version).toBe(2);
    expect(await setups.discard({ ...actor, draftId: saved.id })).toBe(true);
  });

  it('lists every open draft row, not just the newest', async () => {
    const actor = { ...owner, workspaceId: 'drafts' };
    // Today's schema allows one open draft per writer. Lift that guard briefly to prove
    // listDrafts maps every row it is given, which is what the files surface renders.
    await database.prepare('DROP INDEX policy_file_setup_open_per_writer').run();
    try {
      const ready = await setups.save({ ...actor, draftId: crypto.randomUUID(), expectedVersion: null,
        draft: { ...draft, title: 'Older ready draft', termEn: '', termFr: '' } });
      const partial = await setups.save({ ...actor, draftId: crypto.randomUUID(), expectedVersion: null,
        draft: { ...draft, title: '' } });
      const listed = (await setups.listDrafts(actor)).filter(row => [ready.id, partial.id].includes(row.id));
      expect(listed.map(row => row.id).sort()).toEqual([ready.id, partial.id].sort());
      expect(listed.find(row => row.id === ready.id)).toMatchObject({ title: 'Older ready draft', stage: 'review', updatedAt: expect.any(Number) });
      expect(listed.find(row => row.id === partial.id)).toMatchObject({ title: '', stage: 'edit', updatedAt: expect.any(Number) });
      expect(await setups.discard({ ...actor, draftId: ready.id })).toBe(true);
      expect(await setups.discard({ ...actor, draftId: partial.id })).toBe(true);
    } finally {
      await database.prepare(`CREATE UNIQUE INDEX policy_file_setup_open_per_writer
        ON policy_file_setup(workspace_id, created_by) WHERE confirmed_at IS NULL`).run();
    }
  });

  it('discards only the caller’s own unconfirmed draft and is idempotent', async () => {
    const actor = { ...owner, workspaceId: 'drafts' };
    const saved = await setups.save({ ...actor, draftId: crypto.randomUUID(), expectedVersion: null, draft });
    expect(await setups.discard({ ...actor, userId: 'writer', draftId: saved.id })).toBe(false);
    expect(await setups.discard({ ...actor, draftId: saved.id })).toBe(true);
    expect(await setups.discard({ ...actor, draftId: saved.id })).toBe(false);
    await expect(setups.read(actor, saved.id)).rejects.toMatchObject({ status: 404 });

    const confirmed = await setups.save({ ...actor, draftId: crypto.randomUUID(), expectedVersion: null, draft });
    await setups.confirm({ ...actor, draftId: confirmed.id, expectedVersion: confirmed.version,
      gazetteAvailable: false, reviewedGazetteAvailable: false });
    expect(await setups.discard({ ...actor, draftId: confirmed.id })).toBe(false);
  });

  it('saves only the supplied Gazette languages and leaves the other lane untouched', async () => {
    const fileId = crypto.randomUUID();
    await database.prepare("INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES ('setup',?, 'Gazette terms','owner')")
      .bind(fileId).run();
    const gazette = createPolicyGazette(database);
    const actor = { workspaceId: 'setup', userId: 'owner', fileId };
    await gazette.saveTerms(actor, { en: 'cosmetic' });
    expect(await lanes('setup', fileId)).toEqual([{ language: 'en', term: 'cosmetic' }]);
    await gazette.saveTerms(actor, { fr: 'cosmétique' });
    expect(await lanes('setup', fileId)).toEqual([{ language: 'en', term: 'cosmetic' }, { language: 'fr', term: 'cosmétique' }]);
    await gazette.saveTerms(actor, { en: 'cosmetics' });
    expect(await lanes('setup', fileId)).toEqual([{ language: 'en', term: 'cosmetics' }, { language: 'fr', term: 'cosmétique' }]);
    await expect(gazette.saveTerms(actor, {})).rejects.toMatchObject({ status: 400 });
  });

  it('records proposed terms without creating lanes when the workspace API is unavailable', async () => {
    const actor = { ...owner, workspaceId: 'gated', draftId: crypto.randomUUID() };
    await setups.save({ ...actor, expectedVersion: null, draft });
    const confirm = { ...actor, expectedVersion: 1, gazetteAvailable: false, reviewedGazetteAvailable: false };
    const first = await setups.confirm(confirm);
    expect(first.createdLocales).toEqual([]);
    expect(await setups.readFileSetup({ ...actor, fileId: first.fileId })).toEqual({ draft, confirmation: first });
    expect(await setups.confirm({ ...confirm, gazetteAvailable: true })).toEqual(first);
    expect(await lanes(actor.workspaceId, first.fileId)).toEqual([]);
  });

  it('requires renewed review when the live capability would change the initialized lanes', async () => {
    const actor = { ...owner, workspaceId: 'review', draftId: crypto.randomUUID() };
    const saved = await setups.save({ ...actor, expectedVersion: null, draft });
    const confirm = { ...actor, expectedVersion: saved.version };
    await expect(setups.confirm({ ...confirm, gazetteAvailable: true, reviewedGazetteAvailable: false }))
      .rejects.toBeInstanceOf(PolicySetupAvailabilityError);
    await expect(setups.confirm({ ...confirm, gazetteAvailable: false, reviewedGazetteAvailable: true }))
      .rejects.toBeInstanceOf(PolicySetupAvailabilityError);
    expect(await setups.read(actor, actor.draftId)).toEqual(saved);
    expect(await setups.readFileSetup({ ...actor, fileId: actor.draftId })).toBeNull();
    expect(await lanes(actor.workspaceId, actor.draftId)).toEqual([]);

    const reviewed = await setups.save({ ...actor, expectedVersion: saved.version,
      draft: { ...draft, termEn: '', exclusionsFr: ['Une exception'] } });
    await expect(setups.confirm({ ...confirm, expectedVersion: reviewed.version, gazetteAvailable: true, reviewedGazetteAvailable: false }))
      .resolves.toMatchObject({ fileId: actor.draftId, createdLocales: [] });
  });

  it('rolls back the draft claim, file and terms when a lane insert fails', async () => {
    const actor = { ...owner, workspaceId: 'rollback', draftId: crypto.randomUUID() };
    const termFr = 'Term to block';
    await database.batch([
      database.prepare("INSERT INTO policy_file(workspace_id,id,title) VALUES ('rollback','existing','Existing')"),
      database.prepare(`INSERT INTO policy_file_gazette_watch(workspace_id,file_id,language,term,version)
        VALUES ('rollback','existing','fr',?,'existing')`).bind(termFr),
      database.prepare("CREATE UNIQUE INDEX setup_test_term ON policy_file_gazette_watch(term) WHERE term = 'Term to block'"),
    ]);
    await setups.save({ ...actor, expectedVersion: null, draft: { ...draft, termFr } });
    const confirm = { ...actor, expectedVersion: 1, gazetteAvailable: true, reviewedGazetteAvailable: true };
    try {
      await expect(setups.confirm(confirm)).rejects.toThrow(/UNIQUE/iu);
      expect(await setups.read(actor, actor.draftId)).toMatchObject({ confirmation: null, version: 1 });
      expect(await setups.readFileSetup({ ...actor, fileId: actor.draftId })).toBeNull();
      expect(await lanes(actor.workspaceId, actor.draftId)).toEqual([]);
      expect(await database.prepare('SELECT id FROM policy_file WHERE workspace_id = ? AND id = ?')
        .bind(actor.workspaceId, actor.draftId).first()).toBeNull();
    } finally {
      await database.prepare('DROP INDEX setup_test_term').run();
    }
    expect(await setups.confirm(confirm)).toMatchObject({ fileId: actor.draftId, createdLocales: ['en', 'fr'] });
  });

  it('rechecks the writer grant inside the confirmation transaction', async () => {
    const actor = { ...owner, workspaceId: 'revocation', draftId: crypto.randomUUID() };
    await setups.save({ ...actor, expectedVersion: null, draft });
    const withRevocation = new Proxy(database, { get(target, property) {
      if (property !== 'batch') return Reflect.get(target, property);
      return async (statements: D1PreparedStatement[]) => {
        await target.prepare("UPDATE workspace_member SET role_id = 'viewer' WHERE id = 'owner-revocation'").run();
        return target.batch(statements);
      };
    } });
    await expect(createPolicySetups(withRevocation).confirm({
      ...actor, expectedVersion: 1, gazetteAvailable: true, reviewedGazetteAvailable: true,
    }))
      .rejects.toMatchObject({ status: 403 });
    expect(await setups.readFileSetup({ ...actor, fileId: actor.draftId })).toBeNull();
    expect(await lanes(actor.workspaceId, actor.draftId)).toEqual([]);
  });
});
