/**
 * Materialise the retained CanadaBuys 2026-11-29 read model into D1.
 *
 * The archive is never fetched here. The full input is extracted once from the
 * retained local archive by scripts/build-procurement-dnd-fixture.py; this
 * script builds the chains, writes the store and records a last-good pointer.
 *
 *   local (default):  node:sqlite file with the D1 schema
 *   --remote:         the same statements through `cf d1 query --batch`
 *
 * The local run is the gate. Remote is only attempted after the local counts and
 * idempotence pass.
 */
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Database, type Statement } from 'bun:sqlite';
import {
  buildProcurementChains, type ChainInput, type OrganizationIdentity, type OrganizationResolver,
} from '../src/procurement/chain';
import { PROCUREMENT_STALE_AFTER_HOURS } from '../src/procurement/stale';
import {
  beginProcurementGeneration, collectProcurementGarbage, migrateProcurementStore,
  procurementGenerationBeginStatement, procurementGenerationPublishStatements,
  procurementMaterializationWriteStatement, preserveProcurementChainIds, readProcurementChainIdentities,
  readProcurementMaterialization, renewProcurementGeneration, writeChain, writeProcurementMaterialization,
  type ProcurementChainIdentity, type ProcurementDatabase, type ProcurementMaterializationPointer,
  type ProcurementSqlValue, type ProcurementStatement,
} from '../src/procurement/store';

const ROOT = new URL('..', import.meta.url);
const DEFAULT_INPUT = new URL('tmp/procurement/dnd-full-input.json', ROOT);
const DEFAULT_ARCHIVE = new URL('data/corpus/canadabuys-procurement-links/2026-11-29/links-modern/consolidated.json', ROOT);
const DEFAULT_DB = new URL('.wrangler/procurement-materialize.sqlite', ROOT);
const DEFAULT_RECEIPT = new URL('docs/evidence/2026-12-05/procurement-materialization.json', ROOT);
const DEFAULT_DATABASE_ID = '8056b1a0-f858-4f89-a332-91f7f350eb7b';
const DEFAULT_ACCOUNT_ID = 'ad5ec479b9a421faa2ed06c3d1c2b23a';
const TABLES = [
  'procurement_chains', 'procurement_chain_editions', 'procurement_chain_awards', 'procurement_chain_proactive',
  'procurement_chain_roles', 'procurement_chain_changes', 'procurement_sources', 'procurement_materialization',
] as const;
const RESET_ORDER = [
  'procurement_chain_roles', 'procurement_chain_editions', 'procurement_chain_changes',
  'procurement_chain_awards', 'procurement_chain_proactive', 'procurement_chains',
  'procurement_sources', 'procurement_materialization', 'procurement_generations',
] as const;
const REMOTE_STAGING_LEASE_MS = 24 * 60 * 60 * 1000;
type Crosswalk = { id: string; nameEn: string; nameFr: string | null; names: string[] }[];
type FullInput = ChainInput & { label: string; organizations: Crosswalk };
type Counts = Record<(typeof TABLES)[number], number>;
type RunRecord = { pass: number; counts: Counts; pointer: ProcurementMaterializationPointer; durationMs: number };

type Args = {
  input: string; archive: string; db: string; receipt: string; asOf: string;
  dryRun: boolean; twice: boolean; reset: boolean; remote: boolean;
  databaseId: string; accountId: string; chunkBytes: number;
};

function parseArgs(argv: string[]): Args {
  const args: Args = {
    input: DEFAULT_INPUT.pathname, archive: DEFAULT_ARCHIVE.pathname, db: DEFAULT_DB.pathname,
    receipt: DEFAULT_RECEIPT.pathname, asOf: new Date().toISOString(), dryRun: false, twice: false,
    reset: false, remote: false, databaseId: DEFAULT_DATABASE_ID, accountId: DEFAULT_ACCOUNT_ID,
    chunkBytes: 100_000,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      const value = argv[++index];
      if (!value) throw new Error(`${arg} needs a value`);
      return value;
    };
    if (arg === '--input') args.input = next();
    else if (arg === '--archive') args.archive = next();
    else if (arg === '--db') args.db = next();
    else if (arg === '--receipt') args.receipt = next();
    else if (arg === '--as-of') args.asOf = next();
    else if (arg === '--database-id') args.databaseId = next();
    else if (arg === '--account-id') args.accountId = next();
    else if (arg === '--chunk-bytes') args.chunkBytes = Number(next());
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--twice') args.twice = true;
    else if (arg === '--reset') args.reset = true;
    else if (arg === '--remote') args.remote = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isSafeInteger(args.chunkBytes) || args.chunkBytes < 50_000) throw new Error('--chunk-bytes must be at least 50,000');
  return args;
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function key(value: string | null | undefined): string {
  return value ? value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') : '';
}

function resolverFrom(crosswalk: Crosswalk): OrganizationResolver {
  const index = new Map<string, OrganizationIdentity>();
  for (const org of crosswalk) {
    const identity = { id: org.id, nameEn: org.nameEn, nameFr: org.nameFr };
    for (const name of [org.nameEn, org.nameFr, ...org.names]) {
      const k = key(name);
      if (k) index.set(k, identity);
    }
  }
  return (name) => index.get(key(name.en)) ?? index.get(key(name.fr)) ?? null;
}

class LocalStatement implements ProcurementStatement {
  constructor(
    private readonly cache: Map<string, Statement>,
    private readonly db: Database,
    private readonly sql: string,
    private readonly values: ProcurementSqlValue[] = [],
  ) {}
  bind(...values: ProcurementSqlValue[]) { return new LocalStatement(this.cache, this.db, this.sql, values); }
  private prepared(): Statement {
    const cached = this.cache.get(this.sql);
    if (cached) return cached;
    const statement = this.db.prepare(this.sql);
    this.cache.set(this.sql, statement);
    return statement;
  }
  async first<T = Record<string, unknown>>() { return (this.prepared().get(...this.values) ?? null) as T | null; }
  async all<T = Record<string, unknown>>() { return { results: this.prepared().all(...this.values) as T[] }; }
  async run() {
    const result = this.prepared().run(...this.values) as { changes?: number };
    return { meta: { changes: Number(result.changes ?? 0) } };
  }
}

class LocalDatabase implements ProcurementDatabase {
  private readonly cache = new Map<string, Statement>();
  constructor(private readonly db: Database) {}
  prepare(sql: string): ProcurementStatement { return new LocalStatement(this.cache, this.db, sql); }
  exec(sql: string): void { this.db.exec(sql); }
}

type Captured = { sql: string; values: ProcurementSqlValue[] };

function literal(value: ProcurementSqlValue): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  return "'" + value.replace(/'/g, "''") + "'";
}

function inline(sql: string, values: ProcurementSqlValue[]): string {
  let index = 0;
  const output = sql.replace(/\?/gu, () => {
    if (index >= values.length) throw new Error('Statement has more placeholders than values.');
    return literal(values[index++]);
  });
  if (index !== values.length) throw new Error(`Statement has ${values.length - index} unused values.`);
  return output;
}

function cfRun(args: string[], accountId: string, stdinFile?: string) {
  const result = spawnSync('cf', ['-q', ...args], {
    cwd: ROOT.pathname,
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: accountId },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) throw new Error('cf failed: ' + (result.stderr || result.stdout).slice(0, 1000));
  const output = (result.stdout ?? '').trim();
  if (!output.startsWith('[')) throw new Error('cf returned no JSON: ' + output.slice(0, 500));
  const parsed = JSON.parse(output) as { success?: boolean; results?: Record<string, unknown>[] };
  if (!Array.isArray(parsed)) throw new Error('cf returned a non-array result.');
  for (const item of parsed) if (item.success !== true) throw new Error('D1 refused a statement: ' + JSON.stringify(item).slice(0, 1000));
  return parsed;
  void stdinFile;
}

function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

async function cfBatch(databaseId: string, accountId: string, sql: string): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'procurement-materialize-'));
  const file = join(directory, 'batch.json');
  try {
    await writeFile(file, JSON.stringify([{ sql }]));
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        cfRun(['d1', 'query', databaseId, '--batch', '@' + file], accountId);
        return;
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : String(error);
        if (!/fetch failed|Envelope Error|429|5\d\d|timeout/i.test(message) || attempt === 2) break;
        sleepSync(500 * 2 ** attempt);
      }
    }
    throw lastError;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function cfCounts(databaseId: string, accountId: string, generationId: string): Counts {
  const counts = {} as Counts;
  for (const table of TABLES) {
    const parsed = cfRun(['d1', 'query', databaseId, '--sql',
      `SELECT count(*) AS n FROM ${table} WHERE generation_id=${literal(generationId)}`], accountId);
    const rows = parsed[0]?.results ?? [];
    counts[table] = Number((rows[0] as { n?: number } | undefined)?.n ?? 0);
  }
  return counts;
}

function cfMaterialization(databaseId: string, accountId: string): ProcurementMaterializationPointer | null {
  const parsed = cfRun(['d1', 'query', databaseId, '--sql', 'SELECT * FROM procurement_materialization WHERE id=1'], accountId);
  const row = parsed[0]?.results?.[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    generation: Number(row['generation']), generationId: String(row['generation_id'] ?? ''),
    asOf: String(row['as_of']), archiveSha256: String(row['archive_sha256']),
    archiveObservedAt: String(row['archive_observed_at']), chainCount: Number(row['chain_count']),
    tenderCount: Number(row['tender_count']), awardCount: Number(row['award_count']),
    proactiveCount: Number(row['proactive_count']), completedAt: String(row['completed_at']),
  };
}

function cfChainIdentities(databaseId: string, accountId: string, generationId: string): ProcurementChainIdentity[] {
  const generation = literal(generationId);
  const chainRows = cfRun(['d1', 'query', databaseId, '--sql',
    `SELECT canonical_chain_id, solicitation_number FROM procurement_chains WHERE generation_id=${generation}`], accountId);
  const identities = new Map<string, ProcurementChainIdentity>();
  for (const raw of chainRows[0]?.results ?? []) {
    const row = raw as { canonical_chain_id: string; solicitation_number: string | null };
    identities.set(row.canonical_chain_id, {
      chainId: row.canonical_chain_id, solicitationNumber: row.solicitation_number, sourceRecordIds: [], referenceNumbers: [],
    });
  }
  for (const table of ['procurement_chain_editions', 'procurement_chain_awards'] as const) {
    const result = cfRun(['d1', 'query', databaseId, '--sql',
      `SELECT canonical_chain_id, reference_number, citation_json FROM ${table} WHERE generation_id=${generation}`], accountId);
    for (const raw of result[0]?.results ?? []) {
      const row = raw as { canonical_chain_id: string; reference_number: string; citation_json: string };
      const identity = identities.get(row.canonical_chain_id);
      if (!identity) throw new Error(`Procurement identity evidence has no chain: ${row.canonical_chain_id}.`);
      const citation = JSON.parse(row.citation_json) as { source?: unknown; recordId?: unknown };
      if (typeof citation.source !== 'string' || typeof citation.recordId !== 'string') {
        throw new Error(`Procurement identity evidence is incomplete for ${row.canonical_chain_id}.`);
      }
      identity.sourceRecordIds.push(citation.source + '\u0000' + citation.recordId);
      identity.referenceNumbers.push(row.reference_number);
    }
  }
  return [...identities.values()];
}

class RemoteStatement implements ProcurementStatement {
  constructor(private readonly parent: RemoteDatabase, private readonly sql: string, private readonly values: ProcurementSqlValue[] = []) {}
  bind(...values: ProcurementSqlValue[]) { return new RemoteStatement(this.parent, this.sql, values); }
  async first<T = Record<string, unknown>>(): Promise<T | null> { throw new Error('Remote materialiser is write-only.'); }
  async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> { throw new Error('Remote materialiser is write-only.'); }
  async run() { await this.parent.enqueue({ sql: this.sql, values: this.values }); return { meta: { changes: 0 } }; }
}

class RemoteDatabase implements ProcurementDatabase {
  private pending: Captured[] = [];
  private bytes = 0;
  constructor(private readonly databaseId: string, private readonly accountId: string, private readonly chunkBytes: number) {}
  prepare(sql: string): ProcurementStatement { return new RemoteStatement(this, sql); }
  async batch(statements: ProcurementStatement[]): Promise<unknown[]> {
    for (const statement of statements) {
      if (!(statement instanceof RemoteStatement)) throw new Error('Unexpected statement type.');
      await this.enqueue((statement as unknown as { sql: string; values: ProcurementSqlValue[] }));
    }
    return [];
  }
  async enqueue(statement: Captured): Promise<void> {
    this.pending.push(statement);
    this.bytes += statement.sql.length + 64;
    if (this.bytes >= this.chunkBytes) await this.flush();
  }
  async flush(): Promise<void> {
    if (!this.pending.length) return;
    const sql = this.pending.map(statement => inline(statement.sql, statement.values)).join(';\n');
    const count = this.pending.length;
    this.pending = [];
    this.bytes = 0;
    console.error(`[materialise] batch ${count} statements, ${sql.length} bytes`);
    await cfBatch(this.databaseId, this.accountId, sql);
  }
}

async function localCounts(db: ProcurementDatabase, generationId: string): Promise<Counts> {
  const counts = {} as Counts;
  for (const table of TABLES) {
    const row = await db.prepare(`SELECT count(*) AS n FROM ${table} WHERE generation_id=?`)
      .bind(generationId).first<{ n: number }>();
    counts[table] = Number(row?.n ?? 0);
  }
  return counts;
}

function assertCounts(counts: Counts, expected: { chains: number; tenders: number; awards: number; proactive: number }) {
  const checks: [string, number, number][] = [
    ['chains', counts.procurement_chains, expected.chains],
    ['editions', counts.procurement_chain_editions, expected.tenders],
    ['awards', counts.procurement_chain_awards, expected.awards],
    ['proactive', counts.procurement_chain_proactive, expected.proactive],
  ];
  for (const [label, actual, wanted] of checks) {
    if (actual !== wanted) throw new Error(`Count mismatch for ${label}: wrote ${actual}, expected ${wanted}.`);
  }
}

async function writeAll(db: ProcurementDatabase, chains: ReturnType<typeof buildProcurementChains>, generationId: string,
  renew?: () => Promise<void>) {
  for (const [index, chain] of chains.entries()) {
    if (index % 500 === 0) console.error(`[materialise] chain ${index}/${chains.length} ${chain.chainId}`);
    if (renew) await renew();
    await writeChain(db, chain, generationId);
  }
}

function pointerFor(args: Args, archiveSha: string, observedAt: string, counts: Counts,
  generation: number, generationId: string): ProcurementMaterializationPointer {
  return {
    generation,
    generationId,
    asOf: args.asOf,
    archiveSha256: archiveSha,
    archiveObservedAt: observedAt,
    chainCount: counts.procurement_chains,
    tenderCount: counts.procurement_chain_editions,
    awardCount: counts.procurement_chain_awards,
    proactiveCount: counts.procurement_chain_proactive,
    completedAt: new Date().toISOString(),
  };
}

async function runRemoteStatements(remote: RemoteDatabase, statements: ProcurementStatement[]): Promise<void> {
  for (const statement of statements) {
    if (!(statement instanceof RemoteStatement)) throw new Error('Unexpected statement type.');
    await remote.enqueue(statement as unknown as { sql: string; values: ProcurementSqlValue[] });
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.reset && args.remote) {
    throw new Error('--reset is only supported for the local materializer; staged-generation GC retires superseded remote generations.');
  }
  const inputBytes = await readFile(args.input);
  const input = JSON.parse(inputBytes.toString('utf8')) as FullInput;
  const archiveBytes = await readFile(args.archive);
  const archiveSha = sha256(archiveBytes);
  const resolver = resolverFrom(input.organizations);
  const chains = buildProcurementChains(input, { asOf: args.asOf, resolver, staleAfterHours: PROCUREMENT_STALE_AFTER_HOURS });
  const attachedProactive = chains.reduce((sum, chain) => sum + chain.contractHistory.proactive.length, 0);
  const expected = {
    chains: chains.length,
    tenders: input.tenderNotices.length,
    awards: input.awardNotices.length,
    proactive: input.proactiveContracts.length,
    attachedProactive,
  };

  const base = {
    schemaVersion: 1,
    ticket: 'P2.7 procurement materialiser',
    asOf: args.asOf,
    archive: { path: args.archive, sha256: archiveSha, observedAt: input.observedAt },
    input: { path: args.input, sha256: sha256(inputBytes), bytes: inputBytes.byteLength },
    expected,
    notes: expected.proactive === expected.attachedProactive ? [] : [
      `${expected.proactive - expected.attachedProactive} proactive row(s) carry a placeholder procurement id (N/A) and cannot be attached to a chain; ${expected.attachedProactive} are stored.`,
    ],
    runs: [] as RunRecord[],
  };

  if (args.dryRun) {
    const receipt = { ...base, mode: 'dry-run', idempotent: null, lastGood: null,
      notes: ['No database was opened. Run without --dry-run to materialise.'] };
    await mkdir(dirname(args.receipt), { recursive: true });
    await writeFile(args.receipt, JSON.stringify(receipt, null, 2) + '\n');
    console.log(JSON.stringify({ mode: 'dry-run', expected, receipt: args.receipt }, null, 2));
    return;
  }

  const runs: RunRecord[] = [];
  if (args.remote) {
    const remote = new RemoteDatabase(args.databaseId, args.accountId, args.chunkBytes);
    for (let pass = 1; pass <= (args.twice ? 2 : 1); pass += 1) {
      const started = Date.now();
      const previous = cfMaterialization(args.databaseId, args.accountId);
      const generationId = randomUUID();
      const identities = previous ? cfChainIdentities(args.databaseId, args.accountId, previous.generationId) : [];
      const materializedChains = preserveProcurementChainIds(chains, identities);
      const stagedAt = new Date();
      const begin = procurementGenerationBeginStatement(remote, generationId, stagedAt, REMOTE_STAGING_LEASE_MS) as unknown as {
        sql: string; values: ProcurementSqlValue[];
      };
      await remote.enqueue({ sql: begin.sql, values: begin.values });
      await writeAll(remote, materializedChains, generationId);
      await remote.flush();
      const counts = cfCounts(args.databaseId, args.accountId, generationId);
      assertCounts(counts, { chains: expected.chains, tenders: expected.tenders, awards: expected.awards, proactive: expected.attachedProactive });
      const pointer = pointerFor(args, archiveSha, input.observedAt, counts,
        (previous?.generation ?? 0) + 1, generationId);
      const statement = procurementMaterializationWriteStatement(remote, pointer, previous?.generationId ?? null,
        { requireStagedLeaseAt: new Date() }) as unknown as { sql: string; values: ProcurementSqlValue[] };
      await remote.enqueue({ sql: statement.sql, values: statement.values });
      await remote.flush();
      const published = cfMaterialization(args.databaseId, args.accountId);
      if (published?.generationId !== generationId) throw new Error('D1 did not publish the staged procurement generation.');
      await runRemoteStatements(remote, procurementGenerationPublishStatements(remote, pointer,
        previous?.generationId ?? null, pointer.completedAt));
      await remote.flush();
      counts.procurement_materialization = 1;
      runs.push({ pass, counts, pointer, durationMs: Date.now() - started });
    }
  } else {
    await mkdir(dirname(args.db), { recursive: true });
    const sqlite = new Database(args.db, { create: true });
    const db = new LocalDatabase(sqlite);
    try {
      const existingReadModel = await db.prepare(`SELECT name FROM sqlite_master
        WHERE type='table' AND name='procurement_chains'`).first<{ name: string }>();
      if (existingReadModel) {
        try {
          await db.prepare('SELECT generation_id FROM procurement_chains LIMIT 0').all();
        } catch {
          sqlite.exec(await readFile(new URL('../migrations/0016_procurement_generations.sql', import.meta.url), 'utf8'));
        }
      }
      migrateProcurementStore(db);
      if (!args.reset) await collectProcurementGarbage(db, { now: new Date() });
      for (let pass = 1; pass <= (args.twice ? 2 : 1); pass += 1) {
        const started = Date.now();
        let previous: ProcurementMaterializationPointer | null = null;
        let pointer: ProcurementMaterializationPointer;
        let counts: Counts;
        const generationId = randomUUID();
        sqlite.exec('BEGIN IMMEDIATE');
        try {
          if (args.reset && pass === 1) {
            for (const table of RESET_ORDER) sqlite.exec(`DELETE FROM ${table}`);
            previous = null;
          } else {
            previous = await readProcurementMaterialization(db);
          }
          const identities = previous ? await readProcurementChainIdentities(db, previous.generationId) : [];
          const materializedChains = preserveProcurementChainIds(chains, identities);
          await beginProcurementGeneration(db, generationId, new Date());
          await writeAll(db, materializedChains, generationId,
            () => renewProcurementGeneration(db, generationId, new Date()));
          counts = await localCounts(db, generationId);
          assertCounts(counts, { chains: expected.chains, tenders: expected.tenders, awards: expected.awards, proactive: expected.attachedProactive });
          pointer = pointerFor(args, archiveSha, input.observedAt, counts,
            (previous?.generation ?? 0) + 1, generationId);
          await writeProcurementMaterialization(db, pointer, previous?.generationId ?? null);
          sqlite.exec('COMMIT');
        }
        catch (error) { sqlite.exec('ROLLBACK'); throw error; }
        counts.procurement_materialization = 1;
        runs.push({ pass, counts, pointer, durationMs: Date.now() - started });
      }
    } finally {
      sqlite.close();
    }
  }

  const dataCounts = (counts: Counts) => {
    const { procurement_materialization: _pointer, ...data } = counts;
    return data;
  };
  const idempotent = runs.length < 2
    ? null
    : JSON.stringify(dataCounts(runs[0]!.counts)) === JSON.stringify(dataCounts(runs[1]!.counts));
  if (args.twice && idempotent !== true) throw new Error('Second pass changed the table counts.');
  const lastGood = runs.at(-1)?.pointer ?? null;
  const receipt = { ...base, mode: args.remote ? 'remote' : 'local', idempotent, lastGood, runs };
  await mkdir(dirname(args.receipt), { recursive: true });
  await writeFile(args.receipt, JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify({
    mode: receipt.mode, expected, runs: runs.map(run => ({ pass: run.pass, counts: run.counts, durationMs: run.durationMs })),
    idempotent, lastGood, receipt: args.receipt,
  }, null, 2));
}

await main();
