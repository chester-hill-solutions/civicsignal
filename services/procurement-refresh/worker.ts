/**
 * Hosted daily procurement refresh (W2-1 exit criteria): consolidate
 * CanadaBuys tender/award CSVs + DND and PSPC proactive contracts from
 * publisher sources (streaming, SHA-256 receipted per source), rebuild chains with
 * the shared read-model builder, rewrite the procurement store, and write
 * the dated freshness receipt to R2. Cron 11:00 UTC (06:00 EST / 07:00 EDT).
 * Operator lane (scripts/refresh-procurement-daily.ts) remains the fallback.
 */
import {
  buildProcurementChains, type ChainInput, type OrganizationResolver, type ProactiveRowInput, type SourceReceipt,
} from '../../src/procurement/chain';
import {
  beginProcurementGeneration, clearProcurementMaterialization, collectProcurementGarbage,
  discardStagedProcurementGeneration, migrateProcurementStore, renewProcurementGeneration,
  readProcurementMaterialization, writeChain, writeProcurementMaterialization,
  preserveProcurementChainIds, readProcurementChainIdentities,
  type ProcurementDatabase, type ProcurementMaterializationPointer, type ProcurementStatement,
} from '../../src/procurement/store';
import {
  assertIdentity, awardSourceUrl, csvRows, endUsersOf, keepAward, keepProactive, keepTender,
  CROSSWALK, keepInventoryRecord, mapAwardRow, mapInventoryRecord, mapProactiveRow, mapTenderRow, PROACTIVE_URL, resolverFrom, tenderSourceUrls,
  type SourceMeta,
} from './consolidate';
import { readLatestInventory } from './r2-inventory';
import { Sha256 } from './sha256';

export interface RefreshEnv {
  PROCUREMENT_DB: D1Database;
  RECEIPTS: R2Bucket;
}

export interface RefreshDeps {
  db: D1Database;
  receipts: R2Bucket;
  fetchFn: typeof fetch;
  now: Date;
  /** Deterministic failure seam for proving that an unpublished generation is invisible. */
  afterChainWritten?: (count: number) => void | Promise<void>;
  /** Deterministic seam for interleaving tests after a generation's counts are verified. */
  afterCountsVerified?: (generationId: string) => void | Promise<void>;
  /** Clock for generation leases, retention grace and garbage collection. */
  clock?: () => Date;
}

const MAX_BYTES = 1024 * 1024 * 1024;

function etStamp(now: Date): { date: string; label: string } {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const time = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  return { date, label: time + ' ' + date + ' America/Toronto' };
}

function adapter(db: D1Database): ProcurementDatabase {
  return {
    prepare: (sql: string) => db.prepare(sql) as unknown as ProcurementStatement,
    batch: (statements: ProcurementStatement[]) => db.batch(statements as unknown as D1PreparedStatement[]),
  };
}

async function tappedBody(fetchFn: typeof fetch, url: string): Promise<{ stream: ReadableStream<Uint8Array>; done: Promise<{ sha256: string; bytes: number }> }> {
  const response = await fetchFn(url, { redirect: 'manual' });
  if (!response.ok || !response.body) throw new Error('Source fetch failed for ' + url + ': HTTP ' + response.status);
  const [hashBranch, parseBranch] = response.body.tee();
  const sha = new Sha256();
  const done = (async () => {
    const reader = hashBranch.getReader();
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      if (value) sha.update(value);
      if (sha.totalBytes > MAX_BYTES) throw new Error('Source exceeds size cap: ' + url);
    }
    return { sha256: sha.digestHex(), bytes: sha.totalBytes };
  })();
  return { stream: parseBranch, done };
}

async function collectR2Tenders(
  bucket: R2Bucket,
  awardSolicitations: ReadonlySet<string>,
  endUserByReference: ReadonlyMap<string, { en: string[]; fr: string[] }>,
  tenderSeen: Set<string>,
  resolver: OrganizationResolver,
): Promise<{ rows: ReturnType<typeof mapInventoryRecord>[]; keptByUrl: Map<string, number>; inventorySha256: string; inventoryBytes: number }> {
  const inv = await readLatestInventory(bucket);
  const invSeen = new Set<string>();
  const rows: ReturnType<typeof mapInventoryRecord>[] = [];
  const keptByUrl = new Map<string, number>();
  for (const record of inv.records) {
    const endUsers = endUserByReference.get(record.referenceNumber ?? '') ?? { en: [] as string[], fr: [] as string[] };
    if (!keepInventoryRecord(record, endUsers, awardSolicitations, resolver)) continue;
    const mapped = mapInventoryRecord(record, endUsers);
    assertIdentity(mapped.referenceNumber, mapped.amendmentNumber, invSeen, 'r2-inventory');
    const globalKey = mapped.referenceNumber + '\n' + mapped.amendmentNumber;
    if (tenderSeen.has(globalKey)) continue;
    tenderSeen.add(globalKey);
    rows.push(mapped);
    keptByUrl.set(mapped.sourceUrl, (keptByUrl.get(mapped.sourceUrl) ?? 0) + 1);
  }
  return { rows, keptByUrl, inventorySha256: inv.inventorySha256, inventoryBytes: inv.inventoryBytes };
}

type StoredProactiveRow = {
  reference_number: string;
  procurement_id: string;
  vendor_name: string;
  contract_value: number | null;
  original_value: number | null;
  amendment_value: number | null;
  contract_date: string | null;
  reporting_period: string;
  description_en: string | null;
  description_fr: string | null;
};

/**
 * The last materialized proactive rows plus the acquisition receipt that
 * produced them, for reuse when the publisher source cannot be fetched. This
 * never fabricates an observation: the receipt keeps its original observedAt
 * and SHA-256.
 */
async function readRetainedProactive(
  store: ProcurementDatabase,
): Promise<{ rows: ProactiveRowInput[]; receipt: SourceReceipt | null }> {
  // Read only the currently published generation: superseded generations can
  // remain during the reader grace window and must not leak into last-good.
  const pointer = await readProcurementMaterialization(store);
  if (!pointer?.generationId) return { rows: [], receipt: null };
  const generationId = pointer.generationId;
  const source = await store.prepare('SELECT * FROM procurement_sources WHERE generation_id=? AND canonical_source_url=?')
    .bind(generationId, PROACTIVE_URL)
    .first<{ canonical_source_url: string; collection: string; sha256: string; bytes: number; observed_at: string; cadence: SourceReceipt['cadence'] }>();
  const stored = await store.prepare('SELECT * FROM procurement_chain_proactive WHERE generation_id=? ORDER BY chain_id, reference_number')
    .bind(generationId).all<StoredProactiveRow>();
  const seen = new Set<string>();
  const rows: ProactiveRowInput[] = [];
  for (const row of stored.results ?? []) {
    const key = row.reference_number + '\n' + row.procurement_id;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      referenceNumber: row.reference_number,
      procurementId: row.procurement_id,
      vendorName: row.vendor_name,
      contractValue: row.contract_value === null ? null : String(row.contract_value),
      originalValue: row.original_value === null ? null : String(row.original_value),
      amendmentValue: row.amendment_value === null ? null : String(row.amendment_value),
      contractDate: row.contract_date,
      reportingPeriod: row.reporting_period,
      descriptionEn: row.description_en,
      descriptionFr: row.description_fr,
      sourceUrl: PROACTIVE_URL,
    });
  }
  const receipt: SourceReceipt | null = source && rows.length ? {
    collection: source.collection,
    sourceUrl: source.canonical_source_url,
    sha256: source.sha256,
    bytes: source.bytes,
    observedAt: source.observed_at,
    cadence: source.cadence,
  } : null;
  return { rows, receipt };
}

type ProactiveCollection = {
  rows: ProactiveRowInput[];
  state: 'fetched' | 'last-good' | 'unavailable';
  error: string | null;
  observedAt: string | null;
  receipt: SourceReceipt | null;
  meta: SourceMeta | null;
};

/**
 * Fetch and filter proactive contracts. On failure, fall back to the last
 * materialized rows and their original acquisition receipt (labelled
 * last-good); partial rows from the failed stream are discarded.
 */
async function collectProactive(
  deps: RefreshDeps, store: ProcurementDatabase, wanted: ReadonlySet<string>, observedAt: string,
): Promise<ProactiveCollection> {
  try {
    const { stream, done } = await tappedBody(deps.fetchFn, PROACTIVE_URL);
    // The parse branch may be abandoned on failure; never leave the hash
    // branch as an unhandled rejection.
    done.catch(() => { /* reported through the returned error state */ });
    const decompressed = stream.pipeThrough(new DecompressionStream('gzip'));
    const rows: ProactiveRowInput[] = [];
    for await (const row of csvRows(decompressed)) {
      if (keepProactive(row, wanted)) rows.push(mapProactiveRow(row));
    }
    const hashed = await done;
    return {
      rows, state: 'fetched', error: null, observedAt,
      receipt: { collection: 'federal-proactive-contracts', sourceUrl: PROACTIVE_URL, sha256: hashed.sha256, bytes: hashed.bytes, observedAt, cadence: 'quarterly' },
      meta: { sourceUrl: PROACTIVE_URL, sha256: hashed.sha256, bytes: hashed.bytes, rowsKept: rows.length },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const retained = await readRetainedProactive(store);
    if (!retained.rows.length || !retained.receipt) {
      return { rows: [], state: 'unavailable', error: message, observedAt: null, receipt: null, meta: null };
    }
    return {
      rows: retained.rows, state: 'last-good', error: message, observedAt: retained.receipt.observedAt,
      receipt: retained.receipt,
      meta: { sourceUrl: PROACTIVE_URL, sha256: retained.receipt.sha256, bytes: retained.receipt.bytes, rowsKept: retained.rows.length, origin: 'last-good' },
    };
  }
}

export async function runRefresh(deps: RefreshDeps): Promise<Record<string, unknown>> {
  const runStart = deps.now;
  const observedAt = runStart.toISOString();
  const receipts: SourceReceipt[] = [];
  const metas: SourceMeta[] = [];
  const recordSource = (entry: { sourceUrl: string; collection: string; cadence: SourceReceipt['cadence']; sha256: string; bytes: number; rowsKept: number; origin?: string }) => {
    receipts.push({ collection: entry.collection, sourceUrl: entry.sourceUrl, sha256: entry.sha256, bytes: entry.bytes, observedAt, cadence: entry.cadence });
    metas.push({ sourceUrl: entry.sourceUrl, sha256: entry.sha256, bytes: entry.bytes, rowsKept: entry.rowsKept, origin: entry.origin });
  };
  const resolver = resolverFrom(CROSSWALK);
  const store = adapter(deps.db);
  // Migrate before any read: a failed source may need the last-good tables.
  await migrateProcurementStore(store);

  // Awards first: their solicitation numbers pull matching tenders in.
  const awardRows: ReturnType<typeof mapAwardRow>[] = [];
  const awardSolicitations = new Set<string>();
  {
    const url = awardSourceUrl(runStart);
    const { stream, done } = await tappedBody(deps.fetchFn, url);
    const seen = new Set<string>();
    for await (const row of csvRows(stream)) {
      if (!keepAward(row, resolver)) continue;
      const mapped = mapAwardRow(row, url);
      assertIdentity(mapped.referenceNumber, mapped.amendmentNumber, seen, url);
      awardRows.push(mapped);
      if (mapped.solicitationNumber) awardSolicitations.add(mapped.solicitationNumber);
    }
    const hashed = await done;
    recordSource({ sourceUrl: url, collection: 'canadabuys-tender-notices', cadence: 'daily', sha256: hashed.sha256, bytes: hashed.bytes, rowsKept: awardRows.length });
  }

  // Tenders: fiscal years direct (annual builds the end-user map), then
  // new/open from the publications R2 inventory when readable, else direct
  // fetch. Identity is unique per file (asserted) and de-duplicated across
  // sources (first source wins).
  const tenderRows: ReturnType<typeof mapTenderRow>[] = [];
  const tenderSeen = new Set<string>();
  const endUserByReference = new Map<string, { en: string[]; fr: string[] }>();
  const processTenderUrl = async (url: string): Promise<void> => {
    const { stream, done } = await tappedBody(deps.fetchFn, url);
    const fileSeen = new Set<string>();
    let kept = 0;
    for await (const row of csvRows(stream)) {
      const endUsers = endUsersOf(row);
      const ref = row['referenceNumber-numeroReference']?.trim();
      if (ref && !endUserByReference.has(ref)) endUserByReference.set(ref, endUsers);
      if (!keepTender(row, endUsers, awardSolicitations, resolver)) continue;
      const mapped = mapTenderRow(row, url, endUsers);
      assertIdentity(mapped.referenceNumber, mapped.amendmentNumber, fileSeen, url);
      const globalKey = mapped.referenceNumber + '\n' + mapped.amendmentNumber;
      if (tenderSeen.has(globalKey)) continue;
      tenderSeen.add(globalKey);
      tenderRows.push(mapped);
      kept += 1;
    }
    const hashed = await done;
    recordSource({ sourceUrl: url, collection: 'canadabuys-tender-notices', cadence: 'daily', sha256: hashed.sha256, bytes: hashed.bytes, rowsKept: kept, origin: 'direct' });
  };
  const urls = tenderSourceUrls(runStart);
  const fiscalUrls = urls.slice(0, -2);
  const liveUrls = urls.slice(-2);
  for (const url of fiscalUrls) await processTenderUrl(url);
  let r2Done = false;
  try {
    const collected = await collectR2Tenders(deps.receipts, awardSolicitations, endUserByReference, tenderSeen, resolver);
    for (const row of collected.rows) tenderRows.push(row);
    for (const [sourceUrl, rowsKept] of collected.keptByUrl) {
      recordSource({ sourceUrl, collection: 'canadabuys-tender-notices', cadence: 'daily', sha256: collected.inventorySha256, bytes: collected.inventoryBytes, rowsKept, origin: 'r2-publications' });
    }
    r2Done = true;
  } catch { r2Done = false; }
  if (!r2Done) for (const url of liveUrls) await processTenderUrl(url);

  // Proactive contracts: streamed decompress + accepted-organization/procurement
  // filter. A source failure keeps the last materialized rows and their original
  // acquisition receipt (labelled last-good); it never wipes the chains or
  // pretends the old bytes were observed now.
  const wanted = new Set<string>([...tenderRows.map(r => r.solicitationNumber), ...awardRows.map(r => r.solicitationNumber)]
    .filter((v): v is string => Boolean(v)));
  const proactive = await collectProactive(deps, store, wanted, observedAt);
  const proactiveRows = proactive.rows;
  if (proactive.receipt) receipts.push(proactive.receipt);
  if (proactive.meta) metas.push(proactive.meta);

  const input: ChainInput = {
    observedAt,
    receipts,
    tenderNotices: tenderRows,
    awardNotices: awardRows,
    proactiveContracts: proactiveRows,
    contractHistoryState: 'outside-inventory',
  };
  const chains = buildProcurementChains(input, { asOf: observedAt, resolver });
  const attachedProactive = chains.reduce((sum, chain) => sum + chain.contractHistory.proactive.length, 0);

  const clock = deps.clock ?? (() => new Date());
  await collectProcurementGarbage(store, { now: clock() });
  const previous = await readProcurementMaterialization(store);
  const identities = previous ? await readProcurementChainIdentities(store, previous.generationId) : [];
  const materializedChains = preserveProcurementChainIds(chains, identities);
  const generationId = crypto.randomUUID();
  await beginProcurementGeneration(store, generationId, clock());
  let written = 0;
  try {
    for (const chain of materializedChains) {
      await renewProcurementGeneration(store, generationId, clock());
      await writeChain(store, chain, generationId);
      written += 1;
      await deps.afterChainWritten?.(written);
    }
  } catch (error) {
    try { await discardStagedProcurementGeneration(store, generationId); }
    catch (cleanupError) {
      console.error(JSON.stringify({ event: 'procurement-staged-generation-cleanup-failed', generationId,
        error: cleanupError instanceof Error ? cleanupError.message : String(cleanupError) }));
    }
    throw error;
  }

  const countOf = async (table: string): Promise<number> => {
    const row = await deps.db.prepare('SELECT COUNT(*) AS n FROM ' + table + ' WHERE generation_id=?')
      .bind(generationId).first<{ n: number }>();
    return row?.n ?? 0;
  };
  const counts = {
    chains: await countOf('procurement_chains'),
    editions: await countOf('procurement_chain_editions'),
    awards: await countOf('procurement_chain_awards'),
    proactive: await countOf('procurement_chain_proactive'),
  };
  try {
    if (counts.chains !== chains.length || counts.editions !== tenderRows.length || counts.awards !== awardRows.length || counts.proactive !== attachedProactive) {
      throw new Error('Materialization counts mismatch: ' + JSON.stringify({ counts, expectedChains: chains.length, tenders: tenderRows.length, awards: awardRows.length, attachedProactive }));
    }
    await deps.afterCountsVerified?.(generationId);
  } catch (error) {
    try { await discardStagedProcurementGeneration(store, generationId); }
    catch (cleanupError) {
      console.error(JSON.stringify({ event: 'procurement-staged-generation-cleanup-failed', generationId,
        error: cleanupError instanceof Error ? cleanupError.message : String(cleanupError) }));
    }
    throw error;
  }

  const combined = new Sha256();
  combined.update(new TextEncoder().encode(receipts.map(r => r.sha256).join('')));
  const pointer: ProcurementMaterializationPointer = {
    generation: (previous?.generation ?? 0) + 1,
    generationId,
    asOf: observedAt,
    archiveSha256: combined.digestHex(),
    archiveObservedAt: observedAt,
    chainCount: counts.chains,
    tenderCount: counts.editions,
    awardCount: counts.awards,
    proactiveCount: counts.proactive,
    completedAt: new Date().toISOString(),
  };
  const publishedAt = clock();
  try {
    await renewProcurementGeneration(store, generationId, publishedAt);
    await writeProcurementMaterialization(store, pointer, previous?.generationId ?? null, {
      publishedAt: publishedAt.toISOString(),
      requireStagedLeaseAt: publishedAt,
    });
  } catch (error) {
    try {
      const current = await readProcurementMaterialization(store);
      if (current?.generationId === generationId) {
        if (previous) await writeProcurementMaterialization(store, previous, generationId, {
          publishedAt: clock().toISOString(),
        });
        else await clearProcurementMaterialization(store, generationId);
      }
      await discardStagedProcurementGeneration(store, generationId);
    } catch (cleanupError) {
      console.error(JSON.stringify({ event: 'procurement-staged-generation-cleanup-failed', generationId,
        error: cleanupError instanceof Error ? cleanupError.message : String(cleanupError) }));
    }
    throw error;
  }

  const et = etStamp(runStart);
  const receipt = {
    schemaVersion: 1,
    kind: 'procurement-freshness',
    generatedAt: new Date().toISOString(),
    generatedAtEt: et.label,
    lane: 'hosted-worker',
    state: 'fresh',
    snapshot: { observedAt, sources: metas },
    counts,
    expected: { chains: chains.length, tenders: tenderRows.length, awards: awardRows.length, proactiveKept: proactiveRows.length, proactiveAttached: attachedProactive },
    // A proactive source failure is disclosed here, with the age of any
    // retained rows, instead of being reported as a fresh observation.
    sourceHealth: {
      proactive: { state: proactive.state, rows: proactiveRows.length, observedAt: proactive.observedAt, error: proactive.error },
    },
    generation: pointer.generation,
    generationId: pointer.generationId,
    gate: 'V5.3 freshness gate satisfied (hosted lane)',
  };
  const receiptKey = 'procurement/freshness/' + et.date + '.json';
  try {
    await deps.receipts.put(receiptKey, JSON.stringify(receipt, null, 2) + '\n', { httpMetadata: { contentType: 'application/json' } });
  } catch (error) {
    try {
      if (previous) await writeProcurementMaterialization(store, previous, pointer.generationId, {
        publishedAt: clock().toISOString(),
      });
      else await clearProcurementMaterialization(store, pointer.generationId);
    } catch (rollbackError) {
      console.error(JSON.stringify({ event: 'procurement-refresh-pointer-rollback-failed', generationId,
        error: rollbackError instanceof Error ? rollbackError.message : String(rollbackError) }));
    }
    throw error;
  }
  return { ...receipt, receiptKey };
}

export default {
  async fetch(): Promise<Response> {
    return new Response('Not found', { status: 404 });
  },
  async scheduled(_event: ScheduledController, env: RefreshEnv): Promise<void> {
    const now = new Date();
    try {
      const summary = await runRefresh({ db: env.PROCUREMENT_DB, receipts: env.RECEIPTS, fetchFn: fetch, now });
      console.log(JSON.stringify({ event: 'procurement-refresh-complete', ...summary }));
    } catch (error) {
      const et = etStamp(now);
      const message = error instanceof Error ? error.message : String(error);
      try {
        await env.RECEIPTS.put('procurement/freshness/' + et.date + '.json', JSON.stringify({
          schemaVersion: 1, kind: 'procurement-freshness', generatedAt: new Date().toISOString(), generatedAtEt: et.label,
          lane: 'hosted-worker', state: 'failed', gate: 'refresh failed; see error', error: message.slice(0, 500),
        }, null, 2) + '\n', { httpMetadata: { contentType: 'application/json' } });
      } catch { /* receipt write is best-effort on failure */ }
      console.error(JSON.stringify({ event: 'procurement-refresh-failed', error: message }));
      throw error;
    }
  },
} satisfies ExportedHandler<RefreshEnv>;
