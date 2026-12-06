/**
 * MP-02 qualification steps as pipeline-control queue jobs (round-5
 * redesign: config-as-schedule, no API tokens). The staging snapshot
 * Worker config carries the qualification cron. A cf deploy arms the
 * schedule. A redeploy without the cron disarms it. The deployed
 * version identifier is the arming receipt.
 *
 * Queue jobs record state in the ledger only. The operator executes
 * arm/disarm redeploys outside the queue and records each receipt
 * (new version identifier) against the job row. The final read job
 * verifies the deployed triggers through injected cf read access and
 * requires both cleanup receipts before it can pass. Missing receipt
 * or non-empty triggers fail closed. Starts remain disabled.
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
  /** Reads deployed cron triggers as `cf workers triggers list` would.
   * Injected by the operator invocation; never a token in this module. */
  readTriggers: () => Promise<string[]>;
  now: Date;
}

const iso = (ms: number) => new Date(ms).toISOString();

export function snapshotEventCron(scheduledAt: string): string {
  const date = new Date(scheduledAt);
  if (!Number.isFinite(date.getTime()) || date.getTime() % 60_000 !== 0 || date.toISOString() !== scheduledAt) {
    throw new QualificationError('bad-event-time');
  }
  return date.getUTCMinutes() + ' ' + date.getUTCHours() + ' ' + date.getUTCDate() + ' ' + (date.getUTCMonth() + 1) + ' *';
}

async function admitStep(deps: QualificationDeps, jobId: string, expectedAtMs: number): Promise<{ job: string; expected_at: number }> {
  const nowIso = deps.now.toISOString();
  await admit(deps.db, {
    job: jobId, service: 'civicsignal-v1-stage-snapshot-20261022', cron: 'manual', expected_at: expectedAtMs,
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

async function failStep(deps: QualificationDeps, key: { job: string; expected_at: number },
  lease: { workerId: string; claimedAt: number }, code: string): Promise<void> {
  await transition(deps.db, { ...key, lease }, 'starting', 'failed', {
    reason_code: code, verdict: 'failed-instance',
    next_action: 'check owner service logs; backfill allowed', updated_at: iso(deps.now.getTime()),
  });
}

/** Queue step 1: record the arm request. The operator then deploys the
 * staging config carrying the qualification cron, outside the queue. */
export async function runOperatorArmRequest(deps: QualificationDeps, scheduledAt: string): Promise<{ requested: true; cron: string }> {
  const cron = snapshotEventCron(scheduledAt);
  const key = await admitStep(deps, QUALIFICATION_JOBS.operator, Date.parse(scheduledAt));
  const lease = await claimStep(deps, key, 'qualification-operator');
  await transition(deps.db, { ...key, lease }, 'starting', 'started', {
    workflow_state: 'requested', reason_code: 'arm-requested',
    next_action: 'operator: cf deploy staging config with qualification cron, then record receipt',
    updated_at: iso(deps.now.getTime()),
  });
  return { requested: true, cron };
}

/** Operator records the arming deploy receipt (new version identifier). */
export async function recordArmReceipt(deps: QualificationDeps, scheduledAt: string, versionId: string): Promise<{ armed: true }> {
  if (!versionId.trim()) throw new QualificationError('missing-version-id');
  const key = { job: QUALIFICATION_JOBS.operator, expected_at: Date.parse(scheduledAt) };
  const done = await transition(deps.db, key, 'started', 'complete', {
    receipt_key: versionId.trim(), reason_code: 'armed-by-deploy', verdict: 'schedule-armed',
    next_action: 'await scheduled event; cleanup jobs after window', updated_at: iso(deps.now.getTime()),
  });
  if (!done) throw new QualificationError('arm-receipt-not-landed');
  return { armed: true };
}

async function runCleanupRequest(deps: QualificationDeps, jobId: string): Promise<{ requested: true }> {
  const key = await admitStep(deps, jobId, deps.now.getTime());
  const lease = await claimStep(deps, key, 'qualification-cleanup');
  await transition(deps.db, { ...key, lease }, 'starting', 'started', {
    workflow_state: 'requested', reason_code: 'disarm-requested',
    next_action: 'operator: cf deploy staging config without cron, then record receipt',
    updated_at: iso(deps.now.getTime()),
  });
  return { requested: true };
}

export async function runCleanupPrimary(deps: QualificationDeps) {
  return runCleanupRequest(deps, QUALIFICATION_JOBS.cleanupPrimary);
}

export async function runCleanupBackup(deps: QualificationDeps) {
  return runCleanupRequest(deps, QUALIFICATION_JOBS.cleanupBackup);
}

/** Operator records one guard's disarm deploy receipt (new version id). */
export async function recordDisarmReceipt(deps: QualificationDeps, jobId: string, expectedAtMs: number, versionId: string): Promise<{ disarmed: true }> {
  if (!versionId.trim()) throw new QualificationError('missing-version-id');
  const done = await transition(deps.db, { job: jobId, expected_at: expectedAtMs }, 'started', 'complete', {
    receipt_key: versionId.trim(), reason_code: 'disarmed-by-deploy', verdict: 'disarmed',
    next_action: 'await final read', updated_at: iso(deps.now.getTime()),
  });
  if (!done) throw new QualificationError('disarm-receipt-not-landed');
  return { disarmed: true };
}

async function cleanupReceiptCount(db: LedgerDb): Promise<number> {
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM pipeline_runs
    WHERE job IN (?, ?) AND status = 'complete' AND receipt_key IS NOT NULL AND receipt_key <> ''
      AND reason_code = 'disarmed-by-deploy'`)
    .bind(QUALIFICATION_JOBS.cleanupPrimary, QUALIFICATION_JOBS.cleanupBackup).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

/** Final step: both cleanup receipts must exist and deployed triggers
 * must be empty. Anything less fails closed. */
export async function runFinalRead(deps: QualificationDeps): Promise<{ empty: true }> {
  const key = await admitStep(deps, QUALIFICATION_JOBS.finalRead, deps.now.getTime());
  const lease = await claimStep(deps, key, 'qualification-final');
  try {
    if ((await cleanupReceiptCount(deps.db)) < 2) throw new QualificationError('disarm-receipt-missing');
    const triggers = await deps.readTriggers();
    if (triggers.length !== 0) throw new QualificationError('calendar-not-empty');
    await transition(deps.db, { ...key, lease }, 'starting', 'started', {
      workflow_state: 'verified', reason_code: 'final-read-requested', updated_at: iso(deps.now.getTime()),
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