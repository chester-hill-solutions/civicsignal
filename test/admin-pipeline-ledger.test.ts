import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  HEARTBEAT_QUERY, LEDGER_PHASES, LEDGER_QUERY, LEDGER_WINDOW_MS, NEXT_ACTION_RUNBOOK, nextAction, operationalFamilies,
  phaseReading, readHeartbeat, readPipelineLedger, summarizeLedger, type LedgerDatabase, type LedgerRunRow,
} from '../src/admin/pipeline-ledger';
import { testD1 } from './helpers/d1';

const through0006 = ['0001_run_ledger.sql', '0002_shadow_observation.sql', '0003_occurrence_dispositions.sql', '0004_jobqueue_claims.sql', '0005_cron_ownership.sql', '0006_heartbeat_owner.sql']
  .map(file => readFileSync(`services/pipeline-control/migrations/${file}`, 'utf8')).join('\n');
const schema = through0006 + '\n' + readFileSync('services/pipeline-control/migrations/0007_occurrences.sql', 'utf8') + '\n' + readFileSync('services/pipeline-control/migrations/0008_start_authority.sql', 'utf8') + '\n' + readFileSync('services/pipeline-control/migrations/0009_receipt_attempts.sql', 'utf8') + '\n' + readFileSync('services/pipeline-control/migrations/0010_receipt_deadline.sql', 'utf8');
const close: Array<() => void> = [];
function open() {
  const fixture = testD1({ schema });
  close.push(fixture.close);
  return fixture;
}
afterEach(() => { while (close.length) close.pop()?.(); });

const at = (value: string) => Date.parse(value);
const NOW = at('2026-12-06T12:00:00Z');
const CUTOFF = NOW - LEDGER_WINDOW_MS;
const row = (overrides: Partial<LedgerRunRow> = {}): LedgerRunRow => ({
  job: 'publications.cihr-funding-opportunities',
  family: 'FIN-07', collection: 'cihr-funding-opportunities',
  service: 'owner-service', cron: '0 14 * * *', crons: null, cron_owner: 'cron-owner-service',
  expected_at: at('2026-12-01T14:30:00Z'), expected_at_utc: null, expected_at_local: null,
  status: 'observed', verdict: null, reason_code: null, next_action: null,
  workflow_state: 'unknown', receipt_state: 'unknown', coverage: 'unknown', serving: 'unknown',
  receipt_key: null, backfill: 0, family_degraded: 0, ...overrides,
});

function heartbeat(database: ReturnType<typeof open>['db'], minutesAgo: number) {
  database.prepare("INSERT INTO pipeline_heartbeats (id, at, tick_count, script_name) VALUES ('tick', ?, 7, 'civicsignal-stage-pipeline-control')")
    .bind(NOW - minutesAgo * 60_000).run();
}

function insertRun(database: ReturnType<typeof open>['db'], values: Partial<LedgerRunRow> & { expected_at: number }) {
  const merged = row(values);
  return database.prepare(`INSERT INTO pipeline_runs
    (job, service, cron, cron_owner, crons, expected_at, expected_at_utc, expected_at_local,
     family, collection, scheduler_id, instance_id, status,
     workflow_state, receipt_state, coverage, serving, receipt_key, backfill, admitted_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(merged.job, merged.service, merged.cron, merged.cron_owner, merged.crons, merged.expected_at,
      merged.expected_at_utc, merged.expected_at_local, merged.family, merged.collection,
      `scheduler-${merged.expected_at}`, `instance-${merged.collection}-${merged.expected_at}`, merged.status,
      merged.workflow_state, merged.receipt_state, merged.coverage, merged.serving, merged.receipt_key,
      merged.backfill, '2026-12-06T00:00:00.000Z', '2026-12-06T00:00:00.000Z')
    .run();
}

/** The occurrence spine only: a forward occurrence whose outcome is not written yet. */
function insertOccurrence(database: ReturnType<typeof open>['db'], values: Partial<LedgerRunRow> & { expected_at: number }) {
  const merged = row(values);
  return database.prepare(`INSERT INTO pipeline_occurrences
    (job, expected_at, service, collection, inventory_id, crons, instance_id, receipt_key,
     registry_version, expected_at_utc, expected_at_local, admitted_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(merged.job, merged.expected_at, merged.service, merged.collection, merged.family,
      merged.crons ?? JSON.stringify([merged.cron]), `instance-${merged.collection}-${merged.expected_at}`,
      merged.receipt_key ?? '', 'test-registry', merged.expected_at_utc ?? '', merged.expected_at_local ?? '',
      '2026-12-06T00:00:00.000Z', '2026-12-06T00:00:00.000Z')
    .run();
}

/** A run with its occurrence: the shape every real outcome row has. */
function insert(database: ReturnType<typeof open>['db'], values: Partial<LedgerRunRow> & { expected_at: number }) {
  insertOccurrence(database, values);
  return insertRun(database, values);
}

describe('Admin run-ledger join', () => {
  it('keeps the latest attempt, the last verified data and serving distinct (FIN-07 model)', () => {
    const families = summarizeLedger([
      row({ expected_at: at('2026-12-01T14:30:00Z'), status: 'complete', workflow_state: 'complete',
        receipt_state: 'verified', coverage: 'complete', serving: 'verified', receipt_key: 'weekly/cihr/runs/dec1.json' }),
      row({ expected_at: at('2026-12-03T14:30:00Z'), status: 'failed', workflow_state: 'errored',
        receipt_state: 'missing', verdict: 'failed-instance', next_action: 'check owner service logs; backfill allowed' }),
    ]);
    const fin07 = families['FIN-07'];
    expect(fin07?.latestAttempt).toMatchObject({ expectedAt: '2026-12-03T14:30:00.000Z', outcome: 'failed',
      verdict: 'failed-instance', nextAction: 'check owner service logs; backfill allowed' });
    expect(fin07?.latestAttempt?.action).toMatchObject({ owner: 'cron-owner-service',
      runbook: NEXT_ACTION_RUNBOOK, backfillAllowed: true });
    expect(fin07?.lastVerified).toMatchObject({ expectedAt: '2026-12-01T14:30:00.000Z',
      receiptState: 'verified', coverage: 'complete', receiptKey: 'weekly/cihr/runs/dec1.json' });
    expect(fin07?.serving).toMatchObject({ expectedAt: '2026-12-01T14:30:00.000Z', state: 'verified' });
    expect(fin07?.retained).toBe(true);
    expect(fin07?.degradedPhases).toEqual(['workflow', 'receipt']);
    expect(fin07?.latestAttempt?.phases.serving.tone).toBe('unknown');
    expect(fin07?.allAttempts.map(attempt => attempt.expectedAt))
      .toEqual(['2026-12-03T14:30:00.000Z', '2026-12-01T14:30:00.000Z']);
    expect(fin07?.attempts).toHaveLength(1);
  });

  it('lists every degraded child phase separately instead of one family badge', () => {
    const families = summarizeLedger([row({ status: 'degraded', workflow_state: 'complete',
      receipt_state: 'degraded', coverage: 'partial', serving: 'stale' })]);
    const attempt = families['FIN-07']?.latestAttempt;
    expect(attempt?.phases).toMatchObject({
      workflow: { state: 'complete', tone: 'ok' },
      receipt: { state: 'degraded', tone: 'degraded' },
      coverage: { state: 'partial', tone: 'degraded' },
      serving: { state: 'stale', tone: 'degraded' },
    });
    expect(attempt?.degradedPhases).toEqual(['receipt', 'coverage', 'serving']);
    expect(families['FIN-07']?.retained).toBe(false);
  });

  it('treats an absent row as unknown, not healthy and not degraded', () => {
    expect(summarizeLedger([])).toEqual({});
    const families = summarizeLedger([row()]);
    const fin07 = families['FIN-07'];
    expect(fin07?.latestAttempt?.outcome).toBe('observed');
    expect(fin07?.latestAttempt?.degradedPhases).toEqual([]);
    expect(fin07?.lastVerified).toBeNull();
    expect(fin07?.serving).toBeNull();
    expect(fin07?.familyDegraded).toBe(false);
    expect(LEDGER_PHASES.map(phase => fin07?.latestAttempt?.phases[phase].tone))
      .toEqual(['unknown', 'unknown', 'unknown', 'unknown']);
  });

  it('keeps one latest attempt per collection even when occurrence times tie', () => {
    const families = summarizeLedger([
      row({ family: 'FIN-06', collection: 'nserc', expected_at: at('2026-12-03T15:15:00Z') }),
      row({ family: 'FIN-06', collection: 'esdc', expected_at: at('2026-12-03T15:15:00Z') }),
      row({ family: 'FIN-06', collection: 'nserc', expected_at: at('2026-12-02T15:15:00Z'), status: 'failed' }),
    ]);
    expect(families['FIN-06']?.attempts.map(attempt => attempt.collection).sort()).toEqual(['esdc', 'nserc']);
    expect(families['FIN-06']?.attempts.every(attempt => attempt.expectedAt === '2026-12-03T15:15:00.000Z')).toBe(true);
    expect(families['FIN-06']?.allAttempts).toHaveLength(3);
    expect(families['FIN-06']?.latestAttempt?.outcome).toBe('observed');
  });

  it('classifies each phase on its own vocabulary and never promotes an unlisted value to OK', () => {
    expect(phaseReading('receipt', 'verified')).toEqual({ state: 'verified', tone: 'ok' });
    expect(phaseReading('receipt', null)).toEqual({ state: 'unknown', tone: 'unknown' });
    expect(phaseReading('serving', 'stale')).toEqual({ state: 'stale', tone: 'degraded' });
    expect(phaseReading('workflow', 'unreachable')).toEqual({ state: 'unreachable', tone: 'degraded' });
    expect(phaseReading('coverage', 'weird')).toEqual({ state: 'weird', tone: 'pending' });
  });

  it('marks the family degraded from an old degraded occurrence that is not the latest', async () => {
    const { db } = open();
    await insert(db, { expected_at: at('2026-11-01T14:30:00Z'), status: 'failed', verdict: 'failed-instance' });
    await insert(db, { expected_at: at('2026-12-05T14:30:00Z'), status: 'complete', receipt_state: 'verified' });

    const families = (await readPipelineLedger(db, NOW)).families;
    const fin07 = families['FIN-07'];
    expect(fin07?.familyDegraded).toBe(true);
    // The old row is outside the window and is not the newest of its job.
    expect(fin07?.allAttempts.map(attempt => attempt.expectedAt)).toEqual(['2026-12-05T14:30:00.000Z']);
  });

  it('marks the family degraded from a degraded phase vocabulary value outside the window', async () => {
    const { db } = open();
    await insert(db, { expected_at: at('2026-11-01T14:30:00Z'), status: 'complete', serving: 'stale' });
    await insert(db, { expected_at: at('2026-12-05T14:30:00Z'), status: 'complete', serving: 'verified' });

    const fin07 = (await readPipelineLedger(db, NOW)).families['FIN-07'];
    expect(fin07?.familyDegraded).toBe(true);
    expect(fin07?.allAttempts).toHaveLength(1);
  });

  it('returns every occurrence of one collection in the window, newest first', async () => {
    const { db } = open();
    for (const day of ['2026-12-01', '2026-12-03', '2026-12-05']) await insert(db, { expected_at: at(`${day}T14:30:00Z`) });

    const fin07 = (await readPipelineLedger(db, NOW)).families['FIN-07'];
    expect(fin07?.allAttempts.map(attempt => attempt.expectedAt)).toEqual([
      '2026-12-05T14:30:00.000Z', '2026-12-03T14:30:00.000Z', '2026-12-01T14:30:00.000Z']);
    // The per-collection latest view still has exactly one row.
    expect(fin07?.attempts).toHaveLength(1);
    expect(fin07?.latestAttempt?.expectedAt).toBe('2026-12-05T14:30:00.000Z');
  });

  it('keeps an old occurrence when it is the newest of its job', async () => {
    const { db } = open();
    await insert(db, { expected_at: at('2026-10-01T14:30:00Z'), status: 'complete' });

    const fin07 = (await readPipelineLedger(db, NOW)).families['FIN-07'];
    expect(fin07?.allAttempts.map(attempt => attempt.expectedAt)).toEqual(['2026-10-01T14:30:00.000Z']);
  });

  it('shows a forward occurrence with no outcome yet as pending, never gone and never healthy', async () => {
    const { db } = open();
    await insertOccurrence(db, { expected_at: at('2026-12-06T18:00:00Z') });

    const fin07 = (await readPipelineLedger(db, NOW)).families['FIN-07'];
    expect(fin07?.allAttempts).toHaveLength(1);
    expect(fin07?.latestAttempt).toMatchObject({
      expectedAt: '2026-12-06T18:00:00.000Z', status: 'unknown', outcome: 'pending',
      verdict: null, reasonCode: null, nextAction: null, backfill: false,
    });
    expect(fin07?.latestAttempt?.phases).toEqual({
      workflow: { state: 'unknown', tone: 'unknown' },
      receipt: { state: 'unknown', tone: 'unknown' },
      coverage: { state: 'unknown', tone: 'unknown' },
      serving: { state: 'unknown', tone: 'unknown' },
    });
    expect(fin07?.latestAttempt?.degradedPhases).toEqual([]);
    expect(fin07?.latestAttempt?.action).toMatchObject({ owner: 'owner-service', backfillAllowed: false });
    expect(fin07?.latestAttempt?.action.text)
      .toBe(`Pending. no backfill: the occurrence has not started. Owner owner-service; runbook ${NEXT_ACTION_RUNBOOK}.`);
    expect(fin07?.lastVerified).toBeNull();
    expect(fin07?.serving).toBeNull();
    expect(fin07?.familyDegraded).toBe(false);
  });

  it('still shows a legacy run whose occurrence was backfilled by 0007', async () => {
    const fixture = testD1({ schema: through0006 });
    close.push(fixture.close);
    await insertRun(fixture.db, { expected_at: at('2026-12-01T14:30:00Z') });
    fixture.sqlite.exec(readFileSync('services/pipeline-control/migrations/0007_occurrences.sql', 'utf8'));

    const fin07 = (await readPipelineLedger(fixture.db, NOW)).families['FIN-07'];
    expect(fin07?.allAttempts).toHaveLength(1);
    expect(fin07?.latestAttempt).toMatchObject({
      expectedAt: '2026-12-01T14:30:00.000Z', expectedAtUtc: '2026-12-01T14:30:00Z', outcome: 'observed',
    });
  });

  it('never fans out: one joined row per occurrence even with several cron owners', async () => {
    const { db, sqlite } = open();
    await insert(db, { expected_at: at('2026-12-01T14:30:00Z') });
    await insert(db, { expected_at: at('2026-12-03T14:30:00Z') });
    await insertOccurrence(db, { expected_at: at('2026-12-06T18:00:00Z') });
    for (const script of ['owner-zeta', 'owner-alpha']) {
      db.prepare("INSERT INTO pipeline_crons (script_name, cron, job, family) VALUES (?, '0 14 * * *', 'publications.cihr-funding-opportunities', 'FIN-07')")
        .bind(script).run();
    }

    const occurrences = (sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_occurrences').get() as { n: number }).n;
    const ledger = await readPipelineLedger(db, NOW);
    const joined = Object.values(ledger.families)
      .reduce((total, family) => total + (family?.allAttempts.length ?? 0), 0);
    expect(joined).toBe(occurrences);
    expect(ledger.families['FIN-07']?.allAttempts.map(attempt => attempt.expectedAt)).toEqual([
      '2026-12-06T18:00:00.000Z', '2026-12-03T14:30:00.000Z', '2026-12-01T14:30:00.000Z']);
  });

  it('replays the occurrence migration into the Admin schema', () => {
    const { sqlite } = open();
    expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pipeline_occurrences'").get())
      .toEqual({ name: 'pipeline_occurrences' });
  });

  it('resolves the owner through cron_owner, then pipeline_crons, then service', async () => {
    const { db } = open();
    await insert(db, { job: 'job.direct', collection: 'direct', cron_owner: 'owner-direct', expected_at: at('2026-12-05T10:00:00Z') });
    await insert(db, { job: 'job.registry', collection: 'registry', cron_owner: null, expected_at: at('2026-12-05T11:00:00Z') });
    await insert(db, { job: 'job.service', collection: 'service', cron_owner: null, expected_at: at('2026-12-05T12:00:00Z') });
    for (const script of ['owner-zeta', 'owner-registry']) {
      db.prepare("INSERT INTO pipeline_crons (script_name, cron, job, family) VALUES (?, '0 14 * * *', 'job.registry', 'FIN-07')")
        .bind(script).run();
    }

    const fin07 = (await readPipelineLedger(db, NOW)).families['FIN-07'];
    const owners = Object.fromEntries((fin07?.allAttempts ?? []).map(attempt => [attempt.collection, attempt.cronOwner]));
    expect(owners).toEqual({ direct: 'owner-direct', registry: 'owner-registry', service: 'owner-service' });
    expect(nextAction(row({ cron_owner: null, service: 'fallback-service' })).owner).toBe('fallback-service');
  });

  it('allows backfill only for a failed occurrence or a failure verdict', () => {
    const failed = nextAction(row({ status: 'failed' }));
    expect(failed).toMatchObject({ owner: 'cron-owner-service', runbook: NEXT_ACTION_RUNBOOK, backfillAllowed: true });
    expect(failed.text).toMatch(/Failed/u);
    expect(failed.text).toMatch(/backfill allowed/u);
    expect(failed.text).toContain(NEXT_ACTION_RUNBOOK);

    const missing = nextAction(row({ status: 'observed', verdict: 'missing-confirmed-by-exact-get' }));
    expect(missing.backfillAllowed).toBe(true);
    expect(missing.text).toMatch(/missing-confirmed-by-exact-get/u);

    expect(nextAction(row({ status: 'degraded', verdict: 'unverified-expired' })).backfillAllowed).toBe(true);
    expect(nextAction(row({ status: 'degraded' })).backfillAllowed).toBe(false);

    const observed = nextAction(row({ status: 'observed', verdict: 'observed-not-started' }));
    expect(observed.backfillAllowed).toBe(false);
    expect(observed.text).toMatch(/Observed, not started/u);
    expect(observed.text).toMatch(/no backfill/u);

    for (const status of ['expected', 'starting', 'started', 'complete', 'skipped', 'observed']) {
      expect(nextAction(row({ status })).backfillAllowed).toBe(false);
    }
  });

  it('carries the stored UTC and local occurrence text, deriving it when absent', async () => {
    const { db } = open();
    await insert(db, { expected_at: at('2026-12-01T14:30:00Z'),
      expected_at_utc: '2026-12-01T14:30:00Z', expected_at_local: '2026-12-01 09:30 America/Toronto' });
    await insert(db, { expected_at: at('2026-12-02T14:30:00Z'), expected_at_utc: null, expected_at_local: null });

    const attempts = (await readPipelineLedger(db, NOW)).families['FIN-07']?.allAttempts ?? [];
    expect(attempts.map(attempt => [attempt.expectedAtUtc, attempt.expectedAtLocal])).toEqual([
      ['2026-12-02T14:30:00.000Z', '2026-12-02 09:30 America/Toronto'],
      ['2026-12-01T14:30:00Z', '2026-12-01 09:30 America/Toronto'],
    ]);
  });

  it('reads the newest occurrence and newest phase states from D1', async () => {
    const { db } = open();
    await insert(db, { expected_at: at('2026-12-01T14:30:00Z'), status: 'complete', workflow_state: 'complete',
      receipt_state: 'verified', coverage: 'complete', serving: 'verified', receipt_key: 'weekly/cihr/runs/dec1.json' });
    await insert(db, { expected_at: at('2026-12-02T14:30:00Z'), status: 'degraded', receipt_state: 'degraded', serving: 'stale' });
    await insert(db, { expected_at: at('2026-12-03T14:30:00Z'), status: 'expected' });

    const ledger = await readPipelineLedger(db, NOW);
    expect(ledger.available).toBe(true);
    const fin07 = ledger.families['FIN-07'];
    expect(fin07?.allAttempts).toHaveLength(3);
    expect(fin07?.latestAttempt).toMatchObject({ expectedAt: '2026-12-03T14:30:00.000Z', outcome: 'pending' });
    expect(fin07?.lastVerified).toMatchObject({ expectedAt: '2026-12-01T14:30:00.000Z',
      receiptState: 'verified', receiptKey: 'weekly/cihr/runs/dec1.json' });
    expect(fin07?.serving).toMatchObject({ expectedAt: '2026-12-02T14:30:00.000Z', state: 'stale' });
    expect(fin07?.familyDegraded).toBe(true);
  });

  it('issues exactly one prepared SELECT and never writes to the ledger', async () => {
    const { db, sqlite } = open();
    await insert(db, { expected_at: at('2026-12-01T14:30:00Z') });
    const before = sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_runs').get();
    const beforeOccurrences = sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_occurrences').get();
    const calls: { query: string; values: unknown[]; all: number }[] = [];
    const recorder: LedgerDatabase = {
      prepare(query) {
        const call = { query, values: [] as unknown[], all: 0 };
        calls.push(call);
        const statement = db.prepare(query);
        return {
          bind: (...values: unknown[]) => {
            call.values = values;
            const bound = statement.bind(...values);
            return { all: <T,>() => { call.all++; return bound.all<T>(); } };
          },
        };
      },
    };

    await readPipelineLedger(recorder, NOW);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ query: LEDGER_QUERY, values: [CUTOFF], all: 1 });
    expect(LEDGER_QUERY).toMatch(/^\s*WITH\b[\s\S]*\bSELECT\b/iu);
    expect(LEDGER_QUERY).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|ATTACH|PRAGMA|REPLACE|CREATE)\b/iu);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_runs').get()).toEqual(before);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_occurrences').get()).toEqual(beforeOccurrences);
  });

  it('reports unavailable, not an empty healthy family, when the binding is absent or the read fails', async () => {
    expect(await readPipelineLedger(undefined, NOW)).toEqual({ available: false, families: {} });
    const throwing: LedgerDatabase = { prepare() { throw new Error('no such table: pipeline_runs'); } };
    expect(await readPipelineLedger(throwing, NOW)).toEqual({ available: false, families: {} });
    const rejecting: LedgerDatabase = {
      prepare: () => ({ bind: () => ({ all: async () => { throw new Error('D1 unavailable'); } }) }),
    };
    expect(await readPipelineLedger(rejecting, NOW)).toEqual({ available: false, families: {} });
  });

  it('reads a fresh heartbeat as available and not stale', async () => {
    const { db } = open();
    heartbeat(db, 5);
    expect(await readHeartbeat(db, NOW)).toEqual({
      available: true, at: '2026-12-06T11:55:00.000Z', tickCount: 7,
      scriptName: 'civicsignal-stage-pipeline-control', ageMinutes: 5, stale: false,
    });
  });

  it('marks a heartbeat older than 20 minutes stale while keeping it available', async () => {
    const { db } = open();
    heartbeat(db, 21);
    expect(await readHeartbeat(db, NOW)).toMatchObject({ available: true, ageMinutes: 21, stale: true });
  });

  it('treats an absent heartbeat as unavailable and stale', async () => {
    expect(await readHeartbeat(open().db, NOW)).toEqual({
      available: false, at: null, tickCount: null, scriptName: null, ageMinutes: null, stale: true,
    });
  });

  it('treats an unreadable heartbeat as unavailable and stale', async () => {
    const throwing: LedgerDatabase = { prepare() { throw new Error('no such table: pipeline_heartbeats'); } };
    expect(await readHeartbeat(throwing, NOW)).toMatchObject({ available: false, at: null, stale: true });
  });

  it('issues exactly one read-only SELECT for the heartbeat', async () => {
    const { db } = open();
    heartbeat(db, 5);
    const calls: { query: string; values: unknown[]; all: number }[] = [];
    const recorder: LedgerDatabase = {
      prepare(query) {
        const call = { query, values: [] as unknown[], all: 0 };
        calls.push(call);
        const statement = db.prepare(query);
        return { bind: (...values: unknown[]) => {
          call.values = values;
          const bound = statement.bind(...values);
          return { all: <T,>() => { call.all++; return bound.all<T>(); } };
        } };
      },
    };
    await readHeartbeat(recorder, NOW);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ query: HEARTBEAT_QUERY, values: [], all: 1 });
    expect(HEARTBEAT_QUERY).toMatch(/^\s*SELECT\b/iu);
    expect(HEARTBEAT_QUERY).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|ATTACH|PRAGMA|REPLACE|CREATE)\b/iu);
  });
});

describe('Operational ledger families', () => {
  const inventory = ['PAR-01', 'FIN-07'];
  // The shape Admin reads: one public family and one internal operational one.
  const families = () => summarizeLedger([
    row({ family: 'PAR-01', collection: 'public', expected_at: at('2026-12-05T14:30:00Z'), status: 'complete' }),
    row({
      family: 'parlvu-captions', job: 'parlvu-captions.capture', collection: 'capture',
      expected_at: at('2026-12-06T18:05:00Z'), status: 'failed', verdict: 'failed', workflow_state: 'errored',
      family_degraded: 1,
    }),
  ]);

  it('includes a ledger family absent from the public inventory with its attempts', () => {
    const extra = operationalFamilies(families(), inventory);
    expect(extra.map(entry => entry.id)).toEqual(['parlvu-captions']);
    expect(extra[0]?.family.allAttempts).toHaveLength(1);
    expect(extra[0]?.family.latestAttempt).toMatchObject({
      job: 'parlvu-captions.capture', collection: 'capture', outcome: 'failed',
    });
  });

  it('does not duplicate a family present in both the inventory and the ledger', () => {
    expect(operationalFamilies(families(), [...inventory, 'parlvu-captions'])).toEqual([]);
  });

  it('returns nothing when every ledger family is in the inventory, so the group is not rendered', () => {
    const onlyInventory = summarizeLedger([row({ family: 'PAR-01' })]);
    expect(operationalFamilies(onlyInventory, inventory)).toEqual([]);
  });

  it('flags a degraded operational family', () => {
    const [entry] = operationalFamilies(families(), inventory);
    expect(entry?.family.familyDegraded).toBe(true);
    expect(entry?.family.latestAttempt?.degradedPhases).toContain('workflow');
  });

  it('applies search to the family, job and collection, and no inventory filters', () => {
    const view = families();
    for (const needle of ['parlvu', 'capture', 'PARLVU-CAPTIONS.CAPTURE']) {
      expect(operationalFamilies(view, inventory, needle).map(entry => entry.id)).toEqual(['parlvu-captions']);
    }
    expect(operationalFamilies(view, inventory, 'no-such-family')).toEqual([]);
  });

  it('assembles a ledger-only family from the real query as an extra row', async () => {
    const { db } = open();
    await insert(db, {
      family: 'parlvu-captions', job: 'parlvu-captions.capture', collection: 'capture',
      expected_at: at('2026-12-06T18:05:00Z'), status: 'failed', verdict: 'failed', workflow_state: 'errored',
    });
    await insert(db, { family: 'PAR-01', collection: 'public', expected_at: at('2026-12-05T14:30:00Z'), status: 'complete' });

    const ledger = await readPipelineLedger(db, NOW);
    const extra = operationalFamilies(ledger.families, ['PAR-01']);
    expect(extra.map(entry => entry.id)).toEqual(['parlvu-captions']);
    expect(extra[0]?.family.allAttempts).toHaveLength(1);
    expect(extra[0]?.family.familyDegraded).toBe(true);
  });

  it('orders a degraded operational family first', () => {
    const view = summarizeLedger([
      row({ family: 'aaa-operational', job: 'aaa.job', collection: 'aaa', expected_at: at('2026-12-05T14:30:00Z') }),
      row({ family: 'zzz-operational', job: 'zzz.job', collection: 'zzz', expected_at: at('2026-12-05T15:30:00Z'), status: 'failed', family_degraded: 1 }),
    ]);
    expect(operationalFamilies(view, []).map(entry => entry.id)).toEqual(['zzz-operational', 'aaa-operational']);
  });
});
