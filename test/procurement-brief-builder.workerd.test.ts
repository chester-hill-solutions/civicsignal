import { readFile } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { RouterContextProvider } from 'react-router';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildProcurementChains, type ChainInput, type OrganizationIdentity, type OrganizationResolver, type ProcurementChain,
} from '../src/procurement/chain';
import { briefPageSize, type BriefChainOption } from '../src/procurement/brief-form';
import {
  writeChain, writeProcurementMaterialization,
  type ProcurementDatabase, type ProcurementMaterializationPointer,
} from '../src/procurement/store';
import { splitSqlStatements } from './helpers/home-migrations';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { workspaceGateContext, type WorkspaceGate, type WorkspaceSession } from '../services/home/app/middleware.server';
import { normalizeForSearch } from '../src/text';

const briefRoute = await vi.importActual('../services/home/app/routes/workspace-procurement-brief.tsx') as {
  loader: (args: { context: RouterContextProvider; request: Request; params: { workspaceId: string } }) => Promise<unknown>;
  action: (args: { context: RouterContextProvider; request: Request; params: { workspaceId: string } }) => Promise<unknown>;
};

const origin = 'https://civicsignal.test';
const workspaceId = 'brief-workerd-workspace';
const userId = 'brief-workerd-user';
const actor = { workspaceId, userId };
const GENERATION = 'brief-workerd-generation';
const originMigrationFiles = [
  '0011_procurement.sql', '0012_procurement_workspace.sql',
  '0013_procurement_events.sql', '0016_procurement_generations.sql',
  '0021_procurement_events_check.sql',
];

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
const baseChain = builtChains.find(chain => chain.chainId === 'pchain:w0107-275641')!;

function chainNumber(index: number) { return String(index).padStart(3, '0'); }
function fullChainId(index: number) { return 'pchain:brief-' + chainNumber(index); }
function bulkChainId(index: number) { return 'pchain:bulk-' + chainNumber(index); }

function cloneChain(index: number): ProcurementChain {
  const chainId = fullChainId(index);
  const prefix = baseChain.chainId;
  const changes = baseChain.changes.map(change => ({
    ...change, changeId: chainId + change.changeId.slice(prefix.length),
  }));
  const latestSuffix = baseChain.latestChange?.changeId.slice(prefix.length);
  const latestChange = baseChain.latestChange && latestSuffix
    ? changes.find(change => change.changeId === chainId + latestSuffix) ?? null : null;
  return {
    ...baseChain, chainId,
    solicitationNumber: 'BRIEF-' + index,
    title: { en: 'Brief chain ' + chainNumber(index), fr: 'Chaîne brève ' + chainNumber(index) },
    changes, latestChange,
  };
}

const fullChains = [0, 1, 2].map(cloneChain);

function makeContext(db: ProcurementDatabase, gate = true) {
  const context = new RouterContextProvider();
  context.set(appEnv, { PROCUREMENT_DB: db } as unknown as AppEnv);
  if (gate) {
    context.set(workspaceGateContext, {
      workspaceId, workspaceName: 'Brief Workerd', userId, role: 'owner',
      canWritePolicy: true, canManageMembers: true, plan: 'enterprise',
      headers: new Headers({ 'Cache-Control': 'private, no-store' }),
      database: {} as D1Database,
      access: {} as WorkspaceSession['access'],
      features: {} as WorkspaceGate['features'],
    } as unknown as WorkspaceGate);
  }
  return context;
}

function briefUrl(search = '') {
  return new URL('/workspaces/' + workspaceId + '/procurement/briefs/new' + search, origin);
}

function loaderArgs(db: ProcurementDatabase, search = '') {
  const url = briefUrl(search);
  return { context: makeContext(db), request: new Request(url), params: { workspaceId } };
}

function payload<T>(result: unknown): T {
  if (!result || typeof result !== 'object' || !('data' in result)) throw new Error('Expected a React Router data response');
  return (result as { data: T }).data;
}

function initOf(result: unknown): ResponseInit {
  if (!result || typeof result !== 'object' || !('init' in result)) return {};
  return (result as { init?: ResponseInit | null }).init ?? {};
}

type LoaderData = {
  chains: BriefChainOption[]; watchedChains: BriefChainOption[]; addedChain: BriefChainOption | null;
  selected: string[]; query: string; page: number; pageSize: number; total: number; pageCount: number;
  lang: 'en' | 'fr'; workspaceId: string; returnTo: string | null; path: string;
};

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1').sequential('procurement brief builder route with disposable Workerd D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let db: ProcurementDatabase;

  beforeAll(async () => {
    const name = 'procurement-brief-builder-route-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22',
      env: { DB: { type: 'd1', id: name + '-db', dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    for (const file of originMigrationFiles) {
      const sql = await readFile('migrations/' + file, 'utf8');
      const statements = splitSqlStatements(sql);
      if (statements.length) await database.batch(statements.map(statement => database.prepare(statement)));
    }
    db = database as unknown as ProcurementDatabase;
    for (const chain of fullChains) await writeChain(db, chain, GENERATION);

    const columns = (await database.prepare('PRAGMA table_info(procurement_chains)').all())
      .results.map(row => String((row as { name: string }).name));
    const source = await database.prepare('SELECT * FROM procurement_chains WHERE generation_id=? LIMIT 1')
      .bind(GENERATION).first<Record<string, unknown>>();
    if (!source) throw new Error('Missing source row');
    const insert = database.prepare(`INSERT INTO procurement_chains (${columns.join(',')})
      VALUES (${columns.map(() => '?').join(',')})`);
    const statements = [];
    for (let index = 3; index < 105; index += 1) {
      const id = bulkChainId(index);
      const target = index === 104;
      const verdict = JSON.parse(String(source.action_verdict_json)) as { label: { en: string; fr: string } };
      if (target) verdict.label = { en: 'ZebraAction respond now', fr: 'Action zébra maintenant' };
      const row: Record<string, unknown> = {
        ...source,
        chain_id: 'workerd:' + GENERATION + ':' + id,
        canonical_chain_id: id,
        solicitation_number: target ? 'ZSOL-104' : 'BULK-' + index,
        title_json: JSON.stringify(target
          ? { en: 'Zebra Target Procurement', fr: 'Cible zébra' }
          : { en: 'Bulk chain ' + chainNumber(index), fr: 'Chaîne en vrac ' + chainNumber(index) }),
        action_verdict_json: JSON.stringify(verdict),
      };
      statements.push(insert.bind(...columns.map(column => row[column] as string | number | null)));
    }
    await database.batch(statements);
    const pointer: ProcurementMaterializationPointer = {
      generation: 1, generationId: GENERATION, asOf: '2026-12-04T23:59:59Z',
      archiveSha256: 'a'.repeat(64), archiveObservedAt: '2026-12-04T23:59:59Z',
      chainCount: 105,
      tenderCount: fullChains.reduce((count, chain) => count + chain.editions.length, 0),
      awardCount: fullChains.reduce((count, chain) => count + chain.awards.length, 0),
      proactiveCount: fullChains.reduce((count, chain) => count + chain.contractHistory.proactive.length, 0),
      completedAt: '2026-12-05T00:00:00Z',
    };
    await writeProcurementMaterialization(db, pointer, null);
  }, 120_000);

  beforeEach(async () => {
    await database.batch([
      database.prepare('DELETE FROM procurement_watches'),
      database.prepare('DELETE FROM procurement_events'),
      database.prepare('DELETE FROM procurement_briefs'),
    ]);
  });

  afterAll(async () => { await worker?.dispose(); });

  it('searches beyond the first 100 chains on D1 and returns bounded pages', async () => {
    const first = payload<LoaderData>(await briefRoute.loader(loaderArgs(db)));
    expect(first.total).toBe(105);
    expect(first.chains).toHaveLength(briefPageSize);
    expect(first.pageCount).toBe(6);
    expect(first.chains.some(chain => chain.chainId === bulkChainId(104))).toBe(false);

    const found = payload<LoaderData>(await briefRoute.loader(loaderArgs(db, '?q=zebra+target')));
    expect(found.total).toBe(1);
    expect(found.chains.map(chain => chain.chainId)).toEqual([bulkChainId(104)]);
    expect(found.chains[0]?.action.label).toEqual({ en: 'ZebraAction respond now', fr: 'Action zébra maintenant' });

    for (const search of ['?q=zebraaction', '?q=zsol-104', '?q=' + encodeURIComponent('cible zébra')]) {
      const result = payload<LoaderData>(await briefRoute.loader(loaderArgs(db, search)));
      expect(result.chains.map(chain => chain.chainId), search).toEqual([bulkChainId(104)]);
    }
    const last = payload<LoaderData>(await briefRoute.loader(loaderArgs(db, '?page=6')));
    expect(last.chains.map(chain => chain.chainId)).toContain(bulkChainId(104));
    const escaped = payload<LoaderData>(await briefRoute.loader(loaderArgs(db, '?q=%25')));
    expect(escaped.total).toBe(0);
  });

  it('includes watched chains and a validated add chain outside the current search page', async () => {
    await database.prepare('INSERT OR REPLACE INTO procurement_watches (workspace_id, user_id, chain_id, created_at) VALUES (?, ?, ?, ?)')
      .bind(actor.workspaceId, actor.userId, bulkChainId(103), '2026-12-05T00:00:01Z').run();
    const loaded = payload<LoaderData>(await briefRoute.loader(loaderArgs(
      db, '?q=zebra+target&add=' + encodeURIComponent(bulkChainId(102))
        + '&selected=' + encodeURIComponent(bulkChainId(102))
        + '&selected=' + encodeURIComponent(bulkChainId(102)),
    )));
    expect(loaded.chains.map(chain => chain.chainId)).toEqual([bulkChainId(104)]);
    expect(loaded.watchedChains.map(chain => chain.chainId)).toEqual([bulkChainId(103)]);
    expect(loaded.addedChain?.chainId).toBe(bulkChainId(102));
    expect(loaded.selected).toEqual([bulkChainId(102)]);
    const missing = payload<LoaderData>(await briefRoute.loader(loaderArgs(db, '?add=pchain%3Amissing')));
    expect(missing.addedChain).toBeNull();
    expect(missing.selected).toEqual([]);
  });

  it('creates the observation-dated brief on D1 and rejects an out-of-range selection', async () => {
    const selected = fullChains.map(chain => chain.chainId);
    const form = new FormData();
    form.set('title', 'Workerd brief');
    form.set('name', 'Workerd GR');
    form.set('seat', 'bd-gr');
    for (const chainId of [...selected, selected[0]!]) form.append('chainIds', chainId);
    const url = briefUrl('?lang=fr');
    const failure = await briefRoute.action({
      context: makeContext(db), request: new Request(url, { method: 'POST', body: form }), params: { workspaceId },
    }).then(() => null, error => error);
    expect(failure).toBeInstanceOf(Response);
    expect((failure as Response).status).toBe(302);
    const location = (failure as Response).headers.get('Location');
    expect(location).toMatch(/^\/fr\/brief\//u);
    const briefId = decodeURIComponent((location ?? '').split('/').pop() ?? '');
    const row = await database.prepare('SELECT workspace_id AS workspaceId, user_id AS userId, title, as_of AS asOf, brief_json AS briefJson FROM procurement_briefs WHERE brief_id=?')
      .bind(briefId).first<{ workspaceId: string; userId: string; title: string; asOf: string; briefJson: string }>();
    expect(row).toMatchObject({ workspaceId, userId, title: 'Workerd brief' });
    expect(row?.asOf).toBe('2026-11-29T08:29:06.355841+00:00');
    const brief = JSON.parse(row?.briefJson ?? '{}') as { chains: Array<{ chainId: string }>; access: string };
    expect(brief.access).toBe('public');
    expect(brief.chains.map(chain => chain.chainId).sort()).toEqual([...selected].sort());

    const tooFew = new FormData();
    tooFew.set('title', 'Too few');
    tooFew.append('chainIds', selected[0]!);
    const rejected = await briefRoute.action({
      context: makeContext(db), request: new Request(url, { method: 'POST', body: tooFew }), params: { workspaceId },
    });
    expect(initOf(rejected).status).toBe(400);
    expect(payload<{ error: string }>(rejected).error).toBe('chains');
  });
});
