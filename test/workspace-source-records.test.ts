import { splitSqlStatements } from './helpers/home-migrations';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { RouterContextProvider } from 'react-router';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { workspaceGateContext, type WorkspaceGate } from '../services/home/app/middleware.server';
import { loadWorkspaceSourceRecords, submitWorkspaceSourceRecords } from '../services/home/app/workspace-source-records.server';

type RouteModule = {
  loader: (args: Awaited<ReturnType<typeof routeArgs>>) => Promise<unknown>;
  action: (args: Awaited<ReturnType<typeof routeArgs>>) => Promise<unknown>;
  headers: (args: { loaderHeaders: Headers; actionHeaders: Headers }) => Headers;
};

import { workspaceRequest } from '../services/home/app/workspace.server';
import { createPolicyFiles } from '../src/web/policy-files.server';
import { createWorkspaceAccess } from '../src/web/workspace-access.server';

// The routes are .tsx modules and the tooling tsconfig cannot typecheck JSX from
// a .ts test, so import them at runtime through Vite without a static specifier.
const sourcesRoute = await vi.importActual('../services/home/app/routes/workspace-sources.tsx') as RouteModule;
const recordsRoute = await vi.importActual('../services/home/app/routes/workspace-source-records.tsx') as RouteModule;

vi.mock('../services/home/app/workspace.server', async importOriginal => {
  const actual = await importOriginal<typeof import('../services/home/app/workspace.server')>();
  return { ...actual, workspaceRequest: vi.fn() };
});

const workspace = 'scope-1';
const key = 'fixture-service-binding-key';
const appSecret = 'fixture-statutory-evidence-signing-secret';
const query = { intent: 'lookup', act: 'Food and Drugs Act', section: '16.1', language: 'en' };
const sourceUrl = 'https://laws-lois.justice.gc.ca/eng/acts/F-27/section-16.1.html';

const answer = async () => Response.json({ attribution: 'Justice Laws Website', items: [{
  id: 'acts-en-1002', kind: 'statute', corpusId: 'statutes-canada', citationUrl: sourceUrl, language: 'en', excerpt: 'Example statutory excerpt.',
  extra: { act: query.act, section: query.section, inForce: true },
}] });

async function routeArgs(database: D1Database, { userId = 'owner', workspaceId = workspace,
  form, search = '', fetch = vi.fn(answer), credential = key, segment = 'records' }: {
  userId?: string; workspaceId?: string; form?: URLSearchParams; search?: string; fetch?: Fetcher['fetch']; credential?: string | null;
  segment?: 'records' | 'sources';
} = {}) {
  const url = new URL(`https://local.example.test/workspaces/${workspaceId}/${segment}${search}`);
  const request = new Request(url, { method: form ? 'POST' : 'GET', body: form, headers: { 'x-fixture-user': userId } });
  const context = new RouterContextProvider();
  const env: AppEnv = { APP_AUTH_DB: database, APP_AUTH_SECRET: appSecret,
    WORKSPACE_STATUTE_LOOKUP_ID: workspace, WORKSPACE_STATUTE_LOOKUP_KEY: credential ?? undefined,
    CIVICSIGNAL_API: { fetch, connect: () => { throw new Error('Unexpected TCP request'); } } };
  context.set(appEnv, env);
  // The workspace scope middleware resolves this gate before a child route runs.
  const access = createWorkspaceAccess(database);
  const resolved = await access.requireWorkspace({ userId, workspaceId });
  context.set(workspaceGateContext, {
    userId, workspaceId, workspaceName: resolved.name, role: resolved.role,
    canManageMembers: resolved.canManageMembers, canWritePolicy: resolved.canWritePolicy,
    plan: 'free', features: {} as WorkspaceGate['features'],
    headers: new Headers({ 'Cache-Control': 'private, no-store' }), database, access,
  });
  return { request, url, context, params: { workspaceId }, pattern: `/workspaces/:workspaceId/${segment}` };
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('workspace source records actions with disposable D1', () => {
  let worker: Miniflare;
  let db: D1Database;
  beforeAll(async () => {
    const name = 'workspace-source-records-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    const directory = 'services/home/auth-migrations';
    for (const filename of (await readdir(directory)).filter(filename => filename.endsWith('.sql')).sort()) {
      const ddl = await readFile(`${directory}/${filename}`, 'utf8');
      await db.batch(splitSqlStatements(ddl).map(statement => db.prepare(statement)));
    }
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES ('scope-1','Primary'), ('scope-2','Other')"),
      db.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@example.test',1), ('writer','Writer','writer@example.test',1), ('viewer','Viewer','viewer@example.test',1)`),
      db.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('owner-1','scope-1','owner','owner'), ('owner-2','scope-2','owner','owner'),
        ('writer-1','scope-1','writer','member'), ('viewer-1','scope-1','viewer','viewer')`),
      db.prepare(`INSERT INTO policy_file(workspace_id,id,title) VALUES ('scope-1','file','Policy file'),
        ('scope-1','other-file','Another file'), ('scope-2','private-file','Private file')`),
    ]);
    vi.mocked(workspaceRequest).mockImplementation(async (_env, request) => {
      const id = request.headers.get('x-fixture-user') ?? '';
      return { user: { id, email: `${id}@example.test`, emailVerified: true }, database: db, access: createWorkspaceAccess(db),
        headers: new Headers({ 'Cache-Control': 'private, no-store' }) };
    });
  });
  afterAll(async () => { await worker?.dispose(); });

  it('uses the API once, saves the signed result to the chosen file without retrieval, and deduplicates the save', async () => {
    const fetch = vi.fn<Fetcher['fetch']>(async request => {
      const url = new URL(new Request(request).url);
      expect(url.pathname).toBe('/api/statutes');
      expect(Object.fromEntries(url.searchParams)).toEqual({ act: query.act, section: query.section, language: 'en', limit: '1', workspace });
      return answer();
    });
    const lookup = await submitWorkspaceSourceRecords(await routeArgs(db, { fetch, form: new URLSearchParams({ ...query, fileId: 'file' }) }));
    if (lookup.data.kind !== 'lookup' || !lookup.data.evidenceProof) throw new Error('Expected a signed saved-evidence receipt');
    const proof = lookup.data.evidenceProof;
    expect(lookup.data.lookup).toMatchObject({ state: 'found', provision: { sourceUrl } });
    const form = new URLSearchParams({ intent: 'save', fileId: 'file', proof });
    const save = await submitWorkspaceSourceRecords(await routeArgs(db, { fetch, credential: null, form }));
    expect(save.data).toEqual({ kind: 'save', state: 'saved', fileId: 'file' });
    expect((await submitWorkspaceSourceRecords(await routeArgs(db, { fetch, form }))).data).toMatchObject({ state: 'already-saved' });
    expect((await submitWorkspaceSourceRecords(await routeArgs(db, { fetch, form, userId: 'writer' }))).data).toMatchObject({ state: 'invalid' });
    const other = new URLSearchParams({ intent: 'save', fileId: 'other-file', proof });
    expect((await submitWorkspaceSourceRecords(await routeArgs(db, { fetch, form: other }))).data).toMatchObject({ state: 'invalid' });
    const saved = await createPolicyFiles(db).read({ workspaceId: workspace, fileId: 'file', userId: 'viewer' });
    expect(saved.evidence).toHaveLength(1);
    expect(saved.evidence[0]).toMatchObject({ sourceUrl, citation: 'Food and Drugs Act, s. 16.1' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('makes zero calls for GET, wrong workspace or file, viewers, invalid or repeated fields, and oversized input', async () => {
    const fetch = vi.fn(answer);
    const page = await loadWorkspaceSourceRecords(await routeArgs(db, { fetch, search: '?file=file' }));
    expect(page.data).toMatchObject({ selectedFileId: 'file', lookupAvailable: true, canWritePolicy: true });
    expect((await loadWorkspaceSourceRecords(await routeArgs(db, { fetch, search: '?file=private-file' }))).data.selectedFileId).toBeNull();
    const form = new URLSearchParams(query);
    const viewer = await submitWorkspaceSourceRecords(await routeArgs(db, { fetch, form, userId: 'viewer' }));
    expect(viewer).toMatchObject({ data: { kind: 'error', state: 'forbidden' }, init: { status: 403 } });
    const wrong = await submitWorkspaceSourceRecords(await routeArgs(db, { fetch, form, workspaceId: 'scope-2' }));
    expect(wrong.data).toMatchObject({ kind: 'lookup', lookup: { state: 'unavailable' } });
    await expect(submitWorkspaceSourceRecords(await routeArgs(db, { fetch, form: new URLSearchParams({ ...query, fileId: 'private-file' }) })))
      .rejects.toMatchObject({ status: 404 });
    form.append('act', 'A second title');
    expect((await submitWorkspaceSourceRecords(await routeArgs(db, { fetch, form }))).init?.status).toBe(400);
    const tooLarge = new URLSearchParams({ ...query, act: 'a'.repeat(66_000) });
    expect((await submitWorkspaceSourceRecords(await routeArgs(db, { fetch, form: tooLarge }))).init?.status).toBe(413);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('serves the saved library and the exact lookup panel from one /sources request', async () => {
    await db.prepare(`INSERT INTO policy_file_evidence(workspace_id,file_id,corpus_id,source_id,language,act,section,
      citation,source_url,attribution,observed_at) VALUES ('scope-1','file','statutes-canada','merge-source-1','en',
      'Cosmetics Act','1','Cosmetics Act, s. 1','https://laws-lois.justice.gc.ca/eng/acts/C-1/section-1.html',
      'Justice Laws Website','2026-12-01')`).run();
    const page = payload(await sourcesRoute.loader(await routeArgs(db, {
      segment: 'sources', search: '?q=cosmetic&type=provision&file=file',
    })));
    expect(page).toMatchObject({
      query: 'cosmetic', kind: 'provision', page: 1, start: 1, hasNext: false, workspaceId: workspace,
      canWritePolicy: true, lookupAvailable: true, selectedFileId: 'file',
    });
    expect(page.items).toEqual([expect.objectContaining({
      kind: 'provision', fileId: 'file', id: 'merge-source-1', label: 'Cosmetics Act, s. 1',
    })]);
    expect(page.files).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'file' })]));
  });

  it('looks up and saves evidence from the /sources action', async () => {
    const fetch = vi.fn(answer);
    const lookup = payload(await sourcesRoute.action(await routeArgs(db, {
      segment: 'sources', fetch, form: new URLSearchParams({ ...query, fileId: 'other-file' }),
    })));
    expect(lookup).toMatchObject({ kind: 'lookup', fileId: 'other-file', lookup: { state: 'found' } });
    const proof = lookup.evidenceProof;
    if (typeof proof !== 'string') throw new Error('Expected a signed saved-evidence receipt');
    const save = payload(await sourcesRoute.action(await routeArgs(db, {
      segment: 'sources', fetch, credential: null, form: new URLSearchParams({ intent: 'save', fileId: 'other-file', proof }),
    })));
    expect(save).toMatchObject({ kind: 'save', state: 'saved', fileId: 'other-file' });
    const saved = await createPolicyFiles(db).read({ workspaceId: workspace, fileId: 'other-file', userId: 'viewer' });
    expect(saved.evidence).toEqual([expect.objectContaining({ sourceUrl })]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps /records resolving by redirecting to /sources with lang and file', async () => {
    const get = await recordsRoute.loader(await routeArgs(db, { search: '?lang=fr&file=file' }));
    expect(get).toBeInstanceOf(Response);
    expect((get as Response).status).toBe(302);
    expect((get as Response).headers.get('Location')).toBe('/workspaces/scope-1/sources?lang=fr&file=file');
    const post = await recordsRoute.action(await routeArgs(db, { form: new URLSearchParams({ intent: 'lookup' }), search: '?lang=fr' }));
    expect(post).toBeInstanceOf(Response);
    expect((post as Response).status).toBe(307);
    expect((post as Response).headers.get('Location')).toBe('/workspaces/scope-1/sources?lang=fr');
  });
});

function payload(result: unknown) {
  return (result as { data: Record<string, unknown> }).data;
}

describe('Sources page composition', () => {
  it('keeps action cache headers on /sources lookup and save responses', () => {
    const loaderHeaders = new Headers({ 'Cache-Control': 'private, no-store' });
    const actionHeaders = new Headers({ 'Cache-Control': 'private, no-store, max-age=0' });
    expect(sourcesRoute.headers({ loaderHeaders, actionHeaders })).toBe(actionHeaders);
    const bareActionHeaders = new Headers();
    expect(sourcesRoute.headers({ loaderHeaders, actionHeaders: bareActionHeaders })).toBe(loaderHeaders);
  });

  it('renders SavedNotice once and links no-match states back to the saved library', async () => {
    const recordsSource = await readFile(new URL('../services/home/app/routes/workspace-source-records.tsx', import.meta.url), 'utf8');
    const sourcesSource = await readFile(new URL('../services/home/app/routes/workspace-sources.tsx', import.meta.url), 'utf8');
    expect(recordsSource.match(/<SavedNotice/g) ?? []).toHaveLength(1);
    expect(recordsSource).toContain('href="#workspace-library"');
    expect(sourcesSource).toContain('id="workspace-library"');
    expect(sourcesSource.indexOf('<WorkspaceSourceRecordsLookup')).toBeLessThan(sourcesSource.indexOf('id="workspace-library"'));
  });

  it('keeps search and saved source rows primary, with lookup in a compact disclosure and one concise row meta line', async () => {
    const recordsSource = await readFile(new URL('../services/home/app/routes/workspace-source-records.tsx', import.meta.url), 'utf8');
    const sourcesSource = await readFile(new URL('../services/home/app/routes/workspace-sources.tsx', import.meta.url), 'utf8');
    const css = await readFile(new URL('../services/home/app/workspace-source-records.css', import.meta.url), 'utf8');
    expect(sourcesSource).toContain('<details className="workspace-source-lookup-disclosure">');
    expect(sourcesSource).toContain('<summary id="workspace-lookup-title">{t.lookup}</summary>');
    expect(sourcesSource).toContain('<h2 id="workspace-library-title">{t.library}</h2>');
    expect(sourcesSource).toContain('<h3 className="workspace-editorial-title" lang={source.language}>{source.label}</h3>');
    expect(sourcesSource).toContain('<p className="workspace-source-attribution">');
    expect(sourcesSource).not.toContain('<dl className="workspace-source-attribution">');
    expect(sourcesSource).toContain('sourceType');
    expect(sourcesSource).toContain('sourceLanguage');
    expect(sourcesSource).toContain('source.sourceUrl');
    expect(sourcesSource).toContain('policy-evidence-title');
    expect(recordsSource).not.toContain('copyFallbackHint');
    expect(recordsSource).toContain('<figure className="workspace-record-quote">');
    expect(css).toContain('.workspace-source-lookup-disclosure > summary');
    expect(css).toContain('.workspace-record-form');
    expect(css).toContain('.workspace-source-actions > a:not([data-slot=\'button\'])');
    expect(css).toContain('min-block-size: 2.75rem');
  });
});
