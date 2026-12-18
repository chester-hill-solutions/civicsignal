import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_RECEIPT_READS_PER_TICK, OCCURRENCE_HORIZON_MINUTES, occurrenceCron, record, tick } from '../services/pipeline-control/tick';
import { admit, admitOccurrence, transition } from '../services/pipeline-control/ledger';
import { runCleanupPrimary } from '../services/pipeline-control/qualification';
import { labels, type LedgerDb } from '../services/pipeline-control/ledger';
import { registryVersion, type JobFile } from '../services/pipeline-control/registry';
import { reconcileInstance, type Env } from '../services/pipeline-control/worker';
import { testD1 } from './helpers/d1';

const schema = readFileSync('services/pipeline-control/migrations/0001_run_ledger.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0002_shadow_observation.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0003_occurrence_dispositions.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0004_jobqueue_claims.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0005_cron_ownership.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0006_heartbeat_owner.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0007_occurrences.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0008_start_authority.sql', 'utf8') + '\n' + readFileSync('services/pipeline-control/migrations/0009_receipt_attempts.sql', 'utf8') + '\n' + readFileSync('services/pipeline-control/migrations/0010_receipt_deadline.sql', 'utf8');
const close: Array<() => void> = [];
function open() {
  const fixture = testD1({ schema });
  close.push(fixture.close);
  return fixture;
}
afterEach(() => { while (close.length) close.pop()?.(); vi.unstubAllGlobals(); });

const job = (overrides: Partial<JobFile> = {}): JobFile => ({
  id: 'publications.statcan-daily', family: 'DAT-01', collection: 'statcan-daily',
  title: 'Publications: statcan-daily', owner: 'publications', controlPlane: false,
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
  it('settles a claim as observed, never as a stuck starting row', async () => {
    const { db, sqlite } = open();
    const summary = await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10 });
    expect(summary).toMatchObject({ claimed: 1, observed: 1, skipped: 0, errors: [] });
    const rows = sqlite.prepare('SELECT status, start_result, reason, policy, verdict, next_action, backfill, reason_code, policy_version, workflow_state, next_attempt_at FROM pipeline_runs').all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'observed', start_result: 'none', reason: 'cron 15 15 * * * (UTC) · shadow: starts disabled',
      policy: 'shadow-v1', verdict: 'observed-not-started', next_action: 'none; starts are disabled in shadow mode', backfill: 0,
      reason_code: 'observed-not-started-by-policy', policy_version: 'shadow-v1',
      // No credentials means no check was attempted: unknown, never 'unreachable'.
      workflow_state: 'unknown', next_attempt_at: null });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM pipeline_runs WHERE status = 'starting'").get()).toEqual({ n: 0 });
  });

  it('substitutes {scheduledTime} in receipt keys that name a parent occurrence', async () => {
    const { db, sqlite } = open();
    const servingCheck = job({ id: 'daily.serving-check', family: 'daily-checks', collection: 'serving',
      instance: 'daily-checks-{scheduledTime}', receiptKey: 'daily/runs/daily-refresh-{scheduledTime}.json' });
    await tick(db as unknown as LedgerDb, [servingCheck], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10 });
    const expected = at('2026-12-06T15:15:00Z');
    expect(sqlite.prepare('SELECT instance_id, receipt_key FROM pipeline_runs').get()).toEqual({
      instance_id: `daily-checks-${expected}`, receipt_key: `daily/runs/daily-refresh-${expected}.json` });
  });

  it('labels each occurrence of a two-cron job with the cron that fired', async () => {
    const { db, sqlite } = open();
    const twoCrons = job({ starts: { kind: 'cron', crons: ['15 15 * * *', '45 9 * * *'], timezone: 'UTC' } });
    await tick(db as unknown as LedgerDb, [twoCrons], { now: at('2026-12-06T09:50:00Z'), maxLagMinutes: 10 });
    await tick(db as unknown as LedgerDb, [twoCrons], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10 });
    const rows = sqlite.prepare('SELECT expected_at, cron FROM pipeline_runs ORDER BY expected_at').all();
    expect(rows).toEqual([
      { expected_at: at('2026-12-06T09:45:00Z'), cron: '45 9 * * *' },
      { expected_at: at('2026-12-06T15:15:00Z'), cron: '15 15 * * *' },
    ]);
  });

  it('binds a coordinator child row to the coordinator script, not the service it calls', async () => {
    const { db, sqlite } = open();
    const child = job({ id: 'daily.house', family: 'house', collection: 'refresh',
      starts: { kind: 'coordinator', coordinator: 'civicsignal-stage-daily', parent: 'DailyRefresh', cron: '15 15 * * *' } });
    await tick(db as unknown as LedgerDb, [child], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10 });
    expect(sqlite.prepare('SELECT cron, cron_owner, service FROM pipeline_runs').get())
      .toEqual({ cron: '15 15 * * *', cron_owner: 'civicsignal-stage-daily', service: 'civicsignal-stage-publications' });
    expect(sqlite.prepare('SELECT DISTINCT script_name FROM pipeline_crons WHERE cron = ?').all('15 15 * * *'))
      .toEqual([{ script_name: 'civicsignal-stage-daily' }]);
  });

  it('answers which script owns a cron from pipeline_crons, idempotently', async () => {
    const { db, sqlite } = open();
    const daily = job({ id: 'daily.refresh', family: 'daily', collection: 'refresh',
      target: { service: 'civicsignal-stage-daily', binding: 'DAILY', workflow: 'civicsignal-stage-daily', class: 'DailyRefresh' } });
    const child = job({ id: 'daily.house', family: 'house', collection: 'refresh',
      starts: { kind: 'coordinator', coordinator: 'civicsignal-stage-daily', parent: 'DailyRefresh', cron: '15 15 * * *' } });
    const publication = job({ starts: { kind: 'cron', crons: ['0 17 * * SUN', '45 17 * * MON-FRI'], timezone: 'UTC' } });
    await tick(db as unknown as LedgerDb, [daily, child, publication], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10 });
    const owners = (cron: string) => sqlite.prepare('SELECT DISTINCT script_name FROM pipeline_crons WHERE cron = ?').all(cron);
    expect(owners('15 15 * * *')).toEqual([{ script_name: 'civicsignal-stage-daily' }]);
    expect(owners('0 17 * * SUN')).toEqual([{ script_name: 'civicsignal-stage-publications' }]);
    expect(owners('45 17 * * MON-FRI')).toEqual([{ script_name: 'civicsignal-stage-publications' }]);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_crons').get()).toEqual({ n: 4 });
    await tick(db as unknown as LedgerDb, [daily, child, publication], { now: at('2026-12-06T15:25:00Z'), maxLagMinutes: 10 });
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_crons').get()).toEqual({ n: 4 });
  });

  it('keeps the single-cron label and reason unchanged', async () => {
    const { db, sqlite } = open();
    await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10 });
    expect(sqlite.prepare('SELECT cron, reason FROM pipeline_runs').get())
      .toEqual({ cron: '15 15 * * *', reason: 'cron 15 15 * * * (UTC) · shadow: starts disabled' });
  });

  it('records the deterministic first cron and names the others when two crons match one minute', async () => {
    const { db, sqlite } = open();
    const overlapping = job({ starts: { kind: 'cron', crons: ['15 15 * * *', '*/5 15 * * *'], timezone: 'UTC' } });
    await tick(db as unknown as LedgerDb, [overlapping], { now: at('2026-12-06T15:16:00Z'), maxLagMinutes: 2 });
    const rows = sqlite.prepare('SELECT expected_at, cron, crons, cron_owner, reason FROM pipeline_runs ORDER BY expected_at').all();
    expect(rows).toEqual([
      { expected_at: at('2026-12-06T15:15:00Z'), cron: '15 15 * * *',
        crons: JSON.stringify(['15 15 * * *', '*/5 15 * * *']), cron_owner: 'civicsignal-stage-publications',
        reason: 'cron 15 15 * * * (UTC) · ambiguous: also matches */5 15 * * * · shadow: starts disabled' },
    ]);
  });

  it('falls back deterministically when no configured cron matches an occurrence', () => {
    // Enumeration and matching share scheduler.ts, so the tick cannot produce an
    // unmatched occurrence; the defensive fallback is tested at the label helper.
    expect(occurrenceCron(['15 15 * * *'], at('2026-12-06T09:00:00Z')))
      .toEqual({ cron: '15 15 * * *', crons: ['15 15 * * *'], ambiguous: [], unmatched: true });
    expect(occurrenceCron([], at('2026-12-06T09:00:00Z')))
      .toEqual({ cron: 'manual', crons: ['manual'], ambiguous: [], unmatched: true });
  });

  it('labels a late occurrence as backfill and never as on-time', async () => {
    const { db, sqlite } = open();
    await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z') });
    const late = sqlite.prepare('SELECT expected_at, backfill, status, verdict FROM pipeline_runs ORDER BY expected_at LIMIT 1').get();
    expect(late).toMatchObject({ expected_at: at('2026-12-05T15:15:00Z'), backfill: 1, status: 'observed', verdict: 'backfill' });
  });

  it('is idempotent: a double tick writes no second row and no new transition', async () => {
    const { db, sqlite } = open();
    await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10 });
    const before = sqlite.prepare('SELECT job, expected_at, status, updated_at FROM pipeline_runs ORDER BY expected_at').all();
    const second = await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:10Z'), maxLagMinutes: 10 });
    expect(second.observed).toBe(0);
    expect(second.claimed).toBe(0);
    expect(sqlite.prepare('SELECT job, expected_at, status, updated_at FROM pipeline_runs ORDER BY expected_at').all()).toEqual(before);
    expect(sqlite.prepare('SELECT tick_count FROM pipeline_heartbeats').get()).toEqual({ tick_count: 2 });
  });

  it('catches up on a missed tick by recomputing the registry window', async () => {
    const { db, sqlite } = open();
    await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-01T15:20:00Z') });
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
    expect(summary.due).toBe(2);
  });

  it('single-flights per job: a live claim on one job does not block its sibling', async () => {
    const { db, sqlite } = open();
    sqlite.exec("UPDATE pipeline_flags SET value='1' WHERE name='starts_enabled'");
    const first = await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10 });
    expect(first.claimed).toBe(1);
    const second = await tick(db as unknown as LedgerDb, [job({ id: 'publications.statcan-wds', collection: 'statcan-wds-catalogue' })],
      { now: at('2026-12-06T15:20:30Z'), maxLagMinutes: 10 });
    expect(second.claimed).toBe(1);
    expect(second.skipped).toBe(0);
  });

  it('does not let a started occurrence of one job block a sibling job in the same family', async () => {
    const { db, sqlite } = open();
    sqlite.exec("UPDATE pipeline_flags SET value='1' WHERE name='starts_enabled'");
    const t0 = at('2026-12-06T15:20:00Z');
    const first = job();
    const sibling = job({ id: 'publications.statcan-wds', collection: 'statcan-wds-catalogue' });
    await tick(db as unknown as LedgerDb, [first], { now: t0, maxLagMinutes: 10 });
    await transition(db as unknown as LedgerDb, { job: first.id, expected_at: at('2026-12-06T15:15:00Z') },
      'starting', 'started', { start_result: 'created', workflow_state: 'complete' });
    const summary = await tick(db as unknown as LedgerDb, [sibling], { now: t0 + 60_000, maxLagMinutes: 10 });
    expect(summary.claimed).toBe(1);
    expect(summary.skipped).toBe(0);
    expect(sqlite.prepare('SELECT status FROM pipeline_runs WHERE job = ?').get(sibling.id)).toEqual({ status: 'starting' });
  });

  it('does not let a started qualification step block snapshot.corpus in the same family', async () => {
    const { db, sqlite } = open();
    sqlite.exec("UPDATE pipeline_flags SET value='1' WHERE name='starts_enabled'");
    await runCleanupPrimary({ db: db as unknown as LedgerDb, readTriggers: async () => [], now: new Date('2026-12-06T10:00:00Z') });
    expect(sqlite.prepare("SELECT status, family FROM pipeline_runs WHERE job = 'snapshot.qualification-cleanup-primary'").get())
      .toEqual({ status: 'started', family: 'snapshot' });
    const corpus = job({ id: 'snapshot.corpus', family: 'snapshot', collection: 'corpus',
      starts: { kind: 'cron', crons: ['13 10 * * *'], timezone: 'UTC' },
      target: { service: 'civicsignal-snapshot', binding: 'SNAPSHOT', workflow: 'civicsignal-snapshot', class: 'CorpusSnapshot' } });
    const summary = await tick(db as unknown as LedgerDb, [corpus], { now: at('2026-12-07T10:20:00Z'), maxLagMinutes: 60 });
    expect(summary.claimed).toBe(1);
    expect(summary.skipped).toBe(0);
    expect(sqlite.prepare('SELECT status FROM pipeline_runs WHERE job = ?').get('snapshot.corpus')).toEqual({ status: 'starting' });
  });

  it('blocks the same job while a started occurrence is live, then expires it after the maximum lag', async () => {
    const { db, sqlite } = open();
    sqlite.exec("UPDATE pipeline_flags SET value='1' WHERE name='starts_enabled'");
    const t0 = at('2026-12-06T15:20:00Z');
    await tick(db as unknown as LedgerDb, [job()], { now: t0, maxLagMinutes: 10 });
    const first = at('2026-12-06T15:15:00Z');
    await transition(db as unknown as LedgerDb, { job: 'publications.statcan-daily', expected_at: first },
      'starting', 'started', { start_result: 'created', workflow_state: 'complete' });

    // 25h later a new occurrence is due, but the started row still blocks its job.
    const blocked = await tick(db as unknown as LedgerDb, [job()], { now: t0 + 25 * 3600_000 });
    expect(blocked.claimed).toBe(0);
    expect(blocked.skipped).toBe(1);
    expect(sqlite.prepare('SELECT status FROM pipeline_runs WHERE expected_at = ?').get(at('2026-12-07T15:15:00Z')))
      .toEqual({ status: 'expected' });

    // Past 26h the sweep degrades the started row honestly, and the job runs again.
    const now = t0 + 26 * 3600_000;
    const expired = await tick(db as unknown as LedgerDb, [job()], { now });
    expect(expired.claimed).toBe(1);
    expect(sqlite.prepare('SELECT status, reason_code, verdict, next_action, updated_at FROM pipeline_runs WHERE expected_at = ?').get(first))
      .toEqual({ status: 'degraded', reason_code: 'started-expired', verdict: 'unverified-expired',
        next_action: 'verify owner receipt; backfill allowed', updated_at: new Date(now).toISOString() });
    expect(sqlite.prepare('SELECT status FROM pipeline_runs WHERE expected_at = ?').get(at('2026-12-07T15:15:00Z')))
      .toEqual({ status: 'starting' });
  });

  it('expires a started row once and never rewrites a non-started row', async () => {
    const { db, sqlite } = open();
    sqlite.exec("UPDATE pipeline_flags SET value='1' WHERE name='starts_enabled'");
    const ledger = db as unknown as LedgerDb;
    const now = at('2026-12-06T15:20:00Z');
    const old = now - 27 * 3600_000;
    const admittedAt = '2026-12-01T00:00:00.000Z';
    const start = async (jobId: string, expectedAt: number) => {
      await admit(ledger, { job: jobId, service: 'svc', cron: 'manual', expected_at: expectedAt, family: 'fam',
        scheduler_id: 'sched-' + expectedAt, instance_id: 'inst-' + jobId, receipt_key: 'receipt/' + jobId,
        backfill: 0, admitted_at: admittedAt, reason: 'test', tick_id: 'tick-test' });
      const key = { job: jobId, expected_at: expectedAt };
      await transition(ledger, key, 'expected', 'starting', { start_result: 'none' });
      return key;
    };
    const a = await start('a.started', old);
    await transition(ledger, a, 'starting', 'started', {});
    const b = await start('b.observed', old + 1);
    await transition(ledger, b, 'starting', 'observed', {});
    const c = await start('c.complete', old + 2);
    await transition(ledger, c, 'starting', 'started', {});
    await transition(ledger, c, 'started', 'complete', {});
    const d = await start('d.degraded', old + 3);
    await transition(ledger, d, 'starting', 'started', {});
    await transition(ledger, d, 'started', 'degraded', { reason_code: 'earlier' });

    const snapshot = () => sqlite.prepare('SELECT job, status, reason_code, verdict, next_action, updated_at FROM pipeline_runs ORDER BY job').all();
    await tick(ledger, [], { now });
    const after = snapshot();
    expect(after).toEqual([
      { job: 'a.started', status: 'degraded', reason_code: 'started-expired', verdict: 'unverified-expired',
        next_action: 'verify owner receipt; backfill allowed', updated_at: new Date(now).toISOString() },
      { job: 'b.observed', status: 'observed', reason_code: null, verdict: null, next_action: null, updated_at: admittedAt },
      { job: 'c.complete', status: 'complete', reason_code: null, verdict: null, next_action: null, updated_at: admittedAt },
      { job: 'd.degraded', status: 'degraded', reason_code: 'earlier', verdict: null, next_action: null, updated_at: admittedAt },
    ]);
    // Idempotent: the degraded row is no longer started, so a later tick rewrites nothing.
    await tick(ledger, [], { now: now + 3600_000 });
    expect(snapshot()).toEqual(after);
  });

  it('does not mark an occurrence missing when the instance cannot be read', async () => {
    const { db, sqlite } = open();
    const now = at('2026-12-06T15:20:00Z');
    await tick(db as unknown as LedgerDb, [job()], { now, maxLagMinutes: 10,
      reconcile: async () => { throw new Error('unreachable'); } });
    const row = sqlite.prepare("SELECT status, workflow_state, reason_code, verdict, next_attempt_at FROM pipeline_runs WHERE status <> 'expected'").get();
    // Unreachable is not a classification: the row stays unknown and retryable,
    // and settleShadow leaves reconcile's marker alone.
    expect(row).toMatchObject({ status: 'starting', workflow_state: 'unknown', reason_code: 'unreachable-unknown', verdict: null });
    expect((row as { next_attempt_at: number }).next_attempt_at).toBeGreaterThan(now);
  });

  it('reconciles an exact instance GET before classifying anything', async () => {
    const { db, sqlite } = open();
    await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10, reconcile: async () => 'complete' });
    expect(sqlite.prepare("SELECT status, start_result, workflow_state FROM pipeline_runs WHERE status <> 'expected'").get())
      .toEqual({ status: 'started', start_result: 'created', workflow_state: 'complete' });

    const absent = open();
    await tick(absent.db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10, reconcile: async () => 'missing' });
    const row = absent.sqlite.prepare("SELECT status, workflow_state, backfill, reason_code, verdict, next_action FROM pipeline_runs WHERE status <> 'expected'").get() as { status: string; workflow_state: string; backfill: number; reason_code: string; verdict: string; next_action: string };
    expect(row).toMatchObject({ status: 'failed', workflow_state: 'missing', reason_code: 'missing-confirmed-by-exact-get', verdict: 'missing-confirmed-by-exact-get' });
    expect(row.next_action).toContain('escalate owner');
    expect(labels(row as never, at('2026-12-06T15:20:00Z'))).toContain('missing');
  });

  it('leaves a claim starting when starts are enabled, since no start path exists yet', async () => {
    const { db, sqlite } = open();
    sqlite.exec("UPDATE pipeline_flags SET value='1' WHERE name='starts_enabled'");
    const summary = await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10 });
    expect(summary.observed).toBe(0);
    expect(sqlite.prepare('SELECT status FROM pipeline_runs').all()).toEqual([{ status: 'starting' }]);
  });

  it('settles a starting row older than the lag window instead of stranding it', async () => {
    const { db, sqlite } = open();
    sqlite.exec("UPDATE pipeline_flags SET value='1' WHERE name='starts_enabled'");
    await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10 });
    const stuck = sqlite.prepare('SELECT expected_at FROM pipeline_runs').get() as { expected_at: number };
    sqlite.exec("UPDATE pipeline_flags SET value='0' WHERE name='starts_enabled'");
    await tick(db as unknown as LedgerDb, [job()], { now: at('2027-01-06T15:20:00Z'), maxLagMinutes: 10 });
    expect(sqlite.prepare('SELECT status, reason_code, verdict FROM pipeline_runs WHERE expected_at = ?').get(stuck.expected_at))
      .toMatchObject({ status: 'observed', reason_code: 'observed-not-started-by-policy', verdict: 'observed-not-started' });
  });

  it('does not settle a fresh claim held by another tick', async () => {
    const { db, sqlite } = open();
    const first = at('2026-12-06T15:20:00Z');
    sqlite.exec("UPDATE pipeline_flags SET value='1' WHERE name='starts_enabled'");
    await tick(db as unknown as LedgerDb, [job()], { now: first, maxLagMinutes: 10 });
    sqlite.exec("UPDATE pipeline_flags SET value='0' WHERE name='starts_enabled'");
    const summary = await tick(db as unknown as LedgerDb, [job()], { now: first + 60_000, maxLagMinutes: 10 });
    expect(summary.observed).toBe(0);
    expect(sqlite.prepare('SELECT status, worker_id, claimed_at FROM pipeline_runs').get())
      .toEqual({ status: 'starting', worker_id: 'tick-' + first, claimed_at: first });
  });

  it("settles this tick's own claim as observed", async () => {
    const { db, sqlite } = open();
    const now = at('2026-12-06T15:20:00Z');
    const summary = await tick(db as unknown as LedgerDb, [job()], { now, maxLagMinutes: 10 });
    expect(summary.observed).toBe(1);
    expect(sqlite.prepare('SELECT status, worker_id, claimed_at, reason_code, verdict, next_action, policy, policy_version FROM pipeline_runs').get())
      .toEqual({ status: 'observed', worker_id: 'tick-' + now, claimed_at: now,
        reason_code: 'observed-not-started-by-policy', verdict: 'observed-not-started',
        next_action: 'none; starts are disabled in shadow mode', policy: 'shadow-v1', policy_version: 'shadow-v1' });
  });

  it('preserves a reconcile-written workflow state instead of settling it', async () => {
    const { db, sqlite } = open();
    const now = at('2026-12-06T15:20:00Z');
    const summary = await tick(db as unknown as LedgerDb, [job()], { now, maxLagMinutes: 10, reconcile: async () => 'running' });
    expect(summary.observed).toBe(0);
    expect(sqlite.prepare('SELECT status, workflow_state, reason_code, verdict, next_action FROM pipeline_runs').get())
      .toEqual({ status: 'starting', workflow_state: 'running', reason_code: 'instance-running', verdict: null, next_action: null });
  });

  it('settles an expired lease it does not hold', async () => {
    const { db, sqlite } = open();
    const ledger = db as unknown as LedgerDb;
    const now = at('2026-12-06T15:20:00Z');
    const admittedAt = '2026-12-01T00:00:00.000Z';
    const seed = (jobId: string, expectedAt: number) => admit(ledger, { job: jobId, service: 'svc', cron: 'manual',
      expected_at: expectedAt, family: 'shared-family', scheduler_id: 'sched-' + jobId, instance_id: 'inst-' + jobId,
      receipt_key: 'receipt/' + jobId, backfill: 0, admitted_at: admittedAt, reason: 'test', tick_id: 'tick-seed' });
    await seed('a.blocker', now - 2000);
    await seed('b.expired', now - 1000);
    sqlite.exec(`UPDATE pipeline_runs SET status='starting', worker_id='tick-old', claimed_at=${now - 400_000} WHERE job='b.expired'`);
    // The blocker is claimed first and takes the family, so claimDue skips the
    // expired row; only settleShadow's own lease check can settle it.
    const summary = await tick(ledger, [], { now });
    expect(summary.observed).toBe(2);
    expect(sqlite.prepare("SELECT status, reason_code, verdict FROM pipeline_runs WHERE job='b.expired'").get())
      .toEqual({ status: 'observed', reason_code: 'observed-not-started-by-policy', verdict: 'observed-not-started' });
  });

  it('counts only the rows it actually settled', async () => {
    const { db, sqlite } = open();
    const ledger = db as unknown as LedgerDb;
    const now = at('2026-12-06T15:20:00Z');
    const admittedAt = '2026-12-01T00:00:00.000Z';
    const seed = (jobId: string, family: string) => admit(ledger, { job: jobId, service: 'svc', cron: 'manual',
      expected_at: now - 10_000, family, scheduler_id: 'sched-' + jobId, instance_id: 'inst-' + jobId,
      receipt_key: 'receipt/' + jobId, backfill: 0, admitted_at: admittedAt, reason: 'test', tick_id: 'tick-seed' });
    await seed('a.own', 'fam-a');
    await seed('b.other-tick', 'fam-b');
    await seed('c.unreachable', 'fam-c');
    await seed('d.reconciled', 'fam-d');
    await seed('e.unheld', 'fam-e');
    sqlite.exec(`UPDATE pipeline_runs SET status='starting', worker_id='tick-${now}', claimed_at=${now} WHERE job='a.own'`);
    sqlite.exec(`UPDATE pipeline_runs SET status='starting', worker_id='tick-other', claimed_at=${now} WHERE job='b.other-tick'`);
    sqlite.exec(`UPDATE pipeline_runs SET status='starting', worker_id='tick-${now}', claimed_at=${now}, reason_code='unreachable-unknown' WHERE job='c.unreachable'`);
    sqlite.exec(`UPDATE pipeline_runs SET status='starting', worker_id='tick-${now}', claimed_at=${now}, workflow_state='running', reason_code='instance-running', verdict='observed-instance-active' WHERE job='d.reconciled'`);
    sqlite.exec("UPDATE pipeline_runs SET status='starting', worker_id=NULL, claimed_at=NULL WHERE job='e.unheld'");
    const snapshot = () => sqlite.prepare('SELECT job, status, reason_code, verdict, next_action, policy, updated_at FROM pipeline_runs ORDER BY job').all();
    const before = snapshot();
    const summary = await tick(ledger, [], { now });
    const changed = snapshot().filter((row, index) => JSON.stringify(row) !== JSON.stringify(before[index]))
      .map(row => (row as { job: string }).job);
    expect(summary.observed).toBe(2);
    expect(changed).toEqual(['a.own', 'e.unheld']);
  });

  it('reclaims an expired lease on the next tick and bumps attempts', async () => {
    const { db, sqlite } = open();
    sqlite.exec("UPDATE pipeline_flags SET value='1' WHERE name='starts_enabled'");
    const first = at('2026-12-06T15:20:00Z');
    await tick(db as unknown as LedgerDb, [job()], { now: first, maxLagMinutes: 10 });
    const claimed = sqlite.prepare('SELECT worker_id, claimed_at, attempts FROM pipeline_runs').get() as { worker_id: string; claimed_at: number; attempts: number };
    expect(claimed).toMatchObject({ worker_id: 'tick-' + first, claimed_at: first, attempts: 0 });
    await tick(db as unknown as LedgerDb, [job()], { now: first + 301_000, maxLagMinutes: 10 });
    expect(sqlite.prepare('SELECT worker_id, claimed_at, attempts, reason_code FROM pipeline_runs').get())
      .toMatchObject({ worker_id: 'tick-' + (first + 301_000), claimed_at: first + 301_000, attempts: 1, reason_code: 'lease-reclaimed' });
  });

  it('fails a lease-expired claim at the attempt budget instead of reclaiming it again', async () => {
    const { db, sqlite } = open();
    sqlite.exec("UPDATE pipeline_flags SET value='1' WHERE name='starts_enabled'");
    const first = at('2026-12-06T15:20:00Z');
    await tick(db as unknown as LedgerDb, [job()], { now: first, maxLagMinutes: 10 });
    sqlite.exec('UPDATE pipeline_runs SET attempts = 2, max_attempts = 3');
    const summary = await tick(db as unknown as LedgerDb, [job()], { now: first + 301_000, maxLagMinutes: 10 });
    expect(summary.claimed).toBe(0);
    expect(summary.skipped).toBe(1);
    expect(sqlite.prepare('SELECT status, attempts, reason_code, verdict FROM pipeline_runs').get())
      .toEqual({ status: 'failed', attempts: 3, reason_code: 'lease-expired-exhausted', verdict: 'failed-instance' });
  });

  it('record returns the changed-row count and reports a stale guard as a miss', async () => {
    const { db, sqlite } = open();
    const ledger = db as unknown as LedgerDb;
    const expectedAt = at('2026-12-06T15:15:00Z');
    await admit(ledger, { job: 'cas.job', service: 'svc', cron: 'manual', expected_at: expectedAt, family: 'cas',
      scheduler_id: 'sched-cas', instance_id: 'inst-cas', receipt_key: 'receipt/cas', backfill: 0,
      admitted_at: '2026-12-01T00:00:00.000Z', reason: 'test', tick_id: 'tick-seed' });
    const key = { job: 'cas.job', expected_at: expectedAt };
    expect(await record(ledger, key, { workflow_state: 'running' }, "workflow_state = 'unknown'")).toBe(1);
    // The guard is stale now: the write matches no row, so it is a miss.
    expect(await record(ledger, key, { workflow_state: 'complete' }, "workflow_state = 'unknown'")).toBe(0);
    expect(sqlite.prepare('SELECT workflow_state FROM pipeline_runs').get()).toEqual({ workflow_state: 'running' });
  });

  it('refuses settle by a wrong claim holder (CAS)', async () => {
    const { db, sqlite } = open();
    sqlite.exec("UPDATE pipeline_flags SET value='1' WHERE name='starts_enabled'");
    await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10 });
    const held = sqlite.prepare('SELECT worker_id, claimed_at FROM pipeline_runs').get() as { worker_id: string; claimed_at: number };
    const key = { job: 'publications.statcan-daily', expected_at: at('2026-12-06T15:15:00Z') };
    await expect(transition(db as unknown as LedgerDb, { ...key, lease: { workerId: 'wrong-worker', claimedAt: held.claimed_at } }, 'starting', 'started', { workflow_state: 'complete' })).resolves.toBe(false);
    await expect(transition(db as unknown as LedgerDb, { ...key, lease: { workerId: held.worker_id, claimedAt: held.claimed_at } }, 'starting', 'started', { workflow_state: 'complete' })).resolves.toBe(true);
  });

  it('retries with backoff then fails at max attempts', async () => {
    const { db, sqlite } = open();
    sqlite.exec("UPDATE pipeline_flags SET value='1' WHERE name='starts_enabled'");
    const t0 = at('2026-12-06T15:20:00Z');
    const fail = () => tick(db as unknown as LedgerDb, [job()], { now: t0, maxLagMinutes: 10, reconcile: async () => 'errored' });
    const row = () => sqlite.prepare('SELECT status, attempts, next_attempt_at, reason_code FROM pipeline_runs').get() as { status: string; attempts: number; next_attempt_at: number | null; reason_code: string | null };
    await fail();
    expect(row()).toMatchObject({ status: 'expected', attempts: 1, next_attempt_at: t0 + 1000, reason_code: 'retry-scheduled' });
    await tick(db as unknown as LedgerDb, [job()], { now: t0 + 500, maxLagMinutes: 10, reconcile: async () => 'errored' });
    expect(row().status).toBe('expected');
    await tick(db as unknown as LedgerDb, [job()], { now: t0 + 1000, maxLagMinutes: 10, reconcile: async () => 'errored' });
    expect(row()).toMatchObject({ status: 'expected', attempts: 2, next_attempt_at: t0 + 1000 + 2000 });
    await tick(db as unknown as LedgerDb, [job()], { now: t0 + 3000, maxLagMinutes: 10, reconcile: async () => 'errored' });
    expect(row()).toMatchObject({ status: 'failed', attempts: 3, reason_code: 'instance-errored' });
  });

  it('isolates a malformed job instead of breaking the tick', async () => {
    const { db, sqlite } = open();
    const summary = await tick(db as unknown as LedgerDb, [job({ starts: { kind: 'cron', crons: ['not a cron'], timezone: 'UTC' } })], { now: at('2026-12-06T15:20:00Z') });
    expect(summary.errors).toHaveLength(1);
    expect(summary.errors[0]?.job).toBe('publications.statcan-daily');
    expect(sqlite.prepare('SELECT tick_count FROM pipeline_heartbeats').get()).toEqual({ tick_count: 1 });
  });
});

describe('forward occurrence spine', () => {
  it('regenerates idempotently: a second tick at the same now inserts nothing and keeps every field', async () => {
    const { db, sqlite } = open();
    const ledger = db as unknown as LedgerDb;
    const now = at('2026-12-06T15:20:00Z');
    const first = await tick(ledger, [job()], { now, maxLagMinutes: 10 });
    // One due occurrence and one forward occurrence inside the 24h horizon.
    expect(first).toMatchObject({ due: 1, occurrences: 2, forward: 1, admitted: 1 });
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_runs').get()).toEqual({ n: 1 });
    const before = sqlite.prepare('SELECT * FROM pipeline_occurrences ORDER BY expected_at').all();
    const second = await tick(ledger, [job()], { now, maxLagMinutes: 10 });
    expect(second).toMatchObject({ due: 1, occurrences: 0, forward: 0, admitted: 1 });
    expect(sqlite.prepare('SELECT * FROM pipeline_occurrences ORDER BY expected_at').all()).toEqual(before);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_runs').get()).toEqual({ n: 1 });
  });

  it('records one occurrence carrying every matching cron for a multi-cron minute, and one run', async () => {
    const { db, sqlite } = open();
    const overlapping = job({ starts: { kind: 'cron', crons: ['15 15 * * *', '*/5 15 * * *'], timezone: 'UTC' } });
    await tick(db as unknown as LedgerDb, [overlapping], { now: at('2026-12-06T15:16:00Z'), maxLagMinutes: 2 });
    const minute = at('2026-12-06T15:15:00Z');
    const rows = sqlite.prepare('SELECT crons FROM pipeline_occurrences WHERE expected_at = ?').all(minute) as Array<{ crons: string }>;
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]?.crons ?? '[]')).toEqual(['15 15 * * *', '*/5 15 * * *']);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_runs WHERE expected_at = ?').get(minute)).toEqual({ n: 1 });
  });

  it('stamps registry_version and inventory_id, keeping the admitted version on conflict', async () => {
    const { db, sqlite } = open();
    const ledger = db as unknown as LedgerDb;
    const now = at('2026-12-06T15:20:00Z');
    const everyFive = job({ starts: { kind: 'cron', crons: ['*/5 * * * *'], timezone: 'UTC' } });
    const v1 = registryVersion([everyFive]);
    await tick(ledger, [everyFive], { now, maxLagMinutes: 10 });
    expect(sqlite.prepare('SELECT DISTINCT registry_version, inventory_id FROM pipeline_occurrences').all())
      .toEqual([{ registry_version: v1, inventory_id: 'DAT-01' }]);

    // A registry change is a new version, but existing identities keep theirs.
    const changed = job({ starts: { kind: 'cron', crons: ['*/5 * * * *'], timezone: 'UTC' },
      target: { ...everyFive.target, workflow: 'civicsignal-stage-publications-v2' } });
    const v2 = registryVersion([changed]);
    expect(v2).not.toBe(v1);
    await tick(ledger, [changed], { now: now + 10 * 60_000, maxLagMinutes: 10 });
    expect(sqlite.prepare('SELECT registry_version FROM pipeline_occurrences WHERE expected_at = ?').get(at('2026-12-06T15:15:00Z')))
      .toEqual({ registry_version: v1 });
    // Rows newly generated inside the shifted horizon carry the new version.
    expect(sqlite.prepare('SELECT registry_version FROM pipeline_occurrences WHERE expected_at = ?').get(at('2026-12-07T15:20:00Z')))
      .toEqual({ registry_version: v2 });
  });

  it('gives every mature occurrence exactly one outcome row and leaves no orphan run', async () => {
    const { db, sqlite } = open();
    const ledger = db as unknown as LedgerDb;
    const t0 = at('2026-12-06T15:20:00Z');
    await tick(ledger, [job()], { now: t0 });
    // Walk the horizon: every occurrence generated before is due by now.
    const now = t0 + OCCURRENCE_HORIZON_MINUTES * 60_000;
    await tick(ledger, [job()], { now });
    // Forward occurrences are the spine until they mature, so the one-outcome
    // invariant is compared over occurrences that have come due.
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_runs').get())
      .toEqual(sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_occurrences WHERE expected_at <= ?').get(now));
    expect(sqlite.prepare(`SELECT COUNT(*) AS n FROM pipeline_runs r LEFT JOIN pipeline_occurrences o
      ON o.job = r.job AND o.expected_at = r.expected_at WHERE o.job IS NULL`).get()).toEqual({ n: 0 });
    expect(sqlite.prepare(`SELECT COUNT(*) AS n FROM pipeline_occurrences o LEFT JOIN pipeline_runs r
      ON r.job = o.job AND r.expected_at = o.expected_at WHERE o.expected_at <= ? AND r.job IS NULL`).get(now)).toEqual({ n: 0 });
    expect(sqlite.prepare(`SELECT COUNT(*) AS n FROM (SELECT o.job, o.expected_at FROM pipeline_occurrences o
      LEFT JOIN pipeline_runs r ON r.job = o.job AND r.expected_at = o.expected_at
      GROUP BY o.job, o.expected_at HAVING COUNT(r.job) > 1)`).get()).toEqual({ n: 0 });
  });

  it('never claims a future occurrence', async () => {
    const { db, sqlite } = open();
    const ledger = db as unknown as LedgerDb;
    const now = at('2026-12-06T15:20:00Z');
    const future = now + 60 * 60_000;
    const admittedAt = new Date(now).toISOString();
    await admitOccurrence(ledger, { job: 'publications.statcan-daily', expected_at: future,
      service: 'civicsignal-stage-publications', collection: 'statcan-daily', inventory_id: 'DAT-01',
      crons: ['15 15 * * *'], instance_id: 'future-instance', receipt_key: 'future/receipt.json',
      registry_version: 'r1-1-00000000', admitted_at: admittedAt, updated_at: admittedAt });
    await admit(ledger, { job: 'publications.statcan-daily', service: 'civicsignal-stage-publications',
      cron: '15 15 * * *', expected_at: future, family: 'DAT-01', scheduler_id: 'DAT-01-' + future,
      instance_id: 'future-instance', receipt_key: 'future/receipt.json', backfill: 0,
      admitted_at: admittedAt, reason: 'seeded future occurrence', tick_id: 'tick-seed' });
    const summary = await tick(ledger, [], { now });
    expect(summary.claimed).toBe(0);
    expect(sqlite.prepare('SELECT status, worker_id, claimed_at FROM pipeline_runs WHERE expected_at = ?').get(future))
      .toEqual({ status: 'expected', worker_id: null, claimed_at: null });
  });

  it('keeps starts disabled: the flag stays 0 and no start path runs', async () => {
    const { db, sqlite } = open();
    const ledger = db as unknown as LedgerDb;
    await tick(ledger, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10 });
    await tick(ledger, [job()], { now: at('2026-12-06T15:25:00Z'), maxLagMinutes: 10 });
    expect(sqlite.prepare("SELECT value FROM pipeline_flags WHERE name = 'starts_enabled'").get()).toEqual({ value: '0' });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM pipeline_runs WHERE start_result = 'created' OR status IN ('started','complete')").get())
      .toEqual({ n: 0 });
  });

  it('generates no occurrences for a manual job', async () => {
    const { db, sqlite } = open();
    const manual = job({ starts: { kind: 'manual', note: 'operator only' } });
    const summary = await tick(db as unknown as LedgerDb, [manual], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10 });
    expect(summary).toMatchObject({ due: 0, occurrences: 0, forward: 0, admitted: 0 });
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_occurrences').get()).toEqual({ n: 0 });
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_runs').get()).toEqual({ n: 0 });
  });
});

const authed = { CF_API_TOKEN: 'token', CF_ACCOUNT_ID: 'acct' } as unknown as Env;
const viaApi = (env: Env = authed) => (j: JobFile, id: string) => reconcileInstance(env, j, id);
/** Stub the Cloudflare API: a numeric status is an HTTP error, a string is a
 * Workflow instance status in the success envelope. */
function stubInstance(status: string | number) {
  const fetchSpy = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => typeof status === 'number'
    ? new Response('{}', { status })
    : Response.json({ result: { status } }));
  vi.stubGlobal('fetch', fetchSpy);
  return fetchSpy;
}
interface VerifiedRow {
  status: string; workflow_state: string; reason_code: string | null;
  verdict: string | null; next_attempt_at: number | null; attempts: number;
}

describe('observed occurrence reconciliation against the real instance', () => {
  it('compares an observed occurrence with a running instance', async () => {
    const { db, sqlite } = open();
    const t0 = at('2026-12-06T15:20:00Z');
    await tick(db as unknown as LedgerDb, [job()], { now: t0, maxLagMinutes: 10 });
    const fetchSpy = stubInstance('Running');
    const summary = await tick(db as unknown as LedgerDb, [job()], { now: t0 + 300_000, maxLagMinutes: 10, reconcile: viaApi() });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain('/workflows/civicsignal-stage-publications/instances/');
    expect(sqlite.prepare('SELECT status, workflow_state, reason_code, verdict, next_attempt_at FROM pipeline_runs').get())
      .toMatchObject({ status: 'observed', workflow_state: 'running', reason_code: 'instance-running',
        verdict: 'observed-instance-active', next_attempt_at: null });
    expect(summary.reconciled).toMatchObject({ running: 1 });
  });

  it('replaces a started row start answer with the instance state from the exact GET', async () => {
    const { db, sqlite } = open();
    const t0 = at('2026-12-06T15:20:00Z');
    const expected = t0 - 10 * 60_000;
    await admit(db as unknown as LedgerDb, { job: 'publications.statcan-daily', service: 'civicsignal-stage-publications',
      cron: '15 15 * * *', expected_at: expected, family: 'DAT-01', scheduler_id: 'DAT-01-' + expected,
      instance_id: 'publication-statcan-daily-' + expected,
      receipt_key: 'weekly/publication-statcan-daily/runs/publication-statcan-daily-' + expected + '.json',
      backfill: 0, admitted_at: new Date(0).toISOString(), reason: 'seeded', tick_id: 'tick-seed' });
    // The start answer is all the row knows: the instance has not been asked.
    sqlite.exec("UPDATE pipeline_runs SET status = 'started', start_result = 'created', workflow_state = 'queued'");
    stubInstance('Running');
    await tick(db as unknown as LedgerDb, [job()], { now: t0, maxLagMinutes: 10, reconcile: viaApi() });
    expect(sqlite.prepare('SELECT status, workflow_state, reason_code FROM pipeline_runs WHERE expected_at = ?').get(expected))
      .toEqual({ status: 'started', workflow_state: 'running', reason_code: 'instance-running' });
  });

  it('records a confirmed missing instance without failing the observed occurrence', async () => {
    const { db, sqlite } = open();
    const t0 = at('2026-12-06T15:20:00Z');
    await tick(db as unknown as LedgerDb, [job()], { now: t0, maxLagMinutes: 10 });
    stubInstance(404);
    const summary = await tick(db as unknown as LedgerDb, [job()], { now: t0 + 300_000, maxLagMinutes: 10, reconcile: viaApi() });
    expect(summary.reconciled).toMatchObject({ missing: 1 });
    // Absence is the shadow expectation: recorded, not turned into a failure.
    expect(sqlite.prepare('SELECT status, workflow_state, reason_code, verdict FROM pipeline_runs').get())
      .toEqual({ status: 'observed', workflow_state: 'missing', reason_code: 'missing-confirmed-by-exact-get', verdict: 'observed-not-started' });
  });

  it('keeps an unreachable GET retryable instead of recording a terminal observation', async () => {
    const { db, sqlite } = open();
    const t0 = at('2026-12-06T15:20:00Z');
    await tick(db as unknown as LedgerDb, [job()], { now: t0, maxLagMinutes: 10 });
    stubInstance(500);
    await tick(db as unknown as LedgerDb, [job()], { now: t0 + 300_000, maxLagMinutes: 10, reconcile: viaApi() });
    const row = () => sqlite.prepare('SELECT status, workflow_state, reason_code, verdict, next_attempt_at, attempts FROM pipeline_runs').get() as unknown as VerifiedRow;
    expect(row()).toMatchObject({ status: 'observed', workflow_state: 'unknown', reason_code: 'unreachable-unknown', verdict: null, attempts: 1 });
    expect(row().next_attempt_at).toBeGreaterThan(t0 + 300_000);

    // The same row is verified once the API answers: unreachable was not terminal.
    stubInstance('Complete');
    await tick(db as unknown as LedgerDb, [job()], { now: row().next_attempt_at as number, maxLagMinutes: 10, reconcile: viaApi() });
    expect(row()).toMatchObject({ workflow_state: 'complete', reason_code: 'instance-complete', verdict: 'observed-instance-complete' });
  });

  it('counts a stale record guard as casMisses instead of reporting success', async () => {
    const { db, sqlite } = open();
    const t0 = at('2026-12-06T15:20:00Z');
    await tick(db as unknown as LedgerDb, [job()], { now: t0, maxLagMinutes: 10 });
    const summary = await tick(db as unknown as LedgerDb, [job()], { now: t0 + 300_000, maxLagMinutes: 10,
      reconcile: async () => {
        // The row moves between the read and the guarded write.
        sqlite.exec("UPDATE pipeline_runs SET status = 'complete' WHERE status = 'observed'");
        return 'running';
      } });
    expect(summary.casMisses).toBe(1);
    expect(sqlite.prepare('SELECT status, workflow_state FROM pipeline_runs').get())
      .toEqual({ status: 'complete', workflow_state: 'unknown' });
  });

  it('counts no casMisses when the reconcile record lands', async () => {
    const { db, sqlite } = open();
    const t0 = at('2026-12-06T15:20:00Z');
    await tick(db as unknown as LedgerDb, [job()], { now: t0, maxLagMinutes: 10 });
    const summary = await tick(db as unknown as LedgerDb, [job()], { now: t0 + 300_000, maxLagMinutes: 10, reconcile: async () => 'running' });
    expect(summary.casMisses).toBe(0);
    expect(sqlite.prepare('SELECT workflow_state, reason_code, verdict FROM pipeline_runs').get())
      .toEqual({ workflow_state: 'running', reason_code: 'instance-running', verdict: 'observed-instance-active' });
  });

  it('single-flights verification to one instance GET per family per tick', async () => {
    const { db, sqlite } = open();
    const t0 = at('2026-12-06T15:20:00Z');
    const sibling = job({ id: 'publications.statcan-wds', collection: 'statcan-wds-catalogue' });
    await tick(db as unknown as LedgerDb, [job()], { now: t0, maxLagMinutes: 10 });
    await tick(db as unknown as LedgerDb, [sibling], { now: t0, maxLagMinutes: 10 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM pipeline_runs WHERE status = 'observed'").get()).toEqual({ n: 2 });
    const fetchSpy = stubInstance('Running');
    const summary = await tick(db as unknown as LedgerDb, [job(), sibling], { now: t0 + 300_000, maxLagMinutes: 10, reconcile: viaApi() });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(summary.skipped).toBe(1);
  });
});

describe('receipt phase population', () => {
  const now = at('2026-12-06T15:20:00Z');
  type Fixture = ReturnType<typeof open>;
  /** Admit one occurrence, then put it in the state under test. */
  const seedRun = async (fixture: Fixture, opts: {
    id: string; at: number; receiptKey?: string | null; status?: string; workflowState?: string; receiptState?: string;
  }) => {
    const receiptKey = opts.receiptKey === undefined ? 'receipt/' + opts.id : opts.receiptKey;
    await admit(fixture.db as unknown as LedgerDb, { job: opts.id, service: 'svc', cron: 'manual', expected_at: opts.at,
      family: 'receipts', scheduler_id: 'sched-' + opts.id, instance_id: 'inst-' + opts.id, receipt_key: receiptKey,
      backfill: 0, admitted_at: '2026-12-01T00:00:00.000Z', reason: 'test', tick_id: 'tick-seed' });
    fixture.sqlite.prepare(`UPDATE pipeline_runs SET status = ?, workflow_state = ?, receipt_state = ?
      WHERE job = ? AND expected_at = ?`)
      .run(opts.status ?? 'started', opts.workflowState ?? 'unknown', opts.receiptState ?? 'unknown', opts.id, opts.at);
  };
  const reader = (objects: Record<string, string | null>) => {
    const reads: string[] = [];
    return { reads, read: async (key: string) => { reads.push(key); return objects[key] ?? null; } };
  };
  const phases = (fixture: Fixture) => fixture.sqlite.prepare('SELECT job, receipt_state, coverage, serving FROM pipeline_runs ORDER BY job').all();

  it('reads nothing when no reader is provided and leaves every phase unknown', async () => {
    const fixture = open();
    await seedRun(fixture, { id: 'a.no-reader', at: now - 5000 });
    const summary = await tick(fixture.db as unknown as LedgerDb, [], { now });
    expect(summary.receipts).toBe(0);
    expect(phases(fixture)).toEqual([{ job: 'a.no-reader', receipt_state: 'unknown', coverage: 'unknown', serving: 'unknown' }]);
  });

  it('maps a complete receipt to verified and a degraded receipt to degraded, only the receipt phase', async () => {
    const fixture = open();
    await seedRun(fixture, { id: 'a.complete', at: now - 4000 });
    await seedRun(fixture, { id: 'b.degraded', at: now - 3000 });
    const { reads, read } = reader({
      'receipt/a.complete': JSON.stringify({ schemaVersion: 1, status: 'complete' }),
      'receipt/b.degraded': JSON.stringify({ schemaVersion: 1, status: 'degraded' }),
    });
    const summary = await tick(fixture.db as unknown as LedgerDb, [], { now, readReceipt: read });
    expect(summary.receipts).toBe(2);
    expect(reads.sort()).toEqual(['receipt/a.complete', 'receipt/b.degraded']);
    expect(phases(fixture)).toEqual([
      { job: 'a.complete', receipt_state: 'verified', coverage: 'unknown', serving: 'unknown' },
      { job: 'b.degraded', receipt_state: 'degraded', coverage: 'unknown', serving: 'unknown' },
    ]);
  });

  it('leaves unknown for absent, unreadable, unparseable and unrecognised receipts', async () => {
    const fixture = open();
    for (const [index, id] of ['a.absent', 'b.unreadable', 'c.invalid', 'd.other'].entries()) {
      await seedRun(fixture, { id, at: now - 10_000 + index });
    }
    const { read } = reader({
      'receipt/b.unreadable': 'unreadable',
      'receipt/c.invalid': '{not json',
      'receipt/d.other': JSON.stringify({ schemaVersion: 1, status: 'running' }),
    });
    const summary = await tick(fixture.db as unknown as LedgerDb, [], { now, readReceipt: read });
    expect(summary.receipts).toBe(0);
    expect(fixture.sqlite.prepare('SELECT DISTINCT receipt_state FROM pipeline_runs').all()).toEqual([{ receipt_state: 'unknown' }]);
    expect(fixture.sqlite.prepare('SELECT DISTINCT coverage, serving FROM pipeline_runs').all()).toEqual([{ coverage: 'unknown', serving: 'unknown' }]);
  });

  it('never overwrites an existing non-unknown receipt_state', async () => {
    const fixture = open();
    await seedRun(fixture, { id: 'a.already-classified', at: now - 5000, receiptState: 'degraded' });
    const { reads, read } = reader({ 'receipt/a.already-classified': JSON.stringify({ status: 'complete' }) });
    const summary = await tick(fixture.db as unknown as LedgerDb, [], { now, readReceipt: read });
    expect(reads).toEqual([]);
    expect(summary.receipts).toBe(0);
    expect(fixture.sqlite.prepare('SELECT receipt_state FROM pipeline_runs').get()).toEqual({ receipt_state: 'degraded' });
  });

  it('reads only rows whose receipt can still be classified', async () => {
    const fixture = open();
    const base = now - 100_000;
    await seedRun(fixture, { id: 'a.started', at: base });
    await seedRun(fixture, { id: 'b.observed-unknown', at: base + 1, status: 'observed', workflowState: 'unknown' });
    await seedRun(fixture, { id: 'c.observed-missing', at: base + 2, status: 'observed', workflowState: 'missing' });
    await seedRun(fixture, { id: 'd.expected', at: base + 3, status: 'expected' });
    await seedRun(fixture, { id: 'e.no-key', at: base + 4, receiptKey: null });
    await seedRun(fixture, { id: 'f.empty-key', at: base + 5, receiptKey: '' });
    await seedRun(fixture, { id: 'g.observed-complete', at: base + 6, status: 'observed', workflowState: 'complete' });
    const { reads, read } = reader({});
    await tick(fixture.db as unknown as LedgerDb, [], { now, readReceipt: read });
    // 'started' and an observed row with a real instance state are eligible;
    // observed-unknown, observed-missing, expected, and empty keys are not.
    expect(reads).toEqual(['receipt/a.started', 'receipt/g.observed-complete']);
  });

  it('reads at most MAX_RECEIPT_READS_PER_TICK eligible rows per tick', async () => {
    const fixture = open();
    const total = MAX_RECEIPT_READS_PER_TICK + 5;
    const ids = Array.from({ length: total }, (_, index) => 'run.' + String(index).padStart(2, '0'));
    for (const [index, id] of ids.entries()) await seedRun(fixture, { id, at: now - 60_000 + index });
    const { reads, read } = reader(Object.fromEntries(ids.map(id => ['receipt/' + id, JSON.stringify({ status: 'complete' })])));
    const first = await tick(fixture.db as unknown as LedgerDb, [], { now, readReceipt: read });
    expect(first.receipts).toBe(MAX_RECEIPT_READS_PER_TICK);
    expect(reads).toHaveLength(MAX_RECEIPT_READS_PER_TICK);
    expect(fixture.sqlite.prepare("SELECT COUNT(*) AS n FROM pipeline_runs WHERE receipt_state = 'verified'").get())
      .toEqual({ n: MAX_RECEIPT_READS_PER_TICK });
    const second = await tick(fixture.db as unknown as LedgerDb, [], { now: now + 60_000, readReceipt: read });
    expect(second.receipts).toBe(5);
  });

  it('leaves a row unknown when the reader throws and completes the tick', async () => {
    const fixture = open();
    await seedRun(fixture, { id: 'a.throws', at: now - 2000 });
    await seedRun(fixture, { id: 'b.works', at: now - 1000 });
    const read = async (key: string) => {
      if (key === 'receipt/a.throws') throw new Error('R2 unavailable');
      return JSON.stringify({ status: 'complete' });
    };
    const summary = await tick(fixture.db as unknown as LedgerDb, [], { now, readReceipt: read });
    expect(summary.receipts).toBe(1);
    expect(summary.errors).toEqual([]);
    expect(fixture.sqlite.prepare('SELECT job, receipt_state FROM pipeline_runs ORDER BY job').all()).toEqual([
      { job: 'a.throws', receipt_state: 'unknown' },
      { job: 'b.works', receipt_state: 'verified' },
    ]);
  });
});

describe('receipt attempt bound', () => {
  const now = at('2026-12-06T15:20:00Z');
  type Fixture = ReturnType<typeof open>;
  /** Admit one row and put it directly in the state under test. */
  const seed = async (fixture: Fixture, id: string, opts: {
    at: number; status?: string; startResult?: string; workflowState?: string; instanceId?: string; receiptKey?: string;
    receiptDeadline?: number;
  }) => {
    await admit(fixture.db as unknown as LedgerDb, { job: id, service: 'svc', cron: 'manual', expected_at: opts.at,
      family: 'receipts', scheduler_id: 'sched-' + id, instance_id: opts.instanceId ?? 'inst-' + id,
      receipt_key: opts.receiptKey ?? 'receipt/' + id, backfill: 0, receipt_deadline: opts.receiptDeadline ?? null,
      admitted_at: '2026-12-01T00:00:00.000Z', reason: 'test', tick_id: 'tick-seed' });
    fixture.sqlite.prepare("UPDATE pipeline_runs SET status = ?, start_result = ?, workflow_state = ? WHERE job = ? AND expected_at = ?")
      .run(opts.status ?? 'started', opts.startResult ?? 'created', opts.workflowState ?? 'complete', id, opts.at);
  };
  const row = (fixture: Fixture, id: string) =>
    fixture.sqlite.prepare('SELECT receipt_state, receipt_attempts, status, workflow_state FROM pipeline_runs WHERE job = ?').get(id);

  it('reads the created instance before many older absent receipts (no starvation)', async () => {
    const fixture = open();
    for (let index = 0; index < 30; index++) {
      await seed(fixture, 'absent.' + String(index).padStart(2, '0'), {
        at: now - 100_000 + index, status: 'observed', startResult: 'none', workflowState: 'running',
      });
    }
    await seed(fixture, 'real.one', { at: now - 1000, instanceId: 'consultations-real' });
    const reads: string[] = [];
    const read = async (key: string) => {
      reads.push(key);
      return key === 'receipt/real.one' ? JSON.stringify({ instanceId: 'consultations-real', published: { revision: 'r' } }) : null;
    };
    const summary = await tick(fixture.db as unknown as LedgerDb, [], { now, readReceipt: read });
    expect(reads[0]).toBe('receipt/real.one');
    expect(summary.receipts).toBe(1);
    expect(row(fixture, 'real.one')).toEqual({ receipt_state: 'verified', receipt_attempts: 1, status: 'complete', workflow_state: 'complete' });
  });

  it('bounds absent reads and terminalizes the receipt as absent', async () => {
    const fixture = open();
    await seed(fixture, 'gone.one', { at: now - 5000 });
    const read = async () => null;
    for (let attempt = 0; attempt < 3; attempt++) {
      await tick(fixture.db as unknown as LedgerDb, [], { now: now + attempt * 60_000, readReceipt: read });
    }
    // The window closed without a receipt: the started run is settled degraded,
    // not left 'started' blocking the job's next occurrence.
    expect(row(fixture, 'gone.one')).toEqual({ receipt_state: 'absent', receipt_attempts: 3, status: 'degraded', workflow_state: 'complete' });
    const reads: string[] = [];
    await tick(fixture.db as unknown as LedgerDb, [], { now: now + 4 * 60_000,
      readReceipt: async (key: string) => { reads.push(key); return null; } });
    expect(reads).toEqual([]);
  });

  it('keeps retrying a still-running owner past the old attempt cap until its window closes', async () => {
    const fixture = open();
    const expected = now - 5 * 60_000;
    const deadline = expected + 60 * 60_000;
    await seed(fixture, 'slow.owner', { at: expected, receiptDeadline: deadline });
    const absent = async () => null;
    for (let attempt = 0; attempt < 5; attempt++) {
      await tick(fixture.db as unknown as LedgerDb, [], { now: now + attempt * 5 * 60_000, readReceipt: absent });
    }
    // Five missed reads, still inside the owner's window: unknown, not absent,
    // and the started occurrence is not failed.
    expect(row(fixture, 'slow.owner')).toEqual({ receipt_state: 'unknown', receipt_attempts: 5, status: 'started', workflow_state: 'complete' });
    const summary = await tick(fixture.db as unknown as LedgerDb, [], { now: now + 25 * 60_000,
      readReceipt: async () => JSON.stringify({ status: 'complete' }) });
    expect(summary.receipts).toBe(1);
    expect(row(fixture, 'slow.owner')).toEqual({ receipt_state: 'verified', receipt_attempts: 6, status: 'complete', workflow_state: 'complete' });
  });

  it('settles a truly failed owner as absent only after its window closes', async () => {
    const fixture = open();
    const expected = now - 5 * 60_000;
    const deadline = expected + 10 * 60_000;
    await seed(fixture, 'failed.owner', { at: expected, receiptDeadline: deadline });
    const absent = async () => null;
    await tick(fixture.db as unknown as LedgerDb, [], { now, readReceipt: absent });
    expect(row(fixture, 'failed.owner')).toMatchObject({ receipt_state: 'unknown', receipt_attempts: 1 });
    await tick(fixture.db as unknown as LedgerDb, [], { now: deadline, readReceipt: absent });
    expect(row(fixture, 'failed.owner')).toMatchObject({ receipt_state: 'absent', status: 'degraded' });
  });

  it('settles a degraded receipt as degraded instead of leaving the run started', async () => {
    const fixture = open();
    await seed(fixture, 'degraded.one', { at: now - 5000 });
    const summary = await tick(fixture.db as unknown as LedgerDb, [], {
      now, readReceipt: async () => JSON.stringify({ status: 'degraded' }),
    });
    expect(summary.receipts).toBe(1);
    expect(row(fixture, 'degraded.one')).toEqual({ receipt_state: 'degraded', receipt_attempts: 1, status: 'degraded', workflow_state: 'complete' });
  });

  it('reconciles a complete receipt and closes the started occurrence', async () => {
    const fixture = open();
    await seed(fixture, 'done.one', { at: now - 5000 });
    const summary = await tick(fixture.db as unknown as LedgerDb, [], {
      now, readReceipt: async () => JSON.stringify({ status: 'complete' }),
    });
    expect(summary.receipts).toBe(1);
    expect(row(fixture, 'done.one')).toEqual({ receipt_state: 'verified', receipt_attempts: 1, status: 'complete', workflow_state: 'complete' });
  });

  it('accepts the consultations receipt shape: no status, exact instanceId', async () => {
    const fixture = open();
    await seed(fixture, 'daily.consultations', { at: now - 5000, instanceId: 'consultations-1796765040000' });
    const summary = await tick(fixture.db as unknown as LedgerDb, [], {
      now, readReceipt: async () => JSON.stringify({ instanceId: 'consultations-1796765040000',
        published: { revision: '762a8cbf', rows: 5218 }, outcomes: { runId: '9e3f616d' } }),
    });
    expect(summary.receipts).toBe(1);
    expect(row(fixture, 'daily.consultations')).toMatchObject({ receipt_state: 'verified', status: 'complete' });
  });
});
