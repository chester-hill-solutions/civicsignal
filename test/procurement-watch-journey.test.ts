import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildProcurementChains, buildWatchView, toChainPage,
  type ChainInput, type OrganizationIdentity, type OrganizationResolver,
} from '../src/procurement/chain';
import { projectPublicChainPage } from '../src/procurement/public';
import { toProcurementRecordView, type ProcurementRecordView } from '../src/procurement/record-view';
import {
  procurementBriefAddHref, procurementCatalogueHref, procurementWorkspaceViewHref,
} from '../src/procurement/gate';
import { readWatchedChainStatus, watchChain } from '../src/procurement/workspace';
import {
  writeChain, writeProcurementMaterialization,
  type ProcurementDatabase, type ProcurementMaterializationPointer, type ProcurementSqlValue, type ProcurementStatement,
} from '../src/procurement/store';
import { normalizeForSearch } from '../src/text';

const sessionState = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  workspaces: {} as Record<string, { id: string; name: string; role: 'owner' }[]>,
  failRead: false,
}));

vi.mock('../src/web/auth.server', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/web/auth.server')>();
  return {
    ...actual,
    createAppAuth: () => ({
      async readSession() {
        if (sessionState.failRead) throw new Error('Session service unavailable');
        return { user: sessionState.user, headers: new Headers() };
      },
    }),
  };
});

vi.mock('../src/web/workspace-access.server', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/web/workspace-access.server')>();
  return {
    ...actual,
    createWorkspaceAccess: () => ({
      async listWorkspaces(userId: string) { return sessionState.workspaces[userId] ?? []; },
    }),
  };
});

import {
  hasProcurementSessionCookie, loadProcurementRecord, procurementRecordCacheHeaders, procurementRecordResponse,
} from '../services/home/app/routes/procurement-record.server';

type WatchUiModule = {
  ProcurementWatchPage: (props: {
    view: ReturnType<typeof buildWatchView>; lang: 'en' | 'fr'; workspaceId: string;
    returnTo: string | null; scope: 'pursuit' | 'alerts' | 'organization';
  }) => ReactElement;
};
const watchUi = await vi.importActual('../services/home/app/workspace-procurement.tsx') as WatchUiModule;
const recordUi = await vi.importActual('../services/home/app/procurement-chain.tsx') as {
  ProcurementRecordPage: (props: { view: ProcurementRecordView }) => ReactElement;
};

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };

class SqliteStatement implements ProcurementStatement {
  constructor(private readonly statement: StatementSync, private readonly values: ProcurementSqlValue[] = []) {}
  bind(...values: ProcurementSqlValue[]) { return new SqliteStatement(this.statement, values); }
  async first<T = Record<string, unknown>>() { return (this.statement.get(...this.values) ?? null) as T | null; }
  async all<T = Record<string, unknown>>() { return { results: this.statement.all(...this.values) as T[] }; }
  async run() { const result = this.statement.run(...this.values); return { meta: { changes: Number(result.changes) } }; }
}
class SqliteAdapter implements ProcurementDatabase {
  constructor(private readonly db: SqliteDatabase) {}
  prepare(sql: string) { return new SqliteStatement(this.db.prepare(sql)); }
}

const FIXTURE = new URL('./fixtures/procurement/dnd-chain-input.json', import.meta.url);
const MIGRATIONS = [
  new URL('../migrations/0011_procurement.sql', import.meta.url),
  new URL('../migrations/0012_procurement_workspace.sql', import.meta.url),
  new URL('../migrations/0013_procurement_events.sql', import.meta.url),
  new URL('../migrations/0016_procurement_generations.sql', import.meta.url),
];
const GENERATION = 'watch-journey-generation';
const NOW = '2026-12-05T00:00:00Z';

type Crosswalk = { id: string; nameEn: string; nameFr: string | null; names: string[] }[];
type Fixture = ChainInput & { label: string; organizations: Crosswalk };

function key(value: string | null | undefined) {
  return value ? normalizeForSearch(value).replace(/[^a-z0-9]+/g, ' ').trim() : '';
}
function resolverFrom(crosswalk: Crosswalk): OrganizationResolver {
  const index = new Map<string, OrganizationIdentity>();
  for (const org of crosswalk) {
    const identity = { id: org.id, nameEn: org.nameEn, nameFr: org.nameFr };
    for (const name of [org.nameEn, org.nameFr, ...org.names]) if (name) index.set(key(name), identity);
  }
  return name => index.get(key(name.en)) ?? index.get(key(name.fr)) ?? null;
}

const fixture = JSON.parse(await readFile(FIXTURE, 'utf8')) as Fixture;
const chains = buildProcurementChains(fixture, { asOf: '2026-12-04T23:59:59Z', resolver: resolverFrom(fixture.organizations) });
const watchedChain = chains.find(item => item.chainId === 'pchain:w0107-275641');
if (!watchedChain) throw new Error('Missing watch-journey fixture chain');
const watchedChainId = watchedChain.chainId;

const context = (db: ProcurementDatabase) => ({
  get: () => ({ PROCUREMENT_DB: db, APP_AUTH_DB: {} } as never),
});
const cookieRequest = (url: string, cookie = 'civicsignal.session_token=fixture') =>
  new Request(url, { headers: { cookie } });

describe('procurement watch journey — record confirmation and cache boundary', () => {
  let sqlite: SqliteDatabase;
  let db: ProcurementDatabase;

  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    for (const migration of MIGRATIONS) sqlite.exec(await readFile(migration, 'utf8'));
    db = new SqliteAdapter(sqlite);
    await writeChain(db, watchedChain, GENERATION);
    const pointer: ProcurementMaterializationPointer = {
      generation: 1, generationId: GENERATION, asOf: '2026-12-04T23:59:59Z',
      archiveSha256: 'a'.repeat(64), archiveObservedAt: '2026-12-04T23:59:59Z',
      chainCount: 1, tenderCount: watchedChain.editions.length, awardCount: watchedChain.awards.length,
      proactiveCount: watchedChain.contractHistory.proactive.length, completedAt: '2026-12-05T00:00:00Z',
    };
    await writeProcurementMaterialization(db, pointer, null);
    sessionState.user = null;
    sessionState.workspaces = {};
    sessionState.failRead = false;
  });
  afterEach(() => sqlite.close());

  const load = (options: { lang?: 'en' | 'fr'; request?: Request } = {}) => loadProcurementRecord({
    context: context(db),
    params: { lang: options.lang ?? 'en', chainId: encodeURIComponent(watchedChainId) },
    request: options.request,
  });
  const recordUrl = (lang: 'en' | 'fr' = 'en') => 'https://civicsignal.test/' + lang + '/record/' + encodeURIComponent(watchedChainId);

  it('keeps an anonymous record public, cacheable and free of watch confirmation', async () => {
    sessionState.user = { id: 'user-1', email: 'user-1@test' };
    // Even with a session user configured, no cookie means no session read.
    const data = await load({ request: new Request(recordUrl()) });
    expect(data.viewer).toBeUndefined();
    expect(data.privateCache).toBeUndefined();
    const headers = procurementRecordCacheHeaders(data);
    expect(headers.get('Cache-Control')).toBe('public, max-age=60');
    expect(headers.get('Vary')).toBe('Cookie');
    const view = toProcurementRecordView(data);
    expect(view.watched).toBeNull();
    const html = renderToStaticMarkup(createElement(recordUi.ProcurementRecordPage, { view }));
    expect(html).not.toContain('data-procurement-watched');
    expect(html).not.toContain(view.copy.watchedTitle);
  });

  it('confirms a signed-in watched chain privately and never caches it publicly', async () => {
    await watchChain(db, { workspaceId: 'ws-1', userId: 'user-1' }, watchedChainId, NOW);
    sessionState.user = { id: 'user-1', email: 'user-1@test' };
    sessionState.workspaces = { 'user-1': [{ id: 'ws-1', name: 'Policy', role: 'owner' }] };

    const from = '/workspaces/ws-1/procurement?lang=fr';
    const request = cookieRequest(recordUrl('fr') + '?from=' + encodeURIComponent(from));
    expect(hasProcurementSessionCookie(request)).toBe(true);
    const data = await load({ lang: 'fr', request });
    expect(data.privateCache).toBe(true);
    expect(data.viewer).toEqual({ watched: true, workspaceId: 'ws-1', workspaceName: 'Policy' });
    expect(data.from).toBe(from);
    const headers = procurementRecordCacheHeaders(data);
    expect(headers.get('Cache-Control')).toBe('private, no-store');
    expect(headers.get('Vary')).toBe('Cookie');

    const view = toProcurementRecordView(data);
    expect(view.watched?.workspaceId).toBe('ws-1');
    expect(view.watched?.watchHref).toContain('/workspaces/ws-1/procurement');
    const brief = new URL(view.watched!.briefHref, 'https://civicsignal.test');
    expect(brief.searchParams.get('add')).toBe(watchedChainId);
    expect(brief.searchParams.get('lang')).toBe('fr');
    expect(brief.searchParams.get('returnTo')).toBe(view.action.canonicalPath + '#watch');
    const html = renderToStaticMarkup(createElement(recordUi.ProcurementRecordPage, { view }));
    expect(html).toContain('data-procurement-watched="true"');
    expect(html).toContain(view.copy.watchedTitle);
    expect(html).toContain('Policy');
    expect(html).toContain('add=' + encodeURIComponent(watchedChainId));

    // JSON stays the anonymous public projection, even when the loader had a viewer.
    const json = procurementRecordResponse(data, 'json') as Response;
    expect(json.headers.get('Cache-Control')).toBe('public, max-age=60');
    const body = await json.json() as Record<string, unknown>;
    expect(body).not.toHaveProperty('viewer');
    expect(body).not.toHaveProperty('privateCache');
    expect(JSON.stringify(body)).not.toContain('ws-1');
  });

  it('stays private without confirmation for a signed-in reader who does not watch the chain', async () => {
    sessionState.user = { id: 'user-1', email: 'user-1@test' };
    sessionState.workspaces = { 'user-1': [{ id: 'ws-1', name: 'Policy', role: 'owner' }] };
    const data = await load({ request: cookieRequest(recordUrl()) });
    expect(data.privateCache).toBe(true);
    expect(data.viewer).toEqual({ watched: false, workspaceId: null, workspaceName: null });
    expect(procurementRecordCacheHeaders(data).get('Cache-Control')).toBe('private, no-store');
    const view = toProcurementRecordView(data);
    expect(view.watched).toBeNull();
    const html = renderToStaticMarkup(createElement(recordUi.ProcurementRecordPage, { view }));
    expect(html).not.toContain('data-procurement-watched');
    expect(html).not.toContain('>Add to brief<');
  });

  it('never exposes another user or unreadable workspace watch to the reader', async () => {
    await watchChain(db, { workspaceId: 'ws-1', userId: 'other-user' }, watchedChainId, NOW);
    await watchChain(db, { workspaceId: 'ws-other', userId: 'user-1' }, watchedChainId, NOW);
    sessionState.user = { id: 'user-1', email: 'user-1@test' };
    sessionState.workspaces = { 'user-1': [{ id: 'ws-1', name: 'Policy', role: 'owner' }] };
    const data = await load({ request: cookieRequest(recordUrl()) });
    expect(data.viewer).toEqual({ watched: false, workspaceId: null, workspaceName: null });
    expect(data.privateCache).toBe(true);
    expect(toProcurementRecordView(data).watched).toBeNull();
    expect(JSON.stringify(data)).not.toContain('ws-other');
    expect(JSON.stringify(data)).not.toContain('other-user');

    // Status scoped to allowed workspaces never reports an inaccessible workspace.
    expect(await readWatchedChainStatus(db, 'user-1', [{ id: 'ws-1', name: 'Policy' }], watchedChainId))
      .toEqual({ watched: false, workspaceId: null, workspaceName: null });
    expect(await readWatchedChainStatus(db, 'user-1', [{ id: 'ws-other', name: 'Other' }], watchedChainId))
      .toEqual({ watched: true, workspaceId: 'ws-other', workspaceName: 'Other' });
  });

  it('fails gracefully to anonymous content with private caching when the session read is unavailable', async () => {
    sessionState.failRead = true;
    const data = await load({ request: cookieRequest(recordUrl()) });
    expect(data.privateCache).toBe(true);
    expect(data.viewer).toBeUndefined();
    expect(procurementRecordCacheHeaders(data).get('Cache-Control')).toBe('private, no-store');
    const view = toProcurementRecordView(data);
    expect(view.watched).toBeNull();
    const html = renderToStaticMarkup(createElement(recordUi.ProcurementRecordPage, { view }));
    expect(html).not.toContain('data-procurement-watched');
  });

  it('treats an expired or missing session as anonymous content with private caching', async () => {
    sessionState.user = null;
    const data = await load({ request: cookieRequest(recordUrl()) });
    expect(data.privateCache).toBe(true);
    expect(data.viewer).toBeUndefined();
    expect(procurementRecordCacheHeaders(data).get('Cache-Control')).toBe('private, no-store');
    expect(toProcurementRecordView(data).watched).toBeNull();
  });

  it('keeps the public chain projection free of per-user watch state', () => {
    const page = toChainPage(watchedChain);
    const projection = projectPublicChainPage(page);
    expect(projection).not.toHaveProperty('viewer');
    expect(projection).not.toHaveProperty('privateCache');
    expect(projection).not.toHaveProperty('watched');
  });
});

describe('procurement watch journey — workspace links and Add to brief', () => {
  const workspaceId = 'ws 1';
  const returnTo = '/fr/record/pchain%3Aw0107-275641#watch';

  it('makes the empty-state note actionable with a Find a chain link carrying language and return context', () => {
    const view = buildWatchView([], { scope: 'pursuit', now: NOW, limit: 50, watchedCount: 0 });
    const html = renderToStaticMarkup(createElement(watchUi.ProcurementWatchPage, {
      view, lang: 'fr', workspaceId, returnTo, scope: 'pursuit',
    }));
    expect(html).toContain('data-watch-empty-state="nothing-watched"');
    expect(html).toContain('Vous ne suivez rien pour le moment.');
    expect(html).toContain('Suivez une chaîne depuis sa fiche pour la voir ici.');
    expect(html).toContain('Trouver une chaîne');
    const expectedFrom = procurementWorkspaceViewHref(workspaceId, 'watch', { lang: 'fr', returnTo });
    const expected = procurementCatalogueHref({ lang: 'fr', from: expectedFrom });
    expect(html).toContain('href="' + expected.replaceAll('&', '&amp;') + '"');
    const url = new URL(expected, 'https://civicsignal.test');
    expect(url.pathname).toBe('/procurement');
    expect(url.searchParams.get('lang')).toBe('fr');
    expect(url.searchParams.get('from')).toBe(expectedFrom);
    expect(url.searchParams.has('intent')).toBe(false);
    expect(url.searchParams.has('returnTo')).toBe(false);
    expect(html).not.toContain('intent=');
  });

  it('shows Find a chain and an Add-to-brief link on watch rows with encoded chain, language and return target', () => {
    const view = buildWatchView([watchedChain], {
      scope: 'pursuit', since: '2026-01-01', now: NOW, limit: 50, watchedCount: 1,
    });
    const html = renderToStaticMarkup(createElement(watchUi.ProcurementWatchPage, {
      view, lang: 'fr', workspaceId, returnTo, scope: 'pursuit',
    }));
    expect(html).toContain('class="proc-btn proc-watch-find"');
    expect(html).toContain('Trouver une chaîne');
    const expectedFind = procurementCatalogueHref({
      lang: 'fr', from: procurementWorkspaceViewHref(workspaceId, 'watch', { lang: 'fr', returnTo }),
    });
    expect(html).toContain('href="' + expectedFind.replaceAll('&', '&amp;') + '"');

    const briefHref = procurementBriefAddHref(workspaceId, watchedChainId, { lang: 'fr', returnTo });
    expect(html).toContain('href="' + briefHref.replaceAll('&', '&amp;') + '"');
    const brief = new URL(briefHref, 'https://civicsignal.test');
    expect(brief.pathname).toBe('/workspaces/ws%201/procurement/briefs/new');
    expect(brief.searchParams.get('add')).toBe(watchedChainId);
    expect(brief.searchParams.get('lang')).toBe('fr');
    expect(brief.searchParams.get('returnTo')).toBe(returnTo);
    expect(html).toContain('Ajouter à la note');
    expect(html).toContain('aria-label="Ajouter «');
    expect(html).toContain('à une note"');
    // Existing row actions remain intact.
    expect(html).toContain('name="intent" value="unwatch"');
    expect(html).toContain('Cesser de suivre');
  });

  it('keeps English copy and labels for Find a chain and Add to brief', () => {
    const view = buildWatchView([watchedChain], {
      scope: 'pursuit', since: '2026-01-01', now: NOW, limit: 50, watchedCount: 1,
    });
    const html = renderToStaticMarkup(createElement(watchUi.ProcurementWatchPage, {
      view, lang: 'en', workspaceId: 'ws1', returnTo: '/en/record/pchain%3Aw0107-275641#watch', scope: 'pursuit',
    }));
    expect(html).toContain('Find a chain');
    expect(html).toContain('Add to brief');
    expect(html).toContain('aria-label="Add “');
    expect(html).toContain('to a brief"');
    expect(html).toContain('Stop watching');
  });
});
