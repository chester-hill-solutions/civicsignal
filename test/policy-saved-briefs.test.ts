import { Miniflare } from 'miniflare';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMemoryRouter, RouterContextProvider, RouterProvider } from 'react-router';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
// @ts-expect-error The tooling tsconfig omits JSX; Vitest transforms this route module.
import BriefComposer, { action as composerAction, loader as composerLoader } from '../services/home/app/routes/policy-brief';
import { appEnv } from '../services/home/app/env.server';
import { featureKeys, evaluateFeature, type GateConfig } from '../services/home/app/gates';
import { workspaceGateContext, type WorkspaceGate } from '../services/home/app/middleware.server';
import { createWorkspaceAccess } from '../src/web/workspace-access.server';
import { assemblePolicyBrief, policyBriefCheckKey, policyBriefFingerprint, policyBriefSourceKey } from '../src/web/policy-brief';
import type { GazetteReference } from '../src/web/policy-gazette';
import type { TypedGazetteReference } from '../src/web/policy-gazette.server';
import { legacyMetadataFingerprintV1 } from '../src/web/policy-source-evidence';
import { createSavedPolicyBriefs } from '../src/web/policy-saved-briefs.server';
import type { CompletedProvisionCheck } from '../src/web/policy-watch';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

vi.mock('../src/web/auth.server', async importOriginal => ({
  ...await importOriginal<typeof import('../src/web/auth.server')>(),
  createAppAuth: () => ({
    requireWorkspaceUser: (request: Request) => ({
      user: { id: request.headers.get('x-fixture-user') ?? 'writer' }, headers: new Headers(),
    }),
  }),
}));

vi.mock('../services/home/app/middleware.server', async importOriginal => ({
  ...await importOriginal<typeof import('../services/home/app/middleware.server')>(),
  featureDenial: () => null,
  featureState: () => ({ allowed: true }),
  requireFeature: () => undefined,
}));

const owner = { workspaceId: 'brief-workspace', userId: 'owner', fileId: 'file' };
const writer = { ...owner, userId: 'writer' };
const viewer = { ...owner, userId: 'viewer' };
const outsider = { ...owner, userId: 'outsider' };
const otherWorkspace = { ...owner, workspaceId: 'other-workspace' };
const title = 'Cited evidence fixture';
const source = { source: 'statute' as const, sourceId: 'regulations-en-137538', revisionId: 'revision-2026-04-22',
  revisionBasis: 'source-native-revision-id' as const, language: 'en' as const, citation: 'Cosmetic Regulations, s. 16',
  sourceUrl: 'https://laws-lois.justice.gc.ca/eng/regulations/C.R.C.,_c._869/section-16.html',
  officialUrl: 'https://laws-lois.justice.gc.ca/eng/regulations/C.R.C.,_c._869/section-16.html',
  attribution: 'Justice Canada', excerpt: null, anchors: null, act: 'Cosmetic Regulations', section: '16' };
const legacyGazette: GazetteReference = { sourceId: 'a'.repeat(64), language: 'fr', citation: 'Modifications au règlement',
  sourceUrl: 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors65-fra.html',
  gazette: { part: 'II', kind: 'corrected', publicationDate: '2026-04-22', observedAt: '2026-12-03T18:00:00Z' } };
const gazette: TypedGazetteReference = { ...legacyGazette, source: 'gazette',
  revisionId: await legacyMetadataFingerprintV1('gazette', { sourceId: legacyGazette.sourceId, language: legacyGazette.language,
    citation: legacyGazette.citation, officialUrl: legacyGazette.sourceUrl, part: legacyGazette.gazette.part,
    kind: legacyGazette.gazette.kind, publicationDate: legacyGazette.gazette.publicationDate }),
  revisionBasis: 'legacy-opaque-gazette-key-metadata-fingerprint-v1', officialUrl: legacyGazette.sourceUrl,
  excerpt: null, anchors: null };
const note = { id: '291b7241-2298-4be0-a9cf-e5d51939815b', author: 'Writer Before', body: 'Review this section.',
  citation: source.citation, sourceUrl: source.sourceUrl };
const check: CompletedProvisionCheck = { id: '46f1fa12-ec1d-4c52-81fb-f790f59af509', sourceId: source.sourceId,
  language: source.language, citation: source.citation, sourceUrl: source.sourceUrl,
  followedAt: 1796320800000, lastCheck: {
    scope: { sourceId: source.sourceId, language: 'en' },
    recordedWindow: { since: '2026-11-26T18:00:00Z', until: '2026-12-03T18:00:00Z' },
    coverage: { status: 'observed-only', revision: '855cdfc6', asOf: '2026-12-01', lastRunAt: '2026-12-02T18:00:00Z' },
    checkedAt: '2026-12-03T18:00:01Z', items: [],
  } };

async function preview({ language = 'en', sources = [source], notes = [], checks = [], skeleton }:
  Partial<Parameters<typeof assemblePolicyBrief>[0]> = {}) {
  const content = assemblePolicyBrief({ title, language, sources, notes, checks, skeleton });
  return { content, request: { operationId: crypto.randomUUID(), language,
    sourceKeys: sources.map(policyBriefSourceKey), noteIds: notes.map(item => item.id),
    checkKeys: checks.map(policyBriefCheckKey), skeleton, expectedFingerprint: await policyBriefFingerprint(content.text),
  } };
}

function beforeInsert(db: D1Database, interleave: () => Promise<unknown>): D1Database {
  const inserts = new WeakSet<D1PreparedStatement>();
  return new Proxy(db, { get(database, property) {
    if (property === 'batch') return async (statements: D1PreparedStatement[]) => {
      if (statements.some(statement => inserts.has(statement))) await interleave();
      return database.batch(statements);
    };
    if (property !== 'prepare') return Reflect.get(database, property);
    return (query: string) => {
      const statement = database.prepare(query);
      if (!query.includes('INSERT INTO policy_file_saved_brief')) return statement;
      return new Proxy(statement, { get(prepared, name) {
        if (name !== 'bind') return Reflect.get(prepared, name);
        return (...values: Parameters<D1PreparedStatement['bind']>) => {
          const insert = new Proxy(prepared.bind(...values), { get(bound, method) {
            if (method !== 'first') return Reflect.get(bound, method);
            return async () => { await interleave(); return bound.first(); };
          } });
          inserts.add(insert);
          return insert;
        };
      } });
    };
  } });
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('immutable saved policy briefs in D1', { timeout: 30_000 }, () => {
  let worker: Miniflare;
  let db: D1Database;
  let briefs: ReturnType<typeof createSavedPolicyBriefs>;
  beforeAll(async () => {
    const name = 'saved-policy-briefs-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(db);
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('brief-workspace','Briefs'), ('other-workspace','Elsewhere')"),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner Before','owner@example.test',1), ('writer','Writer Before','writer@example.test',1),
        ('viewer','Viewer','viewer@example.test',1), ('outsider','Outsider','outsider@example.test',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner-brief','brief-workspace','owner','owner'), ('writer-brief','brief-workspace','writer','member'),
        ('viewer-brief','brief-workspace','viewer','viewer'), ('owner-other','other-workspace','owner','owner')`),
      db.prepare(`INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES
        ('brief-workspace','file',?1,'owner'), ('other-workspace','file',?1,'owner'), ('brief-workspace','other-file',?1,'owner')`).bind(title),
      db.prepare(`INSERT INTO policy_file_evidence(workspace_id,file_id,corpus_id,source_id,language,act,section,
        citation,source_url,attribution,observed_at,saved_by,revision_id,revision_basis,anchors_json) VALUES
        ('brief-workspace','file','statutes-canada',?1,'en','Cosmetic Regulations','16',?2,?3,'Justice Canada','2026-12-01T18:00:00Z','owner',?4,?5,NULL)`)
        .bind(source.sourceId, source.citation, source.sourceUrl, source.revisionId, source.revisionBasis),
      db.prepare(`INSERT INTO policy_file_gazette_reference(workspace_id,file_id,event_key,language,label,source_url,part,kind,publication_date,observed_at)
        VALUES ('brief-workspace','file',?1,'fr',?2,?3,'II','corrected',?4,?5)`)
        .bind(legacyGazette.sourceId, legacyGazette.citation, legacyGazette.sourceUrl,
          legacyGazette.gazette.publicationDate, legacyGazette.gazette.observedAt),
      db.prepare(`INSERT INTO policy_file_note(workspace_id,file_id,id,author_id,body,citation,source_url)
        VALUES ('brief-workspace','file',?1,'writer',?2,?3,?4)`).bind(note.id, note.body, note.citation, note.sourceUrl),
      db.prepare(`INSERT INTO policy_file_watch(workspace_id,file_id,id,corpus_id,source_id,language,followed_at,last_started_at,last_result)
        VALUES ('brief-workspace','file',?1,'statutes-canada',?2,'en',?3,?3,?4)`)
        .bind(check.id, check.sourceId, check.followedAt, JSON.stringify(check.lastCheck)),
    ]);
    briefs = createSavedPolicyBriefs(db);
  });
  afterAll(async () => { await worker?.dispose(); });

  it('freezes exact bilingual copy, selected citations, original authors and the dated check as roles and source history change', async () => {
    const { content, request } = await preview({ language: 'fr', sources: [source, gazette], notes: [note], checks: [check] });
    const id = request.operationId;
    expect(await briefs.save({ ...owner, ...request })).toEqual({ id, outcome: 'saved' });
    await db.batch([
      db.prepare(`INSERT INTO policy_file_evidence_revision(workspace_id,file_id,corpus_id,source_id,language,revision_id,
        revision_basis,act,section,citation,source_url,attribution,excerpt,anchors_json,observed_at,saved_by)
        VALUES ('brief-workspace','file','statutes-canada',?1,'en','revision-2026-04-23','source-native-revision-id',
          'Cosmetic Regulations','16','Cosmetic Regulations, s. 16 (revised)',?2,'Justice Canada','Later source text',NULL,
          '2026-12-04T18:00:00Z','owner')`).bind(source.sourceId, source.sourceUrl),
      db.prepare("UPDATE user SET name = name || ' After' WHERE id IN ('owner','writer')"),
      db.prepare("UPDATE policy_file_watch SET last_result = json_set(last_result, '$.checkedAt', '2026-12-04T18:00:01Z') WHERE id = ?").bind(check.id),
    ]);
    try {
      expect(await briefs.save({ ...owner, ...request, sourceKeys: [...request.sourceKeys].reverse() })).toEqual({ id, outcome: 'existing' });
      const saved = await briefs.read({ ...viewer, briefId: id });
      expect(saved).toMatchObject({ id, title, firstLine: source.citation, sourceCount: 2, noteCount: 1,
        language: 'fr', author: 'Owner Before', savedAt: expect.any(Number), text: content.text });
      expect(saved.snapshot.references.map(({ source: item }) => policyBriefSourceKey(item))).toEqual(request.sourceKeys);
      expect(saved.snapshot.references.map(({ source: item }) => [item.source, item.sourceId, item.revisionId,
        item.revisionBasis, item.language])).toEqual([
        ['statute', source.sourceId, source.revisionId, source.revisionBasis, source.language],
        ['gazette', gazette.sourceId, gazette.revisionId, gazette.revisionBasis, gazette.language],
      ]);
      expect(saved.snapshot.references.map(({ source: item }) => item.revisionId)).not.toContain('revision-2026-04-23');
      expect(await briefs.read({ ...writer, briefId: id })).toMatchObject({ text: content.text, author: 'Owner Before' });
      await expect(briefs.save({ ...owner, ...request, operationId: crypto.randomUUID() })).rejects.toMatchObject({ status: 409 });
    } finally {
      await db.batch([
        db.prepare("UPDATE user SET name = CASE id WHEN 'owner' THEN 'Owner Before' ELSE 'Writer Before' END WHERE id IN ('owner','writer')"),
        db.prepare('UPDATE policy_file_watch SET last_result = ?1 WHERE id = ?2').bind(JSON.stringify(check.lastCheck), check.id),
      ]);
    }
  });

  it('resolves only the exact canonical Add-to-brief identity and rejects malformed or unlinked keys', async () => {
    const key = policyBriefSourceKey(source);
    expect(JSON.parse(key)).toEqual(['statute', source.sourceId, source.revisionId, source.revisionBasis, source.language]);
    expect(await briefs.resolveAddToBrief(owner, key)).toBe(key);
    await expect(briefs.resolveAddToBrief(owner, 'not-json')).rejects.toMatchObject({ status: 400 });

    const unlinked = policyBriefSourceKey({ ...source, revisionId: 'revision-not-saved' });
    await expect(briefs.resolveAddToBrief(owner, unlinked)).rejects.toMatchObject({ status: 409 });
  });

  it('reads legacy snapshots without rewriting them or inventing a revision identity', async () => {
    const legacySource = { sourceId: source.sourceId, language: source.language, citation: source.citation, sourceUrl: source.sourceUrl };
    const legacyBrief = assemblePolicyBrief({ title, language: 'en', sources: [legacySource], notes: [] });
    const { text, ...legacySnapshot } = legacyBrief;
    const { request } = await preview({ sources: [source] });
    const { id } = await briefs.save({ ...owner, ...request });
    await db.prepare('UPDATE policy_file_saved_brief SET copy_text = ?1, snapshot_json = ?2 WHERE workspace_id = ?3 AND file_id = ?4 AND id = ?5')
      .bind(text, JSON.stringify(legacySnapshot), owner.workspaceId, owner.fileId, id).run();
    const storedBefore = await db.prepare('SELECT snapshot_json AS snapshotJson FROM policy_file_saved_brief WHERE id = ?1')
      .bind(id).first<{ snapshotJson: string }>();

    const saved = await briefs.read({ ...viewer, briefId: id });
    expect(saved.text).toBe(text);
    expect(saved.snapshot.references[0]?.source).toEqual(legacySource);
    expect(policyBriefSourceKey(saved.snapshot.references[0]!.source)).toBe(
      JSON.stringify(['statute', source.sourceId, source.sourceId, 'legacy-source-id', source.language]));
    const storedAfter = await db.prepare('SELECT snapshot_json AS snapshotJson FROM policy_file_saved_brief WHERE id = ?1')
      .bind(id).first<{ snapshotJson: string }>();
    expect(storedAfter?.snapshotJson).toBe(storedBefore?.snapshotJson);
  });

  it('saves a brief with an author-edited skeleton and rejects skeleton bullets citing unselected sources', async () => {
    const skeleton = { sections: [{ heading: 'Overview', bullets: [{ text: 'Review this section applies', sourceKey: policyBriefSourceKey(source) }] }] };
    const content = assemblePolicyBrief({ title, language: 'en', sources: [source], notes: [note], skeleton });
    const request = { operationId: crypto.randomUUID(), language: 'en' as const,
      sourceKeys: [policyBriefSourceKey(source)], noteIds: [note.id], checkKeys: [],
      expectedFingerprint: await policyBriefFingerprint(content.text), skeleton };
    expect(await briefs.save({ ...writer, ...request })).toEqual({ id: request.operationId, outcome: 'saved' });
    const saved = await briefs.read({ ...viewer, briefId: request.operationId });
    expect(saved.text).toContain('Overview');
    expect(saved.text).toContain('- Review this section applies [1]');
    expect(saved.snapshot.skeleton.sections[0]).toMatchObject({ heading: 'Overview' });
    await expect(briefs.save({ ...writer, ...request, operationId: crypto.randomUUID(),
      skeleton: { sections: [{ heading: 'Bad', bullets: [{ text: 'Nope', sourceKey: '[true,"missing","en"]' }] }] } }))
      .rejects.toMatchObject({ status: 400 });
  });

  it('saves the edited picks and exactly one lineage and actor/reason audit, preserving the parent and its share', async () => {
    const parent = await preview({ sources: [source], notes: [note], checks: [check] });
    const { id: parentId } = await briefs.save({ ...owner, ...parent.request });
    const storedParent = () => db.prepare('SELECT * FROM policy_file_saved_brief WHERE workspace_id = ? AND file_id = ? AND id = ?')
      .bind(owner.workspaceId, owner.fileId, parentId).first();
    const storedShare = () => db.prepare('SELECT * FROM policy_brief_share WHERE workspace_id = ? AND file_id = ? AND brief_id = ?')
      .bind(owner.workspaceId, owner.fileId, parentId).first();
    await db.prepare(`INSERT INTO policy_brief_share(workspace_id, file_id, brief_id, id, token_hash, audience,
      created_by, created_at, expires_at, snapshot_json) VALUES (?, ?, ?, ?, ?, 'external', ?, 100, 604800100, '{}')`)
      .bind(owner.workspaceId, owner.fileId, parentId, crypto.randomUUID(), 'b'.repeat(64), owner.userId).run();
    const parentBefore = await storedParent();
    const shareBefore = await storedShare();
    const edited = await preview({ sources: [gazette], skeleton: { sections: [{ heading: 'Edited in the composer',
      bullets: [{ text: 'Review this observation.', sourceKey: policyBriefSourceKey(gazette) }] }] } });
    const input = { ...writer, ...edited.request, revision: { parentBriefId: parentId, reason: '  Use the saved observation.  ' } };
    expect((await Promise.all([briefs.save(input), briefs.save(input)])).map(result => result.outcome).sort())
      .toEqual(['existing', 'saved']);
    const child = await briefs.read({ ...viewer, briefId: input.operationId });
    expect(child.text).toBe(edited.content.text);
    expect(child.snapshot.references.map(({ source: item }) => policyBriefSourceKey(item))).toEqual([policyBriefSourceKey(gazette)]);
    expect(child.snapshot.notes).toEqual([]);
    expect(child.snapshot.provisionChecks).toEqual([]);
    expect(await storedParent()).toEqual(parentBefore);
    expect(await storedShare()).toEqual(shareBefore);
    expect(await db.prepare('SELECT * FROM policy_brief_revision WHERE parent_brief_id = ?').bind(parentId).all())
      .toMatchObject({ results: [{ parent_brief_id: parentId, child_brief_id: child.id, workspace_id: owner.workspaceId,
        file_id: owner.fileId, created_by: writer.userId, created_at: child.savedAt }] });
    expect(await db.prepare('SELECT * FROM policy_brief_share_audit WHERE brief_id = ?').bind(parentId).all())
      .toMatchObject({ results: [{ brief_id: parentId, workspace_id: owner.workspaceId, file_id: owner.fileId,
        actor_user_id: writer.userId, action: 'revision.created', reason: 'Use the saved observation.', share_id: null,
        created_at: child.savedAt }] });
    await expect(briefs.save({ ...input, revision: { ...input.revision, reason: 'Different reason' } })).rejects.toMatchObject({ status: 409 });
    await expect(briefs.save({ ...input, revision: undefined })).rejects.toMatchObject({ status: 409 });
    const second = await briefs.save({ ...owner, ...parent.request, operationId: crypto.randomUUID() });
    await expect(briefs.save({ ...input, revision: { ...input.revision, parentBriefId: second.id } })).rejects.toMatchObject({ status: 409 });
    await expect(briefs.save({ ...input, operationId: second.id })).rejects.toMatchObject({ status: 409 });
    await expect(briefs.save({ ...input, fileId: 'other-file' })).rejects.toMatchObject({ status: 404 });
    await expect(briefs.save({ ...input, workspaceId: otherWorkspace.workspaceId })).rejects.toMatchObject({ status: 404 });
    await expect(briefs.save({ ...input, userId: viewer.userId })).rejects.toMatchObject({ status: 403 });
    await expect(briefs.save({ ...input, operationId: parentId })).rejects.toMatchObject({ status: 400 });
    await expect(briefs.save({ ...input, revision: { ...input.revision, reason: '  ' } })).rejects.toMatchObject({ status: 400 });
    await db.prepare("UPDATE workspace_member SET role_id = 'viewer' WHERE id = 'writer-brief'").run();
    try {
      await expect(briefs.save(input)).rejects.toMatchObject({ status: 403 });
    } finally {
      await db.prepare("UPDATE workspace_member SET role_id = 'member' WHERE id = 'writer-brief'").run();
    }
  });

  it('does not append a successor on revoked access, stale inputs, or an audit write failure', async () => {
    const { request } = await preview();
    const { id: parentId } = await briefs.save({ ...owner, ...request });
    const input = { ...writer, ...request, operationId: crypto.randomUUID(),
      revision: { parentBriefId: parentId, reason: 'Review selected evidence' } };
    const revoked = createSavedPolicyBriefs(beforeInsert(db, () => db.prepare(
      "UPDATE workspace_member SET role_id = 'viewer' WHERE id = 'writer-brief'").run()));
    try {
      await expect(revoked.save(input)).rejects.toMatchObject({ status: 403 });
      await expect(briefs.save(input)).rejects.toMatchObject({ status: 403 });
    } finally {
      await db.prepare("UPDATE workspace_member SET role_id = 'member' WHERE id = 'writer-brief'").run();
    }
    await expect(briefs.save({ ...input, expectedFingerprint: '0'.repeat(64) })).rejects.toMatchObject({ status: 409 });

    await db.prepare(`CREATE TRIGGER reject_test_revision_audit BEFORE INSERT ON policy_brief_share_audit
      WHEN NEW.brief_id = '${parentId}' BEGIN SELECT RAISE(ABORT, 'test revision audit failure'); END`).run();
    try {
      await expect(briefs.save(input)).rejects.toThrow('test revision audit failure');
    } finally {
      await db.prepare('DROP TRIGGER reject_test_revision_audit').run();
    }
    await expect(briefs.read({ ...owner, briefId: input.operationId })).rejects.toMatchObject({ status: 404 });
    expect(await db.prepare('SELECT * FROM policy_brief_revision WHERE parent_brief_id = ?').bind(parentId).all())
      .toMatchObject({ results: [] });
    expect(await db.prepare('SELECT * FROM policy_brief_share_audit WHERE brief_id = ?').bind(parentId).all())
      .toMatchObject({ results: [] });
    expect(await briefs.save(input)).toEqual({ id: input.operationId, outcome: 'saved' });
  });

  it('loads and renders the real composer, then saves edited selections through its exact revision URL', async () => {
    const parent = await preview({ notes: [note], checks: [check], skeleton: { sections: [{
      heading: 'Parent-only heading', bullets: [{ text: 'Parent-only narrative', sourceKey: policyBriefSourceKey(source) }],
    }] } });
    const { id: parentId } = await briefs.save({ ...owner, ...parent.request });
    const access = createWorkspaceAccess(db);
    const gateConfig: GateConfig = { plan: 'enterprise', disabled: false, quotaExhausted: false,
      killSwitch: new Set(), allowlist: {}, overrides: {} };
    async function gateContext(userId: string) {
      const workspace = await access.requireWorkspace({ workspaceId: owner.workspaceId, userId });
      const actor = { workspaceId: owner.workspaceId, role: workspace.role, canWritePolicy: workspace.canWritePolicy,
        canManageMembers: workspace.canManageMembers };
      const features = Object.fromEntries(featureKeys.map(key => [key, evaluateFeature(key, gateConfig, actor)])) as WorkspaceGate['features'];
      const value = new RouterContextProvider();
      value.set(appEnv, { APP_AUTH_DB: db });
      value.set(workspaceGateContext, { workspaceId: owner.workspaceId, workspaceName: workspace.name, userId,
        role: workspace.role, canWritePolicy: workspace.canWritePolicy, canManageMembers: workspace.canManageMembers,
        plan: 'enterprise', headers: new Headers(), database: db, access, features });
      return value;
    }
    const context = await gateContext('owner');
    const params = { workspaceId: owner.workspaceId, fileId: owner.fileId };
    const pathname = `/workspaces/${params.workspaceId}/files/${params.fileId}/brief`;
    const url = new URL(`${pathname}?revision=${parentId}`, 'https://fixture.example');
    const loaded = await composerLoader({ context, request: new Request(url), url, params });
    expect(loaded.data.initialSelection).toEqual({
      sourceKeys: [policyBriefSourceKey(source)], noteIds: [note.id], checkKeys: [policyBriefCheckKey(check)],
    });
    expect(loaded.data.initialFingerprint).toBe(parent.request.expectedFingerprint);

    function render(search: string) {
      const router = createMemoryRouter([{ path: pathname, element: React.createElement(BriefComposer, { loaderData: loaded.data }) }],
        { initialEntries: [`${pathname}${search}`] });
      vi.stubGlobal('React', React);
      try { return renderToStaticMarkup(React.createElement(RouterProvider, { router })); }
      finally { vi.unstubAllGlobals(); router.dispose(); }
    }
    const html = render(url.search);
    expect(html).toContain('Save revision');
    expect(html).toContain(`action="${pathname}?revision=${parentId}"`);
    expect(html).toContain('name="revisionReason"');
    expect(html).toContain('Parent-only narrative');
    expect(html).not.toContain('Draft skeleton');
    expect(html.match(/<input[^>]+type="checkbox"[^>]+checked=""/gu)).toHaveLength(3);
    expect(render(`${url.search}&lang=fr`)).not.toContain('Parent-only narrative');

    const edited = await preview({ sources: [gazette] });
    const { expectedFingerprint, ...selection } = edited.request;
    const body = new URLSearchParams({ selection: JSON.stringify(selection), expectedFingerprint,
      revisionParentId: parentId, revisionReason: 'Use the observation after review.' });
    const submit = (destination: URL, form = body) => composerAction({
      context, request: new Request(destination, { method: 'POST', body: form }), url: destination, params,
    });
    const plainUrl = new URL(pathname, url);
    const plain = await composerLoader({ context, request: new Request(plainUrl), url: plainUrl, params });
    expect(plain.data.initialSelection).toEqual({ sourceKeys: [], noteIds: [], checkKeys: [] });
    const addUrl = new URL(`?add=${encodeURIComponent(policyBriefSourceKey(source))}`, plainUrl);
    const added = await composerLoader({ context, request: new Request(addUrl), url: addUrl, params });
    expect(added.data.initialSelection).toEqual({ sourceKeys: [policyBriefSourceKey(source)], noteIds: [], checkKeys: [] });
    expect(added.data.revision).toBeNull();
    const viewerRequest = new Request(url, { headers: { 'x-fixture-user': 'viewer' } });
    await expect(composerLoader({ context: await gateContext('viewer'), request: viewerRequest, url, params }))
      .rejects.toMatchObject({ status: 403 });
    await expect(submit(new URL(`${url}&revision=${parentId}`))).rejects.toMatchObject({ status: 404 });
    await expect(submit(plainUrl)).resolves.toMatchObject({ data: { state: 'invalid' }, init: { status: 400 } });
    await expect(submit(url, new URLSearchParams({ ...Object.fromEntries(body), revisionParentId: crypto.randomUUID() })))
      .resolves.toMatchObject({ data: { state: 'invalid' }, init: { status: 400 } });
    await expect(submit(url, new URLSearchParams({ ...Object.fromEntries(body), revisionReason: ' ' })))
      .resolves.toMatchObject({ data: { state: 'invalidReason' }, init: { status: 400 } });
    await expect(submit(url)).resolves.toMatchObject({ data: { state: 'saved', briefId: selection.operationId } });
    expect(await briefs.read({ ...viewer, briefId: selection.operationId })).toMatchObject({ text: edited.content.text });
    expect(await briefs.read({ ...viewer, briefId: parentId })).toMatchObject({ text: parent.content.text });
  });

  it('deduplicates simultaneous saves and rejects conflicting replays, missing source choices, and a forged preview', async () => {
    const { request } = await preview();
    expect((await Promise.all([briefs.save({ ...writer, ...request }), briefs.save({ ...writer, ...request })]))
      .map(result => result.outcome).sort()).toEqual(['existing', 'saved']);
    await expect(briefs.save({ ...owner, ...request })).rejects.toMatchObject({ status: 409 });
    await expect(briefs.save({ ...writer, ...request, language: 'fr' })).rejects.toMatchObject({ status: 409 });
    const operationId = crypto.randomUUID();
    for (const [overrides, status] of [
      [{ sourceKeys: [] }, 400], [{ sourceKeys: ['[ false, "key", "en"]'] }, 400],
      [{ sourceKeys: [...request.sourceKeys, ...request.sourceKeys] }, 400],
      [{ sourceKeys: [policyBriefSourceKey({ ...source, language: 'fr' })] }, 409],
      [{ noteIds: [crypto.randomUUID()] }, 409],
      [{ expectedFingerprint: '0'.repeat(64) }, 409],
    ] as const) {
      const input = { ...request, operationId, ...overrides };
      await expect(briefs.save({ ...writer, ...input, sourceKeys: [...input.sourceKeys], noteIds: [...input.noteIds] }))
        .rejects.toMatchObject({ status });
    }
    await expect(briefs.read({ ...viewer, briefId: operationId })).rejects.toMatchObject({ status: 404 });
  });

  it('uses current workspace and file permissions for reads and rejects role or check changes at insert', async () => {
    const { request } = await preview({ sources: [gazette] });
    const { id } = await briefs.save({ ...owner, ...request });
    await expect(briefs.save({ ...viewer, ...request })).rejects.toMatchObject({ status: 403 });
    await expect(briefs.list(outsider)).rejects.toMatchObject({ status: 404 });
    await expect(briefs.read({ ...otherWorkspace, briefId: id })).rejects.toMatchObject({ status: 404 });
    await expect(briefs.read({ ...owner, fileId: 'other-file', briefId: id })).rejects.toMatchObject({ status: 404 });
    await expect(briefs.save({ ...otherWorkspace, ...request })).rejects.toMatchObject({ status: 409 });
    const removing = createSavedPolicyBriefs(beforeInsert(db, () => db.prepare(
      "UPDATE workspace_member SET role_id = 'viewer' WHERE id = 'writer-brief'").run()));
    try {
      await expect(removing.save({ ...writer, ...request, operationId: crypto.randomUUID() })).rejects.toMatchObject({ status: 403 });
      expect((await briefs.read({ ...writer, briefId: id })).id).toBe(id);
    } finally {
      await db.prepare("UPDATE workspace_member SET role_id = 'member' WHERE id = 'writer-brief'").run();
    }
    const watched = await preview({ checks: [check] });
    const racing = createSavedPolicyBriefs(beforeInsert(db, () => db.prepare(
      "UPDATE policy_file_watch SET last_result = json_set(last_result, '$.coverage.revision', '09876ab') WHERE id = ?")
      .bind(check.id).run()));
    try {
      await expect(racing.save({ ...owner, ...watched.request })).rejects.toMatchObject({ status: 409 });
      await expect(briefs.read({ ...viewer, briefId: watched.request.operationId })).rejects.toMatchObject({ status: 404 });
    } finally {
      await db.prepare('UPDATE policy_file_watch SET last_result = ?1 WHERE id = ?2').bind(JSON.stringify(check.lastCheck), check.id).run();
    }
  });

  it('paginates metadata from the current file and never exposes stored author IDs or text in the list', async () => {
    const { request } = await preview();
    const saved = await Promise.all(Array.from({ length: 21 }, () => briefs.save({ ...owner, ...request, operationId: crypto.randomUUID() })));
    const first = await briefs.list(viewer);
    expect(first.briefs).toHaveLength(20);
    expect(first.nextCursor).toBe(first.briefs[19]?.id);
    if (!first.nextCursor) throw new Error('expected a second page');
    const second = await briefs.list(viewer, first.nextCursor);
    expect(second.nextCursor).toBeNull();
    const all = [...first.briefs, ...second.briefs];
    expect(new Set(all.map(item => item.id)).size).toBe(all.length);
    expect(all.map(item => item.id)).toEqual(expect.arrayContaining(saved.map(item => item.id)));
    expect(Object.keys(all[0] ?? {}).sort()).toEqual(['author', 'firstLine', 'id', 'language', 'noteCount', 'savedAt', 'sourceCount', 'title']);
    expect(all[0]).toMatchObject({ firstLine: source.citation, sourceCount: 1, noteCount: 0 });
    expect(await briefs.list(otherWorkspace, first.nextCursor)).toEqual({ briefs: [], nextCursor: null });
    await expect(briefs.list(viewer, 'bad cursor')).rejects.toMatchObject({ status: 400 });
  });
});
