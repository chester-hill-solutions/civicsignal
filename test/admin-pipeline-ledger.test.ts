import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LEDGER_PHASES, LEDGER_QUERY, phaseReading, readPipelineLedger, summarizeLedger,
  type LedgerDatabase, type LedgerRunRow,
} from '../src/admin/pipeline-ledger';
import { testD1 } from './helpers/d1';

const schema = ['0001_run_ledger.sql', '0002_shadow_observation.sql', '0003_occurrence_dispositions.sql', '0004_jobqueue_claims.sql', '0005_cron_ownership.sql']
  .map(file => readFileSync(`services/pipeline-control/migrations/${file}`, 'utf8')).join('\n');
const close: Array<() => void> = [];
function open() {
  const fixture = testD1({ schema });
  close.push(fixture.close);
  return fixture;
}
afterEach(() => { while (close.length) close.pop()?.(); });

const at = (value: string) => Date.parse(value);
const row = (overrides: Partial<LedgerRunRow> = {}): LedgerRunRow => ({
  family: 'FIN-07', collection: 'cihr-funding-opportunities', expected_at: at('2026-12-01T14:30:00Z'),
  status: 'observed', verdict: null, reason_code: null, next_action: null,
  workflow_state: 'unknown', receipt_state: 'unknown', coverage: 'unknown', serving: 'unknown',
  receipt_key: null, backfill: 0, ...overrides,
});

function insert(database: ReturnType<typeof open>['db'], values: Partial<LedgerRunRow> & { expected_at: number }) {
  const merged = row(values);
  return database.prepare(`INSERT INTO pipeline_runs
    (job, service, cron, expected_at, family, collection, scheduler_id, instance_id, status,
     workflow_state, receipt_state, coverage, serving, receipt_key, backfill, admitted_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(`${merged.family}.${merged.collection}`, 'owner-service', '0 14 * * *', merged.expected_at, merged.family,
      merged.collection, `scheduler-${merged.expected_at}`, `instance-${merged.collection}-${merged.expected_at}`, merged.status,
      merged.workflow_state, merged.receipt_state, merged.coverage, merged.serving, merged.receipt_key, merged.backfill,
      '2026-12-06T00:00:00.000Z', '2026-12-06T00:00:00.000Z')
    .run();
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
    expect(fin07?.lastVerified).toMatchObject({ expectedAt: '2026-12-01T14:30:00.000Z',
      receiptState: 'verified', coverage: 'complete', receiptKey: 'weekly/cihr/runs/dec1.json' });
    expect(fin07?.serving).toMatchObject({ expectedAt: '2026-12-01T14:30:00.000Z', state: 'verified' });
    expect(fin07?.retained).toBe(true);
    expect(fin07?.degradedPhases).toEqual(['workflow', 'receipt']);
    expect(fin07?.latestAttempt?.phases.serving.tone).toBe('unknown');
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
    expect(families['FIN-06']?.latestAttempt?.outcome).toBe('observed');
  });

  it('classifies each phase on its own vocabulary and never promotes an unlisted value to OK', () => {
    expect(phaseReading('receipt', 'verified')).toEqual({ state: 'verified', tone: 'ok' });
    expect(phaseReading('receipt', null)).toEqual({ state: 'unknown', tone: 'unknown' });
    expect(phaseReading('serving', 'stale')).toEqual({ state: 'stale', tone: 'degraded' });
    expect(phaseReading('workflow', 'unreachable')).toEqual({ state: 'unreachable', tone: 'degraded' });
    expect(phaseReading('coverage', 'weird')).toEqual({ state: 'weird', tone: 'pending' });
  });

  it('reads the newest occurrence and newest phase states from D1', async () => {
    const { db } = open();
    await insert(db, { expected_at: at('2026-12-01T14:30:00Z'), status: 'complete', workflow_state: 'complete',
      receipt_state: 'verified', coverage: 'complete', serving: 'verified', receipt_key: 'weekly/cihr/runs/dec1.json' });
    await insert(db, { expected_at: at('2026-12-02T14:30:00Z'), status: 'degraded', receipt_state: 'degraded', serving: 'stale' });
    await insert(db, { expected_at: at('2026-12-03T14:30:00Z'), status: 'expected' });

    const ledger = await readPipelineLedger(db);
    expect(ledger.available).toBe(true);
    const fin07 = ledger.families['FIN-07'];
    expect(fin07?.latestAttempt).toMatchObject({ expectedAt: '2026-12-03T14:30:00.000Z', outcome: 'pending' });
    expect(fin07?.lastVerified).toMatchObject({ expectedAt: '2026-12-01T14:30:00.000Z',
      receiptState: 'verified', receiptKey: 'weekly/cihr/runs/dec1.json' });
    expect(fin07?.serving).toMatchObject({ expectedAt: '2026-12-02T14:30:00.000Z', state: 'stale' });
  });

  it('issues exactly one SELECT and never writes to the ledger', async () => {
    const { db, sqlite } = open();
    await insert(db, { expected_at: at('2026-12-01T14:30:00Z') });
    const before = sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_runs').get();
    const statements: string[] = [];
    const recorder: LedgerDatabase = {
      prepare(query) {
        statements.push(query);
        return db.prepare(query);
      },
    };
    await readPipelineLedger(recorder);
    expect(statements).toEqual([LEDGER_QUERY]);
    expect(LEDGER_QUERY).toMatch(/^\s*SELECT\b/iu);
    expect(LEDGER_QUERY).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|ATTACH|PRAGMA|REPLACE|CREATE)\b/iu);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM pipeline_runs').get()).toEqual(before);
  });

  it('reports unavailable, not an empty healthy family, when the binding is absent or the read fails', async () => {
    expect(await readPipelineLedger(undefined)).toEqual({ available: false, families: {} });
    const throwing: LedgerDatabase = { prepare() { throw new Error('no such table: pipeline_runs'); } };
    expect(await readPipelineLedger(throwing)).toEqual({ available: false, families: {} });
    const rejecting: LedgerDatabase = {
      prepare: () => ({ bind: () => ({ all: async () => { throw new Error('D1 unavailable'); } }) }),
    };
    expect(await readPipelineLedger(rejecting)).toEqual({ available: false, families: {} });
  });
});
