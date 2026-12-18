import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RouterContextProvider, RouterProvider, createMemoryRouter } from 'react-router';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildProcurementChains, type ChainInput, type OrganizationIdentity, type OrganizationResolver, type ProcurementChain,
} from '../src/procurement/chain';
import { briefSearchMaxLength, briefPageSize, type BriefChainOption } from '../src/procurement/brief-form';
import {
  readBrief, watchChain,
} from '../src/procurement/workspace';
import {
  readProcurementMaterialization, writeChain, writeProcurementMaterialization,
  type ProcurementDatabase, type ProcurementMaterializationPointer, type ProcurementSqlValue, type ProcurementStatement,
} from '../src/procurement/store';
import { loadProcurementBrief } from '../services/home/app/routes/procurement-brief-public.server';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { workspaceGateContext, type WorkspaceGate, type WorkspaceSession } from '../services/home/app/middleware.server';
import { normalizeForSearch } from '../src/text';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
const FIXTURE = new URL('./fixtures/procurement/dnd-chain-input.json', import.meta.url);
const MIGRATIONS = [
  new URL('../migrations/0011_procurement.sql', import.meta.url),
  new URL('../migrations/0012_procurement_workspace.sql', import.meta.url),
  new URL('../migrations/0013_procurement_events.sql', import.meta.url),
  new URL('../migrations/0016_procurement_generations.sql', import.meta.url),
];
const GENERATION = 'brief-builder-generation';
const STAGED_GENERATION = 'brief-builder-staged';
const origin = 'https://civicsignal.test';
const workspaceId = 'brief-workspace';
const userId = 'brief-user';
const actor = { workspaceId, userId };
const now = '2026-12-05T00:00:00Z';

type Crosswalk = { id: string; nameEn: string; nameFr: string | null; names: string[] }[];
type Fixture = ChainInput & { label: string; organizations: Crosswalk };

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
const builtChains = buildProcurementChains(fixture, {
  asOf: '2026-12-04T23:59:59Z', resolver: resolverFrom(fixture.organizations),
});
const baseChain = builtChains.find(chain => chain.chainId === 'pchain:w0107-275641')!;

function chainNumber(index: number) { return String(index).padStart(3, '0'); }
function chainIdForIndex(index: number) { return 'pchain:brief-' + chainNumber(index); }

function cloneChain(index: number): ProcurementChain {
  const chainId = chainIdForIndex(index);
  const prefix = baseChain.chainId;
  const changes = baseChain.changes.map(change => ({
    ...change,
    changeId: chainId + change.changeId.slice(prefix.length),
  }));
  const latestSuffix = baseChain.latestChange?.changeId.slice(prefix.length);
  const latestChange = baseChain.latestChange && latestSuffix
    ? changes.find(change => change.changeId === chainId + latestSuffix) ?? null : null;
  const target = index === 104;
  return {
    ...baseChain, chainId,
    solicitationNumber: target ? 'ZSOL-104' : 'BRIEF-' + index,
    title: target
      ? { en: 'Zebra Target Procurement', fr: 'Cible zébra' }
      : { en: 'Brief chain ' + chainNumber(index), fr: 'Chaîne brève ' + chainNumber(index) },
    actionVerdict: target
      ? { ...baseChain.actionVerdict, label: { en: 'ZebraAction respond now', fr: 'Action zébra maintenant' } }
      : baseChain.actionVerdict,
    changes, latestChange,
  };
}

const seededChains = Array.from({ length: 105 }, (_, index) => cloneChain(index));
const stagedChain: ProcurementChain = {
  ...baseChain,
  chainId: 'pchain:staged-only',
  solicitationNumber: 'STAGED-ONLY',
  title: { en: 'Staged Secret Chain', fr: 'Chaîne secrète en attente' },
  changes: baseChain.changes.map(change => ({
    ...change, changeId: 'pchain:staged-only' + change.changeId.slice(baseChain.chainId.length),
  })),
  latestChange: baseChain.latestChange
    ? {
        ...baseChain.latestChange,
        changeId: 'pchain:staged-only' + baseChain.latestChange.changeId.slice(baseChain.chainId.length),
      } : null,
};

const briefRoute = await vi.importActual('../services/home/app/routes/workspace-procurement-brief.tsx') as {
  loader: (args: { context: RouterContextProvider; request: Request; params: { workspaceId: string } }) => Promise<unknown>;
  action: (args: { context: RouterContextProvider; request: Request; params: { workspaceId: string } }) => Promise<unknown>;
  BriefBuilderPage: (props: {
    loaderData: {
      chains: BriefChainOption[]; watchedChains: BriefChainOption[]; addedChain: BriefChainOption | null;
      selected: string[]; query: string; page: number; pageSize: number; total: number; pageCount: number;
      lang: 'en' | 'fr'; workspaceId: string; returnTo: string | null; path: string;
    };
    actionData?: { error?: 'title' | 'chains' } | null;
  }) => ReactNode;
};

function makeContext(db: ProcurementDatabase, options: { workspaceId?: string; userId?: string; gate?: boolean } = {}) {
  const context = new RouterContextProvider();
  context.set(appEnv, { PROCUREMENT_DB: db } as unknown as AppEnv);
  if (options.gate !== false) {
    const gate = {
      workspaceId: options.workspaceId ?? workspaceId,
      workspaceName: 'Brief Workspace',
      userId: options.userId ?? userId,
      role: 'owner', canWritePolicy: true, canManageMembers: true, plan: 'enterprise',
      headers: new Headers({ 'Cache-Control': 'private, no-store' }),
      database: {} as D1Database,
      access: {} as WorkspaceSession['access'],
      features: {} as WorkspaceGate['features'],
    } as unknown as WorkspaceGate;
    context.set(workspaceGateContext, gate);
  }
  return context;
}

function briefUrl(search = '') {
  return new URL('/workspaces/' + workspaceId + '/procurement/briefs/new' + search, origin);
}

function loaderArgs(db: ProcurementDatabase, search = '', options: Parameters<typeof makeContext>[1] = {}) {
  const url = briefUrl(search);
  const request = new Request(url);
  return { context: makeContext(db, options), request, params: { workspaceId: options.workspaceId ?? workspaceId } };
}

function formData(values: Record<string, string> | FormData) {
  if (values instanceof FormData) return values;
  const form = new FormData();
  for (const [name, value] of Object.entries(values)) form.append(name, value);
  return form;
}

function actionArgs(db: ProcurementDatabase, values: Record<string, string> | FormData, search = '', options: Parameters<typeof makeContext>[1] = {}) {
  const url = briefUrl(search);
  const request = new Request(url, { method: 'POST', body: formData(values) });
  return { context: makeContext(db, options), request, params: { workspaceId: options.workspaceId ?? workspaceId } };
}

function payload<T>(result: unknown): T {
  if (!result || typeof result !== 'object' || !('data' in result)) throw new Error('Expected a React Router data response');
  return (result as { data: T }).data;
}

function initOf(result: unknown): ResponseInit {
  if (!result || typeof result !== 'object' || !('init' in result)) return {};
  return (result as { init?: ResponseInit | null }).init ?? {};
}

function renderPage(loaderData: Parameters<typeof briefRoute.BriefBuilderPage>[0]['loaderData'], search = '') {
  const path = briefUrl(search).pathname;
  const router = createMemoryRouter(
    [{ path, element: createElement(briefRoute.BriefBuilderPage, { loaderData }) }],
    { initialEntries: [path + briefUrl(search).search] },
  );
  try {
    return renderToStaticMarkup(createElement(RouterProvider, { router }));
  } finally {
    router.dispose();
  }
}

function matchingInputs(html: string, name: string, value: string) {
  const escaped = value.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
  return html.match(new RegExp('<input[^>]*name="' + name + '"[^>]*value="' + escaped + '"[^>]*>', 'gu')) ?? [];
}

describe('procurement brief builder route', () => {
  let sqlite: SqliteDatabase;
  let db: ProcurementDatabase;

  beforeAll(async () => {
    sqlite = new DatabaseSync(':memory:');
    for (const migration of MIGRATIONS) sqlite.exec(await readFile(migration, 'utf8'));
    db = new SqliteAdapter(sqlite);
    for (const chain of seededChains) await writeChain(db, chain, GENERATION);
    await writeChain(db, stagedChain, STAGED_GENERATION);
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

  beforeEach(() => {
    sqlite.exec('DELETE FROM procurement_watches; DELETE FROM procurement_events; DELETE FROM procurement_briefs;');
  });

  afterAll(() => { sqlite.close(); });

  it('searches all published chains on the server beyond the first 100 and paginates the results', async () => {
    const first = payload<Parameters<typeof briefRoute.BriefBuilderPage>[0]['loaderData']>(
      await briefRoute.loader(loaderArgs(db)),
    );
    expect(first.total).toBe(105);
    expect(first.page).toBe(1);
    expect(first.pageSize).toBe(briefPageSize);
    expect(first.pageCount).toBe(6);
    expect(first.chains).toHaveLength(briefPageSize);
    expect(first.chains.some(chain => chain.chainId === chainIdForIndex(104))).toBe(false);

    const found = payload<typeof first>(await briefRoute.loader(loaderArgs(db, '?q=zebra+target')));
    expect(found.total).toBe(1);
    expect(found.chains.map(chain => chain.chainId)).toEqual(['pchain:brief-104']);
    expect(found.chains[0]?.title).toEqual({ en: 'Zebra Target Procurement', fr: 'Cible zébra' });
    expect(found.chains[0]?.action.label).toEqual({ en: 'ZebraAction respond now', fr: 'Action zébra maintenant' });

    for (const search of ['?q=zebraaction', '?q=zsol-104', '?q=pchain%3Abrief-104', '?q=cible+z%C3%A9bra']) {
      const result = payload<typeof first>(await briefRoute.loader(loaderArgs(db, search)));
      expect(result.chains.map(chain => chain.chainId), search).toEqual(['pchain:brief-104']);
    }
    const none = payload<typeof first>(await briefRoute.loader(loaderArgs(db, '?q=no-such-chain')));
    expect(none.total).toBe(0);
    expect(none.chains).toEqual([]);
    expect(none.page).toBe(1);
    expect(none.pageCount).toBe(1);

    const lastPage = payload<typeof first>(await briefRoute.loader(loaderArgs(db, '?page=6')));
    expect(lastPage.page).toBe(6);
    expect(lastPage.chains.map(chain => chain.chainId)).toContain('pchain:brief-104');
    const clamped = payload<typeof first>(await briefRoute.loader(loaderArgs(db, '?page=999')));
    expect(clamped.page).toBe(6);
    expect(clamped.chains).toHaveLength(5);

    const anomalous = payload<typeof first>(await briefRoute.loader(loaderArgs(
      db, '?q=' + 'x'.repeat(briefSearchMaxLength + 60) + '&page=abc&add=bad%20id',
    )));
    expect(anomalous.query).toHaveLength(briefSearchMaxLength);
    expect(anomalous.page).toBe(1);
    expect(anomalous.addedChain).toBeNull();
    expect(anomalous.selected).toEqual([]);
    const negative = payload<typeof first>(await briefRoute.loader(loaderArgs(db, '?page=-4')));
    expect(negative.page).toBe(1);
  });

  it('keeps all watched chains selectable across search and page slices and scopes them to the actor', async () => {
    const watchedOutside = [101, 102, 103].map(chainIdForIndex);
    for (const [index, chainId] of watchedOutside.entries()) {
      await watchChain(db, actor, chainId, '2026-12-05T00:00:0' + index + 'Z');
    }
    await watchChain(db, { workspaceId, userId: 'another-user' }, chainIdForIndex(100), now);
    await watchChain(db, { workspaceId: 'another-workspace', userId }, chainIdForIndex(99), now);
    await watchChain(db, actor, 'pchain:staged-only', now);

    const loaded = payload<Parameters<typeof briefRoute.BriefBuilderPage>[0]['loaderData']>(
      await briefRoute.loader(loaderArgs(db, '?q=zebra+target&page=1')),
    );
    expect(loaded.chains.map(chain => chain.chainId)).toEqual(['pchain:brief-104']);
    expect(loaded.watchedChains.map(chain => chain.chainId).sort()).toEqual(watchedOutside.sort());
    expect(JSON.stringify(loaded)).not.toContain('pchain:staged-only');
    expect(JSON.stringify(loaded)).not.toContain('Staged Secret');

    const duplicateAdd = payload<typeof loaded>(await briefRoute.loader(loaderArgs(
      db, '?q=zebra+target&add=pchain%3Abrief-103&selected=pchain%3Abrief-103&selected=pchain%3Abrief-103&selected=bad%20id',
    )));
    expect(duplicateAdd.addedChain?.chainId).toBe('pchain:brief-103');
    expect(duplicateAdd.selected).toEqual(['pchain:brief-103']);
    expect(duplicateAdd.watchedChains.filter(chain => chain.chainId === 'pchain:brief-103')).toHaveLength(1);

    const addedOutside = payload<typeof loaded>(await briefRoute.loader(loaderArgs(
      db, '?q=zebra+target&add=pchain%3Abrief-001',
    )));
    expect(addedOutside.chains.map(chain => chain.chainId)).toEqual(['pchain:brief-104']);
    expect(addedOutside.watchedChains.some(chain => chain.chainId === 'pchain:brief-001')).toBe(false);
    expect(addedOutside.addedChain?.chainId).toBe('pchain:brief-001');
    expect(addedOutside.selected).toEqual(['pchain:brief-001']);

    for (const badAdd of ['pchain%3Amissing', 'pchain%3Astaged-only', 'bad%20id', '..%2Fevil']) {
      const invalid = payload<typeof loaded>(await briefRoute.loader(loaderArgs(db, '?add=' + badAdd)));
      expect(invalid.addedChain, badAdd).toBeNull();
      expect(invalid.selected, badAdd).toEqual([]);
      expect(JSON.stringify(invalid), badAdd).not.toContain('Staged Secret');
    }
    const duplicateAddParam = payload<typeof loaded>(await briefRoute.loader(loaderArgs(
      db, '?add=pchain%3Abrief-001&add=pchain%3Abrief-002',
    )));
    expect(duplicateAddParam.selected).toEqual(['pchain:brief-001']);
  });

  it('preserves selected chains across search and page links and renders hidden inputs without duplicates', async () => {
    const selectedIds = ['pchain:brief-001', 'pchain:brief-050'];
    const search = '?lang=fr&returnTo=' + encodeURIComponent('/fr/record/pchain%3Abrief-104')
      + '&q=alpha&page=2&selected=pchain%3Abrief-001&selected=pchain%3Abrief-001&selected=pchain%3Abrief-050&selected=bad';
    const loaded = payload<Parameters<typeof briefRoute.BriefBuilderPage>[0]['loaderData']>(
      await briefRoute.loader(loaderArgs(db, search)),
    );
    expect(loaded.lang).toBe('fr');
    expect(loaded.query).toBe('alpha');
    expect(loaded.returnTo).toBe('/fr/record/pchain%3Abrief-104');
    expect(loaded.selected).toEqual(selectedIds);
    // The GET search matches nothing, so both selections stay outside the visible slice.
    expect(loaded.chains).toEqual([]);
    const html = renderPage(loaded, search);
    expect(html).toContain('for="brief-chain-search"');
    expect(html).toContain('id="brief-chain-search"');
    expect(html).toContain('aria-live="polite"');
    for (const chainId of selectedIds) {
      const getHidden = matchingInputs(html, 'selected', chainId);
      const postHidden = matchingInputs(html, 'chainIds', chainId);
      expect(getHidden, chainId + ' GET hidden').toHaveLength(1);
      expect(postHidden, chainId + ' POST hidden').toHaveLength(1);
      expect(postHidden[0]).toContain('type="hidden"');
    }
    expect(html).toContain('name="lang" value="fr"');
    expect(html).toContain('name="returnTo" value="/fr/record/pchain%3Abrief-104"');
    expect(html).toContain('name="q"');
    expect(matchingInputs(html, 'selected', 'pchain:brief-001')).toHaveLength(1);
    expect(matchingInputs(html, 'selected', 'pchain:brief-050')).toHaveLength(1);

    // A visible selected chain renders one checked checkbox, not a checkbox plus a hidden duplicate.
    const pageOne = payload<Parameters<typeof briefRoute.BriefBuilderPage>[0]['loaderData']>(
      await briefRoute.loader(loaderArgs(db, '?page=1&selected=pchain%3Abrief-001&selected=pchain%3Abrief-050')),
    );
    expect(pageOne.chains.some(chain => chain.chainId === 'pchain:brief-001')).toBe(true);
    expect(pageOne.chains.some(chain => chain.chainId === 'pchain:brief-050')).toBe(false);
    const pageHtml = renderPage(pageOne, '?page=1&selected=pchain%3Abrief-001&selected=pchain%3Abrief-050');
    expect(matchingInputs(pageHtml, 'chainIds', 'pchain:brief-001')).toHaveLength(1);
    expect(matchingInputs(pageHtml, 'chainIds', 'pchain:brief-001')[0]).toContain('type="checkbox"');
    expect(matchingInputs(pageHtml, 'chainIds', 'pchain:brief-001')[0]).toContain('checked=""');
    expect(matchingInputs(pageHtml, 'chainIds', 'pchain:brief-050')).toHaveLength(1);
    expect(matchingInputs(pageHtml, 'chainIds', 'pchain:brief-050')[0]).toContain('type="hidden"');
    // Search and paging links keep the selected id and the language/returnTo.
    expect(pageHtml).toContain('selected=pchain%3Abrief-001');
    expect(pageHtml).toContain('selected=pchain%3Abrief-050');
    expect(pageHtml).toContain('page=2');
  });

  it('reads many watched chains through chunked D1-safe option lookups', async () => {
    const watchedIds = Array.from({ length: 65 }, (_, index) => chainIdForIndex(40 + index));
    for (const chainId of watchedIds) {
      await db.prepare('INSERT OR REPLACE INTO procurement_watches (workspace_id, user_id, chain_id, created_at) VALUES (?, ?, ?, ?)')
        .bind(workspaceId, userId, chainId, now).run();
    }
    const limited: ProcurementDatabase = {
      prepare(sql) {
        const statement = db.prepare(sql);
        const wrap = (current: ProcurementStatement): ProcurementStatement => ({
          bind(...values) {
            if (values.length > 100) throw new Error('D1 max bound parameters exceeded');
            return wrap(current.bind(...values));
          },
          first: <T>() => current.first<T>(),
          all: <T>() => current.all<T>(),
          run: () => current.run(),
        });
        return wrap(statement);
      },
    };
    const loaded = payload<Parameters<typeof briefRoute.BriefBuilderPage>[0]['loaderData']>(
      await briefRoute.loader(loaderArgs(limited, '?page=1&selected=pchain%3Abrief-001')),
    );
    expect(loaded.watchedChains.map(chain => chain.chainId).sort()).toEqual([...watchedIds].sort());
    expect(loaded.selected).toEqual(['pchain:brief-001']);
    expect(loaded.chains).toHaveLength(briefPageSize);
  });

  it('renders watched chains outside the page once and keeps a watched page row from duplicating', async () => {
    await db.prepare('INSERT OR REPLACE INTO procurement_watches (workspace_id, user_id, chain_id, created_at) VALUES (?, ?, ?, ?)')
      .bind(workspaceId, userId, 'pchain:brief-104', now).run();
    await db.prepare('INSERT OR REPLACE INTO procurement_watches (workspace_id, user_id, chain_id, created_at) VALUES (?, ?, ?, ?)')
      .bind(workspaceId, userId, 'pchain:brief-101', now).run();
    const loaded = payload<Parameters<typeof briefRoute.BriefBuilderPage>[0]['loaderData']>(
      await briefRoute.loader(loaderArgs(db, '?q=zebra+target')),
    );
    expect(loaded.chains.map(chain => chain.chainId)).toEqual(['pchain:brief-104']);
    expect(loaded.watchedChains.map(chain => chain.chainId).sort()).toEqual(['pchain:brief-101', 'pchain:brief-104']);
    const html = renderPage(loaded, '?q=zebra+target');
    expect(matchingInputs(html, 'chainIds', 'pchain:brief-104')).toHaveLength(1);
    expect(matchingInputs(html, 'chainIds', 'pchain:brief-101')).toHaveLength(1);
    expect(html).toContain('Watched chains');
  });

  it('creates the observation-dated public brief with hidden selections and deduplicates form ids', async () => {
    const loaded = payload<Parameters<typeof briefRoute.BriefBuilderPage>[0]['loaderData']>(
      await briefRoute.loader(loaderArgs(db, '?page=2&selected=pchain%3Abrief-001&selected=pchain%3Abrief-002')),
    );
    expect(loaded.page).toBe(2);
    expect(loaded.selected).toEqual(['pchain:brief-001', 'pchain:brief-002']);
    const visible = loaded.chains[0]?.chainId;
    if (!visible) throw new Error('Expected a visible chain on page 2');
    const form = new FormData();
    form.set('title', 'Week of 1 December');
    form.set('name', 'Test GR');
    form.set('seat', 'bd-gr');
    for (const chainId of [...loaded.selected, visible, loaded.selected[0]!, visible]) form.append('chainIds', chainId);
    const failure = await briefRoute.action(actionArgs(db, form, '?lang=fr')).then(() => null, error => error);
    expect(failure).toBeInstanceOf(Response);
    const response = failure as Response;
    expect(response.status).toBe(302);
    const location = response.headers.get('Location');
    expect(location).toMatch(/^\/fr\/brief\//u);
    const briefId = decodeURIComponent((location ?? '').split('/').pop() ?? '');
    const stored = await readBrief(db, briefId);
    expect(stored).not.toBeNull();
    expect(stored?.title).toBe('Week of 1 December');
    expect(stored?.preparedBy).toEqual({ seat: 'bd-gr', name: 'Test GR' });
    expect(stored?.chains.map(chain => chain.chainId).sort()).toEqual(
      [loaded.selected[0]!, loaded.selected[1]!, visible].sort(),
    );
    expect(stored?.asOf).toBe('2026-11-29T08:29:06.355841+00:00');
    expect(stored?.access).toBe('public');
    const served = await loadProcurementBrief({
      context: { get: () => ({ PROCUREMENT_DB: db }) as never },
      params: { lang: 'fr', briefId },
    });
    expect(served.brief.briefId).toBe(briefId);
    expect(served.lang).toBe('fr');
    // The stored artifact keeps its canonical /en/brief URL; the public route reads either language.
    expect(served.brief.url).toBe('/en/brief/' + briefId);
  });

  it('still rejects title and 3–10 chain violations on the action and admits no cross-generation chain', async () => {
    const validIds = [0, 1, 2].map(chainIdForIndex);
    const invalidCases: Array<[Record<string, string> | FormData, 'title' | 'chains', string]> = [
      [{ title: '   ', chainIds: validIds[0]! }, 'title', ''],
      [{ title: 'Too few', chainIds: validIds[0]! + ',' + validIds[1]! }, 'chains', ''],
      [{ title: 'Too many', chainIds: Array.from({ length: 11 }, (_, index) => chainIdForIndex(index)).join(',') }, 'chains', ''],
    ];
    for (const [values, expected, search] of invalidCases) {
      const form = new FormData();
      for (const [name, value] of Object.entries(values as Record<string, string>)) {
        if (name === 'chainIds') for (const chainId of value.split(',')) form.append('chainIds', chainId);
        else form.set(name, value);
      }
      const result = await briefRoute.action(actionArgs(db, form, search));
      expect(initOf(result).status).toBe(400);
      expect(payload<{ error: string }>(result).error).toBe(expected);
    }
    const form = new FormData();
    form.set('title', 'Duplicate only');
    for (const chainId of [validIds[0]!, validIds[1]!, validIds[0]!, validIds[1]!]) form.append('chainIds', chainId);
    expect(initOf(await briefRoute.action(actionArgs(db, form))).status).toBe(400);

    const crossGeneration = new FormData();
    crossGeneration.set('title', 'Cross generation');
    for (const chainId of [validIds[0]!, validIds[1]!, 'pchain:staged-only']) crossGeneration.append('chainIds', chainId);
    const failure = await briefRoute.action(actionArgs(db, crossGeneration)).then(() => null, error => error);
    expect(failure).not.toBeNull();
    const count = await db.prepare('SELECT COUNT(*) AS count FROM procurement_briefs').first<{ count: number }>();
    expect(Number(count?.count ?? 0)).toBe(0);
  });

  it('denies a request with no workspace gate and keeps the loader store failure honest', async () => {
    const denied = await briefRoute.loader(loaderArgs(db, '', { gate: false })).then(() => null, error => error);
    expect(denied).toBeInstanceOf(Response);
    expect((denied as Response).status).toBe(503);
    const deniedAction = await briefRoute.action(actionArgs(db, { title: 'No gate', chainIds: chainIdForIndex(0) }, '', { gate: false }))
      .then(() => null, error => error);
    expect(deniedAction).toBeInstanceOf(Response);
    expect((deniedAction as Response).status).toBe(503);
    const noStore = await briefRoute.loader(loaderArgs({ prepare() { throw new Error('not connected'); } } as unknown as ProcurementDatabase))
      .then(() => null, error => error);
    expect(noStore).toBeInstanceOf(Response);
    expect((noStore as Response).status).toBe(503);
    expect(await readProcurementMaterialization(db)).not.toBeNull();
  });
});
