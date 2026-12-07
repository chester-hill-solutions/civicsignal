/** Run ledger for the shadow scheduler. One row per job occurrence.
 * Absence of a row means unknown, never missing: a "missing" classification is
 * only written after an exact instance GET returns not-found. */
export const STATUSES = ['expected', 'starting', 'started', 'observed', 'complete', 'degraded', 'failed', 'skipped'] as const;
export type Status = typeof STATUSES[number];

/** 'observed' is terminal for the scheduler: the occurrence was seen but not
 * started because starts are disabled in shadow mode. It is not a stuck
 * 'starting'. It is not terminal for the instance: an exact GET may still
 * record a real workflow on the row (workflow_state), because the scheduler's
 * disposition and the instance's existence are separate facts. */
export const TRANSITIONS: Record<Status, Status[]> = {
  expected: ['starting', 'skipped'],
  starting: ['started', 'observed', 'failed', 'starting', 'expected'],
  started: ['complete', 'degraded', 'failed'],
  observed: [],
  complete: [],
  degraded: ['complete'],
  failed: [],
  skipped: [],
};

export function assertTransition(from: Status, to: Status) {
  if (!TRANSITIONS[from].includes(to)) throw new Error(`Illegal run ledger transition ${from} -> ${to}`);
}

export type StartResult = 'none' | 'attempted' | 'created' | 'failed';

export interface LedgerRow {
  job: string;
  service: string;
  cron: string;
  expected_at: number;
  family: string;
  collection: string;
  scheduler_id: string;
  instance_id: string;
  status: Status;
  reason: string | null;
  policy: string | null;
  tick_id: string | null;
  seen_at: string | null;
  start_result: StartResult;
  workflow_state: string;
  receipt_state: string;
  coverage: string;
  serving: string;
  verdict: string | null;
  next_action: string | null;
  reason_code: string | null;
  policy_version: string | null;
  worker_id: string | null;
  claimed_at: number | null;
  attempts: number;
  max_attempts: number;
  next_attempt_at: number | null;
  receipt_key: string | null;
  backfill: number;
  admitted_at: string;
  updated_at: string;
}

export interface LedgerDb {
  prepare(query: string): { bind(...values: unknown[]): { run(): Promise<unknown>; all<T>(): Promise<{ results: T[] }>; first<T>(): Promise<T | null> } };
}

const LOCAL_ZONE = 'America/Toronto';
const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: LOCAL_ZONE, year: 'numeric', month: '2-digit',
  day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

/** The occurrence time in UTC and in the operator's local zone. */
export function expectedTimes(ms: number) {
  return { utc: new Date(ms).toISOString().replace('.000Z', 'Z'), local: formatter.format(new Date(ms)) + ' ' + LOCAL_ZONE };
}

/** The operator-facing line. Text, not colour: the state is spelled out. */
export function renderRow(row: Pick<LedgerRow, 'status' | 'seen_at' | 'policy' | 'reason' | 'backfill' | 'expected_at' | 'workflow_state'>) {
  const times = expectedTimes(row.expected_at);
  if (row.status === 'observed') {
    const instance = row.workflow_state === 'unknown' || row.workflow_state === 'missing'
      ? '' : ` · instance ${row.workflow_state}`;
    return `Observed ${row.seen_at ?? 'unknown'} UTC · not started by scheduler · shadow mode (starts disabled)${instance} · policy ${row.policy ?? 'unknown'}` +
      (row.backfill ? ` · backfill for ${times.utc} (${times.local}), never on-time` : ` · expected ${times.utc} (${times.local})`);
  }
  return `${row.status} · ${row.reason ?? 'no reason'} · expected ${times.utc} (${times.local})`;
}

/** Labels an operator can act on. Several may apply; 'missing' needs an
 * authoritative absence check, and a plain absent row is 'unknown'. */
export function labels(row: Pick<LedgerRow, 'status' | 'expected_at' | 'workflow_state' | 'backfill'>, now: number) {
  const found: string[] = [];
  // An observed occurrence is not started by policy: a confirmed absent
  // instance is the expected shadow outcome, not an operator alarm.
  if (row.workflow_state === 'missing' && row.status !== 'observed') found.push('missing');
  if (row.status === 'starting' && now - row.expected_at > 60 * 60_000) found.push('stuck-starting');
  if (row.status === 'observed') found.push('observed-not-started');
  if (row.backfill) found.push('backfill');
  return found;
}

/** Idempotent admission: the first tick that sees an occurrence writes the row;
 * later ticks keep it (and keep its original identity). */
export async function admit(db: LedgerDb, row: Pick<LedgerRow, 'job' | 'service' | 'cron' | 'expected_at' | 'family' |
  'scheduler_id' | 'instance_id' | 'receipt_key' | 'backfill' | 'admitted_at' | 'reason' | 'tick_id'> & { policy_version?: string | null }) {
  await db.prepare(`INSERT INTO pipeline_runs
    (job,service,cron,expected_at,family,collection,scheduler_id,instance_id,status,reason,tick_id,seen_at,
     start_result,workflow_state,receipt_state,coverage,serving,
     receipt_key,backfill,admitted_at,updated_at,policy_version,attempts,max_attempts)
    VALUES (?,?,?,?,?,?,?,?,'expected',?,?,?,'none','unknown','unknown','unknown','unknown',?,?,?,?,?,0,3)
    ON CONFLICT(job,expected_at) DO NOTHING`)
    .bind(row.job, row.service, row.cron, row.expected_at, row.family, row.job.slice(row.job.indexOf('.') + 1),
      row.scheduler_id, row.instance_id, row.reason, row.tick_id, row.admitted_at, row.receipt_key,
      row.backfill, row.admitted_at, row.admitted_at, row.policy_version ?? null).run();
}

/** Guarded transition: the write only lands while the row is still in the
 * expected state, so two ticks cannot both claim the same occurrence. */
export const DEFAULT_CLAIM_LEASE_MS = 300_000;

export function retryBackoffMs(attempt: number): number {
  return Math.min(1000 * 2 ** (attempt - 1), 60_000);
}

export function isClaimExpired(claimedAt: number | null, now: number, leaseMs: number = DEFAULT_CLAIM_LEASE_MS): boolean {
  return claimedAt !== null && now - claimedAt > leaseMs;
}

export async function transition(db: LedgerDb, key: { job: string; expected_at: number; lease?: { workerId: string; claimedAt: number } },
  from: Status, to: Status, patch: Partial<Omit<LedgerRow, 'job' | 'expected_at' | 'status'>> = {}) {
  const { lease } = key;
  assertTransition(from, to);
  const fields = Object.keys(patch);
  const assignments = ['status = ?', ...fields.map(name => `${name} = ?`)].join(', ');
  const values: unknown[] = [to, ...fields.map(name => patch[name as keyof typeof patch])];
  let where = 'job = ? AND expected_at = ? AND status = ?';
  const binds: unknown[] = [...values, key.job, key.expected_at, from];
  if (lease) { where += ' AND worker_id = ? AND claimed_at = ?'; binds.push(lease.workerId, lease.claimedAt); }
  const result = await db.prepare(`UPDATE pipeline_runs SET ${assignments} WHERE ${where}`)
    .bind(...binds).run() as { meta?: { changes?: number } };
  const changes = result?.meta?.changes;
  return changes === undefined ? true : changes > 0;
}

export async function singleFlight(db: LedgerDb, family: string, now: number = Date.now(), leaseMs: number = DEFAULT_CLAIM_LEASE_MS) {
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM pipeline_runs
    WHERE family = ? AND (status = 'started'
      OR (status = 'starting' AND (claimed_at IS NULL OR claimed_at >= ?)))`)
    .bind(family, now - leaseMs).first<{ n: number }>();
  return Number(row?.n ?? 0) > 0;
}

export async function readFlag(db: LedgerDb, name: string) {
  const row = await db.prepare('SELECT value FROM pipeline_flags WHERE name = ?').bind(name).first<{ value: string }>();
  return row?.value === '1' || row?.value === 'true';
}
