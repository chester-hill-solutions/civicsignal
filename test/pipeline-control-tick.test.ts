import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { occurrenceCron, tick } from '../services/pipeline-control/tick';
import { transition } from '../services/pipeline-control/ledger';
import { labels, type LedgerDb } from '../services/pipeline-control/ledger';
import type { JobFile } from '../services/pipeline-control/registry';
import { reconcileInstance, type Env } from '../services/pipeline-control/worker';
import { testD1 } from './helpers/d1';

const schema = readFileSync('services/pipeline-control/migrations/0001_run_ledger.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0002_shadow_observation.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0003_occurrence_dispositions.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0004_jobqueue_claims.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0005_cron_ownership.sql', 'utf8');
const close: Array<() => void> = [];
function open() {
  const fixture = testD1({ schema });
  close.push(fixture.close);
  return fixture;
}
afterEach(() => { while (close.length) close.pop()?.(); vi.unstubAllGlobals(); });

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

  it('keeps one in-flight occurrence per family and skips the rest', async () => {
    const { db, sqlite } = open();
    sqlite.exec("UPDATE pipeline_flags SET value='1' WHERE name='starts_enabled'");
    const first = await tick(db as unknown as LedgerDb, [job()], { now: at('2026-12-06T15:20:00Z'), maxLagMinutes: 10 });
    expect(first.claimed).toBe(1);
    const second = await tick(db as unknown as LedgerDb, [job({ id: 'publications.statcan-wds', collection: 'statcan-wds-catalogue' })],
      { now: at('2026-12-06T15:20:30Z'), maxLagMinutes: 10 });
    expect(second.claimed).toBe(0);
    expect(second.skipped).toBe(1);
  });

  it('does not mark an occurrence missing when the instance cannot be read', async () => {
    const { db, sqlite } = open();
    const now = at('2026-12-06T15:20:00Z');
    await tick(db as unknown as LedgerDb, [job()], { now, maxLagMinutes: 10,
      reconcile: async () => { throw new Error('unreachable'); } });
    const row = sqlite.prepare("SELECT status, workflow_state, reason_code, verdict, next_attempt_at FROM pipeline_runs WHERE status <> 'expected'").get();
    // Unreachable is not a classification: the row stays unknown and retryable.
    expect(row).toMatchObject({ status: 'observed', workflow_state: 'unknown', reason_code: 'unreachable-unknown', verdict: null });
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
