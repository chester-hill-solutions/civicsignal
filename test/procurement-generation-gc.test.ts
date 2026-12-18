import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildProcurementChains, type ChainInput, type OrganizationIdentity, type OrganizationResolver, type ProcurementChain } from '../src/procurement/chain';
import {
  beginProcurementGeneration, collectProcurementGarbage, discardStagedProcurementGeneration,
  migrateProcurementStore, readChain, readProcurementMaterialization, renewProcurementGeneration,
  writeChain, writeProcurementMaterialization, ProcurementGenerationLeaseError,
  type ProcurementDatabase, type ProcurementMaterializationPointer, type ProcurementSqlValue, type ProcurementStatement,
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
const fixtureChains = buildProcurementChains(fixture, { asOf: '2026-12-04T23:59:59Z', resolver: resolverFrom(fixture.organizations) });
const sampleChain = fixtureChains[0]!;
const otherChain = fixtureChains[1]!;

const DATA_TABLES = ['procurement_chain_roles', 'procurement_chain_editions', 'procurement_chain_changes',
  'procurement_chain_awards', 'procurement_chain_proactive', 'procurement_chains', 'procurement_sources'] as const;

function pointerFor(generationId: string, generation: number, stamp: string, chain: ProcurementChain = sampleChain): ProcurementMaterializationPointer {
  return {
    generation, generationId, asOf: stamp, archiveSha256: 'a'.repeat(64), archiveObservedAt: stamp,
    chainCount: 1, tenderCount: chain.editions.length, awardCount: chain.awards.length,
    proactiveCount: chain.contractHistory.proactive.length, completedAt: stamp,
  };
}

async function stage(db: ProcurementDatabase, generationId: string, now: Date, chain: ProcurementChain = sampleChain, leaseMs?: number) {
  await beginProcurementGeneration(db, generationId, now, leaseMs);
  await writeChain(db, chain, generationId);
}

async function publish(db: ProcurementDatabase, generationId: string, generation: number, stamp: string,
  expectedGenerationId: string | null, chain: ProcurementChain = sampleChain) {
  const pointer = pointerFor(generationId, generation, stamp, chain);
  await writeProcurementMaterialization(db, pointer, expectedGenerationId, { publishedAt: stamp });
  return pointer;
}

async function generationRows(db: ProcurementDatabase, generationId: string): Promise<number> {
  let total = 0;
  for (const table of DATA_TABLES) {
    const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE generation_id=?`)
      .bind(generationId).first<{ n: number }>();
    total += Number(row?.n ?? 0);
  }
  return total;
}

describe('procurement generation garbage collection', () => {
  let sqlite: SqliteDatabase;
  let db: ProcurementDatabase;
  beforeEach(() => {
    sqlite = new DatabaseSync(':memory:');
    db = new SqliteAdapter(sqlite);
    return migrateProcurementStore(db);
  });
  afterEach(() => sqlite.close());

  it('reclaims expired staging and retired generations while protecting current, leased and grace-window rows', async () => {
    const t0 = new Date('2026-12-10T00:00:00.000Z');
    const minute = 60_000;
    await stage(db, 'gen-1', t0);
    await publish(db, 'gen-1', 1, t0.toISOString(), null);
    await stage(db, 'gen-2', new Date(t0.getTime() + minute));
    const current = await publish(db, 'gen-2', 2, new Date(t0.getTime() + 2 * minute).toISOString(), 'gen-1');

    await stage(db, 'gen-expired', new Date(t0.getTime() - 60 * minute));
    const activeNow = new Date(t0.getTime() + 10 * minute);
    await stage(db, 'gen-active', activeNow, sampleChain, 4 * 60 * minute);
    await renewProcurementGeneration(db, 'gen-active', activeNow, 4 * 60 * minute);

    const early = await collectProcurementGarbage(db, { now: new Date(t0.getTime() + 30 * minute) });
    expect(early.deleted).toEqual(['gen-expired']);
    expect(early.deleted).not.toContain('gen-2');
    expect(early.deleted).not.toContain('gen-active');
    expect(await generationRows(db, 'gen-expired')).toBe(0);
    expect((await generationRows(db, 'gen-1'))).toBeGreaterThan(0);
    expect(await readChain(db, sampleChain.chainId)).not.toBeNull();
    expect(await readProcurementMaterialization(db)).toEqual(current);

    const later = await collectProcurementGarbage(db, { now: new Date(t0.getTime() + 2 * 60 * minute) });
    expect(later.deleted).toContain('gen-1');
    expect(later.deleted).not.toContain('gen-2');
    expect(later.deleted).not.toContain('gen-active');
    expect(await generationRows(db, 'gen-1')).toBe(0);
    expect((await generationRows(db, 'gen-2'))).toBeGreaterThan(0);
    expect((await generationRows(db, 'gen-active'))).toBeGreaterThan(0);

    const afterLease = await collectProcurementGarbage(db, { now: new Date(t0.getTime() + 5 * 60 * minute) });
    expect(afterLease.deleted).toContain('gen-active');
    expect(afterLease.deleted).not.toContain('gen-2');
    expect(await generationRows(db, 'gen-active')).toBe(0);
    expect(await readChain(db, sampleChain.chainId)).not.toBeNull();
  });

  it('protects a concurrently staged generation while another run publishes and never deletes the new pointer', async () => {
    const t0 = new Date('2026-12-10T00:00:00.000Z');
    await stage(db, 'gen-a', t0, sampleChain);
    await publish(db, 'gen-a', 1, t0.toISOString(), null);
    await stage(db, 'gen-b-staged', new Date(t0.getTime() + 60_000), otherChain);

    const whileBStaged = await collectProcurementGarbage(db, { now: new Date(t0.getTime() + 120_000), retentionMs: 0 });
    expect(whileBStaged.deleted).toEqual([]);
    expect(await generationRows(db, 'gen-a')).toBeGreaterThan(0);
    expect(await generationRows(db, 'gen-b-staged')).toBeGreaterThan(0);

    await publish(db, 'gen-b-staged', 2, new Date(t0.getTime() + 180_000).toISOString(), 'gen-a', otherChain);
    const afterBPublished = await collectProcurementGarbage(db, { now: new Date(t0.getTime() + 240_000), retentionMs: 0 });
    expect(afterBPublished.deleted).toEqual(['gen-a']);
    expect(await generationRows(db, 'gen-a')).toBe(0);
    expect((await generationRows(db, 'gen-b-staged'))).toBeGreaterThan(0);
    expect((await readChain(db, otherChain.chainId))?.chainId).toBe(otherChain.chainId);
    expect(await readProcurementMaterialization(db)).toMatchObject({ generationId: 'gen-b-staged', generation: 2 });
  });

  it('blocks publication after GC reclaims an expired staging lease', async () => {
    const t0 = new Date('2026-12-10T00:00:00.000Z');
    await stage(db, 'gen-current', t0);
    const current = await publish(db, 'gen-current', 1, t0.toISOString(), null);
    await stage(db, 'gen-abandoned', new Date(t0.getTime() - 120 * 60_000));

    const collected = await collectProcurementGarbage(db, { now: t0 });
    expect(collected.deleted).toContain('gen-abandoned');
    expect(await generationRows(db, 'gen-abandoned')).toBe(0);
    await expect(renewProcurementGeneration(db, 'gen-abandoned', t0)).rejects.toBeInstanceOf(ProcurementGenerationLeaseError);
    await expect(writeProcurementMaterialization(db, pointerFor('gen-abandoned', 2, t0.toISOString()),
      current.generationId, { requireStagedLeaseAt: t0 })).rejects.toThrow('pointer changed before publication');
    expect(await readProcurementMaterialization(db)).toEqual(current);
    expect((await readChain(db, sampleChain.chainId))?.chainId).toBe(sampleChain.chainId);
  });

  it('discards only unpublished staging rows and adopts unknown legacy generations conservatively', async () => {
    const t0 = new Date('2026-12-10T00:00:00.000Z');
    await stage(db, 'gen-staged-failed', t0, otherChain);
    expect(await discardStagedProcurementGeneration(db, 'gen-staged-failed')).toBe(true);
    expect(await generationRows(db, 'gen-staged-failed')).toBe(0);
    expect(await discardStagedProcurementGeneration(db, 'gen-staged-failed')).toBe(false);

    await stage(db, 'gen-published', t0);
    await publish(db, 'gen-published', 1, t0.toISOString(), null);
    expect(await discardStagedProcurementGeneration(db, 'gen-published')).toBe(false);
    expect((await generationRows(db, 'gen-published'))).toBeGreaterThan(0);

    await writeChain(db, otherChain, 'gen-legacy-unknown');
    const first = await collectProcurementGarbage(db, { now: new Date(t0.getTime() + 60_000) });
    expect(first.superseded).toContain('gen-legacy-unknown');
    expect(first.deleted).not.toContain('gen-legacy-unknown');
    expect((await generationRows(db, 'gen-legacy-unknown'))).toBeGreaterThan(0);
    const second = await collectProcurementGarbage(db, { now: new Date(t0.getTime() + 3 * 60 * 60_000) });
    expect(second.deleted).toContain('gen-legacy-unknown');
    expect(await generationRows(db, 'gen-legacy-unknown')).toBe(0);
    expect((await generationRows(db, 'gen-published'))).toBeGreaterThan(0);
  });

  it('keeps a rolled-back previous generation readable and retires the failed one after grace', async () => {
    const t0 = new Date('2026-12-10T00:00:00.000Z');
    await stage(db, 'gen-1', t0);
    await publish(db, 'gen-1', 1, t0.toISOString(), null);
    await stage(db, 'gen-2', new Date(t0.getTime() + 60_000), otherChain);
    await publish(db, 'gen-2', 2, new Date(t0.getTime() + 120_000).toISOString(), 'gen-1', otherChain);

    const rollbackStamp = new Date(t0.getTime() + 180_000).toISOString();
    await writeProcurementMaterialization(db, pointerFor('gen-1', 1, t0.toISOString()), 'gen-2', { publishedAt: rollbackStamp });
    expect((await readChain(db, sampleChain.chainId))?.chainId).toBe(sampleChain.chainId);
    expect(await readProcurementMaterialization(db)).toMatchObject({ generationId: 'gen-1' });

    const collected = await collectProcurementGarbage(db, { now: new Date(t0.getTime() + 180_000), retentionMs: 0 });
    expect(collected.deleted).toContain('gen-2');
    expect(collected.deleted).not.toContain('gen-1');
    expect(await generationRows(db, 'gen-2')).toBe(0);
    expect((await readChain(db, sampleChain.chainId))?.chainId).toBe(sampleChain.chainId);
  });
});