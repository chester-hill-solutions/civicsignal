import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { admit, admitOccurrence, assertTransition, claimOccurrence, DEFAULT_CLAIM_LEASE_MS, expectedTimes, labels, readFlag, renderRow, singleFlight, transition, type LedgerDb } from '../services/pipeline-control/ledger';
import { runCleanupPrimary } from '../services/pipeline-control/qualification';
import { testD1 } from './helpers/d1';

const through0006 = readFileSync('services/pipeline-control/migrations/0001_run_ledger.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0002_shadow_observation.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0003_occurrence_dispositions.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0004_jobqueue_claims.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0005_cron_ownership.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0006_heartbeat_owner.sql', 'utf8');
const schema = through0006 + '\n' +
  readFileSync('services/pipeline-control/migrations/0007_occurrences.sql', 'utf8') + '\n' +
  readFileSync('services/pipeline-control/migrations/0008_start_authority.sql', 'utf8') + '\n' + readFileSync('services/pipeline-control/migrations/0009_receipt_attempts.sql', 'utf8') + '\n' + readFileSync('services/pipeline-control/migrations/0010_receipt_deadline.sql', 'utf8');
const close: Array<() => void> = [];
function open() {
  const fixture = testD1({ schema });
  close.push(fixture.close);
  return fixture;
}
afterEach(() => { while (close.length) close.pop()?.(); });

const row = (overrides: Record<string, unknown> = {}) => ({
  job: 'publications.statcan-daily',
  service: 'civicsignal-stage-publications', cron: '0 17 * * SUN', crons: ['0 17 * * SUN'],
  cron_owner: 'civicsignal-stage-publications', expected_at: 1796517960000,
  family: 'DAT-01', scheduler_id: 'DAT-01-1796517960000',
  instance_id: 'publication-statcan-daily-1796517960000', receipt_key: 'weekly/publication-statcan-daily/runs/x.json',
  backfill: 0, admitted_at: '2026-12-06T00:00:00.000Z',
  reason: 'cron 0 17 * * SUN (UTC)', tick_id: 'tick-1796517960000', ...overrides,
});

describe('run ledger', () => {
  it('admits an occurrence once and keeps the original identity', async () => {
    const { db, sqlite } = open();
    await admit(db as unknown as LedgerDb, row());
    await admit(db as unknown as LedgerDb, row({ instance_id: 'different-instance' }));
    const rows = sqlite.prepare('SELECT instance_id, status, start_result, workflow_state, reason FROM pipeline_runs').all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ instance_id: 'publication-statcan-daily-1796517960000', status: 'expected',
      start_result: 'none', workflow_state: 'unknown', reason: 'cron 0 17 * * SUN (UTC)' });
  });

  it('guards transitions so two ticks cannot both claim an occurrence', async () => {
    const { db } = open();
    const ledger = db as unknown as LedgerDb;
    await admit(ledger, row());
    const key = { job: row().job, expected_at: row().expected_at };
    expect(await transition(ledger, key, 'expected', 'starting', { updated_at: 'a' })).toBe(true);
    expect(await transition(ledger, key, 'expected', 'starting', { updated_at: 'b' })).toBe(false);
  });

  it('rejects illegal moves, including a shadow observation becoming a start', async () => {
    expect(() => assertTransition('complete', 'starting')).toThrow('Illegal');
    expect(() => assertTransition('failed', 'complete')).toThrow('Illegal');
    expect(() => assertTransition('expected', 'observed')).toThrow('Illegal');
    expect(() => assertTransition('observed', 'started')).toThrow('Illegal');
    expect(() => assertTransition('observed', 'complete')).toThrow('Illegal');
    expect(() => assertTransition('starting', 'observed')).not.toThrow();
    expect(() => assertTransition('degraded', 'complete')).not.toThrow();
  });

  it('single-flights per job, not per family, keeping the starting lease', async () => {
    const { db } = open();
    const ledger = db as unknown as LedgerDb;
    await admit(ledger, row());
    await admit(ledger, row({ job: 'publications.statcan-wds' }));
    expect(await singleFlight(ledger, row().job)).toBe(false);
    const now = 10_000_000;
    const key = { job: row().job, expected_at: row().expected_at };
    await transition(ledger, key, 'expected', 'starting', { start_result: 'none', worker_id: 'tick-1', claimed_at: now });
    expect(await singleFlight(ledger, row().job, now + 1000)).toBe(true);
    // A sibling job in the same family is not blocked.
    expect(await singleFlight(ledger, 'publications.statcan-wds', now + 1000)).toBe(false);
    // The lease semantics for starting rows are unchanged: an expired claim does not block.
    expect(await singleFlight(ledger, row().job, now + DEFAULT_CLAIM_LEASE_MS + 1)).toBe(false);
  });

  it('refuses a direct claim while another started occurrence of the same job exists, and allows a sibling job', async () => {
    const { db } = open();
    const ledger = db as unknown as LedgerDb;
    const first = row().expected_at;
    const second = first + 24 * 3600_000;
    await admit(ledger, row({ expected_at: first }));
    await admit(ledger, row({ expected_at: second }));
    await transition(ledger, { job: row().job, expected_at: first }, 'expected', 'starting', { start_result: 'none' });
    await transition(ledger, { job: row().job, expected_at: first }, 'starting', 'started', { start_result: 'created' });
    // Bypasses the pre-check: the UPDATE itself must refuse.
    expect(await claimOccurrence(ledger, { job: row().job, expected_at: second, status: 'expected' }, second, DEFAULT_CLAIM_LEASE_MS, 'tick-2')).toBe(false);
    // Single-flight is per job: a sibling in the same family is not blocked.
    await admit(ledger, row({ job: 'publications.statcan-wds', expected_at: second }));
    expect(await claimOccurrence(ledger, { job: 'publications.statcan-wds', expected_at: second, status: 'expected' }, second, DEFAULT_CLAIM_LEASE_MS, 'tick-2')).toBe(true);
  });

  it('refuses a direct claim while another live-leased starting occurrence exists, then allows it after expiry', async () => {
    const { db } = open();
    const ledger = db as unknown as LedgerDb;
    const first = row().expected_at;
    const second = first + 24 * 3600_000;
    await admit(ledger, row({ expected_at: first }));
    await admit(ledger, row({ expected_at: second }));
    await transition(ledger, { job: row().job, expected_at: first }, 'expected', 'starting',
      { start_result: 'none', worker_id: 'tick-1', claimed_at: 1000 });
    expect(await claimOccurrence(ledger, { job: row().job, expected_at: second, status: 'expected' }, 1000 + DEFAULT_CLAIM_LEASE_MS, DEFAULT_CLAIM_LEASE_MS, 'tick-2')).toBe(false);
    expect(await claimOccurrence(ledger, { job: row().job, expected_at: second, status: 'expected' }, 1000 + DEFAULT_CLAIM_LEASE_MS + 1, DEFAULT_CLAIM_LEASE_MS, 'tick-2')).toBe(true);
  });

  it('claims one occurrence exactly once across repeated attempts', async () => {
    const { db } = open();
    const ledger = db as unknown as LedgerDb;
    await admit(ledger, row());
    const key = { job: row().job, expected_at: row().expected_at, status: 'expected' as const };
    expect(await claimOccurrence(ledger, key, 10_000, DEFAULT_CLAIM_LEASE_MS, 'tick-1')).toBe(true);
    expect(await claimOccurrence(ledger, key, 10_000, DEFAULT_CLAIM_LEASE_MS, 'tick-2')).toBe(false);
  });

  it('reclaims an expired lease only for its holder and advances attempts once', async () => {
    const { db, sqlite } = open();
    const ledger = db as unknown as LedgerDb;
    await admit(ledger, row());
    const key = { job: row().job, expected_at: row().expected_at };
    await transition(ledger, key, 'expected', 'starting', { start_result: 'none', worker_id: 'tick-1', claimed_at: 1000 });
    const now = 1000 + DEFAULT_CLAIM_LEASE_MS + 1;
    // A different holder cannot steal the expired lease.
    expect(await claimOccurrence(ledger, { ...key, status: 'starting', lease: { workerId: 'tick-2', claimedAt: 1000 } }, now, DEFAULT_CLAIM_LEASE_MS, 'tick-2')).toBe(false);
    expect(await claimOccurrence(ledger, { ...key, status: 'starting', lease: { workerId: 'tick-1', claimedAt: 1000 } }, now, DEFAULT_CLAIM_LEASE_MS, 'tick-2')).toBe(true);
    expect(sqlite.prepare('SELECT status, worker_id, claimed_at, attempts, reason_code FROM pipeline_runs').get())
      .toEqual({ status: 'starting', worker_id: 'tick-2', claimed_at: now, attempts: 1, reason_code: 'lease-reclaimed' });
    // The old holder is stale now: the same reclaim cannot land twice.
    expect(await claimOccurrence(ledger, { ...key, status: 'starting', lease: { workerId: 'tick-1', claimedAt: 1000 } }, now, DEFAULT_CLAIM_LEASE_MS, 'tick-3')).toBe(false);
  });

  it('does not read a missing change count as a successful claim', async () => {
    const noMeta = { prepare: () => ({ bind: () => ({ run: async () => ({}) }) }) } as unknown as LedgerDb;
    expect(await claimOccurrence(noMeta, { job: 'x', expected_at: 1, status: 'expected' }, 0, DEFAULT_CLAIM_LEASE_MS, 'tick-1')).toBe(false);
  });

  it('does not read a missing change count as a successful transition', async () => {
    const noMeta = { prepare: () => ({ bind: () => ({ run: async () => ({}) }) }) } as unknown as LedgerDb;
    expect(await transition(noMeta, { job: 'x', expected_at: 1 }, 'expected', 'starting')).toBe(false);
  });

  it('does not let a started snapshot.corpus block qualification cleanup in the same family', async () => {
    const { db } = open();
    const ledger = db as unknown as LedgerDb;
    const key = { job: 'snapshot.corpus', expected_at: row().expected_at };
    await admit(ledger, row({ job: key.job, family: 'snapshot' }));
    await transition(ledger, key, 'expected', 'starting', { start_result: 'none' });
    await transition(ledger, key, 'starting', 'started', { start_result: 'created', workflow_state: 'complete' });
    expect(await singleFlight(ledger, 'snapshot.corpus')).toBe(true);
    expect(await singleFlight(ledger, 'snapshot.qualification-cleanup-primary')).toBe(false);
  });

  it('renders the shadow line in text with the policy version', async () => {
    const line = renderRow({ status: 'observed', seen_at: '2026-12-06T01:10:00.000Z', policy: 'shadow-v1',
      reason: 'shadow: starts disabled', backfill: 0, expected_at: 1796517960000, workflow_state: 'unknown' });
    const times = expectedTimes(1796517960000);
    expect(line).toBe('Observed 2026-12-06T01:10:00.000Z UTC · not started by scheduler · shadow mode (starts disabled) · policy shadow-v1 · expected ' + times.utc + ' (' + times.local + ')');
    expect(line).not.toContain('starting');
    expect(renderRow({ status: 'observed', seen_at: '2026-12-06T01:10:00.000Z', policy: 'shadow-v1',
      reason: 'shadow: starts disabled', backfill: 0, expected_at: 1796517960000, workflow_state: 'running' }))
      .toContain('· instance running ·');
  });

  it('keeps observed, stuck-starting, missing and backfill distinguishable', async () => {
    const now = 1796519400000;
    expect(labels({ status: 'observed', expected_at: now - 7 * 3600_000, workflow_state: 'unknown', backfill: 0 }, now))
      .toEqual(['observed-not-started']);
    expect(labels({ status: 'starting', expected_at: now - 2 * 3600_000, workflow_state: 'unknown', backfill: 0 }, now))
      .toEqual(['stuck-starting']);
    expect(labels({ status: 'failed', expected_at: now, workflow_state: 'missing', backfill: 0 }, now))
      .toEqual(['missing']);
    // An observed occurrence is not started by policy: a confirmed absent
    // instance is the shadow outcome, not an operator alarm.
    expect(labels({ status: 'observed', expected_at: now, workflow_state: 'missing', backfill: 0 }, now))
      .toEqual(['observed-not-started']);
    expect(labels({ status: 'observed', expected_at: now - 7 * 3600_000, workflow_state: 'unknown', backfill: 1 }, now))
      .toEqual(['observed-not-started', 'backfill']);
    expect(expectedTimes(1796517960000).utc).toBe('2026-12-06T00:46:00Z');
    expect(expectedTimes(1796517960000).local).toContain('America/Toronto');
  });

  it('stores expected_at as UTC and America/Toronto local text at EST and EDT', async () => {
    expect(expectedTimes(Date.parse('2026-12-01T14:30:00Z')))
      .toEqual({ utc: '2026-12-01T14:30:00Z', local: '2026-12-01 09:30 America/Toronto' });
    expect(expectedTimes(Date.parse('2026-07-01T14:30:00Z')))
      .toEqual({ utc: '2026-07-01T14:30:00Z', local: '2026-07-01 10:30 America/Toronto' });
    const { db, sqlite } = open();
    await admit(db as unknown as LedgerDb, row({ expected_at: Date.parse('2026-12-01T14:30:00Z') }));
    await admit(db as unknown as LedgerDb, row({ expected_at: Date.parse('2026-07-01T14:30:00Z') }));
    expect(sqlite.prepare('SELECT expected_at_utc, expected_at_local FROM pipeline_runs ORDER BY expected_at').all()).toEqual([
      { expected_at_utc: '2026-07-01T14:30:00Z', expected_at_local: '2026-07-01 10:30 America/Toronto' },
      { expected_at_utc: '2026-12-01T14:30:00Z', expected_at_local: '2026-12-01 09:30 America/Toronto' },
    ]);
  });

  it('reads the persisted starts flag, defaulting to off', async () => {
    const { db, sqlite } = open();
    expect(await readFlag(db as unknown as LedgerDb, 'starts_enabled')).toBe(false);
    sqlite.exec("UPDATE pipeline_flags SET value='1' WHERE name='starts_enabled'");
    expect(await readFlag(db as unknown as LedgerDb, 'starts_enabled')).toBe(true);
  });

  it('admits an occurrence once and keeps its original identity on conflict', async () => {
    const { db, sqlite } = open();
    const ledger = db as unknown as LedgerDb;
    const occurrence = { job: row().job, expected_at: row().expected_at, service: row().service,
      collection: 'statcan-daily', inventory_id: row().family, crons: ['0 17 * * SUN'],
      instance_id: 'instance-1', receipt_key: 'receipt/1.json', registry_version: 'r1-1-deadbeef',
      admitted_at: '2026-12-06T00:00:00.000Z', updated_at: '2026-12-06T00:00:00.000Z' };
    expect(await admitOccurrence(ledger, occurrence)).toBe(true);
    expect(await admitOccurrence(ledger, { ...occurrence, instance_id: 'instance-2', registry_version: 'r1-1-cafebabe' })).toBe(false);
    const times = expectedTimes(row().expected_at);
    expect(sqlite.prepare('SELECT instance_id, registry_version, crons, expected_at_utc, expected_at_local FROM pipeline_occurrences').all())
      .toEqual([{ instance_id: 'instance-1', registry_version: 'r1-1-deadbeef', crons: JSON.stringify(['0 17 * * SUN']),
        expected_at_utc: times.utc, expected_at_local: times.local }]);
  });

  it('backfills existing runs into occurrences, preserving identity and marking legacy versions', async () => {
    const fixture = testD1({ schema: through0006 });
    close.push(fixture.close);
    // A run as it existed before 0007: no occurrence row, and no pre-0005 text.
    fixture.sqlite.exec(`INSERT INTO pipeline_runs
      (job, service, cron, expected_at, family, collection, scheduler_id, instance_id, status,
       start_result, workflow_state, receipt_state, coverage, serving, receipt_key, backfill, admitted_at, updated_at)
      VALUES ('${row().job}', '${row().service}', '${row().cron}', ${row().expected_at}, '${row().family}', 'statcan-daily',
        '${row().scheduler_id}', '${row().instance_id}', 'expected', 'none', 'unknown', 'unknown', 'unknown',
        'unknown', '${row().receipt_key}', 0, '${row().admitted_at}', '${row().admitted_at}')`);
    fixture.sqlite.exec(readFileSync('services/pipeline-control/migrations/0007_occurrences.sql', 'utf8'));
    const times = expectedTimes(row().expected_at);
    expect(fixture.sqlite.prepare('SELECT job, expected_at, service, collection, inventory_id, crons, instance_id, receipt_key, registry_version, expected_at_utc, expected_at_local, admitted_at, updated_at FROM pipeline_occurrences').get())
      .toEqual({ job: row().job, expected_at: row().expected_at, service: row().service,
        collection: 'statcan-daily', inventory_id: row().family, crons: JSON.stringify(['0 17 * * SUN']),
        instance_id: row().instance_id, receipt_key: row().receipt_key, registry_version: 'legacy-pre-0007',
        expected_at_utc: times.utc, expected_at_local: '',
        admitted_at: row().admitted_at, updated_at: row().admitted_at });
  });

  it('writes the occurrence before the run, with fallback provenance when no tick generated it', async () => {
    const { db, sqlite } = open();
    const ledger = db as unknown as LedgerDb;
    await admit(ledger, row());
    await admit(ledger, row({ instance_id: 'different-instance' }));
    expect(sqlite.prepare('SELECT job, expected_at, service, collection, inventory_id, crons, instance_id, receipt_key, registry_version, admitted_at, updated_at FROM pipeline_occurrences').all())
      .toEqual([{ job: row().job, expected_at: row().expected_at, service: row().service,
        collection: 'statcan-daily', inventory_id: row().family, crons: JSON.stringify([row().cron]),
        instance_id: row().instance_id, receipt_key: row().receipt_key, registry_version: 'unversioned-admit',
        admitted_at: row().admitted_at, updated_at: row().admitted_at }]);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_runs').get()).toEqual({ n: 1 });
  });

  it('leaves no orphan run when a qualification step admits its run', async () => {
    const { db, sqlite } = open();
    await runCleanupPrimary({ db: db as unknown as LedgerDb, readTriggers: async () => [], now: new Date('2026-12-06T10:00:00Z') });
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_runs').get()).toEqual({ n: 1 });
    expect(sqlite.prepare(`SELECT COUNT(*) AS n FROM pipeline_runs r LEFT JOIN pipeline_occurrences o
      ON o.job = r.job AND o.expected_at = r.expected_at WHERE o.job IS NULL`).get()).toEqual({ n: 0 });
  });

  it('does not read a missing change count as a successful occurrence admit', async () => {
    const noMeta = { prepare: () => ({ bind: () => ({ run: async () => ({}) }) }) } as unknown as LedgerDb;
    expect(await admitOccurrence(noMeta, { job: 'x', expected_at: 1, service: 's', collection: 'c',
      inventory_id: 'f', crons: [], instance_id: 'i', receipt_key: 'r', registry_version: 'v',
      admitted_at: 'a', updated_at: 'a' })).toBe(false);
  });
});
