import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildProcurementChains, type ChainInput, type OrganizationIdentity, type OrganizationResolver } from '../src/procurement/chain';
import { readChainPage, writeChain, type ProcurementDatabase, type ProcurementSqlValue, type ProcurementStatement } from '../src/procurement/store';
import { normalizeForSearch } from '../src/text';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
const MIGRATION = new URL('../migrations/0011_procurement.sql', import.meta.url);
const FIXTURE = new URL('./fixtures/procurement/dnd-chain-input.json', import.meta.url);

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

const fixture = JSON.parse(await readFile(FIXTURE, 'utf8')) as Fixture;
const resolver = resolverFrom(fixture.organizations);
const chains = buildProcurementChains(fixture, { asOf: '2026-12-04T23:59:59Z', resolver });

describe('procurement migration 0011', () => {
  let sqlite: SqliteDatabase;
  let db: ProcurementDatabase;
  let sql: string;
  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    db = new SqliteAdapter(sqlite);
    sql = await readFile(MIGRATION, 'utf8');
    const workspace = await readFile(new URL('../migrations/0012_procurement_workspace.sql', import.meta.url), 'utf8');
    sqlite.exec(sql);
    sqlite.exec(workspace);
    sql += workspace;
  });
  afterEach(() => sqlite.close());

  it('creates the read-model tables and the private FIN-16 table', () => {
    const names = new Set(sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => String(row.name)));
    for (const table of ['procurement_sources', 'procurement_chains', 'procurement_chain_roles', 'procurement_chain_editions',
      'procurement_chain_changes', 'procurement_chain_awards', 'procurement_chain_proactive']) {
      expect(names.has(table)).toBe(true);
    }
    expect(sql).toContain('observation_state');
    expect(sql).toContain('action_verdict_json');
    expect(sql).toContain('provenance');
    expect(sql).toContain('0011');
  });

  it('round-trips a chain through the migrated schema', async () => {
    const chain = chains.find(item => item.chainId === 'pchain:w0107-275641');
    if (!chain) throw new Error('Missing fixture chain');
    await writeChain(db, chain);
    const page = await readChainPage(db, chain.chainId);
    expect(page?.chain.chainId).toBe(chain.chainId);
    expect(page?.chain.observationState).toBe('observed');
    expect(page?.timeline[0]?.referenceNumber).toBe('cb-249-17542922');
    expect(page?.access.record).toBe('public');
  });
});