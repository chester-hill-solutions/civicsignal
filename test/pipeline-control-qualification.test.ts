import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { runCleanupPrimary, runFinalRead, runOperatorArm, type QualificationDeps } from '../services/pipeline-control/qualification';
import type { LedgerDb } from '../services/pipeline-control/ledger';
import { testD1 } from './helpers/d1';

const schema = readFileSync('services/pipeline-control/migrations/0001_run_ledger.sql', 'utf8') + '\n'
  + readFileSync('services/pipeline-control/migrations/0002_shadow_observation.sql', 'utf8') + '\n'
  + readFileSync('services/pipeline-control/migrations/0003_occurrence_dispositions.sql', 'utf8') + '\n'
  + readFileSync('services/pipeline-control/migrations/0004_jobqueue_claims.sql', 'utf8');
const close: Array<() => void> = [];
function open() {
  const fixture = testD1({ schema });
  close.push(fixture.close);
  return fixture;
}
afterEach(() => { while (close.length) close.pop()?.(); });

interface MockCloud { fetchFn: typeof fetch; calls: string[]; schedules: () => string[] }

function mockCloudflare(expiresOn: string, initial: string[] = []): MockCloud {
  let schedules = [...initial];
  const calls: string[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push(method + ' ' + url);
    if (url.includes('/tokens/verify')) {
      return Response.json({ success: true, result: { status: 'active', expires_on: expiresOn } });
    }
    if (method === 'PUT') {
      const body = JSON.parse(String(init?.body)) as Array<{ cron: string }>;
      schedules = body.map(entry => entry.cron);
    }
    return Response.json({ success: true, result: { schedules: schedules.map(cron => ({ cron })) } });
  }) as typeof fetch;
  return { fetchFn, calls, schedules: () => [...schedules] };
}

const NOW = new Date('2026-12-06T10:00:00Z');
const DEADLINE = '2026-12-06T12:00:00.000Z';
const EVENT = '2026-12-07T03:47:00.000Z';

function depsFor(db: unknown, cloud: MockCloud, tokens: { operator?: string; cleanup?: string }): QualificationDeps {
  return {
    db: db as LedgerDb, fetchFn: cloud.fetchFn, accountId: 'acct-test',
    worker: 'civicsignal-v1-stage-snapshot-20261022',
    operatorToken: tokens.operator, cleanupToken: tokens.cleanup,
    now: NOW, cleanupDeadline: DEADLINE,
  };
}

describe('MP-02 qualification jobs', () => {
  it('operator arms, cleanup clears, final read proves empty', async () => {
    const { db, sqlite } = open();
    const cloud = mockCloudflare('2027-01-01T00:00:00Z');
    const deps = depsFor(db, cloud, { operator: 'op-token', cleanup: 'cu-token' });
    await expect(runOperatorArm(deps, EVENT)).resolves.toMatchObject({ armed: true });
    expect(cloud.schedules()).toHaveLength(1);
    await expect(runCleanupPrimary(deps)).resolves.toMatchObject({ cleaned: true });
    expect(cloud.schedules()).toEqual([]);
    await expect(runFinalRead(deps)).resolves.toMatchObject({ empty: true });
    const rows = sqlite.prepare('SELECT job, status, verdict, reason_code FROM pipeline_runs ORDER BY job').all();
    expect(rows).toEqual([
      expect.objectContaining({ job: 'snapshot.qualification-cleanup-primary', status: 'complete', verdict: 'calendar-empty' }),
      expect.objectContaining({ job: 'snapshot.qualification-final-read', status: 'complete', verdict: 'calendar-empty' }),
      expect.objectContaining({ job: 'snapshot.qualification-operator', status: 'started' }),
    ]);
  });

  it('expired cleanup token stops before any write', async () => {
    const { db, sqlite } = open();
    const cloud = mockCloudflare('2026-12-06T11:00:00Z', ['47 3 7 12 *']);
    const deps = depsFor(db, cloud, { cleanup: 'cu-token' });
    await expect(runCleanupPrimary(deps)).rejects.toThrow('QUALIFICATION_token-expired');
    expect(cloud.calls.some(call => call.startsWith('PUT'))).toBe(false);
    expect(cloud.schedules()).toEqual(['47 3 7 12 *']);
    expect(sqlite.prepare('SELECT status, reason_code FROM pipeline_runs').get())
      .toMatchObject({ status: 'failed', reason_code: 'qualification-failed' });
  });

  it('cleanup token alone cannot run operator jobs (shadow observed, no calls)', async () => {
    const { db, sqlite } = open();
    const cloud = mockCloudflare('2027-01-01T00:00:00Z');
    const deps = depsFor(db, cloud, { cleanup: 'cu-token' });
    await expect(runOperatorArm(deps, EVENT)).resolves.toEqual({ observed: true });
    expect(cloud.calls).toEqual([]);
    expect(sqlite.prepare('SELECT status, reason_code FROM pipeline_runs').get())
      .toMatchObject({ status: 'observed', reason_code: 'observed-not-started-by-policy' });
  });

  it('operator token alone cannot run cleanup jobs (shadow observed, no calls)', async () => {
    const { db, sqlite } = open();
    const cloud = mockCloudflare('2027-01-01T00:00:00Z', ['47 3 7 12 *']);
    const deps = depsFor(db, cloud, { operator: 'op-token' });
    await expect(runCleanupPrimary(deps)).resolves.toEqual({ observed: true });
    await expect(runFinalRead(deps)).resolves.toEqual({ observed: true });
    expect(cloud.calls).toEqual([]);
    expect(cloud.schedules()).toEqual(['47 3 7 12 *']);
  });
});