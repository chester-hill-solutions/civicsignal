/** Idempotent start path. The occurrence identity IS the Workflow instance id,
 * so a retry can only converge on the same instance: create, and on
 * "already exists" confirm with an exact instance GET instead of inventing a
 * new id or counting an ambiguous error as success. */
import { retryBackoffMs, transition, type LedgerDb } from './ledger';
import type { JobFile } from './registry';

/** The slice of a Workflow binding the start path needs. Structural so tests
 * can drive it without a Workers runtime. */
export interface WorkflowInstance {
  id: string;
  status(): Promise<{ status: string }>;
}

export interface WorkflowStarter {
  create(options: { id: string; params: Record<string, unknown> }): Promise<WorkflowInstance>;
  get(id: string): Promise<WorkflowInstance>;
}

/** The claimed occurrence fields the start decision needs. */
export interface StartRow {
  job: string;
  expected_at: number;
  instance_id: string;
  worker_id: string;
  claimed_at: number;
  attempts: number;
  max_attempts: number;
}

export type StartOutcome =
  | { started: true; reused: boolean; workflowState: string }
  | { started: false; error: string; retryAt: number | null };

/** Cloudflare reports an id collision as an error; only the exact GET may turn
 * that into success. Matched on text because the binding exposes no code. */
export function isAlreadyExists(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /already exists|already_exists|instance .* exists/iu.test(message);
}

/** The Workflow payload for one occurrence. Job params are the declared
 * payload; an instance identity that carries the scheduled time also carries
 * it in the payload, which is what the owner validates. */
export function startParams(job: JobFile, scheduledTime: number): Record<string, unknown> {
  const params: Record<string, unknown> = { ...job.params };
  if (job.instance.includes('{scheduledTime}')) params.scheduledTime = scheduledTime;
  return params;
}

async function stateOf(instance: WorkflowInstance): Promise<string> {
  try {
    const status = await instance.status();
    return (status?.status ?? 'unknown').toLowerCase();
  } catch {
    return 'unknown';
  }
}

const iso = (ms: number) => new Date(ms).toISOString();

async function failStart(db: LedgerDb, row: StartRow, now: number, error: unknown): Promise<StartOutcome> {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
  const lease = { workerId: row.worker_id, claimedAt: row.claimed_at };
  const key = { job: row.job, expected_at: row.expected_at, lease };
  const attempts = row.attempts + 1;
  if (attempts < row.max_attempts) {
    const retryAt = now + retryBackoffMs(attempts);
    await transition(db, key, 'starting', 'expected', {
      attempts, next_attempt_at: retryAt, worker_id: null, claimed_at: null,
      start_result: 'failed', workflow_state: 'unknown',
      reason_code: 'start-failed', verdict: 'start-failed',
      next_action: 'retry create after ' + iso(retryAt), updated_at: iso(now),
    });
    return { started: false, error: message, retryAt };
  }
  await transition(db, key, 'starting', 'failed', {
    attempts, start_result: 'failed', workflow_state: 'unknown',
    reason_code: 'start-failed-exhausted', verdict: 'failed-start',
    next_action: 'check pipeline-control logs and the owner binding; start manually', updated_at: iso(now),
  });
  return { started: false, error: message, retryAt: null };
}

/** Create (or reuse) the instance for one claimed occurrence and record the
 * outcome. Returns what happened; the ledger transition is the only success
 * signal, a create call alone is not evidence of a recorded start. */
export async function startOccurrence(db: LedgerDb, row: StartRow, job: JobFile,
  starter: WorkflowStarter, now: number): Promise<StartOutcome> {
  const lease = { workerId: row.worker_id, claimedAt: row.claimed_at };
  const key = { job: row.job, expected_at: row.expected_at, lease };
  let workflowState: string;
  let reused = false;
  try {
    const instance = await starter.create({ id: row.instance_id, params: startParams(job, row.expected_at) });
    workflowState = await stateOf(instance);
  } catch (error) {
    if (!isAlreadyExists(error)) return failStart(db, row, now, error);
    // Ambiguous collision: only an exact GET of this occurrence's id decides.
    let instance: WorkflowInstance;
    try {
      instance = await starter.get(row.instance_id);
    } catch (getError) {
      return failStart(db, row, now, getError);
    }
    workflowState = await stateOf(instance);
    reused = true;
  }
  const landed = await transition(db, key, 'starting', 'started', {
    start_result: 'created', workflow_state: workflowState,
    reason_code: reused ? 'start-reused-existing-instance' : 'start-created',
    verdict: reused ? 'started-existing-instance' : 'started',
    next_action: 'await owner receipt; confirm workflow completion', updated_at: iso(now),
  });
  if (!landed) return { started: false, error: 'ledger-transition-missed', retryAt: null };
  return { started: true, reused, workflowState };
}
