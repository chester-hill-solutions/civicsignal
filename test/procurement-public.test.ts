import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildCitedBrief, buildProcurementChains, toChainPage,
  type ChainInput, type CitedBrief, type OrganizationIdentity, type OrganizationResolver,
} from '../src/procurement/chain';
import {
  readProcurementMaterialization, writeChain, writeProcurementMaterialization,
  type ProcurementDatabase, type ProcurementMaterializationPointer, type ProcurementSqlValue, type ProcurementStatement,
} from '../src/procurement/store';
import { projectPublicChainPage } from '../src/procurement/public';
import { loadProcurementBrief } from '../services/home/app/routes/procurement-brief-public.server';
import { normalizeForSearch } from '../src/text';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
const FIXTURE = new URL('./fixtures/procurement/dnd-chain-input.json', import.meta.url);
const MIGRATIONS = [
  new URL('../migrations/0011_procurement.sql', import.meta.url),
  new URL('../migrations/0012_procurement_workspace.sql', import.meta.url),
  new URL('../migrations/0013_procurement_events.sql', import.meta.url),
  new URL('../migrations/0016_procurement_generations.sql', import.meta.url),
];
const FIXTURE_GENERATION = 'public-fixture-generation';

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
const chains = buildProcurementChains(fixture, { asOf: '2026-12-04T23:59:59Z', resolver: resolverFrom(fixture.organizations) });
const context = (db: ProcurementDatabase) => ({ get: () => ({ PROCUREMENT_DB: db }) as never });

const pointer: ProcurementMaterializationPointer = {
  generation: 7,
  generationId: FIXTURE_GENERATION,
  asOf: '2026-12-04T23:59:59Z',
  archiveSha256: 'a'.repeat(64),
  archiveObservedAt: '2026-12-04T23:00:00Z',
  chainCount: chains.length,
  tenderCount: 22,
  awardCount: 22,
  proactiveCount: 6,
  completedAt: '2026-12-05T00:10:00Z',
};

function publicBrief(briefId = 'brief-public-1'): CitedBrief {
  return buildCitedBrief(chains, {
    briefId,
    title: 'Public procurement brief',
    chainIds: chains.slice(0, 3).map(chain => chain.chainId),
    preparedBy: { seat: 'capture', name: 'Test Seat' },
  }, '2026-12-04T12:00:00Z');
}

async function putBrief(db: ProcurementDatabase, brief: CitedBrief): Promise<void> {
  await db.prepare(`INSERT OR REPLACE INTO procurement_briefs
    (brief_id, workspace_id, user_id, title, prepared_at, as_of, brief_json) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(brief.briefId, 'ws-public', 'user-public', brief.title, brief.preparedAt, brief.asOf, JSON.stringify(brief)).run();
}

describe('public procurement brief boundary', () => {
  let sqlite: SqliteDatabase;
  let db: ProcurementDatabase;
  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    for (const migration of MIGRATIONS) sqlite.exec(await readFile(migration, 'utf8'));
    db = new SqliteAdapter(sqlite);
    for (const chain of chains) await writeChain(db, chain, FIXTURE_GENERATION);
  });
  afterEach(() => sqlite.close());

  const call = (briefId: string, lang = 'en', deps?: Parameters<typeof loadProcurementBrief>[1]) =>
    loadProcurementBrief({ context: context(db), params: { lang, briefId } }, deps);

  it('reads a public brief and returns the catalogue as a deferred object key', async () => {
    const brief = publicBrief();
    await putBrief(db, brief);
    let release: (value: ProcurementMaterializationPointer | null) => void = () => {};
    const catalogue = new Promise<ProcurementMaterializationPointer | null>(resolve => { release = resolve; });
    const data = await call(encodeURIComponent(brief.briefId), 'en', { readCatalogue: () => catalogue });
    expect(data.brief.briefId).toBe(brief.briefId);
    expect(data.brief.chains).toHaveLength(3);
    expect(data.lang).toBe('en');
    // The catalogue read is started but not awaited: still pending at handoff.
    expect(data.deferred.catalogue).toBe(catalogue);
    let settled = false;
    void catalogue.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    release(pointer);
    await expect(data.deferred.catalogue).resolves.toEqual(pointer);
  });

  it('reads the materialisation pointer from the store by default', async () => {
    const brief = publicBrief();
    await putBrief(db, brief);
    await writeProcurementMaterialization(db, pointer, null);
    const data = await call(encodeURIComponent(brief.briefId), 'fr');
    expect(data.lang).toBe('fr');
    await expect(data.deferred.catalogue).resolves.toEqual(pointer);
    expect(await readProcurementMaterialization(db)).toEqual(pointer);
  });

  it('refuses a stored brief that carries a FIN-16 proactive citation', async () => {
    const brief = publicBrief();
    const poisoned = {
      ...brief,
      chains: brief.chains.map((chain, index) => index === 0
        ? { ...chain, citations: chain.citations.map((citation, i) => i === 0 ? { ...citation, source: 'proactive-disclosure' as const } : citation) }
        : chain),
    };
    await putBrief(db, poisoned);
    await expect(call(encodeURIComponent(brief.briefId))).rejects.toMatchObject({ status: 404 });
  });

  it('refuses a stored brief that carries a proactive-disclosure source receipt', async () => {
    const brief = publicBrief();
    const poisoned = {
      ...brief,
      sources: brief.sources.map((source, index) => index === 0 ? { ...source, collection: 'federal-proactive-contracts' } : source),
    };
    await putBrief(db, poisoned);
    await expect(call(encodeURIComponent(brief.briefId))).rejects.toMatchObject({ status: 404 });
  });

  it('returns 404 for an unknown brief, an unknown language or an unparseable id', async () => {
    await putBrief(db, publicBrief());
    await expect(call('brief-missing')).rejects.toMatchObject({ status: 404 });
    await expect(call('brief-public-1', 'de')).rejects.toMatchObject({ status: 404 });
    await expect(call('%E0%A4%A')).rejects.toMatchObject({ status: 404 });
  });

  it('keeps the public chain projection free of per-user watch state', () => {
    const chain = chains.find(item => item.chainId === 'pchain:s5463484');
    if (!chain) throw new Error('Missing FIN-16 chain');
    const projection = projectPublicChainPage(toChainPage(chain));
    expect(projection).not.toHaveProperty('viewer');
    expect(projection).not.toHaveProperty('privateCache');
    expect(projection).not.toHaveProperty('watched');
    expect(JSON.stringify(projection)).not.toContain('watched');
  });
});
