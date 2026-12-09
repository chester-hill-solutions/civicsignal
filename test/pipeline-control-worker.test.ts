import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { MAX_RECEIPT_BYTES, reconcileInstance, type Env } from '../services/pipeline-control/worker';
import { admit, type LedgerDb } from '../services/pipeline-control/ledger';
import type { JobFile } from '../services/pipeline-control/registry';
import { testD1 } from './helpers/d1';

const schema = readFileSync('services/pipeline-control/migrations/0001_run_ledger.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0002_shadow_observation.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0003_occurrence_dispositions.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0004_jobqueue_claims.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0005_cron_ownership.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0006_heartbeat_owner.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0007_occurrences.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0008_start_authority.sql', 'utf8') + '\n' + readFileSync('services/pipeline-control/migrations/0009_receipt_attempts.sql', 'utf8') + '\n' + readFileSync('services/pipeline-control/migrations/0010_receipt_deadline.sql', 'utf8');

const job = { target: { service: 'svc', binding: 'B', workflow: 'my-workflow', class: 'C' } } as unknown as JobFile;
const authed = { CF_API_TOKEN: 'token', CF_ACCOUNT_ID: 'acct' } as unknown as Env;

afterEach(() => { vi.unstubAllGlobals(); });

describe('reconcileInstance (exact Workflow-instance GET)', () => {
  it('reports unreachable without credentials and never fetches', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(reconcileInstance({} as Env, job, 'inst-1')).resolves.toBe('unreachable');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('maps a confirmed 404 to missing and passes status through lowercased', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    await expect(reconcileInstance(authed, job, 'inst-1')).resolves.toBe('missing');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ result: { status: 'Complete' } })));
    await expect(reconcileInstance(authed, job, 'inst-1')).resolves.toBe('complete');
  });

  it('throws on transport failure so the tick records unreachable-unknown', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 500 })));
    await expect(reconcileInstance(authed, job, 'inst-1')).rejects.toThrow('HTTP 500');
  });

  it('scheduled tick without credentials makes no API call and leaves instance state unknown', async () => {
    const { db, sqlite, close } = testD1({ schema });
    try {
      const fetchSpy = vi.fn(async () => { throw new Error('no hosted call expected'); });
      vi.stubGlobal('fetch', fetchSpy);
      const event = { scheduledTime: Date.parse('2026-12-06T15:20:00Z') } as ScheduledController;
      await worker.scheduled(event, { DB: db } as unknown as Env);
      expect(fetchSpy).not.toHaveBeenCalled();
      // No credentials means no check was attempted: unknown, never 'unreachable'.
      expect(sqlite.prepare("SELECT DISTINCT workflow_state, reason_code FROM pipeline_runs WHERE status = 'observed'").all())
        .toEqual([{ workflow_state: 'unknown', reason_code: 'observed-not-started-by-policy' }]);
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM pipeline_runs WHERE workflow_state = 'unreachable'").get()).toEqual({ n: 0 });
    } finally { close(); }
  });
});

describe('optional RECEIPTS binding', () => {
  const event = () => ({ scheduledTime: Date.parse('2026-12-06T15:20:00Z') }) as ScheduledController;
  type Fixture = ReturnType<typeof testD1>;
  /** Admit the registry occurrences, then make one row eligible with a known key. */
  const eligibleRun = async (fixture: Fixture) => {
    await worker.scheduled(event(), { DB: fixture.db } as unknown as Env);
    const row = fixture.sqlite.prepare('SELECT job, expected_at FROM pipeline_runs ORDER BY expected_at LIMIT 1')
      .get() as { job: string; expected_at: number };
    // A started row inside its owner window: an absent or oversized receipt
    // stays unknown instead of terminalizing on an expired deadline.
    fixture.sqlite.prepare("UPDATE pipeline_runs SET status = 'started', workflow_state = 'complete', receipt_key = 'weekly/runs/x.json', receipt_deadline = ? WHERE job = ? AND expected_at = ?")
      .run(Date.parse('2026-12-06T16:20:00Z'), row.job, row.expected_at);
    return row;
  };
  const receiptRow = (fixture: Fixture, row: { job: string; expected_at: number }) =>
    fixture.sqlite.prepare('SELECT receipt_state, coverage, serving FROM pipeline_runs WHERE job = ? AND expected_at = ?').get(row.job, row.expected_at);
  const fakeR2 = (objects: Record<string, { size: number; text: string }>) => {
    const reads: string[] = [];
    const bucket = {
      get: async (key: string) => {
        reads.push(key);
        const object = objects[key];
        return object ? { size: object.size, text: async () => object.text } : null;
      },
    };
    return { reads, bucket: bucket as unknown as R2Bucket };
  };

  it('reads the owner receipt from the binding and verifies a complete one', async () => {
    const fixture = testD1({ schema });
    try {
      const row = await eligibleRun(fixture);
      const { reads, bucket } = fakeR2({ 'weekly/runs/x.json': { size: 40, text: JSON.stringify({ schemaVersion: 1, status: 'complete' }) } });
      await worker.scheduled(event(), { DB: fixture.db, RECEIPTS: bucket } as unknown as Env);
      expect(reads).toEqual(['weekly/runs/x.json']);
      expect(receiptRow(fixture, row)).toEqual({ receipt_state: 'verified', coverage: 'unknown', serving: 'unknown' });
    } finally { fixture.close(); }
  });

  it('never parses an oversized receipt', async () => {
    const fixture = testD1({ schema });
    try {
      const row = await eligibleRun(fixture);
      const { reads, bucket } = fakeR2({ 'weekly/runs/x.json': { size: MAX_RECEIPT_BYTES + 1, text: JSON.stringify({ status: 'complete' }) } });
      await worker.scheduled(event(), { DB: fixture.db, RECEIPTS: bucket } as unknown as Env);
      expect(reads).toEqual(['weekly/runs/x.json']);
      expect(receiptRow(fixture, row)).toEqual({ receipt_state: 'unknown', coverage: 'unknown', serving: 'unknown' });
    } finally { fixture.close(); }
  });

  it('leaves the row unknown when the receipt object is absent', async () => {
    const fixture = testD1({ schema });
    try {
      const row = await eligibleRun(fixture);
      const { reads, bucket } = fakeR2({});
      await worker.scheduled(event(), { DB: fixture.db, RECEIPTS: bucket } as unknown as Env);
      expect(reads).toEqual(['weekly/runs/x.json']);
      expect(receiptRow(fixture, row)).toEqual({ receipt_state: 'unknown', coverage: 'unknown', serving: 'unknown' });
    } finally { fixture.close(); }
  });

  it('reads nothing without the binding and leaves the receipt phase unknown', async () => {
    const fixture = testD1({ schema });
    try {
      const row = await eligibleRun(fixture);
      await worker.scheduled(event(), { DB: fixture.db } as unknown as Env);
      expect(receiptRow(fixture, row)).toEqual({ receipt_state: 'unknown', coverage: 'unknown', serving: 'unknown' });
    } finally { fixture.close(); }
  });
});

describe('PUBLICATIONS start binding', () => {
  it('starts a family whose flag is on through the cross-script binding', async () => {
    const fixture = testD1({ schema });
    try {
      fixture.sqlite.exec("UPDATE pipeline_flags SET value='1' WHERE name='starts_enabled'");
      fixture.sqlite.prepare(`INSERT INTO family_flags (family, starts_enabled, kill_switch, updated_at)
        VALUES ('DAT-01', 1, 0, ?)`).run(new Date(0).toISOString());
      const created: { id: string; params: Record<string, unknown> }[] = [];
      const instances = new Map<string, string>();
      const binding = {
        create: async ({ id, params }: { id: string; params: Record<string, unknown> }) => {
          created.push({ id, params });
          instances.set(id, 'queued');
          return { id, status: async () => ({ status: instances.get(id) ?? 'unknown' }) };
        },
        get: async (id: string) => ({ id, status: async () => ({ status: instances.get(id) ?? 'unknown' }) }),
      };
      // Seed the previous day's occurrence as already handled, so the claim
      // under test is the 17:45 occurrence of the tick's own day.
      const previous = 1796665500000;
      await admit(fixture.db as unknown as LedgerDb, {
        job: 'publications.statcan-daily', service: 'civicsignal-stage-publications', cron: '45 17 * * MON-FRI',
        expected_at: previous, family: 'DAT-01', scheduler_id: 'DAT-01-' + previous,
        instance_id: 'publication-statcan-daily-' + previous,
        receipt_key: 'weekly/publication-statcan-daily/runs/publication-statcan-daily-' + previous + '.json',
        backfill: 1, admitted_at: new Date(0).toISOString(), reason: 'seeded earlier occurrence', tick_id: 'tick-seed',
      });
      fixture.sqlite.prepare("UPDATE pipeline_runs SET status = 'observed' WHERE expected_at = ?").run(previous);
      const scheduledTime = Date.parse('2026-12-08T17:50:00Z');
      await worker.scheduled({ scheduledTime } as ScheduledController,
        { DB: fixture.db, PUBLICATIONS: binding } as unknown as Env);
      expect(created).toEqual([{
        id: 'publication-statcan-daily-1796751900000',
        params: { collection: 'statcan-daily', scheduledTime: 1796751900000 },
      }]);
      expect(fixture.sqlite.prepare("SELECT status, start_result, workflow_state FROM pipeline_runs WHERE family = 'DAT-01' AND expected_at = 1796751900000").get())
        .toEqual({ status: 'started', start_result: 'created', workflow_state: 'queued' });
    } finally { fixture.close(); }
  });
});
