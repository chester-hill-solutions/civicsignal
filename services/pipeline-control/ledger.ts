/** Run ledger for the shadow scheduler. One row per job occurrence.
 * Absence of a row means unknown, never missing: a "missing" classification is
 * only written after an exact instance GET returns not-found. */
export const STATUSES = ['expected', 'starting', 'started', 'complete', 'degraded', 'failed', 'skipped'] as const;
export type Status = typeof STATUSES[number];

export const TRANSITIONS: Record<Status, Status[]> = {
  expected: ['starting', 'skipped'],
  starting: ['started', 'failed'],
  started: ['complete', 'degraded', 'failed'],
  complete: [],
  degraded: ['complete'],
  failed: [],
  skipped: [],
};

export function assertTransition(from: Status, to: Status) {
  if (!TRANSITIONS[from].includes(to)) throw new Error(`Illegal run ledger transition ${from} -> ${to}`);
}

export interface LedgerRow {
  job: string;
  service: string;
  cron: string;
  expected_at: number;
  family: string;
  scheduler_id: string;
  instance_id: string;
  status: Status;
  started: 'yes' | 'no' | 'unknown';
  workflow_state: string;
  receipt_state: string;
  coverage: string;
  serving: string;
  receipt_key: string | null;
  backfill: number;
  admitted_at: string;
  updated_at: string;
}

export interface LedgerDb {
  prepare(query: string): { bind(...values: unknown[]): { run(): Promise<unknown>; all<T>(): Promise<{ results: T[] }>; first<T>(): Promise<T | null> } };
}

/** Idempotent admission: the first tick that sees an occurrence writes the row;
 * later ticks keep it (and keep its original identity). */
export async function admit(db: LedgerDb, row: Pick<LedgerRow, 'job' | 'service' | 'cron' | 'expected_at' | 'family' |
  'scheduler_id' | 'instance_id' | 'receipt_key' | 'backfill' | 'admitted_at'>) {
  await db.prepare(`INSERT INTO pipeline_runs
    (job,service,cron,expected_at,family,scheduler_id,instance_id,status,started,workflow_state,receipt_state,coverage,serving,
     receipt_key,backfill,admitted_at,updated_at)
    VALUES (?,?,?,?,?,?,?,'expected','unknown','unknown','unknown','unknown','unknown',?,?,?,?)
    ON CONFLICT(job,expected_at) DO NOTHING`)
    .bind(row.job, row.service, row.cron, row.expected_at, row.family, row.scheduler_id, row.instance_id, row.receipt_key,
      row.backfill, row.admitted_at, row.admitted_at).run();
}

/** Guarded transition: the write only lands while the row is still in the
 * expected state, so two ticks cannot both claim the same occurrence. */
export async function transition(db: LedgerDb, key: { job: string; expected_at: number },
  from: Status, to: Status, patch: Partial<Omit<LedgerRow, 'job' | 'expected_at' | 'status'>> = {}) {
  assertTransition(from, to);
  const fields = Object.keys(patch);
  const assignments = ['status = ?', ...fields.map(name => `${name} = ?`)].join(', ');
  const values = [to, ...fields.map(name => patch[name as keyof typeof patch])];
  const result = await db.prepare(`UPDATE pipeline_runs SET ${assignments} WHERE job = ? AND expected_at = ? AND status = ?`)
    .bind(...values, key.job, key.expected_at, from).run() as { meta?: { changes?: number } };
  const changes = result?.meta?.changes;
  return changes === undefined ? true : changes > 0;
}

export async function singleFlight(db: LedgerDb, family: string) {
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM pipeline_runs
    WHERE family = ? AND status IN ('starting','started')`)
    .bind(family).first<{ n: number }>();
  return Number(row?.n ?? 0) > 0;
}
