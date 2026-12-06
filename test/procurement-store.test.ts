import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildProcurementChains, type ChainInput, type OrganizationIdentity, type OrganizationResolver } from '../src/procurement/chain';
import {
  listChains, migrateProcurementStore, readChain, readChainPage, writeChain,
  type ProcurementDatabase, type ProcurementSqlValue, type ProcurementStatement,
} from '../src/procurement/store';
import { normalizeForSearch } from '../src/text';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };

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
  exec(sql: string) { this.db.exec(sql); }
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
  return (name) => index.get(key(name.en)) ?? index.get(key(name.fr)) ?? null;
}

const fixture = JSON.parse(await readFile(new URL('./fixtures/procurement/dnd-chain-input.json', import.meta.url), 'utf8')) as Fixture;
const resolver = resolverFrom(fixture.organizations);
const chains = buildProcurementChains(fixture, { asOf: '2026-12-04T23:59:59Z', resolver });

describe('procurement read-model store', () => {
  let sqlite: SqliteDatabase;
  let db: ProcurementDatabase;
  beforeEach(() => {
    sqlite = new DatabaseSync(':memory:');
    db = new SqliteAdapter(sqlite);
    return migrateProcurementStore(db);
  });
  afterEach(() => sqlite.close());

  it('round-trips a chain, its action verdict and its public page through D1-shaped tables', async () => {
    const original = chains.find(chain => chain.chainId === 'pchain:w0107-275641');
    if (!original) throw new Error('Missing demo chain');
    await writeChain(db, original);
    const read = await readChain(db, original.chainId);
    expect(read).not.toBeNull();
    expect(read?.chainId).toBe(original.chainId);
    expect(read?.editions).toEqual(original.editions);
    expect(read?.changes).toEqual(original.changes);
    expect(read?.latestChange).toEqual(original.latestChange);
    expect(read?.diffState).toBe(original.diffState);
    expect(read?.actionVerdict).toEqual(original.actionVerdict);
    expect(read?.money).toEqual(original.money);
    expect(read?.organizations.map(org => [org.role, org.id]).sort()).toEqual(
      original.organizations.map(org => [org.role, org.id]).sort());
    const page = await readChainPage(db, original.chainId);
    expect(page?.opening).toBe('changes');
    expect(page?.actionVerdict.verdict).toBe('no');
    expect(page?.access.record).toBe('public');
    expect(page?.access.watch).toBe('gated');
    expect(Object.keys(page ?? {})).not.toContain('context');
  });

  it('is idempotent: writing the same chain twice does not duplicate its change log', async () => {
    const original = chains.find(chain => chain.chainId === 'pchain:w6570-25007');
    if (!original) throw new Error('Missing cancellation chain');
    await writeChain(db, original);
    await writeChain(db, original);
    const count = await db.prepare('SELECT COUNT(*) AS count FROM procurement_chain_changes WHERE chain_id=?')
      .bind(original.chainId).first<{ count: number }>();
    expect(Number(count?.count)).toBe(original.changes.length);
    const chain = await readChain(db, original.chainId);
    expect(chain?.changes).toHaveLength(original.changes.length);
  });

  it('lists the DND queue, preserves the matched role and carries the action verdict', async () => {
    for (const chain of chains) await writeChain(db, chain);
    const dnd = await listChains(db, { organizationId: 'org:dnd', limit: 100 });
    expect(dnd.total).toBeGreaterThan(0);
    const pspc = dnd.items.find(item => item.chainId === 'pchain:ws5656592668');
    expect(pspc?.matchedRoles).toEqual(['end-user']);
    expect(pspc?.organizations.some(org => org.role === 'contracting-authority' && org.id === 'org:pspc')).toBe(true);
    expect(pspc?.actionVerdict).toBeDefined();
    expect(pspc?.diffState).toBeDefined();
  });

  it('filters closing-soon rows and paginates', async () => {
    for (const chain of chains) await writeChain(db, chain);
    const closing = await listChains(db, { stage: 'closing-soon', limit: 100 });
    expect(closing.items.every(item => item.stage === 'closing-soon')).toBe(true);
    const first = await listChains(db, { limit: 2, offset: 0 });
    expect(first.items).toHaveLength(2);
    expect(first.nextOffset).toBe(2);
  });

  it('recomputes listed coverageState at serve time: old sources list stale even when stored state says current', async () => {
    const original = chains.find(chain => chain.chainId === 'pchain:w0107-275641');
    if (!original) throw new Error('Missing demo chain');
    const stored = {
      ...original,
      coverage: {
        ...original.coverage,
        state: 'current' as const,
        ageHours: 0.5,
        staleAfterHours: 48,
        sources: original.coverage.sources.map(source => ({ ...source, observedAt: '2026-11-01T00:00:00Z' })),
      },
    };
    await writeChain(db, stored);
    const listed = await listChains(db, { limit: 100 });
    expect(listed.items.find(item => item.chainId === original.chainId)?.coverageState).toBe('stale');
  });

  it('recomputes listed coverageState at serve time: fresh sources list current even when stored state says stale', async () => {
    const original = chains.find(chain => chain.chainId === 'pchain:w0107-275641');
    if (!original) throw new Error('Missing demo chain');
    const freshAt = new Date(Date.now() - 3_600_000).toISOString();
    const stored = {
      ...original,
      coverage: {
        ...original.coverage,
        state: 'stale' as const,
        ageHours: 999,
        staleAfterHours: 48,
        sources: original.coverage.sources.map(source => ({ ...source, observedAt: freshAt })),
        fields: original.coverage.fields.map(field => ({ ...field, covered: field.total })),
      },
    };
    await writeChain(db, stored);
    const listed = await listChains(db, { limit: 100 });
    expect(listed.items.find(item => item.chainId === original.chainId)?.coverageState).toBe('current');
  });

  it('returns null for a chain that is not in the read model', async () => {
    expect(await readChain(db, 'pchain:not-there')).toBeNull();
    expect(await readChainPage(db, 'pchain:not-there')).toBeNull();
  });
});