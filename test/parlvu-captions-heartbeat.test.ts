import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LEDGER_QUERY, LEDGER_WINDOW_MS, readPipelineLedger } from '../src/admin/pipeline-ledger';
import {
  CAPTURE_JOB, expectedAtFor, recordCaptureHeartbeat, type CaptureLedgerDb,
} from '../services/parlvu-captions/heartbeat';
import { testD1 } from './helpers/d1';

/** Every pipeline-control migration, in order: the same schema the ledger has. */
const schema = readdirSync('services/pipeline-control/migrations')
  .filter((file) => file.endsWith('.sql')).sort()
  .map((file) => readFileSync(`services/pipeline-control/migrations/${file}`, 'utf8')).join('\n');

const close: Array<() => void> = [];
function open() {
  const fixture = testD1({ schema });
  close.push(fixture.close);
  return fixture;
}
afterEach(() => {
  while (close.length) close.pop()?.();
  vi.restoreAllMocks();
});

const AT = Date.parse('2026-12-08T15:05:00Z');
const NOW = AT + 60_000;

interface LedgerRow {
  job: string; family: string; expected_at: number;
  status: string | null; verdict: string | null; reason_code: string | null; next_action: string | null;
  workflow_state: string; receipt_state: string; coverage: string; serving: string;
  receipt_key: string | null; backfill: number; family_degraded: number;
}

async function insertOccurrence(db: D1Database, at: number) {
  await db.prepare(`INSERT INTO pipeline_occurrences
    (job, expected_at, service, collection, inventory_id, crons, instance_id, receipt_key,
     registry_version, expected_at_utc, expected_at_local, admitted_at, updated_at)
    VALUES (?, ?, 'owner-service', 'capture', 'parlvu-captions', '["*/5 * * * *"]', ?, '', 'test',
      '2026-12-08T15:05:00Z', '2026-12-08 10:05 America/Toronto', '2026-12-08T15:05:00Z', '2026-12-08T15:05:00Z')`)
    .bind(CAPTURE_JOB, at, `instance-${at}`).run();
}

async function insertRun(db: D1Database, at: number, status: string) {
  await db.prepare(`INSERT INTO pipeline_runs
    (job, service, cron, expected_at, family, collection, scheduler_id, instance_id, status,
     start_result, workflow_state, receipt_state, coverage, serving, backfill, admitted_at, updated_at)
    VALUES (?, 'owner-service', '*/5 * * * *', ?, 'parlvu-captions', 'capture', ?, ?, ?,
      'none', 'unknown', 'unknown', 'unknown', 'unknown', 0, '2026-12-08T15:05:00Z', '2026-12-08T15:05:00Z')`)
    .bind(CAPTURE_JOB, at, `scheduler-${at}`, `instance-${at}`, status).run();
}

async function ledgerRows(db: D1Database): Promise<LedgerRow[]> {
  const result = await db.prepare(LEDGER_QUERY).bind(NOW - LEDGER_WINDOW_MS).all<LedgerRow>();
  return result.results;
}

async function count(db: D1Database, table: 'pipeline_runs' | 'pipeline_occurrences') {
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

describe('ParlVu caption capture ledger heartbeat', () => {
  it('records a complete tick with every phase OK', async () => {
    const { db } = open();
    await insertOccurrence(db, AT);
    await recordCaptureHeartbeat(db, { expectedAt: AT, outcome: 'complete', now: NOW });

    const [row] = await ledgerRows(db);
    expect(row).toMatchObject({
      job: CAPTURE_JOB, family: 'parlvu-captions', expected_at: AT, status: 'complete',
      workflow_state: 'complete', receipt_state: 'complete', coverage: 'complete', serving: 'current',
      family_degraded: 0,
    });
    const family = (await readPipelineLedger(db, NOW)).families['parlvu-captions'];
    expect(family?.latestAttempt?.outcome).toBe('succeeded');
    expect(family?.familyDegraded).toBe(false);
  });

  it('marks a failed capture tick degraded on the family row', async () => {
    const { db } = open();
    await insertOccurrence(db, AT);
    await recordCaptureHeartbeat(db, { expectedAt: AT, outcome: 'failed', reason: 'capture-error', now: NOW });

    const [row] = await ledgerRows(db);
    expect(row).toMatchObject({
      status: 'failed', verdict: 'failed', reason_code: 'capture-error',
      next_action: 'check owner service logs; backfill allowed',
      workflow_state: 'errored', family_degraded: 1,
    });
    const family = (await readPipelineLedger(db, NOW)).families['parlvu-captions'];
    expect(family?.latestAttempt?.outcome).toBe('failed');
    expect(family?.latestAttempt?.degradedPhases).toEqual(['workflow']);
    expect(family?.familyDegraded).toBe(true);
    expect(family?.latestAttempt?.action.backfillAllowed).toBe(true);
  });

  it('marks a partial capture tick degraded without claiming coverage', async () => {
    const { db } = open();
    await insertOccurrence(db, AT);
    await recordCaptureHeartbeat(db, { expectedAt: AT, outcome: 'degraded', reason: 'capture-partial', now: NOW });

    const [row] = await ledgerRows(db);
    expect(row).toMatchObject({
      status: 'degraded', verdict: 'failed', reason_code: 'capture-partial',
      receipt_state: 'degraded', coverage: 'partial', family_degraded: 1,
    });
    const family = (await readPipelineLedger(db, NOW)).families['parlvu-captions'];
    expect(family?.latestAttempt?.outcome).toBe('degraded');
    expect(family?.familyDegraded).toBe(true);
  });

  it('records a no-work tick as skipped, not as a success or a failure', async () => {
    const { db } = open();
    await insertOccurrence(db, AT);
    await recordCaptureHeartbeat(db, { expectedAt: AT, outcome: 'skipped', reason: 'outside-sitting-window', now: NOW });

    const [row] = await ledgerRows(db);
    expect(row).toMatchObject({
      status: 'skipped', reason_code: 'outside-sitting-window', workflow_state: 'skipped', family_degraded: 0,
    });
    const family = (await readPipelineLedger(db, NOW)).families['parlvu-captions'];
    expect(family?.latestAttempt?.outcome).toBe('skipped');
    expect(family?.familyDegraded).toBe(false);
  });

  it('never overwrites a scheduler-owned claim', async () => {
    const { db } = open();
    await insertOccurrence(db, AT);
    await insertRun(db, AT, 'starting');
    await recordCaptureHeartbeat(db, { expectedAt: AT, outcome: 'failed', reason: 'capture-error', now: NOW });

    const [row] = await ledgerRows(db);
    expect(row).toMatchObject({ status: 'starting', verdict: null, workflow_state: 'unknown', receipt_state: 'unknown' });
    expect(await count(db, 'pipeline_runs')).toBe(1);
  });

  it('updates an admitted outcome row instead of inserting a second one', async () => {
    const { db } = open();
    await insertOccurrence(db, AT);
    await insertRun(db, AT, 'expected');
    await recordCaptureHeartbeat(db, { expectedAt: AT, outcome: 'complete', now: NOW });

    expect(await count(db, 'pipeline_runs')).toBe(1);
    expect(await count(db, 'pipeline_occurrences')).toBe(1);
    const [row] = await ledgerRows(db);
    expect(row?.status).toBe('complete');
  });

  it('writes a valid occurrence and run when the tick has not admitted one', async () => {
    const { db } = open();
    await recordCaptureHeartbeat(db, { expectedAt: AT, outcome: 'failed', reason: 'capture-error', now: NOW });

    expect(await count(db, 'pipeline_occurrences')).toBe(1);
    expect(await count(db, 'pipeline_runs')).toBe(1);
    const stored = await db.prepare(`SELECT start_result, backfill, receipt_key, service, cron, family, collection,
        workflow_state, receipt_state, coverage, serving, admitted_at, updated_at
      FROM pipeline_runs WHERE job = ? AND expected_at = ?`)
      .bind(CAPTURE_JOB, AT).first<Record<string, unknown>>();
    expect(stored).toMatchObject({
      start_result: 'none', backfill: 0, receipt_key: null, service: 'civicsignal-stage-parlvu-captions',
      family: 'parlvu-captions', collection: 'capture', workflow_state: 'errored',
      admitted_at: new Date(NOW).toISOString(), updated_at: new Date(NOW).toISOString(),
    });
    const [row] = await ledgerRows(db);
    expect(row).toMatchObject({ job: CAPTURE_JOB, expected_at: AT, status: 'failed', family_degraded: 1 });
  });

  it('resolves without throwing for a missing, invalid or throwing database', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(recordCaptureHeartbeat(undefined, { expectedAt: AT, outcome: 'failed' })).resolves.toBeUndefined();
    await expect(recordCaptureHeartbeat({} as CaptureLedgerDb, { expectedAt: AT, outcome: 'failed' })).resolves.toBeUndefined();
    await expect(recordCaptureHeartbeat({ prepare() { throw new Error('no such table'); } }, {
      expectedAt: AT, outcome: 'failed',
    })).resolves.toBeUndefined();
    await expect(recordCaptureHeartbeat({
      prepare: () => ({ bind: () => ({ run: async () => { throw new Error('D1 unavailable'); } }) }),
    }, { expectedAt: AT, outcome: 'failed' })).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
  });

  it('floors a dispatch time inside a bucket to the bucket start', () => {
    expect(expectedAtFor(Date.parse('2026-12-08T15:07:31.482Z'))).toBe(AT);
    expect(expectedAtFor(AT)).toBe(AT);
    expect(expectedAtFor(Date.parse('2026-12-08T15:04:59.999Z'))).toBe(Date.parse('2026-12-08T15:00:00Z'));
  });
});
