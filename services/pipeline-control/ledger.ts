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
  /** Cloudflare script that owns the trigger that fired this occurrence. */
  cron_owner: string;
  /** Every configured cron matching this occurrence, registry order, JSON. */
  crons: string;
  expected_at: number;
  /** expected_at as ISO-8601 UTC and as America/Toronto local text. */
  expected_at_utc: string;
  expected_at_local: string;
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
  /** expected_at + the job's expectedWindow.graceMinutes, captured at
   * admission. NULL on rows admitted before 0010 (attempt cap applies). */
  receipt_deadline: number | null;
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

/** The occurrence time in UTC and in the operator's local zone, as
 * 'YYYY-MM-DD HH:mm America/Toronto' regardless of the ICU date separator. */
export function expectedTimes(ms: number) {
  const parts = formatter.formatToParts(new Date(ms));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(entry => entry.type === type)?.value ?? '';
  return {
    utc: new Date(ms).toISOString().replace('.000Z', 'Z'),
    local: `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')} ${LOCAL_ZONE}`,
  };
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

/** Idempotent admission of one run: the first tick that sees an occurrence
 * writes the row; later ticks keep it (and keep its original identity).
 *
 * This is the one function that writes runs, and a run always has exactly one
 * occurrence: the occurrence is admitted first, sharing (job, expected_at).
 * The tick has already written it with the real registry provenance, so the
 * fallback below only fills identities no tick generated. Callers outside the
 * registry tick (operator qualification steps) get explicit fallback
 * provenance: one cron label, the run's inventory family, and the
 * 'unversioned-admit' marker rather than a fake registry version.
 *
 * A registry-driven occurrence passes every matching cron and the owning
 * script. Non-registry callers omit them and keep the safe identity: the
 * service owns its trigger and one cron label. */
export async function admit(db: LedgerDb, row: Pick<LedgerRow, 'job' | 'service' | 'cron' | 'expected_at' | 'family' |
  'scheduler_id' | 'instance_id' | 'receipt_key' | 'backfill' | 'admitted_at' | 'reason' | 'tick_id'> &
  { cron_owner?: string; crons?: string[]; policy_version?: string | null; receipt_deadline?: number | null }) {
  const times = expectedTimes(row.expected_at);
  const owner = row.cron_owner ?? row.service;
  const crons = row.crons ?? [row.cron];
  // The run is the outcome extension: its occurrence exists first.
  await admitOccurrence(db, {
    job: row.job, expected_at: row.expected_at, service: row.service,
    collection: row.job.slice(row.job.indexOf('.') + 1), inventory_id: row.family,
    crons: [row.cron], instance_id: row.instance_id, receipt_key: row.receipt_key ?? '',
    registry_version: 'unversioned-admit', admitted_at: row.admitted_at, updated_at: row.admitted_at,
  });
  await db.prepare(`INSERT INTO pipeline_runs
    (job,service,cron,cron_owner,crons,expected_at,expected_at_utc,expected_at_local,family,collection,
     scheduler_id,instance_id,status,reason,tick_id,seen_at,
     start_result,workflow_state,receipt_state,coverage,serving,
     receipt_key,receipt_deadline,backfill,admitted_at,updated_at,policy_version,attempts,max_attempts)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'expected',?,?,?,'none','unknown','unknown','unknown','unknown',?,?,?,?,?,?,0,3)
    ON CONFLICT(job,expected_at) DO NOTHING`)
    .bind(row.job, row.service, row.cron, owner, JSON.stringify(crons), row.expected_at,
      times.utc, times.local, row.family, row.job.slice(row.job.indexOf('.') + 1),
      row.scheduler_id, row.instance_id, row.reason, row.tick_id, row.admitted_at, row.receipt_key,
      row.receipt_deadline ?? null, row.backfill, row.admitted_at, row.admitted_at, row.policy_version ?? null).run();
}

/** One scheduled occurrence. The occurrence is the schedule spine; a run is
 * always written after its occurrence exists, sharing (job, expected_at). */
export interface OccurrenceRow {
  job: string;
  expected_at: number;
  service: string;
  collection: string;
  /** PIPELINE-INVENTORY family row id. */
  inventory_id: string;
  /** Every configured cron matching this occurrence, registry order, deduped. */
  crons: string[];
  instance_id: string;
  receipt_key: string;
  registry_version: string;
  admitted_at: string;
  updated_at: string;
}

/** Idempotent occurrence admission: the first tick that generates an
 * occurrence writes it; later ticks keep it and its original identity.
 * Returns whether this call inserted the row (a conflict is not a write). */
export async function admitOccurrence(db: LedgerDb, row: OccurrenceRow): Promise<boolean> {
  const times = expectedTimes(row.expected_at);
  const result = await db.prepare(`INSERT INTO pipeline_occurrences
    (job,expected_at,service,collection,inventory_id,crons,instance_id,receipt_key,
     registry_version,expected_at_utc,expected_at_local,admitted_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(job,expected_at) DO NOTHING`)
    .bind(row.job, row.expected_at, row.service, row.collection, row.inventory_id,
      JSON.stringify(row.crons), row.instance_id, row.receipt_key, row.registry_version,
      times.utc, times.local, row.admitted_at, row.updated_at).run() as { meta?: { changes?: number } };
  // Strict CAS: an adapter without a change count is not evidence of a write.
  return (result?.meta?.changes ?? 0) > 0;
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
  // Strict CAS: an adapter without a change count is not evidence of a write.
  return (result?.meta?.changes ?? 0) > 0;
}

/** Single-flight is per job, not per family: one in-flight occurrence of a
 * job blocks the next occurrence of that job, while sibling jobs in the same
 * family proceed independently. A 'started' row counts regardless of age;
 * tick() expires started rows past MAX_LAG_MINUTES so one occurrence cannot
 * block its job forever. 'starting' rows keep the lease semantics: a claim
 * only blocks while its lease is live. */
export async function singleFlight(db: LedgerDb, job: string, now: number = Date.now(), leaseMs: number = DEFAULT_CLAIM_LEASE_MS) {
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM pipeline_runs
    WHERE job = ? AND (status = 'started'
      OR (status = 'starting' AND (claimed_at IS NULL OR claimed_at >= ?)))`)
    .bind(job, now - leaseMs).first<{ n: number }>();
  return Number(row?.n ?? 0) > 0;
}

/** Key of one occurrence claim. 'expected' claims a fresh occurrence;
 * 'starting' reclaims an expired lease and names its current holder. */
export interface ClaimKey {
  job: string;
  expected_at: number;
  status: 'expected' | 'starting';
  lease?: { workerId: string; claimedAt: number };
}

/** Atomic single-flight claim: one UPDATE flips the occurrence to 'starting'
 * only while no other occurrence of the same job is in flight. The guard lives
 * in the WHERE clause, so two overlapping ticks cannot both claim: the second
 * statement matches no row. A reclaim also advances attempts in the same
 * statement, so the budget moves exactly once per successful lease takeover. */
export async function claimOccurrence(db: LedgerDb, key: ClaimKey, now: number,
  leaseMs: number, tickId: string): Promise<boolean> {
  const at = new Date(now).toISOString();
  const inFlight = `NOT EXISTS (SELECT 1 FROM pipeline_runs p2
      WHERE p2.job = pipeline_runs.job AND p2.expected_at <> pipeline_runs.expected_at
        AND (p2.status = 'started' OR (p2.status = 'starting' AND (p2.claimed_at IS NULL OR p2.claimed_at >= ?))))`;
  let where = 'job = ? AND expected_at = ? AND status = ?';
  let binds: unknown[];
  let assignments: string;
  if (key.status === 'starting') {
    // The holder guard is the CAS half of the reclaim; without a named holder
    // only the status and single-flight guards apply, as with transition().
    const holder = key.lease ? ['worker_id = ?', 'claimed_at = ?'] : [];
    where += holder.map(guard => ' AND ' + guard).join('');
    assignments = "status = 'starting', worker_id = ?, claimed_at = ?, attempts = attempts + 1, tick_id = ?, seen_at = ?, reason_code = 'lease-reclaimed', updated_at = ?";
    binds = [tickId, now, tickId, at, at, key.job, key.expected_at, 'starting',
      ...(key.lease ? [key.lease.workerId, key.lease.claimedAt] : []), now - leaseMs];
  } else {
    assignments = "status = 'starting', start_result = 'none', workflow_state = 'unknown', worker_id = ?, claimed_at = ?, tick_id = ?, seen_at = ?, updated_at = ?";
    binds = [tickId, now, tickId, at, at, key.job, key.expected_at, 'expected', now - leaseMs];
  }
  const result = await db.prepare(`UPDATE pipeline_runs SET ${assignments} WHERE ${where} AND ${inFlight}`)
    .bind(...binds).run() as { meta?: { changes?: number } };
  // Strict CAS: an adapter without a change count is not evidence of a claim.
  return (result?.meta?.changes ?? 0) > 0;
}

export async function readFlag(db: LedgerDb, name: string) {
  const row = await db.prepare('SELECT value FROM pipeline_flags WHERE name = ?').bind(name).first<{ value: string }>();
  return row?.value === '1' || row?.value === 'true';
}

/** One family's start authority row. Absent means disabled, never inherited. */
export interface FamilyFlag {
  family: string;
  starts_enabled: number;
  kill_switch: number;
  updated_at: string;
}

export interface StartAuthority {
  /** Master gate in pipeline_flags. Shadow deploys keep it off. */
  startsEnabled: boolean;
  /** Global emergency stop in pipeline_flags. */
  killSwitch: boolean;
  families: Map<string, FamilyFlag>;
}

/** Why a family may not start. The order is the operator's repair order:
 * master, global stop, family enable, family stop. */
export type StartRefusal = 'global-starts-disabled' | 'global-kill-switch' | 'family-starts-disabled' | 'family-kill-switch';

export async function readStartAuthority(db: LedgerDb): Promise<StartAuthority> {
  const startsEnabled = await readFlag(db, 'starts_enabled');
  const killSwitch = await readFlag(db, 'kill_switch');
  const rows = await db.prepare('SELECT family, starts_enabled, kill_switch, updated_at FROM family_flags')
    .bind().all<FamilyFlag>();
  return { startsEnabled, killSwitch, families: new Map(rows.results.map(row => [row.family, row])) };
}

/** Null means this family may start. Every refusal is a named gate, never a
 * silent skip, so the occurrence can record why it was not started. */
export function startRefusal(authority: StartAuthority, family: string): StartRefusal | null {
  const flag = authority.families.get(family);
  if (!authority.startsEnabled) return 'global-starts-disabled';
  if (authority.killSwitch) return 'global-kill-switch';
  if (!flag || flag.starts_enabled !== 1) return 'family-starts-disabled';
  if (flag.kill_switch === 1) return 'family-kill-switch';
  return null;
}
