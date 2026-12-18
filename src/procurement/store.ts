import { z } from 'zod';
import {
  chainCoverageSchema, chainListItemSchema, chainPageSchema, normalizeReference, normalizeSolicitation, procurementChainSchema, publicCoverageFor, toChainPage,
  type ChainListItem, type ChainListResult, type ProcurementChain, type ProcurementRole,
} from './chain';

/**
 * The procurement read-model store.
 *
 * This is a materialised read model, not the acquisition archive. The chain
 * tables are rebuilt from the retained replay and are safe to truncate. The
 * source receipts are kept so every displayed number can name the bytes it
 * came from.
 *
 * The shape follows the corpus tables: SQLite/D1, scalar columns for filtering,
 * JSON for nested record detail, and the change log as its own table. It is
 * deliberately not a normalised procurement system of record. The publisher's
 * export is the record; this is the index the product reads.
 */

export type ProcurementSqlValue = string | number | null;

export interface ProcurementStatement {
  bind(...values: ProcurementSqlValue[]): ProcurementStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta?: { changes?: number } }>;
}

export interface ProcurementDatabase {
  prepare(sql: string): ProcurementStatement;
  batch?(statements: ProcurementStatement[]): Promise<unknown[]>;
  exec?(sql: string): void;
}

const stageSql = "('open','closing-soon','closed','awarded','cancelled','planned','unknown')";
const roleSql = "('buyer','contracting-authority','end-user')";
const changeSql = "('published','closing-date','requirement','notice-type','status','cancellation','re-tender','award')";

export const PROCUREMENT_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS procurement_sources (
  generation_id TEXT NOT NULL,
  source_url   TEXT PRIMARY KEY,
  canonical_source_url TEXT NOT NULL,
  collection   TEXT NOT NULL,
  sha256       TEXT NOT NULL,
  bytes        INTEGER NOT NULL,
  observed_at  TEXT NOT NULL,
  cadence      TEXT NOT NULL CHECK (cadence IN ('daily','weekly','quarterly','unknown'))
);
CREATE INDEX IF NOT EXISTS idx_procurement_sources_generation ON procurement_sources (generation_id, canonical_source_url);

CREATE TABLE IF NOT EXISTS procurement_chains (
  generation_id         TEXT NOT NULL,
  chain_id              TEXT PRIMARY KEY,
  canonical_chain_id    TEXT NOT NULL,
  solicitation_number   TEXT,
  title_json            TEXT NOT NULL,
  stage                 TEXT NOT NULL CHECK (stage IN ${stageSql}),
  closing_at            TEXT,
  days_to_close         INTEGER,
  edition_order_anomaly INTEGER NOT NULL DEFAULT 0,
  edition_count         INTEGER NOT NULL,
  change_count          INTEGER NOT NULL,
  diff_state            TEXT NOT NULL,
  observation_state     TEXT NOT NULL,
  observation_note_json TEXT,
  latest_change_json    TEXT,
  action_verdict_json   TEXT NOT NULL,
  money_json            TEXT,
  organizations_json    TEXT NOT NULL,
  contract_history_json TEXT NOT NULL,
  coverage_json         TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_procurement_chains_generation_stage ON procurement_chains (generation_id, stage, closing_at);
CREATE INDEX IF NOT EXISTS idx_procurement_chains_generation_changed ON procurement_chains (generation_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_procurement_chains_stage ON procurement_chains (stage, closing_at);
CREATE INDEX IF NOT EXISTS idx_procurement_chains_changed ON procurement_chains (updated_at DESC);
-- The public front door can order by soonest closing date. The stage index
-- leads with stage, so it cannot serve that order on its own.
CREATE INDEX IF NOT EXISTS idx_procurement_chains_closing ON procurement_chains (closing_at);

CREATE TABLE IF NOT EXISTS procurement_chain_roles (
  generation_id TEXT NOT NULL,
  chain_id      TEXT NOT NULL,
  canonical_chain_id TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ${roleSql}),
  org_id        TEXT NOT NULL,
  name_en       TEXT NOT NULL,
  name_fr       TEXT,
  resolved      INTEGER NOT NULL,
  basis         TEXT NOT NULL,
  citation_json TEXT NOT NULL,
  PRIMARY KEY (chain_id, role, org_id)
);
CREATE INDEX IF NOT EXISTS idx_procurement_chain_roles_generation_org ON procurement_chain_roles (generation_id, org_id, role);
CREATE INDEX IF NOT EXISTS idx_procurement_chain_roles_generation_chain ON procurement_chain_roles (generation_id, chain_id);

CREATE TABLE IF NOT EXISTS procurement_chain_editions (
  generation_id    TEXT NOT NULL,
  chain_id         TEXT NOT NULL,
  canonical_chain_id TEXT NOT NULL,
  reference_number TEXT NOT NULL,
  amendment_number TEXT NOT NULL,
  published_at     TEXT NOT NULL,
  amended_at       TEXT,
  title_en         TEXT NOT NULL,
  title_fr         TEXT,
  closing_at       TEXT,
  status_en        TEXT,
  notice_type_en   TEXT,
  notice_type_fr   TEXT,
  notice_url       TEXT,
  citation_json    TEXT NOT NULL,
  PRIMARY KEY (chain_id, reference_number, amendment_number)
);
CREATE INDEX IF NOT EXISTS idx_procurement_chain_editions_generation_chain ON procurement_chain_editions (generation_id, chain_id, published_at);

CREATE TABLE IF NOT EXISTS procurement_chain_changes (
  generation_id TEXT NOT NULL,
  change_id     TEXT PRIMARY KEY,
  canonical_change_id TEXT NOT NULL,
  chain_id      TEXT NOT NULL,
  canonical_chain_id TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ${changeSql}),
  field         TEXT NOT NULL,
  before_json   TEXT,
  after_json    TEXT,
  changed_at    TEXT NOT NULL,
  from_json     TEXT,
  to_json       TEXT NOT NULL,
  significance  TEXT NOT NULL CHECK (significance IN ('high','medium','low')),
  delta_days    INTEGER,
  provenance    TEXT NOT NULL CHECK (provenance IN ('buyer','publisher','our-record')),
  summary_json  TEXT NOT NULL,
  citation_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_procurement_chain_changes_generation_chain ON procurement_chain_changes (generation_id, chain_id, changed_at DESC);

CREATE TABLE IF NOT EXISTS procurement_chain_awards (
  generation_id    TEXT NOT NULL,
  award_id         TEXT PRIMARY KEY,
  canonical_award_id TEXT NOT NULL,
  chain_id         TEXT NOT NULL,
  canonical_chain_id TEXT NOT NULL,
  contract_number  TEXT NOT NULL,
  reference_number TEXT NOT NULL,
  amendment_number TEXT NOT NULL,
  awarded_at       TEXT,
  date_anomaly     INTEGER NOT NULL DEFAULT 0,
  amount           REAL,
  currency         TEXT,
  citation_json    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_procurement_chain_awards_generation_chain ON procurement_chain_awards (generation_id, chain_id, contract_number);

CREATE TABLE IF NOT EXISTS procurement_chain_proactive (
  generation_id    TEXT NOT NULL,
  chain_id         TEXT NOT NULL,
  canonical_chain_id TEXT NOT NULL,
  reference_number TEXT NOT NULL,
  procurement_id   TEXT NOT NULL,
  vendor_name      TEXT NOT NULL,
  contract_value   REAL,
  original_value   REAL,
  amendment_value  REAL,
  contract_date    TEXT,
  reporting_period TEXT NOT NULL,
  description_en   TEXT,
  description_fr   TEXT,
  citation_json    TEXT NOT NULL,
  PRIMARY KEY (chain_id, reference_number)
);
CREATE INDEX IF NOT EXISTS idx_procurement_chain_proactive_generation_chain ON procurement_chain_proactive (generation_id, chain_id, reporting_period);

CREATE TABLE IF NOT EXISTS procurement_materialization (
  id                   INTEGER PRIMARY KEY CHECK (id = 1),
  generation           INTEGER NOT NULL,
  generation_id        TEXT NOT NULL,
  as_of                TEXT NOT NULL,
  archive_sha256       TEXT NOT NULL,
  archive_observed_at  TEXT NOT NULL,
  chain_count          INTEGER NOT NULL,
  tender_count         INTEGER NOT NULL,
  award_count          INTEGER NOT NULL,
  proactive_count      INTEGER NOT NULL,
  completed_at         TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS procurement_generations (
  generation_id    TEXT PRIMARY KEY,
  state            TEXT NOT NULL CHECK (state IN ('staging','published')),
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  lease_expires_at TEXT,
  published_at     TEXT,
  superseded_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_procurement_generations_state ON procurement_generations (state, lease_expires_at);
CREATE INDEX IF NOT EXISTS idx_procurement_generations_superseded ON procurement_generations (state, superseded_at);
`;

function json<T>(value: unknown): T {
  return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}

function bool(value: unknown): boolean {
  return value === 1 || value === true;
}

function flag(value: boolean): number {
  return value ? 1 : 0;
}

/** Preserve canonical IDs while keeping each generation's legacy unique keys collision-free. */
function generationStorageKey(generationId: string, value: string): string {
  return generationId.length + ':' + generationId + ':' + value;
}

async function runAll(db: ProcurementDatabase, statements: ProcurementStatement[]): Promise<void> {
  if (db.batch) {
    await db.batch(statements);
    return;
  }
  for (const statement of statements) await statement.run();
}

export async function migrateProcurementStore(db: ProcurementDatabase): Promise<void> {
  if (db.exec) {
    db.exec(PROCUREMENT_SCHEMA_SQL);
    return;
  }
  for (const statement of PROCUREMENT_SCHEMA_SQL.split(';').map(item => item.trim()).filter(Boolean)) {
    await db.prepare(statement).run();
  }
}


export type ProcurementMaterializationPointer = {
  generation: number;
  generationId: string;
  asOf: string;
  archiveSha256: string;
  archiveObservedAt: string;
  chainCount: number;
  tenderCount: number;
  awardCount: number;
  proactiveCount: number;
  completedAt: string;
};

export const PROCUREMENT_GENERATION_LEASE_MS = 15 * 60 * 1000;
export const PROCUREMENT_GENERATION_RETENTION_MS = 60 * 60 * 1000;

export type ProcurementMaterializationWriteOptions = {
  /** Timestamp recorded on the generation registry. Defaults to pointer.completedAt. */
  publishedAt?: string;
  /** Require the generation to still hold an unexpired staging lease at this instant. */
  requireStagedLeaseAt?: Date;
};

/** Prepare the single-statement compare-and-swap which publishes a complete generation. */
export function procurementMaterializationWriteStatement(
  db: ProcurementDatabase,
  pointer: ProcurementMaterializationPointer,
  expectedGenerationId: string | null,
  options: Pick<ProcurementMaterializationWriteOptions, 'requireStagedLeaseAt'> = {},
): ProcurementStatement {
  if (!pointer.generationId) throw new Error('A procurement generation id is required.');
  const values = [pointer.generation, pointer.generationId, pointer.asOf, pointer.archiveSha256,
    pointer.archiveObservedAt, pointer.chainCount, pointer.tenderCount, pointer.awardCount,
    pointer.proactiveCount, pointer.completedAt] as const;
  const leaseIso = options.requireStagedLeaseAt?.toISOString();
  const leaseGuard = leaseIso
    ? ` AND EXISTS (SELECT 1 FROM procurement_generations g
        WHERE g.generation_id=? AND g.state='staging' AND g.lease_expires_at IS NOT NULL AND g.lease_expires_at > ?)`
    : '';
  if (expectedGenerationId === null) {
    return db.prepare(`INSERT INTO procurement_materialization
      (id, generation, generation_id, as_of, archive_sha256, archive_observed_at, chain_count, tender_count,
       award_count, proactive_count, completed_at)
      SELECT 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM procurement_materialization WHERE id=1)${leaseGuard}`)
      .bind(...values, ...(leaseIso ? [pointer.generationId, leaseIso] : []));
  }
  return db.prepare(`UPDATE procurement_materialization SET generation=?, generation_id=?, as_of=?,
      archive_sha256=?, archive_observed_at=?, chain_count=?, tender_count=?, award_count=?,
      proactive_count=?, completed_at=? WHERE id=1 AND generation_id=?${leaseGuard}`)
    .bind(...values, expectedGenerationId, ...(leaseIso ? [pointer.generationId, leaseIso] : []));
}

/** The pointer is written only after a complete run whose counts were verified. */
export async function writeProcurementMaterialization(
  db: ProcurementDatabase,
  pointer: ProcurementMaterializationPointer,
  expectedGenerationId: string | null,
  options: ProcurementMaterializationWriteOptions = {},
): Promise<void> {
  const result = await procurementMaterializationWriteStatement(db, pointer, expectedGenerationId, options).run();
  if (result.meta?.changes !== 1) throw new Error('Procurement materialization pointer changed before publication.');
  const stamp = options.publishedAt ?? pointer.completedAt;
  await runAll(db, procurementGenerationPublishStatements(db, pointer, expectedGenerationId, stamp));
}

export function procurementGenerationPublishStatements(
  db: ProcurementDatabase,
  pointer: ProcurementMaterializationPointer,
  expectedGenerationId: string | null,
  stamp: string,
): ProcurementStatement[] {
  const statements = [db.prepare(`INSERT INTO procurement_generations
    (generation_id, state, created_at, updated_at, lease_expires_at, published_at, superseded_at)
    VALUES (?, 'published', ?, ?, NULL, ?, NULL)
    ON CONFLICT(generation_id) DO UPDATE SET
      state='published', updated_at=excluded.updated_at, lease_expires_at=NULL,
      published_at=excluded.published_at, superseded_at=NULL`)
    .bind(pointer.generationId, stamp, stamp, stamp)];
  if (expectedGenerationId && expectedGenerationId !== pointer.generationId) {
    // If this is a rollback over a briefly published generation, convert any
    // leftover staging row to a superseded published row so readers keep grace.
    statements.push(db.prepare(`UPDATE procurement_generations SET state='published',
        published_at=COALESCE(published_at, ?), superseded_at=COALESCE(superseded_at, ?),
        lease_expires_at=NULL, updated_at=? WHERE generation_id=?`)
      .bind(stamp, stamp, stamp, expectedGenerationId));
  }
  return statements;
}

export function procurementGenerationBeginStatement(
  db: ProcurementDatabase,
  generationId: string,
  now: Date,
  leaseMs = PROCUREMENT_GENERATION_LEASE_MS,
): ProcurementStatement {
  if (!generationId) throw new Error('A procurement generation id is required.');
  const stamp = now.toISOString();
  const expiry = new Date(now.getTime() + leaseMs).toISOString();
  return db.prepare(`INSERT INTO procurement_generations
    (generation_id, state, created_at, updated_at, lease_expires_at, published_at, superseded_at)
    VALUES (?, 'staging', ?, ?, ?, NULL, NULL)`)
    .bind(generationId, stamp, stamp, expiry);
}

export async function beginProcurementGeneration(
  db: ProcurementDatabase,
  generationId: string,
  now: Date,
  leaseMs = PROCUREMENT_GENERATION_LEASE_MS,
): Promise<void> {
  const result = await procurementGenerationBeginStatement(db, generationId, now, leaseMs).run();
  if (result.meta?.changes !== 1) throw new Error('Could not register the staged procurement generation.');
}

export class ProcurementGenerationLeaseError extends Error {
  constructor(generationId: string) {
    super(`Procurement generation ${generationId} lease expired or was reclaimed.`);
    this.name = 'ProcurementGenerationLeaseError';
  }
}

export function procurementGenerationRenewStatement(
  db: ProcurementDatabase,
  generationId: string,
  now: Date,
  leaseMs = PROCUREMENT_GENERATION_LEASE_MS,
): ProcurementStatement {
  const stamp = now.toISOString();
  const expiry = new Date(now.getTime() + leaseMs).toISOString();
  return db.prepare(`UPDATE procurement_generations SET lease_expires_at=?, updated_at=?
    WHERE generation_id=? AND state='staging'
      AND lease_expires_at IS NOT NULL AND lease_expires_at > ?`)
    .bind(expiry, stamp, generationId, stamp);
}

/** Extend a staging lease; an expired or reclaimed lease cannot be resurrected. */
export async function renewProcurementGeneration(
  db: ProcurementDatabase,
  generationId: string,
  now: Date,
  leaseMs = PROCUREMENT_GENERATION_LEASE_MS,
): Promise<void> {
  const result = await procurementGenerationRenewStatement(db, generationId, now, leaseMs).run();
  if (result.meta?.changes !== 1) throw new ProcurementGenerationLeaseError(generationId);
}

const PROCUREMENT_DATA_TABLES = [
  'procurement_chain_roles', 'procurement_chain_editions', 'procurement_chain_changes',
  'procurement_chain_awards', 'procurement_chain_proactive', 'procurement_chains',
  'procurement_sources',
] as const;

/** Delete an unpublished staged generation immediately after a failed run. */
export async function discardStagedProcurementGeneration(
  db: ProcurementDatabase,
  generationId: string,
): Promise<boolean> {
  const row = await db.prepare('SELECT state FROM procurement_generations WHERE generation_id=?')
    .bind(generationId).first<{ state: string }>();
  if (row?.state !== 'staging') return false;
  const pointer = await readProcurementMaterialization(db);
  if (pointer?.generationId === generationId) return false;
  const statements: ProcurementStatement[] = [
    ...PROCUREMENT_DATA_TABLES.map(table => db.prepare(`DELETE FROM ${table} WHERE generation_id=?`).bind(generationId)),
    db.prepare(`DELETE FROM procurement_generations WHERE generation_id=? AND state='staging'`).bind(generationId),
  ];
  await runAll(db, statements);
  return true;
}

export type ProcurementGenerationGcOptions = {
  now: Date;
  retentionMs?: number;
};

export type ProcurementGenerationGcResult = {
  deleted: string[];
  superseded: string[];
};

/**
 * Concurrency-safe staged-generation garbage collection.
 *
 * Only generations that are not the published pointer are considered. A
 * staging generation is protected by its unexpired lease; a superseded
 * published generation is retained for the reader grace window. Unknown
 * generations in the data tables are adopted as retired published generations
 * and cleaned on a later pass rather than deleted immediately.
 */
export async function collectProcurementGarbage(
  db: ProcurementDatabase,
  options: ProcurementGenerationGcOptions,
): Promise<ProcurementGenerationGcResult> {
  const nowIso = options.now.toISOString();
  const retentionMs = options.retentionMs ?? PROCUREMENT_GENERATION_RETENTION_MS;
  const cutoffIso = new Date(options.now.getTime() - retentionMs).toISOString();
  const pointer = await readProcurementMaterialization(db);
  const currentId = pointer?.generationId ?? null;
  const rows = await db.prepare(`SELECT generation_id, state, lease_expires_at, published_at, superseded_at
    FROM procurement_generations`).all<{
      generation_id: string; state: string; lease_expires_at: string | null;
      published_at: string | null; superseded_at: string | null;
    }>();
  const registry = new Map(rows.results.map(row => [row.generation_id, { ...row }]));

  if (currentId) {
    const current = registry.get(currentId);
    if (!current) {
      const stamp = pointer?.completedAt || nowIso;
      await db.prepare(`INSERT OR IGNORE INTO procurement_generations
        (generation_id, state, created_at, updated_at, lease_expires_at, published_at, superseded_at)
        VALUES (?, 'published', ?, ?, NULL, ?, NULL)`)
        .bind(currentId, stamp, stamp, stamp).run();
      registry.set(currentId, { generation_id: currentId, state: 'published', lease_expires_at: null,
        published_at: stamp, superseded_at: null });
    } else if (current.state !== 'published' || current.superseded_at !== null) {
      const stamp = pointer?.completedAt || nowIso;
      await db.prepare(`UPDATE procurement_generations SET state='published',
          published_at=COALESCE(published_at, ?), superseded_at=NULL,
          lease_expires_at=NULL, updated_at=? WHERE generation_id=?`)
        .bind(stamp, nowIso, currentId).run();
      current.state = 'published';
      current.superseded_at = null;
      current.lease_expires_at = null;
      if (!current.published_at) current.published_at = stamp;
    }
  }

  const dataGenerations = new Set<string>();
  for (const table of PROCUREMENT_DATA_TABLES) {
    const found = await db.prepare(`SELECT DISTINCT generation_id FROM ${table}`).all<{ generation_id: string }>();
    for (const row of found.results) dataGenerations.add(row.generation_id);
  }
  for (const generationId of dataGenerations) {
    if (generationId === currentId || registry.has(generationId)) continue;
    await db.prepare(`INSERT OR IGNORE INTO procurement_generations
      (generation_id, state, created_at, updated_at, lease_expires_at, published_at, superseded_at)
      VALUES (?, 'published', ?, ?, NULL, NULL, NULL)`)
      .bind(generationId, nowIso, nowIso).run();
    registry.set(generationId, { generation_id: generationId, state: 'published',
      lease_expires_at: null, published_at: null, superseded_at: null });
  }

  const superseded: string[] = [];
  const justSuperseded = new Set<string>();
  for (const row of registry.values()) {
    if (row.generation_id === currentId) continue;
    if (row.state === 'published' && row.superseded_at === null) {
      await db.prepare(`UPDATE procurement_generations SET superseded_at=?, updated_at=?
        WHERE generation_id=? AND state='published' AND superseded_at IS NULL`)
        .bind(nowIso, nowIso, row.generation_id).run();
      row.superseded_at = nowIso;
      superseded.push(row.generation_id);
      justSuperseded.add(row.generation_id);
    }
  }

  const deleted: string[] = [];
  for (const row of registry.values()) {
    if (row.generation_id === currentId || justSuperseded.has(row.generation_id)) continue;
    const expiredStaging = row.state === 'staging' &&
      (row.lease_expires_at === null || row.lease_expires_at <= nowIso);
    const retiredPublished = row.state === 'published' &&
      row.superseded_at !== null && row.superseded_at <= cutoffIso;
    if (!expiredStaging && !retiredPublished) continue;
    const statements: ProcurementStatement[] = [
      ...PROCUREMENT_DATA_TABLES.map(table => db.prepare(`DELETE FROM ${table} WHERE generation_id=?`).bind(row.generation_id)),
      db.prepare('DELETE FROM procurement_generations WHERE generation_id=?').bind(row.generation_id),
    ];
    await runAll(db, statements);
    registry.delete(row.generation_id);
    deleted.push(row.generation_id);
  }
  return { deleted, superseded };
}

/** Withdraw only the pointer published by this run, leaving a concurrent winner untouched. */
export async function clearProcurementMaterialization(db: ProcurementDatabase, expectedGenerationId: string): Promise<void> {
  const result = await db.prepare('DELETE FROM procurement_materialization WHERE id=1 AND generation_id=?')
    .bind(expectedGenerationId).run();
  if (result.meta?.changes !== 1) throw new Error('Procurement materialization pointer changed before withdrawal.');
}

export async function readProcurementMaterialization(
  db: ProcurementDatabase,
): Promise<ProcurementMaterializationPointer | null> {
  const row = await db.prepare('SELECT * FROM procurement_materialization WHERE id=1')
    .first<Record<string, unknown>>();
  if (!row) return null;
  const number = (value: unknown) => Number(value ?? 0);
  return {
    generation: number(row.generation),
    generationId: String(row.generation_id ?? ''),
    asOf: String(row.as_of),
    archiveSha256: String(row.archive_sha256),
    archiveObservedAt: String(row.archive_observed_at),
    chainCount: number(row.chain_count),
    tenderCount: number(row.tender_count),
    awardCount: number(row.award_count),
    proactiveCount: number(row.proactive_count),
    completedAt: String(row.completed_at),
  };
}

export class ProcurementSnapshotUnavailableError extends Error {
  constructor() {
    super('No complete procurement generation is published.');
    this.name = 'ProcurementSnapshotUnavailableError';
  }
}

export class ProcurementChainIdentityCollisionError extends Error {
  constructor(solicitation: string, chainIds: readonly string[]) {
    super(`Multiple active procurement chains normalize to solicitation ${solicitation}: ${chainIds.join(', ')}.`);
    this.name = 'ProcurementChainIdentityCollisionError';
  }
}

async function currentGenerationId(db: ProcurementDatabase): Promise<string> {
  const pointer = await readProcurementMaterialization(db);
  if (!pointer?.generationId) throw new ProcurementSnapshotUnavailableError();
  return pointer.generationId;
}

export type ProcurementChainIdentity = {
  chainId: string;
  solicitationNumber: string | null;
  sourceRecordIds: string[];
  referenceNumbers: string[];
};

function exactSourceRecordId(source: unknown, recordId: unknown): string | null {
  return typeof source === 'string' && typeof recordId === 'string'
    ? source + '\u0000' + recordId
    : null;
}

/** Load only exact identity evidence from the currently published generation. */
export async function readProcurementChainIdentities(
  db: ProcurementDatabase,
  generationId: string,
): Promise<ProcurementChainIdentity[]> {
  const rows = await db.prepare(`SELECT canonical_chain_id, solicitation_number
    FROM procurement_chains WHERE generation_id=?`).bind(generationId).all<{
      canonical_chain_id: string; solicitation_number: string | null;
    }>();
  const identities = new Map<string, ProcurementChainIdentity>();
  for (const row of rows.results) identities.set(row.canonical_chain_id, {
    chainId: row.canonical_chain_id, solicitationNumber: row.solicitation_number,
    sourceRecordIds: [], referenceNumbers: [],
  });
  for (const table of ['procurement_chain_editions', 'procurement_chain_awards'] as const) {
    const records = await db.prepare(`SELECT canonical_chain_id, reference_number, citation_json
      FROM ${table} WHERE generation_id=?`).bind(generationId).all<{
        canonical_chain_id: string; reference_number: string; citation_json: string;
      }>();
    for (const record of records.results) {
      const identity = identities.get(record.canonical_chain_id);
      if (!identity) throw new Error(`Procurement identity evidence has no chain: ${record.canonical_chain_id}.`);
      const citation = json<Record<string, unknown>>(record.citation_json);
      const sourceRecordId = exactSourceRecordId(citation.source, citation.recordId);
      if (!sourceRecordId) throw new Error(`Procurement identity evidence is incomplete for ${record.canonical_chain_id}.`);
      identity.sourceRecordIds.push(sourceRecordId);
      identity.referenceNumbers.push(record.reference_number);
    }
  }
  return [...identities.values()];
}

/** Reuse published IDs only when solicitation or exact source identity proves the match. */
export function preserveProcurementChainIds(
  chains: readonly ProcurementChain[],
  existing: readonly ProcurementChainIdentity[],
): ProcurementChain[] {
  const priorById = new Map(existing.map(identity => [identity.chainId, identity]));
  const priorBySolicitation = new Map<string, Set<string>>();
  const priorBySourceRecord = new Map<string, Set<string>>();
  const priorByReference = new Map<string, Set<string>>();
  const add = (index: Map<string, Set<string>>, key: string | null, chainId: string) => {
    if (!key) return;
    const ids = index.get(key) ?? new Set<string>();
    ids.add(chainId);
    index.set(key, ids);
  };
  for (const identity of existing) {
    add(priorBySolicitation, normalizeSolicitation(identity.solicitationNumber), identity.chainId);
    for (const sourceRecordId of identity.sourceRecordIds) add(priorBySourceRecord, sourceRecordId, identity.chainId);
    for (const reference of identity.referenceNumbers) add(priorByReference, normalizeReference(reference), identity.chainId);
  }

  const seenSolicitations = new Map<string, string>();
  const seenRecords = new Map<string, string>();
  const generatedIds = new Set<string>();
  for (const chain of chains) {
    if (generatedIds.has(chain.chainId)) throw new Error(`Staged procurement chain identity collision: ${chain.chainId}.`);
    generatedIds.add(chain.chainId);
    const solicitation = normalizeSolicitation(chain.solicitationNumber);
    if (solicitation) {
      const owner = seenSolicitations.get(solicitation);
      if (owner && owner !== chain.chainId) {
        throw new Error(`Staged procurement solicitation identity collision: ${solicitation} (${owner}, ${chain.chainId}).`);
      }
      seenSolicitations.set(solicitation, chain.chainId);
    }
    for (const record of [...chain.editions, ...chain.awards]) {
      const recordId = exactSourceRecordId(record.citation.source, record.citation.recordId);
      if (!recordId) throw new Error(`Staged procurement source identity is incomplete for ${chain.chainId}.`);
      const owner = seenRecords.get(recordId);
      if (owner && owner !== chain.chainId) {
        throw new Error(`Staged procurement source-record identity collision: ${record.citation.recordId} (${owner}, ${chain.chainId}).`);
      }
      seenRecords.set(recordId, chain.chainId);
    }
  }

  const publishedIds = new Map<string, string>();
  return chains.map(chain => {
    const candidates = new Map<string, Set<string>>();
    const collect = (index: Map<string, Set<string>>, key: string | null, evidence: string) => {
      if (!key) return;
      for (const chainId of index.get(key) ?? []) {
        const reasons = candidates.get(chainId) ?? new Set<string>();
        reasons.add(evidence);
        candidates.set(chainId, reasons);
      }
    };
    if (priorById.has(chain.chainId)) candidates.set(chain.chainId, new Set(['chainId']));
    collect(priorBySolicitation, normalizeSolicitation(chain.solicitationNumber), 'solicitation');
    for (const record of [...chain.editions, ...chain.awards]) {
      collect(priorBySourceRecord, exactSourceRecordId(record.citation.source, record.citation.recordId), 'source record');
    }
    for (const record of [...chain.editions, ...chain.awards]) {
      const reference = normalizeReference(record.referenceNumber);
      for (const priorId of priorByReference.get(reference ?? '') ?? []) {
        if (!candidates.has(priorId)) {
          throw new Error(`Staged procurement chain identity collision for ${chain.chainId}: reference ${record.referenceNumber} lacks an exact solicitation or source-record match to ${priorId}.`);
        }
      }
    }
    if (candidates.size > 1) {
      throw new Error(`Staged procurement chain identity collision for ${chain.chainId}: matches ${[...candidates.keys()].join(', ')}.`);
    }
    const preservedId = candidates.keys().next().value as string | undefined;
    const chainId = preservedId ?? chain.chainId;
    const existingOwner = publishedIds.get(chainId);
    if (existingOwner) {
      throw new Error(`Staged procurement chain identity collision: ${existingOwner} and ${chain.chainId} map to ${chainId}.`);
    }
    publishedIds.set(chainId, chain.chainId);
    if (chainId === chain.chainId) return chain;

    const remapChange = (change: ProcurementChain['changes'][number]) => {
      const prefix = chain.chainId + ':';
      if (!change.changeId.startsWith(prefix)) {
        throw new Error(`Cannot preserve ${chain.chainId} as ${chainId}: change identity ${change.changeId} is not derived from the chain id.`);
      }
      return { ...change, changeId: chainId + change.changeId.slice(chain.chainId.length) };
    };
    const changes = chain.changes.map(remapChange);
    const changesById = new Map(changes.map(change => [change.changeId.slice(chainId.length), change]));
    let latestChange = null;
    if (chain.latestChange) {
      latestChange = changesById.get(chain.latestChange.changeId.slice(chain.chainId.length)) ?? null;
      if (!latestChange) throw new Error(`Cannot preserve ${chain.chainId} as ${chainId}: latest change identity is missing.`);
    }
    return { ...chain, chainId, changes, latestChange };
  });
}

export async function writeChain(db: ProcurementDatabase, chain: ProcurementChain, generationId?: string): Promise<void> {
  if (!generationId) throw new Error('A procurement generation id is required.');
  const storedChainId = generationStorageKey(generationId, chain.chainId);
  const updatedAt = chain.coverage.asOf;
  const statements: ProcurementStatement[] = [];

  // Persist the materialization-wide receipt set, not the chain's used
  // subset: the worker's last-good proactive retention reads this table, and
  // a chain-scoped list would drop receipts another chain still needs.
  for (const source of chain.coverage.sources) {
    statements.push(db.prepare(`INSERT OR REPLACE INTO procurement_sources
      (generation_id, source_url, canonical_source_url, collection, sha256, bytes, observed_at, cadence)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(generationId, generationStorageKey(generationId, source.sourceUrl), source.sourceUrl,
        source.collection, source.sha256, source.bytes, source.observedAt, source.cadence));
  }

  statements.push(db.prepare(`INSERT OR REPLACE INTO procurement_chains
    (generation_id, chain_id, canonical_chain_id, solicitation_number, title_json, stage, closing_at, days_to_close, edition_order_anomaly,
     edition_count, change_count, diff_state, observation_state, observation_note_json, latest_change_json, action_verdict_json, money_json,
     organizations_json, contract_history_json, coverage_json, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
    generationId, storedChainId, chain.chainId, chain.solicitationNumber, JSON.stringify(chain.title), chain.stage, chain.closingAt,
    chain.daysToClose, flag(chain.editionOrderAnomaly), chain.editions.length,
    chain.changes.filter(change => change.kind !== 'published').length, chain.diffState,
    chain.observationState, chain.observationNote ? JSON.stringify(chain.observationNote) : null,
    chain.latestChange ? JSON.stringify(chain.latestChange) : null,
    JSON.stringify(chain.actionVerdict),
    chain.money ? JSON.stringify(chain.money) : null,
    JSON.stringify(chain.organizations), JSON.stringify(chain.contractHistory), JSON.stringify(chain.coverage), updatedAt));

  statements.push(db.prepare('DELETE FROM procurement_chain_roles WHERE generation_id=? AND chain_id=?').bind(generationId, storedChainId));
  statements.push(db.prepare('DELETE FROM procurement_chain_editions WHERE generation_id=? AND chain_id=?').bind(generationId, storedChainId));
  statements.push(db.prepare('DELETE FROM procurement_chain_changes WHERE generation_id=? AND chain_id=?').bind(generationId, storedChainId));
  statements.push(db.prepare('DELETE FROM procurement_chain_awards WHERE generation_id=? AND chain_id=?').bind(generationId, storedChainId));
  statements.push(db.prepare('DELETE FROM procurement_chain_proactive WHERE generation_id=? AND chain_id=?').bind(generationId, storedChainId));


  for (const org of chain.organizations) {
    statements.push(db.prepare(`INSERT INTO procurement_chain_roles
      (generation_id, chain_id, canonical_chain_id, role, org_id, name_en, name_fr, resolved, basis, citation_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(generationId, storedChainId, chain.chainId, org.role, org.id, org.nameEn, org.nameFr,
        flag(org.resolved), org.basis, JSON.stringify(org.citation)));
  }
  for (const edition of chain.editions) {
    statements.push(db.prepare(`INSERT INTO procurement_chain_editions
      (generation_id, chain_id, canonical_chain_id, reference_number, amendment_number, published_at, amended_at, title_en, title_fr, closing_at,
       status_en, notice_type_en, notice_type_fr, notice_url, citation_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(generationId, storedChainId, chain.chainId, edition.referenceNumber, edition.amendmentNumber, edition.publishedAt, edition.amendedAt,
        edition.titleEn, edition.titleFr, edition.closingAt, edition.statusEn, edition.noticeTypeEn,
        edition.noticeTypeFr, edition.noticeUrl, JSON.stringify(edition.citation)));
  }
  for (const change of chain.changes) {
    statements.push(db.prepare(`INSERT INTO procurement_chain_changes
      (generation_id, change_id, canonical_change_id, chain_id, canonical_chain_id, kind, field, before_json, after_json,
       changed_at, from_json, to_json, significance, delta_days, provenance, summary_json, citation_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(generationId, generationStorageKey(generationId, change.changeId), change.changeId, storedChainId, chain.chainId, change.kind, change.field,
        change.before ? JSON.stringify(change.before) : null, change.after ? JSON.stringify(change.after) : null,
        change.changedAt, change.from ? JSON.stringify(change.from) : null, JSON.stringify(change.to),
        change.significance, change.deltaDays, change.provenance, JSON.stringify(change.summary), JSON.stringify(change.citation)));
  }
  for (const award of chain.awards) {
    statements.push(db.prepare(`INSERT INTO procurement_chain_awards
      (generation_id, award_id, canonical_award_id, chain_id, canonical_chain_id, contract_number, reference_number,
       amendment_number, awarded_at, date_anomaly, amount, currency, citation_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(generationId, generationStorageKey(generationId, chain.chainId + ':' + award.contractNumber + ':' + award.referenceNumber + ':' + award.amendmentNumber),
        chain.chainId + ':' + award.contractNumber + ':' + award.referenceNumber + ':' + award.amendmentNumber,
        storedChainId, chain.chainId, award.contractNumber, award.referenceNumber, award.amendmentNumber, award.awardedAt,
        flag(award.dateAnomaly), award.amount, award.currency, JSON.stringify(award.citation)));
  }
  for (const row of chain.contractHistory.proactive) {
    statements.push(db.prepare(`INSERT INTO procurement_chain_proactive
      (generation_id, chain_id, canonical_chain_id, reference_number, procurement_id, vendor_name, contract_value, original_value, amendment_value,
       contract_date, reporting_period, description_en, description_fr, citation_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(generationId, storedChainId, chain.chainId, row.referenceNumber, row.procurementId, row.vendorName, row.contractValue,
        row.originalValue, row.amendmentValue, row.contractDate, row.reportingPeriod, row.descriptionEn,
        row.descriptionFr, JSON.stringify(row.citation)));
  }
  await runAll(db, statements);
}

type ChainRow = {
  chain_id: string; canonical_chain_id: string; solicitation_number: string | null; title_json: string; stage: string;
  closing_at: string | null; days_to_close: number | null; edition_order_anomaly: number;
  edition_count: number; change_count: number; diff_state: string; observation_state: string;
  observation_note_json: string | null; latest_change_json: string | null;
  action_verdict_json: string; money_json: string | null;
  organizations_json: string; contract_history_json: string; coverage_json: string; updated_at: string;
};

async function readChainInGeneration(
  db: ProcurementDatabase,
  chainId: string,
  generationId: string,
): Promise<ProcurementChain | null> {
  const row = await db.prepare('SELECT * FROM procurement_chains WHERE generation_id=? AND canonical_chain_id=?')
    .bind(generationId, chainId).first<ChainRow>();
  if (!row) return null;
  const storedChainId = row.chain_id;
  const [roles, editions, changes, awards, proactive] = await Promise.all([
    db.prepare('SELECT * FROM procurement_chain_roles WHERE generation_id=? AND chain_id=? ORDER BY role, org_id').bind(generationId, storedChainId).all<Record<string, unknown>>(),
    db.prepare('SELECT * FROM procurement_chain_editions WHERE generation_id=? AND chain_id=? ORDER BY published_at DESC, amendment_number DESC').bind(generationId, storedChainId).all<Record<string, unknown>>(),
    db.prepare('SELECT * FROM procurement_chain_changes WHERE generation_id=? AND chain_id=? ORDER BY changed_at DESC, canonical_change_id').bind(generationId, storedChainId).all<Record<string, unknown>>(),
    db.prepare('SELECT * FROM procurement_chain_awards WHERE generation_id=? AND chain_id=? ORDER BY awarded_at, contract_number').bind(generationId, storedChainId).all<Record<string, unknown>>(),
    db.prepare('SELECT * FROM procurement_chain_proactive WHERE generation_id=? AND chain_id=? ORDER BY reporting_period, reference_number').bind(generationId, storedChainId).all<Record<string, unknown>>(),
  ]);
  const chain = {
    chainId: row.canonical_chain_id,
    solicitationNumber: row.solicitation_number,
    title: json(row.title_json),
    stage: row.stage,
    closingAt: row.closing_at,
    daysToClose: row.days_to_close,
    organizations: roles.results.map(role => ({
      id: role.org_id, nameEn: role.name_en, nameFr: role.name_fr, role: role.role,
      resolved: bool(role.resolved), basis: role.basis, citation: json(role.citation_json),
    })),
    editions: editions.results.map(edition => ({
      referenceNumber: edition.reference_number, amendmentNumber: edition.amendment_number,
      publishedAt: edition.published_at, amendedAt: edition.amended_at, titleEn: edition.title_en,
      titleFr: edition.title_fr, closingAt: edition.closing_at, statusEn: edition.status_en,
      noticeTypeEn: edition.notice_type_en, noticeTypeFr: edition.notice_type_fr, noticeUrl: edition.notice_url,
      citation: json(edition.citation_json),
    })),
    changes: changes.results.map(change => ({
      changeId: change.canonical_change_id, kind: change.kind, field: change.field,
      before: change.before_json ? json(change.before_json) : null,
      after: change.after_json ? json(change.after_json) : null,
      changedAt: change.changed_at, from: change.from_json ? json(change.from_json) : null,
      to: json(change.to_json), significance: change.significance, deltaDays: change.delta_days,
      provenance: change.provenance, summary: json(change.summary_json), citation: json(change.citation_json),
    })),
    latestChange: row.latest_change_json ? json(row.latest_change_json) : null,
    diffState: row.diff_state,
    editionOrderAnomaly: bool(row.edition_order_anomaly),
    observationState: row.observation_state,
    observationNote: row.observation_note_json ? json(row.observation_note_json) : null,
    actionVerdict: json(row.action_verdict_json),
    awards: awards.results.map(award => ({
      contractNumber: award.contract_number, referenceNumber: award.reference_number,
      amendmentNumber: award.amendment_number, awardedAt: award.awarded_at,
      dateAnomaly: bool(award.date_anomaly), amount: award.amount,
      currency: award.currency, citation: json(award.citation_json),
    })),
    money: row.money_json ? json(row.money_json) : null,
    contractHistory: {
      ...json<Record<string, unknown>>(row.contract_history_json),
      proactive: proactive.results.map(item => ({
        referenceNumber: item.reference_number, procurementId: item.procurement_id, vendorName: item.vendor_name,
        contractValue: item.contract_value, originalValue: item.original_value, amendmentValue: item.amendment_value,
        contractDate: item.contract_date, reportingPeriod: item.reporting_period, descriptionEn: item.description_en,
        descriptionFr: item.description_fr, citation: json(item.citation_json),
      })),
    },
    coverage: json(row.coverage_json),
  };
  return procurementChainSchema.parse(chain);
}

export async function readChain(db: ProcurementDatabase, chainId: string): Promise<ProcurementChain | null> {
  const generationId = await currentGenerationId(db);
  return readChainInGeneration(db, chainId, generationId);
}

export async function readChainPage(db: ProcurementDatabase, chainId: string) {
  const chain = await readChain(db, chainId);
  return chain ? chainPageSchema.parse(toChainPage(chain)) : null;
}

/**
 * The public list orders. `active` is the front door's default; leaving
 * `sort` undefined keeps the historical order the workspace already used.
 *
 * - active:  currently open (open/closing-soon) first, then planned, then the
 *            rest; within a group, most recently updated first.
 * - closing: soonest closing date first, undated rows last.
 * - changed: most recently changed first (the latest change's changedAt).
 */
export const procurementChainSorts = ['active', 'closing', 'changed'] as const;
export type ProcurementChainSort = (typeof procurementChainSorts)[number];

export const PROCUREMENT_CHAIN_PAGE_MAX = 100;
export const PROCUREMENT_CHAIN_QUERY_MAX_LENGTH = 100;
export const PROCUREMENT_CHAIN_OFFSET_MAX = 10_000_000;

export type StoredChainCriteria = {
  organizationId?: string;
  stage?: string;
  /** Case-insensitive substring of the title, action label, chain id or solicitation number. */
  query?: string;
  sort?: ProcurementChainSort;
  limit?: number;
  offset?: number;
};

/** The historical stage rank, kept verbatim so the default order does not move. */
const defaultStageRankSql = `CASE c.stage WHEN 'closing-soon' THEN 0 WHEN 'open' THEN 1 WHEN 'planned' THEN 2 ELSE 3 END`;

function chainOrderSql(sort: ProcurementChainSort | undefined): string {
  switch (sort) {
    case 'active':
      return `ORDER BY CASE WHEN c.stage IN ('open','closing-soon') THEN 0 WHEN c.stage = 'planned' THEN 1 ELSE 2 END,
        c.updated_at DESC, c.chain_id`;
    case 'closing':
      return `ORDER BY c.closing_at IS NULL, c.closing_at, ${defaultStageRankSql}, c.updated_at DESC, c.chain_id`;
    case 'changed':
      return `ORDER BY json_extract(c.latest_change_json, '$.changedAt') IS NULL,
        json_extract(c.latest_change_json, '$.changedAt') DESC, c.updated_at DESC, c.chain_id`;
    default:
      return `ORDER BY ${defaultStageRankSql}, c.closing_at IS NULL, c.closing_at, c.updated_at DESC, c.chain_id`;
  }
}

const chainQueryColumns = [
  'c.canonical_chain_id',
  "COALESCE(c.solicitation_number, '')",
  "COALESCE(json_extract(c.title_json, '$.en'), '')",
  "COALESCE(json_extract(c.title_json, '$.fr'), '')",
  "COALESCE(json_extract(c.action_verdict_json, '$.label.en'), '')",
  "COALESCE(json_extract(c.action_verdict_json, '$.label.fr'), '')",
] as const;

function likePattern(value: string): string {
  return '%' + value.replace(/[\\%_]/gu, character => '\\' + character) + '%';
}

export async function listChains(db: ProcurementDatabase, criteria: StoredChainCriteria = {}): Promise<ChainListResult> {
  const generationId = await currentGenerationId(db);
  const requestedLimit = criteria.limit ?? 25;
  const limit = Number.isFinite(requestedLimit)
    ? Math.min(Math.max(Math.trunc(requestedLimit), 1), PROCUREMENT_CHAIN_PAGE_MAX) : 25;
  const requestedOffset = criteria.offset ?? 0;
  const offset = Number.isFinite(requestedOffset)
    ? Math.min(Math.max(Math.trunc(requestedOffset), 0), PROCUREMENT_CHAIN_OFFSET_MAX) : 0;
  const query = (criteria.query ?? '').trim().slice(0, PROCUREMENT_CHAIN_QUERY_MAX_LENGTH);
  const where = ['c.generation_id=?', '(? IS NULL OR c.stage = ?)'];
  const bind: ProcurementSqlValue[] = [generationId, criteria.stage ?? null, criteria.stage ?? null];
  if (criteria.organizationId) {
    where.push('EXISTS (SELECT 1 FROM procurement_chain_roles r WHERE r.generation_id=c.generation_id AND r.chain_id=c.chain_id AND r.org_id=?)');
    bind.push(criteria.organizationId);
  }
  if (query) {
    where.push('(' + chainQueryColumns.map(column => `${column} LIKE ? ESCAPE '\\'`).join(' OR ') + ')');
    const pattern = likePattern(query);
    bind.push(...chainQueryColumns.map(() => pattern));
  }
  const rows = await db.prepare(`SELECT c.* FROM procurement_chains c WHERE ${where.join(' AND ')}
    ${chainOrderSql(criteria.sort)}
    LIMIT ? OFFSET ?`).bind(...bind, limit, offset).all<ChainRow>();
  const total = await db.prepare(`SELECT COUNT(*) AS count FROM procurement_chains c WHERE ${where.join(' AND ')}`)
    .bind(...bind).first<{ count: number }>();
  // D1 caps bound parameters per query (100). A 100-row page plus
  // generation/org arguments would exceed it, so read roles in bounded chunks.
  const chainIds = rows.results.map(row => row.chain_id);
  const roles: Array<{ chain_id: string; role: ProcurementRole }> = [];
  for (let start = 0; start < chainIds.length; start += 80) {
    const chunk = chainIds.slice(start, start + 80);
    const result = await db.prepare(`SELECT chain_id, role FROM procurement_chain_roles
      WHERE generation_id=? AND chain_id IN (${chunk.map(() => '?').join(',')})
      ${criteria.organizationId ? 'AND org_id=?' : ''}`)
      .bind(generationId, ...chunk, ...(criteria.organizationId ? [criteria.organizationId] : []))
      .all<{ chain_id: string; role: ProcurementRole }>();
    roles.push(...result.results);
  }
  const rolesByChain = new Map<string, ProcurementRole[]>();
  for (const role of roles) {
    if (role.role === 'buyer') continue;
    const list = rolesByChain.get(role.chain_id) ?? [];
    list.push(role.role);
    rolesByChain.set(role.chain_id, list);
  }
  const items: ChainListItem[] = rows.results.map(row => chainListItemSchema.parse({
    chainId: row.canonical_chain_id,
    title: json(row.title_json),
    stage: row.stage,
    closingAt: row.closing_at,
    daysToClose: row.days_to_close,
    matchedRoles: rolesByChain.get(row.chain_id) ?? ['contracting-authority'],
    organizations: json(row.organizations_json),
    editionCount: row.edition_count,
    changeCount: row.change_count,
    diffState: row.diff_state,
    latestChange: row.latest_change_json ? json(row.latest_change_json) : null,
    actionVerdict: json(row.action_verdict_json),
    money: row.money_json ? json(row.money_json) : null,
    // Serve-time: recompute from the stored coverage (parsed as
    // ChainCoverage, as in readChain) against current time. A malformed
    // coverage_json throws here exactly like the other json()/schema parses
    // in this module — fail closed, never serve the stored frozen state.
    coverageState: publicCoverageFor(chainCoverageSchema.parse(json(row.coverage_json))).state,
  }));
  return {
    items,
    total: Number(total?.count ?? 0),
    nextOffset: offset + items.length < Number(total?.count ?? 0) ? offset + items.length : null,
    asOf: items[0]?.latestChange?.changedAt ?? '',
  };
}


export const PROCUREMENT_CHAIN_OPTION_CHUNK_SIZE = 50;
export const PROCUREMENT_CHAIN_ID_MAX_LENGTH = 160;

const procurementChainOptionSchema = z.strictObject({
  chainId: z.string().trim().min(1),
  title: z.object({
    en: z.string().trim().min(1),
    fr: z.string().trim().min(1).nullable().optional(),
  }),
  action: z.strictObject({
    label: z.strictObject({ en: z.string().trim().min(1), fr: z.string().trim().min(1) }),
  }),
});
export type ProcurementChainOption = z.infer<typeof procurementChainOptionSchema>;

/**
 * Resolve a bounded set of chain ids to their brief-builder options in the
 * currently published generation, in input order. The IN-list is chunked so
 * many watched ids stay well under D1's bind-parameter limit, and ids that are
 * not in the published slice are simply omitted.
 */
export async function listChainOptionsByIds(
  db: ProcurementDatabase,
  chainIds: readonly string[],
): Promise<ProcurementChainOption[]> {
  const generationId = await currentGenerationId(db);
  const uniqueIds = [...new Set(chainIds
    .map(chainId => chainId.trim())
    .filter(chainId => chainId.length > 0 && chainId.length <= PROCUREMENT_CHAIN_ID_MAX_LENGTH))];
  if (uniqueIds.length === 0) return [];
  const byId = new Map<string, ProcurementChainOption>();
  for (let start = 0; start < uniqueIds.length; start += PROCUREMENT_CHAIN_OPTION_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(start, start + PROCUREMENT_CHAIN_OPTION_CHUNK_SIZE);
    const rows = await db.prepare(`SELECT canonical_chain_id, title_json, action_verdict_json
      FROM procurement_chains WHERE generation_id=? AND canonical_chain_id IN (${chunk.map(() => '?').join(',')})`)
      .bind(generationId, ...chunk)
      .all<{ canonical_chain_id: string; title_json: string; action_verdict_json: string }>();
    for (const row of rows.results) {
      const verdict = json<{ label: unknown }>(row.action_verdict_json);
      const option = procurementChainOptionSchema.parse({
        chainId: row.canonical_chain_id,
        title: json(row.title_json),
        action: { label: verdict.label },
      });
      byId.set(option.chainId, option);
    }
  }
  return uniqueIds
    .map(chainId => byId.get(chainId))
    .filter((option): option is ProcurementChainOption => option !== undefined);
}

/**
 * Resolve a solicitation number to its canonical chain id. The chain id is
 * built from the normalised solicitation (chain.ts chainIdFor), so the same
 * key accepts case, spacing and punctuation variants a reader types.
 */
export async function findChainIdBySolicitation(db: ProcurementDatabase, value: string): Promise<string | null> {
  const solicitation = normalizeSolicitation(value);
  if (!solicitation) return null;
  const generationId = await currentGenerationId(db);
  const rows = await db.prepare(`SELECT chain_id, canonical_chain_id, solicitation_number
    FROM procurement_chains WHERE generation_id=?`).bind(generationId).all<{
      chain_id: string; canonical_chain_id: string; solicitation_number: string | null;
    }>();
  const directId = 'pchain:' + solicitation;
  const solicitationRows = rows.results.filter(row => normalizeSolicitation(row.solicitation_number) === solicitation);
  const activeMatches = [...solicitationRows];
  for (const row of rows.results) {
    if (row.canonical_chain_id === directId && !activeMatches.some(match => match.chain_id === row.chain_id)) {
      activeMatches.push(row);
    }
  }
  if (activeMatches.length > 1) {
    throw new ProcurementChainIdentityCollisionError(solicitation, activeMatches.map(row => row.canonical_chain_id));
  }
  const [singleMatch] = solicitationRows;
  if (solicitationRows.length === 1 && singleMatch) return singleMatch.canonical_chain_id;
  return activeMatches[0]?.canonical_chain_id ?? null;
}

export async function readChainsByIds(db: ProcurementDatabase, chainIds: readonly string[]): Promise<ProcurementChain[]> {
  const generationId = await currentGenerationId(db);
  const chains = await Promise.all(chainIds.map(chainId => readChainInGeneration(db, chainId, generationId)));
  return chains.filter((chain): chain is ProcurementChain => chain !== null);
}

export async function listChainIdsForOrganization(db: ProcurementDatabase, options: {
  organizationId: string;
  since: string;
  limit?: number;
}): Promise<string[]> {
  const generationId = await currentGenerationId(db);
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
  const result = await db.prepare(`SELECT DISTINCT c.canonical_chain_id AS chain_id, json_extract(c.latest_change_json, '$.changedAt') AS changed_at
    FROM procurement_chains AS c
    JOIN procurement_chain_roles AS r ON r.generation_id = c.generation_id AND r.chain_id = c.chain_id
    WHERE c.generation_id=? AND r.org_id = ? AND json_extract(c.latest_change_json, '$.changedAt') >= ?
    ORDER BY changed_at DESC, c.chain_id
    LIMIT ?`).bind(generationId, options.organizationId, options.since, limit).all<{ chain_id: string }>();
  return result.results.map(row => String(row.chain_id));
}

export const procurementStoreSchema = z.object({
  tables: z.array(z.string()).nonempty(),
});
