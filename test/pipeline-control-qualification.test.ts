import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  QUALIFICATION_JOBS, recordArmReceipt, recordDisarmReceipt, runCleanupBackup, runCleanupPrimary,
  runFinalRead, runOperatorArmRequest, type QualificationDeps,
} from '../services/pipeline-control/qualification';
import type { LedgerDb } from '../services/pipeline-control/ledger';
import { testD1 } from './helpers/d1';

const schema = readFileSync('services/pipeline-control/migrations/0001_run_ledger.sql', 'utf8') + '\n'
  + readFileSync('services/pipeline-control/migrations/0002_shadow_observation.sql', 'utf8') + '\n'
  + readFileSync('services/pipeline-control/migrations/0003_occurrence_dispositions.sql', 'utf8') + '\n'
  + readFileSync('services/pipeline-control/migrations/0004_jobqueue_claims.sql', 'utf8') + '\n'
  + readFileSync('services/pipeline-control/migrations/0005_cron_ownership.sql', 'utf8') + '\n'
  + readFileSync('services/pipeline-control/migrations/0006_heartbeat_owner.sql', 'utf8')
  + '\n' + readFileSync('services/pipeline-control/migrations/0007_occurrences.sql', 'utf8')
  + '\n' + readFileSync('services/pipeline-control/migrations/0008_start_authority.sql', 'utf8') + '\n' + readFileSync('services/pipeline-control/migrations/0009_receipt_attempts.sql', 'utf8') + '\n' + readFileSync('services/pipeline-control/migrations/0010_receipt_deadline.sql', 'utf8');
const close: Array<() => void> = [];
function open() {
  const fixture = testD1({ schema });
  close.push(fixture.close);
  return fixture;
}
afterEach(() => { while (close.length) close.pop()?.(); });

const NOW = new Date('2026-12-06T10:00:00Z');
const EVENT = '2026-12-07T03:47:00.000Z';

function depsFor(db: unknown, triggers: string[]): QualificationDeps {
  return {
    db: db as LedgerDb,
    readTriggers: async () => [...triggers],
    now: NOW,
  };
}

describe('MP-02 qualification queue jobs (config-as-schedule)', () => {
  it('arm request, arm receipt, two disarm receipts, final read proves empty', async () => {
    const { db, sqlite } = open();
    const deps = depsFor(db, []);
    await expect(runOperatorArmRequest(deps, EVENT)).resolves.toMatchObject({ requested: true });
    await expect(recordArmReceipt(deps, EVENT, 'version-armed-1')).resolves.toEqual({ armed: true });
    await expect(runCleanupPrimary(deps)).resolves.toEqual({ requested: true });
    await expect(recordDisarmReceipt(deps, QUALIFICATION_JOBS.cleanupPrimary, NOW.getTime(), 'version-disarm-1'))
      .resolves.toEqual({ disarmed: true });
    await expect(runCleanupBackup(deps)).resolves.toEqual({ requested: true });
    await expect(recordDisarmReceipt(deps, QUALIFICATION_JOBS.cleanupBackup, NOW.getTime(), 'version-disarm-2'))
      .resolves.toEqual({ disarmed: true });
    await expect(runFinalRead(deps)).resolves.toEqual({ empty: true });
    const rows = sqlite.prepare('SELECT job, status, verdict, receipt_key FROM pipeline_runs ORDER BY job').all();
    expect(rows).toEqual([
      expect.objectContaining({ job: 'snapshot.qualification-cleanup-backup', status: 'complete', verdict: 'disarmed', receipt_key: 'version-disarm-2' }),
      expect.objectContaining({ job: 'snapshot.qualification-cleanup-primary', status: 'complete', verdict: 'disarmed', receipt_key: 'version-disarm-1' }),
      expect.objectContaining({ job: 'snapshot.qualification-final-read', status: 'complete', verdict: 'calendar-empty' }),
      expect.objectContaining({ job: 'snapshot.qualification-operator', status: 'complete', verdict: 'schedule-armed', receipt_key: 'version-armed-1' }),
    ]);
  });

  it('final read fails closed without both disarm receipts', async () => {
    const { db, sqlite } = open();
    const deps = depsFor(db, []);
    await expect(runFinalRead(deps)).rejects.toThrow('QUALIFICATION_disarm-receipt-missing');
    expect(sqlite.prepare('SELECT status FROM pipeline_runs').get()).toMatchObject({ status: 'failed' });
  });

  it('final read fails when deployed triggers remain', async () => {
    const { db, sqlite } = open();
    const deps = depsFor(db, ['47 3 7 12 *']);
    await runCleanupPrimary(deps);
    await recordDisarmReceipt(deps, QUALIFICATION_JOBS.cleanupPrimary, NOW.getTime(), 'version-disarm-1');
    await runCleanupBackup(deps);
    await recordDisarmReceipt(deps, QUALIFICATION_JOBS.cleanupBackup, NOW.getTime(), 'version-disarm-2');
    await expect(runFinalRead(deps)).rejects.toThrow('QUALIFICATION_calendar-not-empty');
    expect(sqlite.prepare("SELECT status FROM pipeline_runs WHERE job = 'snapshot.qualification-final-read'").get())
      .toMatchObject({ status: 'failed' });
  });

  it('rejects empty version identifiers and out-of-order receipts', async () => {
    const { db } = open();
    const deps = depsFor(db, []);
    await expect(recordArmReceipt(deps, EVENT, '  ')).rejects.toThrow('missing-version-id');
    await expect(recordArmReceipt(deps, EVENT, 'version-x')).rejects.toThrow('arm-receipt-not-landed');
    await expect(recordDisarmReceipt(deps, QUALIFICATION_JOBS.cleanupPrimary, NOW.getTime(), '')).rejects.toThrow('missing-version-id');
  });
});