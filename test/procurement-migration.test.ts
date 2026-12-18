import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildProcurementChains, type ChainInput, type OrganizationIdentity, type OrganizationResolver } from '../src/procurement/chain';
import {
  findChainIdBySolicitation, readChainPage, readProcurementMaterialization, writeChain, writeProcurementMaterialization,
  type ProcurementDatabase, type ProcurementMaterializationPointer, type ProcurementSqlValue, type ProcurementStatement,
} from '../src/procurement/store';
import { normalizeForSearch } from '../src/text';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
const MIGRATION = new URL('../migrations/0011_procurement.sql', import.meta.url);
const GENERATIONS = new URL('../migrations/0016_procurement_generations.sql', import.meta.url);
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
    const generations = await readFile(GENERATIONS, 'utf8');
    sqlite.exec(sql);
    sqlite.exec(workspace);
    sqlite.exec(generations);
    sql += workspace + generations;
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
    expect(sqlite.prepare('PRAGMA table_info(procurement_chains)').all().some(row => row.name === 'generation_id')).toBe(true);
  });

  it('round-trips a chain through the migrated schema', async () => {
    const chain = chains.find(item => item.chainId === 'pchain:w0107-275641');
    if (!chain) throw new Error('Missing fixture chain');
    const generationId = 'migration-roundtrip';
    await writeChain(db, chain, generationId);
    const pointer: ProcurementMaterializationPointer = {
      generation: 1, generationId, asOf: '2026-12-04T23:59:59Z', archiveSha256: 'a'.repeat(64),
      archiveObservedAt: '2026-12-04T23:59:59Z', chainCount: 1, tenderCount: chain.editions.length,
      awardCount: chain.awards.length, proactiveCount: chain.contractHistory.proactive.length,
      completedAt: '2026-12-04T23:59:59Z',
    };
    await writeProcurementMaterialization(db, pointer, null);
    const page = await readChainPage(db, chain.chainId);
    expect(page?.chain.chainId).toBe(chain.chainId);
    expect(page?.chain.observationState).toBe('observed');
    expect(page?.timeline[0]?.referenceNumber).toBe('cb-249-17542922');
    expect(page?.access.record).toBe('public');
  });

  it('backfills an existing pointer and its rows to one readable legacy generation', async () => {
    const legacy = new DatabaseSync(':memory:');
    try {
      legacy.exec(await readFile(MIGRATION, 'utf8'));
      legacy.exec(await readFile(new URL('../migrations/0012_procurement_workspace.sql', import.meta.url), 'utf8'));
      legacy.prepare(`INSERT INTO procurement_chains
        (chain_id, solicitation_number, title_json, stage, edition_count, change_count, diff_state, observation_state,
         action_verdict_json, organizations_json, contract_history_json, coverage_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        'pchain:legacy-1', 'LEGACY-1', '{"en":"Legacy","fr":null}', 'open', 1, 0, 'unavailable', 'observed',
        '{"verdict":"no","label":{"en":"No action","fr":"Aucune action"}}', '[]', '{}', '{}', '2026-12-01T00:00:00Z');
      legacy.prepare(`INSERT INTO procurement_sources (source_url, collection, sha256, bytes, observed_at, cadence)
        VALUES (?, ?, ?, ?, ?, ?)`).run('https://example.test/legacy.csv', 'canadabuys-tender-notices', 'b'.repeat(64), 100,
        '2026-12-01T00:00:00Z', 'daily');
      legacy.prepare(`INSERT INTO procurement_chain_roles
        (chain_id, role, org_id, name_en, name_fr, resolved, basis, citation_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run('pchain:legacy-1', 'buyer', 'org:legacy', 'Legacy Buyer', null, 0, 'source', '{}');
      legacy.prepare(`INSERT INTO procurement_chain_editions
        (chain_id, reference_number, amendment_number, published_at, amended_at, title_en, title_fr, closing_at,
         status_en, notice_type_en, notice_type_fr, notice_url, citation_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        'pchain:legacy-1', 'REF-LEGACY', '1', '2026-12-01', null, 'Legacy notice', null, null,
        'Open', 'Tender', null, null, '{}');
      legacy.prepare(`INSERT INTO procurement_chain_changes
        (change_id, chain_id, kind, field, before_json, after_json, changed_at, from_json, to_json,
         significance, delta_days, provenance, summary_json, citation_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        'change:legacy', 'pchain:legacy-1', 'published', 'title', null, '"Legacy notice"', '2026-12-01', null,
        '"Legacy notice"', 'low', null, 'publisher', '{}', '{}');
      legacy.prepare(`INSERT INTO procurement_chain_awards
        (award_id, chain_id, contract_number, reference_number, amendment_number, awarded_at, date_anomaly, amount, currency, citation_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        'award:legacy', 'pchain:legacy-1', 'C-LEGACY', 'REF-LEGACY', '1', null, 0, null, null, '{}');
      legacy.prepare(`INSERT INTO procurement_chain_proactive
        (chain_id, reference_number, procurement_id, vendor_name, reporting_period, citation_json)
        VALUES (?, ?, ?, ?, ?, ?)`).run(
        'pchain:legacy-1', 'REF-LEGACY', 'LEGACY-1', 'Private fixture vendor', '2026-12', '{}');
      legacy.prepare(`INSERT INTO procurement_materialization
        (id, generation, as_of, archive_sha256, archive_observed_at, chain_count, tender_count,
         award_count, proactive_count, completed_at)
        VALUES (1, 7, ?, ?, ?, 1, 1, 1, 1, ?)`).run(
        '2026-12-01T00:00:00Z', 'c'.repeat(64), '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
      legacy.exec(await readFile(GENERATIONS, 'utf8'));
      const legacyDb = new SqliteAdapter(legacy);
      const pointer = await readProcurementMaterialization(legacyDb);
      expect(pointer).toMatchObject({ generation: 7, generationId: 'legacy:7', chainCount: 1, tenderCount: 1, awardCount: 1, proactiveCount: 1 });
      expect(await findChainIdBySolicitation(legacyDb, 'legacy-1')).toBe('pchain:legacy-1');
      expect(legacy.prepare('SELECT generation_id FROM procurement_sources').get()).toEqual({ generation_id: 'legacy:7' });
      for (const table of ['procurement_chains', 'procurement_chain_roles', 'procurement_chain_editions',
        'procurement_chain_changes', 'procurement_chain_awards', 'procurement_chain_proactive']) {
        expect(legacy.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE generation_id=?`).get('legacy:7'))
          .toEqual({ count: 1 });
      }
      expect(legacy.prepare(`SELECT canonical_chain_id FROM procurement_chain_proactive
        WHERE generation_id='legacy:7'`).get()).toEqual({ canonical_chain_id: 'pchain:legacy-1' });
      expect(legacy.prepare('SELECT state, published_at FROM procurement_generations WHERE generation_id=?')
        .get('legacy:7')).toEqual({ state: 'published', published_at: '2026-12-01T00:00:00Z' });
    } finally {
      legacy.close();
    }
  });
});
