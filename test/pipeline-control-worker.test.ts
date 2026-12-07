import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { MAX_RECEIPT_BYTES, reconcileInstance, type Env } from '../services/pipeline-control/worker';
import type { JobFile } from '../services/pipeline-control/registry';
import { testD1 } from './helpers/d1';

const schema = readFileSync('services/pipeline-control/migrations/0001_run_ledger.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0002_shadow_observation.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0003_occurrence_dispositions.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0004_jobqueue_claims.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0005_cron_ownership.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0006_heartbeat_owner.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0007_occurrences.sql', 'utf8');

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
    fixture.sqlite.prepare("UPDATE pipeline_runs SET status = 'started', workflow_state = 'complete', receipt_key = 'weekly/runs/x.json' WHERE job = ? AND expected_at = ?")
      .run(row.job, row.expected_at);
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
