import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { tick } from '../services/pipeline-control/tick';
import type { LedgerDb } from '../services/pipeline-control/ledger';
import type { JobFile } from '../services/pipeline-control/registry';
import { testD1 } from './helpers/d1';

const schema = readFileSync('services/pipeline-control/migrations/0001_run_ledger.sql', 'utf8');
const close: Array<() => void> = [];
function open() {
  const fixture = testD1({ schema });
  close.push(fixture.close);
  return fixture;
}
afterEach(() => { while (close.length) close.pop()?.(); });

const job = (overrides: Partial<JobFile> = {}): JobFile => ({
  id: 'publications.statcan-daily', family: 'DAT-01', collection: 'statcan-daily',
  title: 'Publications: statcan-daily', owner: 'publications',
  target: { service: 'civicsignal-stage-publications', binding: 'PUBLICATIONS', workflow: 'civicsignal-stage-publications', class: 'PublicationRefresh' },
  starts: { kind: 'cron', crons: ['15 15 * * *'], timezone: 'UTC' },
  params: { collection: 'statcan-daily' }, maxConcurrency: 4, expectedWindow: { graceMinutes: 60 },
  instance: 'publication-statcan-daily-{scheduledTime}',
  receiptKey: 'weekly/publication-statcan-daily/runs/{instanceId}.json',
  retention: 'content-addressed',
  ...overrides,
});

const at = (iso: string) => Date.parse(iso);

describe('shadow tick', () => {
  it('admits and claims due occurrences but starts nothing', async () => {
    const { db, sqlite } = open();
    const summary = await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z') });
    expect(summary.errors).toEqual([]);
    expect(summary.claimed).toBe(1);
    // The 26h lag window holds yesterday's occurrence too; single-flight claims only one.
    const rows = sqlite.prepare('SELECT status, started, workflow_state FROM pipeline_runs ORDER BY expected_at').all();
    expect(rows).toEqual([{ status: 'starting', started: 'no', workflow_state: 'unknown' },
      { status: 'expected', started: 'unknown', workflow_state: 'unknown' }]);
    expect(sqlite.prepare('SELECT tick_count FROM pipeline_heartbeats').get()).toEqual({ tick_count: 1 });
  });

  it('is idempotent: a double tick writes no second row', async () => {
    const { db, sqlite } = open();
    await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z') });
    const second = await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:10Z') });
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_runs').get()).toEqual({ n: 2 });
    expect(second.claimed).toBe(0);
    expect(second.skipped).toBe(1);
    expect(sqlite.prepare('SELECT tick_count FROM pipeline_heartbeats').get()).toEqual({ tick_count: 2 });
  });

  it('catches up on a missed tick by recomputing the registry window', async () => {
    const { db, sqlite } = open();
    await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-01T15:20:00Z') });
    // No tick for two days; the next tick sees the two missed daily occurrences.
    const summary = await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-03T15:20:00Z') });
    expect(summary.due).toBe(2);
    const rows = sqlite.prepare('SELECT expected_at, backfill FROM pipeline_runs ORDER BY expected_at').all() as Array<{ expected_at: number; backfill: number }>;
    expect(rows.map(row => row.expected_at)).toEqual([
      at('2026-11-30T15:15:00Z'), at('2026-12-01T15:15:00Z'), at('2026-12-02T15:15:00Z'), at('2026-12-03T15:15:00Z'),
    ]);
    expect(rows.map(row => row.backfill)).toEqual([1, 0, 1, 0]);
  });

  it('bounds catch-up to the maximum lag', async () => {
    const { db } = open();
    const summary = await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-10T15:20:00Z') });
    expect(summary.due).toBe(2); // only occurrences inside the 26h lag window
  });

  it('keeps one in-flight occurrence per family and skips the rest', async () => {
    const { db } = open();
    const first = await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z') });
    expect(first.claimed).toBe(1);
    const second = await tick(db as unknown as LedgerDb, [job({ id: 'publications.statcan-wds', collection: 'statcan-wds-catalogue' })], { now: at('2026-12-06T15:20:30Z') });
    expect(second.claimed).toBe(0);
    expect(second.skipped).toBe(3); // both jobs' waiting occurrences stay unclaimed
  });

  it('does not mark an occurrence missing when the instance cannot be read', async () => {
    const { db, sqlite } = open();
    await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'),
      reconcile: async () => { throw new Error('unreachable'); } });
    const row = sqlite.prepare('SELECT status, workflow_state FROM pipeline_runs').get();
    expect(row).toEqual({ status: 'starting', workflow_state: 'unreachable' });
  });

  it('reconciles an exact instance GET before classifying anything', async () => {
    const { db, sqlite } = open();
    await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), reconcile: async () => 'complete' });
    expect(sqlite.prepare('SELECT status, started, workflow_state FROM pipeline_runs').get())
      .toEqual({ status: 'started', started: 'yes', workflow_state: 'complete' });

    const absent = open();
    await tick(absent.db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), reconcile: async () => 'missing' });
    expect(absent.sqlite.prepare('SELECT status, workflow_state FROM pipeline_runs').get())
      .toEqual({ status: 'failed', workflow_state: 'missing' });
  });

  it('isolates a malformed job instead of breaking the tick', async () => {
    const { db, sqlite } = open();
    const summary = await tick(db as unknown as LedgerDb, [job({ starts: { kind: 'cron', crons: ['not a cron'], timezone: 'UTC' } })], { now: at('2026-12-06T15:20:00Z') });
    expect(summary.errors).toHaveLength(1);
    expect(summary.errors[0]?.job).toBe('publications.statcan-daily');
    expect(sqlite.prepare('SELECT tick_count FROM pipeline_heartbeats').get()).toEqual({ tick_count: 1 });
  });
});
