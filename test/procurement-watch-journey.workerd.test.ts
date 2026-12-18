import { readFile } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { RouterContextProvider } from 'react-router';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildProcurementChains, buildWatchView,
  type ChainInput, type OrganizationIdentity, type OrganizationResolver,
} from '../src/procurement/chain';
import { toProcurementRecordView, type ProcurementRecordView } from '../src/procurement/record-view';
import { procurementBriefAddHref, procurementCatalogueHref, procurementWorkspaceViewHref } from '../src/procurement/gate';
import {
  writeChain, writeProcurementMaterialization,
  type ProcurementDatabase, type ProcurementMaterializationPointer,
} from '../src/procurement/store';
import { createWorkspaceAccess } from '../src/web/workspace-access.server';
import { normalizeForSearch } from '../src/text';
import { applyHomeAuthMigrations, splitSqlStatements } from './helpers/home-migrations';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { workspaceGateContext, type WorkspaceGate } from '../services/home/app/middleware.server';

const authFixture = vi.hoisted(() => ({
  sessions: {} as Record<string, { id: string; email: string } | undefined>,
}));

function fixtureSession(request: Request) {
  const cookie = request.headers.get('cookie') ?? '';
  const match = /(?:^|;\s*)(?:__Secure-)?civicsignal\.session_token=([^;]+)/u.exec(cookie);
  if (!match?.[1]) return null;
  return authFixture.sessions[decodeURIComponent(match[1])] ?? null;
}

vi.mock('../src/web/auth.server', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/web/auth.server')>();
  return {
    ...actual,
    createAppAuth: () => ({
      async readSession(request: Request) {
        const cookie = request.headers.get('cookie') ?? '';
        if (/(?:^|;\s*)(?:__Secure-)?civicsignal\.session_token=boom-token/u.test(cookie)) {
          throw new Error('Session store unavailable');
        }
        const user = fixtureSession(request);
        return { user: user ? { ...user, emailVerified: true } : undefined, headers: new Headers() };
      },
      async requireWorkspaceUser(request: Request) {
        const user = fixtureSession(request);
        if (!user) {
          const url = new URL(request.url);
          throw new Response(null, {
            status: 302,
            headers: {
              Location: '/sign-in?continue=' + encodeURIComponent(url.pathname + url.search),
              'Cache-Control': 'private, no-store',
            },
          });
        }
        return {
          user: { ...user, emailVerified: true },
          headers: new Headers({ 'Cache-Control': 'private, no-store' }),
          expiresAt: null,
        };
      },
    }),
  };
});

import { loadProcurementEntry } from '../services/home/app/routes/procurement-entry.server';
import { loadProcurementRecord } from '../services/home/app/routes/procurement-record.server';

const recordRoute = await vi.importActual('../services/home/app/routes/procurement-record.tsx') as {
  loader: (args: {
    context: RouterContextProvider; request: Request; params: { lang: string; chainId: string }; url: URL;
  }) => Promise<unknown>;
};
const watchRoute = await vi.importActual('../services/home/app/routes/workspace-procurement.tsx') as {
  loader: (args: { context: RouterContextProvider; request: Request; params: { workspaceId: string } }) => Promise<unknown>;
  action: (args: { context: RouterContextProvider; request: Request; params: { workspaceId: string } }) => Promise<unknown>;
};
const recordUi = await vi.importActual('../services/home/app/procurement-chain.tsx') as {
  ProcurementRecordPage: (props: { view: ProcurementRecordView }) => ReactElement;
};
const watchUi = await vi.importActual('../services/home/app/workspace-procurement.tsx') as {
  ProcurementWatchPage: (props: {
    view: ReturnType<typeof buildWatchView>; lang: 'en' | 'fr'; workspaceId: string;
    returnTo: string | null; scope: 'pursuit' | 'alerts' | 'organization';
  }) => ReactElement;
};

const origin = 'https://civicsignal.test';
const workspaceId = 'watch-workspace';
const otherWorkspaceId = 'watch-other-workspace';
const chainId = 'pchain:w0107-275641';
const otherChainId = 'pchain:w8486-270966-a';
const GENERATION = 'watch-journey-workerd-generation';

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

const fixture = JSON.parse(await readFile(new URL('./fixtures/procurement/dnd-chain-input.json', import.meta.url), 'utf8')) as Fixture;
const builtChains = buildProcurementChains(fixture, {
  asOf: '2026-12-04T23:59:59Z', resolver: resolverFrom(fixture.organizations),
});
const seededChains = [chainId, otherChainId].map(id => {
  const chain = builtChains.find(item => item.chainId === id);
  if (!chain) throw new Error('Missing fixture chain ' + id);
  return chain;
});

function payload<T>(result: unknown): T {
  if (!result || typeof result !== 'object' || !('data' in result)) throw new Error('Expected a React Router data response');
  return (result as { data: T }).data;
}
function responseInit(result: unknown): ResponseInit | null {
  if (!result || typeof result !== 'object' || !('init' in result)) return null;
  return (result as { init?: ResponseInit | null }).init ?? null;
}
function locationOf(result: unknown): string {
  if (!(result instanceof Response)) throw new Error('Expected a redirect Response');
  const location = result.headers.get('Location');
  if (!location) throw new Error('Expected a Location header');
  return location;
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1').sequential('procurement watch journey with disposable Workerd D1', () => {
  let worker: Miniflare;
  let database: D1Database;

  function contextFor(): RouterContextProvider {
    const context = new RouterContextProvider();
    context.set(appEnv, { APP_AUTH_DB: database, PROCUREMENT_DB: database } as AppEnv);
    return context;
  }
  function watchContext(options: { workspaceId?: string; userId?: string } = {}): RouterContextProvider {
    const context = contextFor();
    const targetWorkspaceId = options.workspaceId ?? workspaceId;
    const userId = options.userId ?? 'owner';
    const gate = {
      workspaceId: targetWorkspaceId, workspaceName: targetWorkspaceId === workspaceId ? 'Watch Workspace' : 'Other Workspace',
      userId, role: 'owner', canWritePolicy: true, canManageMembers: true, plan: 'enterprise',
      headers: new Headers({ 'Cache-Control': 'private, no-store' }),
      database, access: createWorkspaceAccess(database), features: {},
    } as unknown as WorkspaceGate;
    context.set(workspaceGateContext, gate);
    return context;
  }
  function recordRequest(lang: 'en' | 'fr', cookie?: string, query = ''): Request {
    return new Request(origin + '/' + lang + '/record/' + encodeURIComponent(chainId) + query, {
      headers: cookie ? { cookie } : undefined,
    });
  }
  function entryUrl(returnTo = '/' + 'en' + '/record/' + encodeURIComponent(chainId) + '#watch') {
    const url = new URL(origin + '/procurement?intent=watch&returnTo=' + encodeURIComponent(returnTo));
    return { url, request: new Request(url, { headers: { cookie: 'civicsignal.session_token=owner-token' } }) };
  }
  async function watchRows() {
    const { results } = await database.prepare(
      'SELECT workspace_id AS workspaceId, user_id AS userId, chain_id AS chainId FROM procurement_watches ORDER BY workspace_id, user_id',
    ).all<{ workspaceId: string; userId: string; chainId: string }>();
    return results;
  }
  async function seedWatch(targetWorkspace: string, userId: string, targetChain = chainId) {
    await database.prepare('INSERT OR REPLACE INTO procurement_watches (workspace_id, user_id, chain_id, created_at) VALUES (?, ?, ?, ?)')
      .bind(targetWorkspace, userId, targetChain, '2026-12-05T00:00:00Z').run();
  }

  beforeAll(async () => {
    const name = 'procurement-watch-journey-workerd-test';
    worker = new Miniflare({
      telemetry: { enabled: false },
      workers: [{ config: {
        name, compatibilityDate: '2026-10-22',
        env: { DB: { type: 'd1', id: name + '-db', dev: { remote: false } } },
        manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
          type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
        } } },
      } }],
    });
    database = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(database);
    for (const file of ['0011_procurement.sql', '0012_procurement_workspace.sql', '0013_procurement_events.sql', '0016_procurement_generations.sql', '0021_procurement_events_check.sql']) {
      const sql = await readFile('migrations/' + file, 'utf8');
      const statements = splitSqlStatements(sql);
      if (statements.length) await database.batch(statements.map(statement => database.prepare(statement)));
    }
    await database.batch([
      database.prepare('INSERT INTO workspace(id,name,slug) VALUES (?1,?2,?1),(?3,?4,?3)')
        .bind(workspaceId, 'Watch Workspace', otherWorkspaceId, 'Other Workspace'),
      database.prepare(`INSERT INTO user(id,name,email,email_verified) VALUES
        ('owner','Owner','owner@watch.test',1),
        ('other-owner','Other owner','other-owner@watch.test',1),
        ('noworkspace','No workspace','noworkspace@watch.test',1)`),
      database.prepare(`INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES
        ('wm-watch-owner',?1,'owner','owner'),
        ('wm-other-owner',?2,'other-owner','owner')`).bind(workspaceId, otherWorkspaceId),
    ]);
    authFixture.sessions = {
      'owner-token': { id: 'owner', email: 'owner@watch.test' },
      'other-token': { id: 'other-owner', email: 'other-owner@watch.test' },
      'nows-token': { id: 'noworkspace', email: 'noworkspace@watch.test' },
      'invalid-token': undefined,
    };
    const db = database as unknown as ProcurementDatabase;
    for (const chain of seededChains) await writeChain(db, chain, GENERATION);
    const pointer: ProcurementMaterializationPointer = {
      generation: 1, generationId: GENERATION, asOf: '2026-12-04T23:59:59Z',
      archiveSha256: 'a'.repeat(64), archiveObservedAt: '2026-12-04T23:59:59Z',
      chainCount: seededChains.length,
      tenderCount: seededChains.reduce((count, chain) => count + chain.editions.length, 0),
      awardCount: seededChains.reduce((count, chain) => count + chain.awards.length, 0),
      proactiveCount: seededChains.reduce((count, chain) => count + chain.contractHistory.proactive.length, 0),
      completedAt: '2026-12-05T00:00:00Z',
    };
    await writeProcurementMaterialization(db, pointer, null);
  }, 120_000);

  beforeEach(async () => {
    await database.prepare('DELETE FROM procurement_watches').run();
  });

  afterAll(async () => { await worker?.dispose(); });

  it('watches from the record, keeps the exact #watch redirect, and confirms on the returned record', async () => {
    const { request, url } = entryUrl();
    const watchResult = await loadProcurementEntry({
      context: contextFor(), request, url,
    }, { listOrganizations: async () => [] }).catch((error: unknown) => error);
    expect(watchResult).toBeInstanceOf(Response);
    expect((watchResult as Response).status).toBe(302);
    expect((watchResult as Response).headers.get('Location')).toBe('/en/record/' + encodeURIComponent(chainId) + '#watch');
    expect(await watchRows()).toEqual([{ workspaceId, userId: 'owner', chainId }]);
    // The real D1 audit-event insert must succeed under migration 0021.
    const watchEvents = await database.prepare(`SELECT user_id AS userId, action, entity_id AS entityId,
      occurred_at AS occurredAt FROM procurement_events WHERE workspace_id=? AND action='watch'`)
      .bind(workspaceId).all<{ userId: string; action: string; entityId: string; occurredAt: string }>();
    expect(watchEvents.results).toHaveLength(1);
    expect(watchEvents.results[0]).toMatchObject({ userId: 'owner', action: 'watch', entityId: chainId });
    expect(watchEvents.results[0]?.occurredAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u);

    // The returned public record is private for the signed-in reader and confirms the watch.
    const htmlResult = await recordRoute.loader({
      context: contextFor(), request: recordRequest('en', 'civicsignal.session_token=owner-token'),
      params: { lang: 'en', chainId: encodeURIComponent(chainId) }, url: new URL(origin),
    });
    const htmlData = payload<Record<string, unknown>>(htmlResult);
    const htmlHeaders = new Headers(responseInit(htmlResult)?.headers);
    expect(htmlHeaders.get('Cache-Control')).toBe('private, no-store');
    expect(htmlHeaders.get('Vary')).toBe('Cookie');
    expect(htmlData.privateCache).toBe(true);
    expect(htmlData.viewer).toEqual({ watched: true, workspaceId, workspaceName: 'Watch Workspace' });
    const view = toProcurementRecordView(htmlData as never);
    expect(view.watched?.workspaceId).toBe(workspaceId);
    const brief = new URL(view.watched!.briefHref, origin);
    expect(brief.pathname).toBe('/workspaces/' + workspaceId + '/procurement/briefs/new');
    expect(brief.searchParams.get('add')).toBe(chainId);
    const html = renderToStaticMarkup(createElement(recordUi.ProcurementRecordPage, { view }));
    expect(html).toContain('data-procurement-watched="true"');
    expect(html).toContain(view.copy.watchedTitle);
    expect(html).toContain('add=' + encodeURIComponent(chainId));

    // JSON stays the public anonymous projection and cache policy.
    const jsonResponse = await recordRoute.loader({
      context: contextFor(), request: recordRequest('en', 'civicsignal.session_token=owner-token', '?format=json'),
      params: { lang: 'en', chainId: encodeURIComponent(chainId) }, url: new URL(origin),
    });
    expect(jsonResponse).toBeInstanceOf(Response);
    expect((jsonResponse as Response).status).toBe(200);
    expect((jsonResponse as Response).headers.get('Cache-Control')).toBe('public, max-age=60');
    const json = await (jsonResponse as Response).json() as Record<string, unknown>;
    expect(json).not.toHaveProperty('viewer');
    expect(json).not.toHaveProperty('privateCache');
    expect(JSON.stringify(json)).not.toContain(workspaceId);
  });

  it('keeps an anonymous record publicly cacheable without watch confirmation', async () => {
    const htmlResult = await recordRoute.loader({
      context: contextFor(), request: recordRequest('fr'),
      params: { lang: 'fr', chainId: encodeURIComponent(chainId) }, url: new URL(origin),
    });
    const data = payload<Record<string, unknown>>(htmlResult);
    const headers = new Headers(responseInit(htmlResult)?.headers);
    expect(headers.get('Cache-Control')).toBe('public, max-age=60');
    expect(headers.get('Vary')).toBe('Cookie');
    expect(data.viewer).toBeUndefined();
    expect(data.privateCache).toBeUndefined();
    const view = toProcurementRecordView(data as never);
    expect(view.watched).toBeNull();
    const html = renderToStaticMarkup(createElement(recordUi.ProcurementRecordPage, { view }));
    expect(html).not.toContain('data-procurement-watched');
    expect(html).not.toContain(view.copy.watchedTitle);
  });

  it('sends a signed-out watch click to sign-in and writes no watch', async () => {
    const url = new URL(origin + '/procurement?intent=watch&returnTo='
      + encodeURIComponent('/en/record/' + encodeURIComponent(chainId) + '#watch'));
    const result = await loadProcurementEntry({
      context: contextFor(), request: new Request(url), url,
    }, { listOrganizations: async () => [] }).catch((error: unknown) => error);
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(302);
    expect((result as Response).headers.get('Location')).toContain('/sign-in?continue=');
    expect(await watchRows()).toEqual([]);
  });

  it('returns 404 for a reader with no workspace and stays private on the public record', async () => {
    const url = new URL(origin + '/procurement?intent=watch&returnTo='
      + encodeURIComponent('/en/record/' + encodeURIComponent(chainId) + '#watch'));
    const result = await loadProcurementEntry({
      context: contextFor(),
      request: new Request(url, { headers: { cookie: 'civicsignal.session_token=nows-token' } }), url,
    }, { listOrganizations: async () => [] }).catch((error: unknown) => error);
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(404);
    expect(await watchRows()).toEqual([]);

    const recordResult = await recordRoute.loader({
      context: contextFor(), request: recordRequest('en', 'civicsignal.session_token=nows-token'),
      params: { lang: 'en', chainId: encodeURIComponent(chainId) }, url: new URL(origin),
    });
    const data = payload<Record<string, unknown>>(recordResult);
    const headers = new Headers(responseInit(recordResult)?.headers);
    expect(headers.get('Cache-Control')).toBe('private, no-store');
    expect(data.viewer).toEqual({ watched: false, workspaceId: null, workspaceName: null });
    expect(toProcurementRecordView(data as never).watched).toBeNull();
  });

  it('fails gracefully to anonymous content with private cache when the session read is unavailable', async () => {
    const result = await recordRoute.loader({
      context: contextFor(), request: recordRequest('en', 'civicsignal.session_token=boom-token'),
      params: { lang: 'en', chainId: encodeURIComponent(chainId) }, url: new URL(origin),
    });
    const data = payload<Record<string, unknown>>(result);
    const headers = new Headers(responseInit(result)?.headers);
    expect(headers.get('Cache-Control')).toBe('private, no-store');
    expect(data.privateCache).toBe(true);
    expect(data.viewer).toBeUndefined();
    const view = toProcurementRecordView(data as never);
    expect(view.watched).toBeNull();
    expect(renderToStaticMarkup(createElement(recordUi.ProcurementRecordPage, { view }))).not.toContain('data-procurement-watched');
  });

  it('shows Add to brief on watch rows and scopes watch and unwatch to the reader and workspace', async () => {
    await seedWatch(workspaceId, 'owner', chainId);
    await seedWatch(otherWorkspaceId, 'other-owner', chainId);
    await seedWatch(otherWorkspaceId, 'owner', chainId);
    const returnTo = '/fr/record/' + encodeURIComponent(chainId) + '#watch';

    const loadedWatch = await watchRoute.loader({
      context: watchContext(),
      request: new Request(origin + '/workspaces/' + workspaceId + '/procurement?lang=fr&returnTo=' + encodeURIComponent(returnTo),
        { headers: { cookie: 'civicsignal.session_token=owner-token' } }),
      params: { workspaceId },
    });
    const watchData = payload<{
      view: ReturnType<typeof buildWatchView>; lang: 'en' | 'fr'; workspaceId: string; returnTo: string | null; scope: string;
    }>(loadedWatch);
    expect(watchData.view.items.some(item => item.chainId === chainId)).toBe(true);
    const watchHtml = renderToStaticMarkup(createElement(watchUi.ProcurementWatchPage, {
      view: watchData.view, lang: watchData.lang, workspaceId: watchData.workspaceId, returnTo: watchData.returnTo, scope: 'pursuit',
    }));
    const findHref = procurementCatalogueHref({
      lang: 'fr', from: procurementWorkspaceViewHref(workspaceId, 'watch', { lang: 'fr', returnTo }),
    });
    const addHref = procurementBriefAddHref(workspaceId, chainId, { lang: 'fr', returnTo });
    expect(watchHtml).toContain('href="' + findHref.replaceAll('&', '&amp;') + '"');
    expect(watchHtml).toContain('href="' + addHref.replaceAll('&', '&amp;') + '"');
    expect(watchHtml).toContain('Trouver une chaîne');
    expect(watchHtml).toContain('Ajouter à la note');

    // Another user's record confirmation names their own watched workspace.
    const otherRecord = await loadProcurementRecord({
      context: contextFor(),
      request: recordRequest('en', 'civicsignal.session_token=other-token'),
      params: { lang: 'en', chainId: encodeURIComponent(chainId) },
    });
    expect(otherRecord.viewer).toEqual({ watched: true, workspaceId: otherWorkspaceId, workspaceName: 'Other Workspace' });

    // Unwatching in one workspace and as one user leaves other rows untouched.
    const form = new URLSearchParams({ intent: 'unwatch', chainId }).toString();
    const actionResult = await watchRoute.action({
      context: watchContext(),
      request: new Request(origin + '/workspaces/' + workspaceId + '/procurement?lang=fr&returnTo=' + encodeURIComponent(returnTo), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          cookie: 'civicsignal.session_token=owner-token',
        },
        body: form,
      }),
      params: { workspaceId },
    }).catch((error: unknown) => error);
    expect(actionResult).toBeInstanceOf(Response);
    expect((actionResult as Response).status).toBe(302);
    expect(locationOf(actionResult)).toBe('/workspaces/' + workspaceId + '/procurement?lang=fr&returnTo=' + encodeURIComponent(returnTo));
    expect(await watchRows()).toEqual([
      { workspaceId: otherWorkspaceId, userId: 'other-owner', chainId },
      { workspaceId: otherWorkspaceId, userId: 'owner', chainId },
    ]);
    const unwatchEvents = await database.prepare(`SELECT user_id AS userId, action, entity_id AS entityId,
      occurred_at AS occurredAt FROM procurement_events WHERE workspace_id=? AND action='unwatch'`)
      .bind(workspaceId).all<{ userId: string; action: string; entityId: string; occurredAt: string }>();
    expect(unwatchEvents.results).toHaveLength(1);
    expect(unwatchEvents.results[0]).toMatchObject({ userId: 'owner', action: 'unwatch', entityId: chainId });
    expect(unwatchEvents.results[0]?.occurredAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u);
  });
});
