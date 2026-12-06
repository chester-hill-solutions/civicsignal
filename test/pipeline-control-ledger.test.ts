import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { admit, assertTransition, singleFlight, transition, type LedgerDb } from '../services/pipeline-control/ledger';
import { testD1 } from './helpers/d1';

const schema = readFileSync('services/pipeline-control/migrations/0001_run_ledger.sql', 'utf8');
const close: Array<() => void> = [];
function open() {
  const fixture = testD1({ schema });
  close.push(fixture.close);
  return fixture;
}
afterEach(() => { while (close.length) close.pop()?.(); });

const row = (overrides: Record<string, unknown> = {}) => ({
  job: 'publications.statcan-daily',
  service: 'civicsignal-stage-publications', cron: '0 17 * * SUN', expected_at: 1796517960000,
  family: 'DAT-01', scheduler_id: 'DAT-01-1796517960000',
  instance_id: 'publication-statcan-daily-1796517960000', receipt_key: 'weekly/publication-statcan-daily/runs/x.json',
  backfill: 0, admitted_at: '2026-12-06T00:00:00.000Z', ...overrides,
});

describe('run ledger', () => {
  it('admits an occurrence once and keeps the original identity', async () => {
    const { db, sqlite } = open();
    await admit(db as unknown as LedgerDb, row());
    await admit(db as unknown as LedgerDb, row({ instance_id: 'different-instance' }));
    const rows = sqlite.prepare('SELECT instance_id, status, started, workflow_state FROM pipeline_runs').all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ instance_id: 'publication-statcan-daily-1796517960000', status: 'expected', started: 'unknown', workflow_state: 'unknown' });
  });

  it('guards transitions so two ticks cannot both claim an occurrence', async () => {
    const { db } = open();
    const ledger = db as unknown as LedgerDb;
    await admit(ledger, row());
    const key = { job: row().job, expected_at: row().expected_at };
    expect(await transition(ledger, key, 'expected', 'starting', { updated_at: 'a' })).toBe(true);
    expect(await transition(ledger, key, 'expected', 'starting', { updated_at: 'b' })).toBe(false);
  });

  it('rejects illegal moves', async () => {
    expect(() => assertTransition('complete', 'starting')).toThrow('Illegal');
    expect(() => assertTransition('failed', 'complete')).toThrow('Illegal');
    expect(() => assertTransition('skipped', 'started')).toThrow('Illegal');
    expect(() => assertTransition('expected', 'complete')).toThrow('Illegal');
    expect(() => assertTransition('degraded', 'complete')).not.toThrow();
  });

  it('keeps one in-flight occurrence per family', async () => {
    const { db } = open();
    const ledger = db as unknown as LedgerDb;
    await admit(ledger, row());
    expect(await singleFlight(ledger, 'DAT-01')).toBe(false);
    await transition(ledger, { job: row().job, expected_at: row().expected_at }, 'expected', 'starting', { started: 'no' });
    expect(await singleFlight(ledger, 'DAT-01')).toBe(true);
  });
});
