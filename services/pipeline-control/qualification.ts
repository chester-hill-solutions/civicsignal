/**
 * MP-02 qualification steps as pipeline-control queue jobs (not detached
 * guard programs). Token separation is structural: operator functions
 * read only the operator token, cleanup/final-read functions read only
 * the cleanup token. A missing token settles the ledger row as shadow
 * observed and performs no Cloudflare call. Starts remain disabled in
 * shadow; these functions run only when an operator invokes them with a
 * real token present. Token values are never logged or persisted here.
 */
import { admit, transition, type LedgerDb } from './ledger';

export const QUALIFICATION_JOBS = {
  operator: 'snapshot.qualification-operator',
  cleanupPrimary: 'snapshot.qualification-cleanup-primary',
  cleanupBackup: 'snapshot.qualification-cleanup-backup',
  finalRead: 'snapshot.qualification-final-read',
} as const;

export class QualificationError extends Error {
  constructor(readonly code: string) {
    super('QUALIFICATION_' + code);
  }
}

export interface QualificationDeps {
  db: LedgerDb;
  fetchFn: typeof fetch;
  accountId: string;
  worker: string;
  operatorToken?: string;
  cleanupToken?: string;
  now: Date;
  cleanupDeadline: string;
}

const MAX_RESPONSE_BYTES = 16 * 1024;

function schedulesUrl(deps: QualificationDeps): string {
  return 'https://api.cloudflare.com/client/v4/accounts/' + deps.accountId + '/workers/scripts/' + deps.worker + '/schedules';
}

async function apiJson(deps: QualificationDeps, token: string, url: string, init?: RequestInit): Promise<unknown> {
  const response = await deps.fetchFn(url, {
    ...init,
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', 'Cache-Control': 'no-cache, no-store', ...(init?.headers ?? {}) },
  });
  if (!response.ok) throw new QualificationError('http-' + response.status);
  const text = await response.text();
  if (new TextEncoder().encode(text).length > MAX_RESPONSE_BYTES) throw new QualificationError('response-too-large');
  return JSON.parse(text) as unknown;
}

async function verifyToken(deps: QualificationDeps, token: string): Promise<void> {
  const deadline = Date.parse(deps.cleanupDeadline);
  if (!Number.isFinite(deadline) || deadline <= deps.now.getTime()) throw new QualificationError('token-expired');
  const body = await apiJson(deps, token,
    'https://api.cloudflare.com/client/v4/accounts/' + deps.accountId + '/tokens/verify') as {
      success?: boolean; result?: { status?: string; expires_on?: string; not_before?: string };
    };
  const result = body.result;
  if (body.success !== true || result?.status !== 'active' || !result.expires_on) throw new QualificationError('token-inactive');
  if (Date.parse(result.expires_on) <= deadline + 10_000) throw new QualificationError('token-expired');
  if (result.not_before && Date.parse(result.not_before) > deps.now.getTime()) throw new QualificationError('token-not-yet-valid');
}

async function readSchedules(deps: QualificationDeps, token: string): Promise<string[]> {
  const body = await apiJson(deps, token, schedulesUrl(deps)) as { result?: { schedules?: Array<{ cron: string }> } };
  const schedules = body.result?.schedules;
  if (!Array.isArray(schedules)) throw new QualificationError('bad-response');
  return schedules.map(schedule => schedule.cron);
}

async function replaceSchedules(deps: QualificationDeps, token: string, crons: string[]): Promise<string[]> {
  const body = await apiJson(deps, token, schedulesUrl(deps), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(crons.map(cron => ({ cron }))),
  }) as { result?: { schedules?: Array<{ cron: string }> } };
  const schedules = body.result?.schedules;
  if (!Array.isArray(schedules)) throw new QualificationError('bad-response');
  return schedules.map(schedule => schedule.cron);
}

export function snapshotEventCron(scheduledAt: string): string {
  const date = new Date(scheduledAt);
  if (!Number.isFinite(date.getTime()) || date.getTime() % 60_000 !== 0 || date.toISOString() !== scheduledAt) {
    throw new QualificationError('bad-event-time');
  }
  return date.getUTCMinutes() + ' ' + date.getUTCHours() + ' ' + date.getUTCDate() + ' ' + (date.getUTCMonth() + 1) + ' *';
}

const iso = (ms: number) => new Date(ms).toISOString();

async function admitStep(deps: QualificationDeps, jobId: string, expectedAtMs: number): Promise<{ job: string; expected_at: number }> {
  const nowIso = deps.now.toISOString();
  await admit(deps.db, {
    job: jobId, service: deps.worker, cron: 'manual', expected_at: expectedAtMs,
    family: 'snapshot', scheduler_id: 'snapshot-' + expectedAtMs,
    instance_id: jobId + '-' + expectedAtMs, receipt_key: 'qualification/' + jobId + '-' + expectedAtMs + '.json',
    backfill: 0, admitted_at: nowIso, reason: 'mp02 qualification', tick_id: 'qualification-' + deps.now.getTime(),
    policy_version: 'shadow-v1',
  });
  return { job: jobId, expected_at: expectedAtMs };
}

async function claimStep(deps: QualificationDeps, key: { job: string; expected_at: number }, workerId: string) {
  const nowMs = deps.now.getTime();
  const claimed = await transition(deps.db, key, 'expected', 'starting', {
    worker_id: workerId, claimed_at: nowMs, tick_id: 'qualification-' + nowMs,
    seen_at: iso(nowMs), updated_at: iso(nowMs),
  });
  if (!claimed) throw new QualificationError('claim-not-landed');
  return { workerId, claimedAt: nowMs };
}

async function shadowObserve(deps: QualificationDeps, key: { job: string; expected_at: number }): Promise<{ observed: true }> {
  await transition(deps.db, key, 'expected', 'starting', {
    worker_id: 'qualification-shadow', claimed_at: deps.now.getTime(),
    tick_id: 'qualification-' + deps.now.getTime(), seen_at: iso(deps.now.getTime()), updated_at: iso(deps.now.getTime()),
  });
  await transition(deps.db, key, 'starting', 'observed', {
    reason: 'shadow: starts disabled', policy: 'shadow-v1', policy_version: 'shadow-v1',
    reason_code: 'observed-not-started-by-policy', verdict: 'observed-not-started',
    next_action: 'none; starts are disabled in shadow mode', updated_at: iso(deps.now.getTime()),
  });
  return { observed: true };
}

async function failStep(deps: QualificationDeps, key: { job: string; expected_at: number },
  lease: { workerId: string; claimedAt: number }, code: string): Promise<void> {
  await transition(deps.db, { ...key, lease }, 'starting', 'failed', {
    reason_code: code, verdict: 'failed-instance',
    next_action: 'check owner service logs; backfill allowed', updated_at: iso(deps.now.getTime()),
  });
}

export async function runOperatorArm(deps: QualificationDeps, scheduledAt: string): Promise<{ armed: true; cron: string } | { observed: true }> {
  const cron = snapshotEventCron(scheduledAt);
  const key = await admitStep(deps, QUALIFICATION_JOBS.operator, Date.parse(scheduledAt));
  if (!deps.operatorToken) return shadowObserve(deps, key);
  const lease = await claimStep(deps, key, 'qualification-operator');
  try {
    await verifyToken(deps, deps.operatorToken);
    const acknowledged = await replaceSchedules(deps, deps.operatorToken, [cron]);
    const observed = await readSchedules(deps, deps.operatorToken);
    if (acknowledged[0] !== cron || observed.length !== 1 || observed[0] !== cron) throw new QualificationError('not-armed');
    await transition(deps.db, { ...key, lease }, 'starting', 'started', {
      workflow_state: 'armed', reason_code: 'schedule-armed', updated_at: iso(deps.now.getTime()),
    });
    return { armed: true, cron };
  } catch (error) {
    await failStep(deps, key, lease, 'qualification-failed');
    throw error;
  }
}

async function runCleanupStep(deps: QualificationDeps, jobId: string): Promise<{ cleaned: true } | { observed: true }> {
  const key = await admitStep(deps, jobId, deps.now.getTime());
  if (!deps.cleanupToken) return shadowObserve(deps, key);
  const lease = await claimStep(deps, key, 'qualification-cleanup');
  try {
    await verifyToken(deps, deps.cleanupToken);
    const acknowledged = await replaceSchedules(deps, deps.cleanupToken, []);
    if (acknowledged.length !== 0) throw new QualificationError('cleanup-not-acknowledged');
    const remaining = await readSchedules(deps, deps.cleanupToken);
    if (remaining.length !== 0) throw new QualificationError('calendar-not-empty');
    await transition(deps.db, { ...key, lease }, 'starting', 'started', {
      workflow_state: 'empty', reason_code: 'schedules-cleared', updated_at: iso(deps.now.getTime()),
    });
    await transition(deps.db, { ...key, lease }, 'started', 'complete', {
      reason_code: 'schedules-cleared', verdict: 'calendar-empty', updated_at: iso(deps.now.getTime()),
    });
    return { cleaned: true };
  } catch (error) {
    await failStep(deps, key, lease, 'qualification-failed');
    throw error;
  }
}

export async function runCleanupPrimary(deps: QualificationDeps) {
  return runCleanupStep(deps, QUALIFICATION_JOBS.cleanupPrimary);
}

export async function runCleanupBackup(deps: QualificationDeps) {
  return runCleanupStep(deps, QUALIFICATION_JOBS.cleanupBackup);
}

export async function runFinalRead(deps: QualificationDeps): Promise<{ empty: true } | { observed: true }> {
  const key = await admitStep(deps, QUALIFICATION_JOBS.finalRead, deps.now.getTime());
  if (!deps.cleanupToken) return shadowObserve(deps, key);
  const lease = await claimStep(deps, key, 'qualification-final');
  try {
    await verifyToken(deps, deps.cleanupToken);
    const schedules = await readSchedules(deps, deps.cleanupToken);
    if (schedules.length !== 0) throw new QualificationError('calendar-not-empty');
    await transition(deps.db, { ...key, lease }, 'starting', 'started', {
      workflow_state: 'empty', reason_code: 'calendar-empty-confirmed', updated_at: iso(deps.now.getTime()),
    });
    await transition(deps.db, { ...key, lease }, 'started', 'complete', {
      reason_code: 'calendar-empty-confirmed', verdict: 'calendar-empty', updated_at: iso(deps.now.getTime()),
    });
    return { empty: true };
  } catch (error) {
    await failStep(deps, key, lease, 'qualification-failed');
    throw error;
  }
}