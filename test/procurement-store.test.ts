import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildProcurementChains, normalizeReference, type ChainInput, type OrganizationIdentity,
  type OrganizationResolver, type ProcurementChain, type ProcurementStage,
} from '../src/procurement/chain';
import {
  listChainOptionsByIds, listChains, migrateProcurementStore, preserveProcurementChainIds, readChain, readChainPage,
  findChainIdBySolicitation, readChainsByIds, readProcurementChainIdentities, readProcurementMaterialization,
  writeChain, writeProcurementMaterialization, PROCUREMENT_CHAIN_QUERY_MAX_LENGTH,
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
const resolver = resolverFrom(fixture.organizations);
const chains = buildProcurementChains(fixture, { asOf: '2026-12-04T23:59:59Z', resolver });
const TEST_GENERATION = 'store-test-generation';

async function publishTestPointer(db: ProcurementDatabase, generationId: string, generation: number,
  chains: readonly ProcurementChain[], expectedGenerationId: string | null) {
  const pointer: ProcurementMaterializationPointer = {
    generation, generationId, asOf: '2026-12-04T23:59:59Z', archiveSha256: 'a'.repeat(64),
    archiveObservedAt: '2026-12-04T23:59:59Z', chainCount: chains.length,
    tenderCount: chains.reduce((count, chain) => count + chain.editions.length, 0),
    awardCount: chains.reduce((count, chain) => count + chain.awards.length, 0),
    proactiveCount: chains.reduce((count, chain) => count + chain.contractHistory.proactive.length, 0),
    completedAt: '2026-12-04T23:59:59Z',
  };
  await writeProcurementMaterialization(db, pointer, expectedGenerationId);
  return pointer;
}

async function publishTestChains(db: ProcurementDatabase, chainsToWrite: readonly ProcurementChain[]) {
  for (const chain of chainsToWrite) await writeChain(db, chain, TEST_GENERATION);
  return publishTestPointer(db, TEST_GENERATION, 1, chainsToWrite, null);
}

function cloneChainRows(
  sqlite: SqliteDatabase,
  generationId: string,
  count: number,
  mutate?: (index: number, row: Record<string, unknown>) => Record<string, unknown>,
) {
  const columns = sqlite.prepare('PRAGMA table_info(procurement_chains)').all()
    .map(row => String((row as { name: string }).name));
  const source = sqlite.prepare('SELECT * FROM procurement_chains WHERE generation_id=? LIMIT 1').get(generationId) as
    Record<string, unknown> | undefined;
  if (!source) throw new Error('Missing source row for bulk chains');
  const insert = sqlite.prepare(`INSERT INTO procurement_chains (${columns.join(',')})
    VALUES (${columns.map(() => '?').join(',')})`);
  for (let index = 0; index < count; index += 1) {
    const id = 'pchain:bulk-' + String(index).padStart(3, '0');
    const base: Record<string, unknown> = {
      ...source,
      chain_id: id,
      canonical_chain_id: id,
      title_json: JSON.stringify({ en: 'Bulk chain ' + index, fr: 'Chaîne en vrac ' + index }),
      solicitation_number: 'BULK-' + index,
    };
    const row = mutate ? mutate(index, base) : base;
    insert.run(...columns.map(column => row[column] as string | number | null));
  }
}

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
    await publishTestChains(db, [original]);
    expect(await findChainIdBySolicitation(db, original.solicitationNumber!)).toBe(original.chainId);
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
    await writeChain(db, original, TEST_GENERATION);
    await writeChain(db, original, TEST_GENERATION);
    await publishTestPointer(db, TEST_GENERATION, 1, [original], null);
    const count = await db.prepare('SELECT COUNT(*) AS count FROM procurement_chain_changes WHERE generation_id=? AND canonical_chain_id=?')
      .bind(TEST_GENERATION, original.chainId).first<{ count: number }>();
    expect(Number(count?.count)).toBe(original.changes.length);
    const chain = await readChain(db, original.chainId);
    expect(chain?.changes).toHaveLength(original.changes.length);
  });

  it('lists the DND queue, preserves the matched role and carries the action verdict', async () => {
    await publishTestChains(db, chains);
    const dnd = await listChains(db, { organizationId: 'org:dnd', limit: 100 });
    expect(dnd.total).toBeGreaterThan(0);
    const pspc = dnd.items.find(item => item.chainId === 'pchain:ws5656592668');
    expect(pspc?.matchedRoles).toEqual(['end-user']);
    expect(pspc?.organizations.some(org => org.role === 'contracting-authority' && org.id === 'org:pspc')).toBe(true);
    expect(pspc?.actionVerdict).toBeDefined();
    expect(pspc?.diffState).toBeDefined();
  });

  it('filters closing-soon rows and paginates', async () => {
    await publishTestChains(db, chains);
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
    await publishTestChains(db, [stored]);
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
    await publishTestChains(db, [stored]);
    const listed = await listChains(db, { limit: 100 });
    expect(listed.items.find(item => item.chainId === original.chainId)?.coverageState).toBe('current');
  });

  it('returns null for a chain that is not in the read model', async () => {
    await publishTestPointer(db, TEST_GENERATION, 1, [], null);
    expect(await readChain(db, 'pchain:not-there')).toBeNull();
    expect(await readChainPage(db, 'pchain:not-there')).toBeNull();
  });

  it('fails closed without a pointer and continues reading the old generation while a new one is staged', async () => {
    const original = chains.find(chain => chain.chainId === 'pchain:w0107-275641');
    const replacement = chains.find(chain => chain.chainId === 'pchain:w6570-25007');
    if (!original || !replacement) throw new Error('Missing fixture chains');
    await writeChain(db, original, 'old-generation');
    await expect(readChain(db, original.chainId)).rejects.toThrow('No complete procurement generation');
    await expect(listChains(db)).rejects.toThrow('No complete procurement generation');
    const oldPointer = await publishTestPointer(db, 'old-generation', 1, [original], null);
    await writeChain(db, replacement, 'staged-generation');
    expect((await readChain(db, original.chainId))?.chainId).toBe(original.chainId);
    expect(await readChain(db, replacement.chainId)).toBeNull();
    expect((await listChains(db)).total).toBe(1);
    await expect(publishTestPointer(db, 'staged-generation', 2, [replacement], 'stale-pointer'))
      .rejects.toThrow('pointer changed before publication');
    expect(await readProcurementMaterialization(db)).toEqual(oldPointer);
    const next = await publishTestPointer(db, 'staged-generation', 2, [replacement], oldPointer.generationId);
    expect((await readChain(db, replacement.chainId))?.chainId).toBe(replacement.chainId);
    expect(await readChain(db, original.chainId)).toBeNull();
    expect((await listChains(db)).total).toBe(1);
    expect(next.generationId).toBe('staged-generation');
  });

  it('pins multi-ID reads to one generation if the pointer switches mid-read', async () => {
    const sourceA = chains.find(chain => chain.chainId === 'pchain:w0107-275641');
    const sourceB = chains.find(chain => chain.chainId === 'pchain:w6570-25007');
    if (!sourceA || !sourceB) throw new Error('Missing fixture chains');
    const oldA = { ...sourceA, title: { ...sourceA.title, en: 'Old generation A' } };
    const oldB = { ...sourceB, title: { ...sourceB.title, en: 'Old generation B' } };
    const newA = { ...sourceA, title: { ...sourceA.title, en: 'New generation A' } };
    const newB = { ...sourceB, title: { ...sourceB.title, en: 'New generation B' } };
    const oldChains = [oldA, oldB];
    const newChains = [newA, newB];
    for (const chain of oldChains) await writeChain(db, chain, 'multi-read-old');
    const oldPointer = await publishTestPointer(db, 'multi-read-old', 1, oldChains, null);
    for (const chain of newChains) await writeChain(db, chain, 'multi-read-new');
    const newPointer: ProcurementMaterializationPointer = {
      ...oldPointer, generation: 2, generationId: 'multi-read-new', completedAt: '2026-12-05T00:00:00Z',
    };

    let pointerReads = 0;
    let notifySwitch!: () => void;
    const pointerSwitched = new Promise<void>(resolve => { notifySwitch = resolve; });
    const switchingDb: ProcurementDatabase = {
      prepare(sql) {
        const statement = db.prepare(sql);
        if (sql !== 'SELECT * FROM procurement_materialization WHERE id=1') return statement;
        return {
          bind: (...values) => statement.bind(...values),
          async first<T = Record<string, unknown>>(): Promise<T | null> {
            pointerReads += 1;
            if (pointerReads === 1) {
              const old = await statement.first<T>();
              await writeProcurementMaterialization(db, newPointer, oldPointer.generationId);
              notifySwitch();
              return old;
            }
            await pointerSwitched;
            return statement.first<T>();
          },
          all: <T = Record<string, unknown>>() => statement.all<T>(),
          run: () => statement.run(),
        };
      },
    };

    const result = await readChainsByIds(switchingDb, [sourceA.chainId, sourceB.chainId]);
    expect(pointerReads).toBe(1);
    expect((await readProcurementMaterialization(db))?.generationId).toBe(newPointer.generationId);
    expect(result.map(chain => chain.title.en)).toEqual(['Old generation A', 'Old generation B']);
  });

  it('preserves a legacy pref URL by exact source record evidence and rejects ambiguous remaps', async () => {
    const original = chains.find(chain => chain.chainId === 'pchain:w0107-275641');
    if (!original?.editions[0]) throw new Error('Missing fixture chain with source records');
    const legacyId = 'pref:' + normalizeReference(original.editions[0].referenceNumber);
    const rekeyChange = (change: ProcurementChain['changes'][number]) => ({
      ...change, changeId: legacyId + change.changeId.slice(original.chainId.length),
    });
    const legacyChain = {
      ...original,
      chainId: legacyId,
      solicitationNumber: original.solicitationNumber,
      changes: original.changes.map(rekeyChange),
      latestChange: original.latestChange ? rekeyChange(original.latestChange) : null,
    };
    await writeChain(db, legacyChain, 'legacy-pref-generation');
    const oldPointer = await publishTestPointer(db, 'legacy-pref-generation', 7, [legacyChain], null);
    const oldIdentities = await readProcurementChainIdentities(db, oldPointer.generationId);
    const preserved = preserveProcurementChainIds([original], oldIdentities);
    expect(preserved[0]?.chainId).toBe(legacyId);
    expect(preserved[0]?.changes.every(change => change.changeId.startsWith(legacyId + ':'))).toBe(true);
    expect(preserved[0]?.latestChange?.changeId.startsWith(legacyId + ':')).toBe(true);

    const ambiguous = [
      { ...legacyChain, chainId: 'pref:legacy-copy-a' },
      { ...legacyChain, chainId: 'pref:legacy-copy-b' },
    ];
    expect(() => preserveProcurementChainIds([original], ambiguous.map(chain => ({
      chainId: chain.chainId, solicitationNumber: null,
      sourceRecordIds: oldIdentities[0]!.sourceRecordIds,
      referenceNumbers: oldIdentities[0]!.referenceNumbers,
    })))).toThrow(/identity collision/);
    expect(await readProcurementMaterialization(db)).toEqual(oldPointer);
    expect(await findChainIdBySolicitation(db, original.solicitationNumber!)).toBe(legacyId);

    await writeChain(db, preserved[0]!, 'next-generation');
    expect((await listChains(db)).items.map(item => item.chainId)).toEqual([legacyId]);
    const nextPointer = await publishTestPointer(db, 'next-generation', 8, preserved, oldPointer.generationId);
    expect((await readChainPage(db, legacyId))?.chain.chainId).toBe(legacyId);
    expect(await findChainIdBySolicitation(db, original.solicitationNumber!)).toBe(legacyId);
    expect(await readChain(db, original.chainId)).toBeNull();
    expect((await listChains(db)).items.map(item => item.chainId)).toEqual([legacyId]);
    expect(nextPointer.generationId).toBe('next-generation');
  });

  it('fails closed when multiple active IDs normalize to the same solicitation', async () => {
    const original = chains.find(chain => chain.chainId === 'pchain:w0107-275641');
    if (!original?.solicitationNumber) throw new Error('Missing solicitation fixture');
    const rekey = (chainId: string, solicitationNumber: string) => ({
      ...original,
      chainId,
      solicitationNumber,
      changes: original.changes.map(change => ({
        ...change, changeId: chainId + change.changeId.slice(original.chainId.length),
      })),
      latestChange: original.latestChange ? {
        ...original.latestChange,
        changeId: chainId + original.latestChange.changeId.slice(original.chainId.length),
      } : null,
    });
    const chainsWithDuplicateSolicitation = [
      rekey('pref:lookup-a', original.solicitationNumber),
      rekey('pref:lookup-b', original.solicitationNumber.replaceAll('-', ' ')),
    ];
    for (const chain of chainsWithDuplicateSolicitation) await writeChain(db, chain, 'duplicate-lookup-generation');
    await publishTestPointer(db, 'duplicate-lookup-generation', 1, chainsWithDuplicateSolicitation, null);
    await expect(findChainIdBySolicitation(db, original.solicitationNumber))
      .rejects.toThrow(/Multiple active procurement chains normalize to solicitation/);
  });

  it('keeps the historical default order when no sort is asked', async () => {
    await publishTestChains(db, chains);
    const rank = (stage: string) => stage === 'closing-soon' ? 0 : stage === 'open' ? 1 : stage === 'planned' ? 2 : 3;
    const expected = [...chains].sort((a, b) => rank(a.stage) - rank(b.stage)
      || (a.closingAt ?? '9999').localeCompare(b.closingAt ?? '9999')
      || b.coverage.asOf.localeCompare(a.coverage.asOf)
      || a.chainId.localeCompare(b.chainId)).map(chain => chain.chainId);
    const listed = await listChains(db, { limit: 100 });
    expect(listed.items.map(item => item.chainId)).toEqual(expected);
  });

  it('orders the three public sorts on a multi-chain fixture', async () => {
    const base = (chainId: string) => {
      const found = chains.find(chain => chain.chainId === chainId);
      if (!found) throw new Error('Missing fixture chain ' + chainId);
      return found;
    };
    const variant = (source: ProcurementChain, patch: {
      stage?: ProcurementStage; closingAt?: string | null; changedAt?: string; asOf?: string;
    }): ProcurementChain => ({
      ...source,
      stage: patch.stage ?? source.stage,
      closingAt: patch.closingAt === undefined ? source.closingAt : patch.closingAt,
      latestChange: source.latestChange && patch.changedAt
        ? { ...source.latestChange, changedAt: patch.changedAt }
        : source.latestChange,
      coverage: { ...source.coverage, asOf: patch.asOf ?? source.coverage.asOf },
    });
    // A=open, B=planned, C=closing-soon, D=awarded; the asOf and changedAt
    // values are chosen so each sort has a different, unambiguous order.
    const a = variant(base('pchain:w8486-270966-a'), { stage: 'open', closingAt: '2026-12-20T14:00:00', changedAt: '2026-11-01', asOf: '2026-12-03T00:00:00Z' });
    const b = variant(base('pchain:w0107-275641'), { stage: 'planned', closingAt: '2026-12-10T14:00:00', changedAt: '2026-12-01', asOf: '2026-12-04T00:00:00Z' });
    const c = variant(base('pchain:w8486-270882a'), { stage: 'closing-soon', closingAt: '2026-12-05T14:00:00', changedAt: '2026-11-15', asOf: '2026-12-01T00:00:00Z' });
    const d = variant(base('pchain:ws5658494076'), { stage: 'awarded', closingAt: null, changedAt: '2026-12-02', asOf: '2026-12-02T00:00:00Z' });
    await publishTestChains(db, [a, b, c, d]);
    const ids = async (sort: 'active' | 'closing' | 'changed') =>
      (await listChains(db, { sort, limit: 100 })).items.map(item => item.chainId);
    // active: open/closing-soon first by most recent update, then planned, then the rest.
    expect(await ids('active')).toEqual([a.chainId, c.chainId, b.chainId, d.chainId]);
    // closing: soonest closing date first, undated last.
    expect(await ids('closing')).toEqual([c.chainId, b.chainId, a.chainId, d.chainId]);
    // changed: most recently changed first.
    expect(await ids('changed')).toEqual([d.chainId, b.chainId, c.chainId, a.chainId]);
  });

  it('filters by organization and keeps pagination working with a sort', async () => {
    await publishTestChains(db, chains);
    const pspc = await listChains(db, { organizationId: 'org:pspc', limit: 100 });
    expect(pspc.total).toBeGreaterThan(0);
    expect(pspc.items.every(item => item.organizations.some(org => org.id === 'org:pspc'))).toBe(true);
    const dfo = await listChains(db, { organizationId: 'org:dfo', limit: 100 });
    expect(dfo.items.every(item => item.organizations.some(org => org.id === 'org:dfo'))).toBe(true);
    const dfoOnly = dfo.items.find(item => !item.organizations.some(org => org.id === 'org:pspc'));
    expect(dfoOnly).toBeDefined();
    expect(pspc.items.some(item => item.chainId === dfoOnly?.chainId)).toBe(false);

    const first = await listChains(db, { sort: 'closing', limit: 2, offset: 0 });
    const second = await listChains(db, { sort: 'closing', limit: 2, offset: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.nextOffset).toBe(2);
    expect(second.items).toHaveLength(2);
    expect(new Set([...first.items, ...second.items].map(item => item.chainId)).size).toBe(4);
  });

  it('searches titles and solicitation numbers, treating LIKE wildcards literally', async () => {
    await publishTestChains(db, chains);
    const expected = chains.filter(chain => [chain.title.en, chain.title.fr ?? '', chain.solicitationNumber ?? '']
      .join(' ').toLowerCase().includes('sanitizer')).map(chain => chain.chainId).sort();
    expect(expected.length).toBeGreaterThan(0);
    const found = await listChains(db, { query: 'sanitizer', limit: 100 });
    expect(found.items.map(item => item.chainId).sort()).toEqual(expected);
    expect((await listChains(db, { query: '%', limit: 100 })).total).toBe(0);
  });

  it('keeps a full 100-row page within D1 bound-parameter limits when reading roles', async () => {
    await publishTestChains(db, chains);
    const columns = sqlite.prepare('PRAGMA table_info(procurement_chains)').all()
      .map(row => String((row as { name: string }).name));
    const source = sqlite.prepare('SELECT * FROM procurement_chains LIMIT 1').get() as Record<string, unknown>;
    const insert = sqlite.prepare(`INSERT INTO procurement_chains (${columns.join(',')})
      VALUES (${columns.map(() => '?').join(',')})`);
    for (let index = 0; index < 105; index += 1) {
      const id = 'pchain:bulk-' + index;
      insert.run(...columns.map(column => column === 'chain_id' || column === 'canonical_chain_id'
        ? id : source[column] as string | number | null));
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
    const listed = await listChains(limited, { limit: 100 });
    expect(listed.items).toHaveLength(100);
    expect(listed.items.every(item => item.chainId.startsWith('pchain:'))).toBe(true);
  });

  it('searches and paginates all published chains beyond the first 100 with bounded query input', async () => {
    await publishTestChains(db, chains);
    cloneChainRows(sqlite, TEST_GENERATION, 130, (index, row) => {
      if (index !== 120) return row;
      const verdict = JSON.parse(String(row.action_verdict_json)) as { label: { en: string; fr: string } };
      verdict.label = { en: 'ZebraAction bid', fr: 'Action zébra' };
      return {
        ...row,
        title_json: JSON.stringify({ en: 'Zebra Target Procurement', fr: 'Cible zébra' }),
        solicitation_number: 'ZZ-120',
        action_verdict_json: JSON.stringify(verdict),
      };
    });
    const firstPage = await listChains(db, { query: 'bulk', limit: 100, offset: 0 });
    expect(firstPage.total).toBe(130);
    expect(firstPage.items).toHaveLength(100);
    expect(firstPage.items.some(item => item.chainId === 'pchain:bulk-120')).toBe(false);
    expect(firstPage.nextOffset).toBe(100);
    const laterPage = await listChains(db, { query: 'bulk', limit: 20, offset: 120 });
    expect(laterPage.items.map(item => item.chainId)).toContain('pchain:bulk-120');
    expect(laterPage.nextOffset).toBeNull();

    const byTitle = await listChains(db, { query: 'zebra target', limit: 20 });
    expect(byTitle.total).toBe(1);
    expect(byTitle.items[0]?.chainId).toBe('pchain:bulk-120');
    expect((await listChains(db, { query: 'cible zébra', limit: 20 })).items.map(item => item.chainId))
      .toEqual(['pchain:bulk-120']);
    expect((await listChains(db, { query: 'ZEBRAACTION', limit: 20 })).items.map(item => item.chainId))
      .toEqual(['pchain:bulk-120']);
    expect((await listChains(db, { query: 'zz-120', limit: 20 })).items.map(item => item.chainId))
      .toEqual(['pchain:bulk-120']);
    expect((await listChains(db, { query: 'pchain:bulk-120', limit: 20 })).items.map(item => item.chainId))
      .toEqual(['pchain:bulk-120']);

    for (const wildcard of ['_', '%', 'bulk_', 'bulk%', '\\']) {
      expect((await listChains(db, { query: wildcard, limit: 20 })).total, wildcard).toBe(0);
    }
    const oversize = await listChains(db, {
      query: 'x'.repeat(PROCUREMENT_CHAIN_QUERY_MAX_LENGTH + 50), limit: 999, offset: -10,
    });
    expect(oversize.items.length).toBeLessThanOrEqual(100);
    expect(oversize.total).toBe(0);
    expect((await listChains(db, { limit: 0 })).items).toHaveLength(1);
    const negativeOffset = await listChains(db, { limit: 5, offset: -100 });
    const zeroOffset = await listChains(db, { limit: 5 });
    expect(negativeOffset.items.map(item => item.chainId)).toEqual(zeroOffset.items.map(item => item.chainId));
    expect((await listChains(db, { limit: 5, offset: Number.MAX_SAFE_INTEGER })).items).toEqual([]);
    expect((await listChains(db, { limit: Number.NaN, offset: Number.NaN })).items).toHaveLength(25);
  });

  it('searches and resolves brief options only from the currently published generation', async () => {
    const original = chains.find(chain => chain.chainId === 'pchain:w0107-275641');
    const replacement = chains.find(chain => chain.chainId === 'pchain:w6570-25007');
    if (!original || !replacement) throw new Error('Missing fixture chains');
    const oldChain = { ...original, title: { en: 'Legacy Zebra Old', fr: 'Ancienne zébra' } };
    await writeChain(db, oldChain, 'search-old');
    const oldPointer = await publishTestPointer(db, 'search-old', 1, [oldChain], null);
    const newChain = { ...replacement, title: { en: 'Current Zebra New', fr: 'Nouvelle zébra' } };
    await writeChain(db, newChain, 'search-new');
    const stagedChain = {
      ...replacement, chainId: 'pchain:staged-secret',
      title: { en: 'Staged Secret Zebra', fr: null },
    };
    await writeChain(db, stagedChain, 'search-staged');
    await publishTestPointer(db, 'search-new', 2, [newChain], oldPointer.generationId);

    expect((await listChains(db, { query: 'legacy zebra', limit: 20 })).total).toBe(0);
    expect((await listChains(db, { query: 'staged secret', limit: 20 })).total).toBe(0);
    expect((await listChains(db, { query: 'current zebra', limit: 20 })).items.map(item => item.chainId))
      .toEqual([replacement.chainId]);
    const options = await listChainOptionsByIds(db, [
      original.chainId, replacement.chainId, replacement.chainId, 'pchain:missing', 'x'.repeat(500),
    ]);
    expect(options).toEqual([{
      chainId: replacement.chainId,
      title: { en: 'Current Zebra New', fr: 'Nouvelle zébra' },
      action: { label: replacement.actionVerdict.label },
    }]);
  });

  it('keeps brief option lookups and filtered pages within D1 bind limits for many chains and organizations', async () => {
    await publishTestChains(db, chains);
    cloneChainRows(sqlite, TEST_GENERATION, 130);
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
    const filtered = await listChains(limited, { query: 'bulk', organizationId: 'org:dnd', limit: 100 });
    expect(filtered.total).toBe(0);
    const bulk = await listChains(limited, { query: 'bulk', limit: 100 });
    expect(bulk.items).toHaveLength(100);
    const ids = [
      ...Array.from({ length: 130 }, (_, index) => 'pchain:bulk-' + String(index).padStart(3, '0')),
      'pchain:bulk-000', 'pchain:not-there', 'x'.repeat(200),
    ];
    const options = await listChainOptionsByIds(limited, ids);
    expect(options).toHaveLength(130);
    expect(options[0]?.chainId).toBe('pchain:bulk-000');
    expect(options[129]?.chainId).toBe('pchain:bulk-129');
    expect(new Set(options.map(option => option.chainId)).size).toBe(130);
  });
});
