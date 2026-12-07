import { dueOccurrences, matchesCron } from './scheduler';
import { admit, DEFAULT_CLAIM_LEASE_MS, labels, readFlag, retryBackoffMs, singleFlight, transition, type LedgerDb } from './ledger';
import { jobCrons, renderInstance, renderReceipt, type JobFile } from './registry';

/** A backfill is an occurrence the scheduler found late: keep its original
 * scheduledTime as identity, label it, and never let it count as on-time. */
export const MAX_LAG_MINUTES = 26 * 60;
export const SHADOW_POLICY = 'shadow-v1';
const MINUTE = 60_000;

export interface TickOptions {
  now: number;
  claimLeaseMs?: number;
  maxLagMinutes?: number;
  /** Exact instance GET. Returns a Workflow instance status, or 'missing' only
   * when the instance is confirmed absent. A transport failure is 'unreachable'. */
  reconcile?: (job: JobFile, instanceId: string) => Promise<string>;
}

export interface TickSummary {
  now: number;
  due: number;
  admitted: number;
  claimed: number;
  observed: number;
  backfill: number;
  skipped: number;
  reconciled: Record<string, number>;
  errors: { job: string; message: string }[];
}

const iso = (ms: number) => new Date(ms).toISOString();

/** The cron that scheduled one occurrence. Every configured cron matching the
 * minute is a candidate; the first in registry order is the deterministic
 * label and the rest are recorded as ambiguity. An occurrence no cron matches
 * keeps the first cron as a safe fallback instead of inventing a label. */
export function occurrenceCron(crons: string[], at: number): { cron: string; ambiguous: string[]; unmatched: boolean } {
  const matched = [...new Set(crons)].filter(cron => matchesCron(cron, new Date(at)));
  return { cron: matched[0] ?? crons[0] ?? 'manual', ambiguous: matched.slice(1), unmatched: matched.length === 0 };
}

async function admitDue(db: LedgerDb, jobs: JobFile[], now: number, lag: number, summary: TickSummary) {
  const from = now - lag;
  const tickId = `tick-${now}`;
  for (const job of jobs) {
    try {
      const crons = jobCrons(job);
      const occurrences = new Set<number>();
      for (const cron of crons) for (const at of dueOccurrences(cron, from, now + 1)) occurrences.add(at);
      for (const at of [...occurrences].sort((a, b) => a - b)) {
        summary.due++;
        const instanceId = renderInstance(job, at);
        const backfill = at < now - job.expectedWindow.graceMinutes * MINUTE ? 1 : 0;
        const label = occurrenceCron(crons, at);
        const reason = `cron ${label.cron} (UTC)`
          + (label.ambiguous.length ? ` · ambiguous: also matches ${label.ambiguous.join(', ')}` : '')
          + (label.unmatched ? ' · unmatched: no configured cron matches this occurrence' : '')
          + (backfill ? ' · late occurrence' : '');
        await admit(db, {
          job: job.id, service: job.target.service, cron: label.cron, expected_at: at,
          family: job.family, scheduler_id: `${job.family}-${at}`, instance_id: instanceId,
          receipt_key: renderReceipt(job, instanceId, at), backfill, admitted_at: iso(now),
          reason, tick_id: tickId, policy_version: SHADOW_POLICY,
        });
        summary.admitted++;
        if (backfill) summary.backfill++;
      }
    } catch (error) {
      summary.errors.push({ job: job.id, message: error instanceof Error ? error.message : String(error) });
    }
  }
}

async function claimDue(db: LedgerDb, now: number, lag: number, summary: TickSummary, leaseMs: number) {
  const waiting = await db.prepare(`SELECT job, expected_at, family, status, worker_id, claimed_at, attempts, max_attempts FROM pipeline_runs
    WHERE (status = 'expected' AND expected_at >= ? AND (next_attempt_at IS NULL OR next_attempt_at <= ?))
       OR (status = 'starting' AND start_result = 'none' AND claimed_at IS NOT NULL AND claimed_at < ?)
    ORDER BY expected_at`)
    .bind(now - lag, now, now - leaseMs).all<{ job: string; expected_at: number; family: string; status: string; worker_id: string | null; claimed_at: number | null; attempts: number; max_attempts: number }>();
  const claimedFamilies = new Set<string>();
  const tickId = 'tick-' + now;
  for (const row of waiting.results) {
    if (claimedFamilies.has(row.family)) { summary.skipped++; continue; }
    const lease = row.worker_id !== null && row.claimed_at !== null ? { workerId: row.worker_id, claimedAt: row.claimed_at } : undefined;
    if (row.status === 'starting') {
      const attempts = row.attempts + 1;
      if (attempts >= row.max_attempts) {
        await transition(db, { ...row, lease }, 'starting', 'failed', { attempts, worker_id: null, claimed_at: null, reason_code: 'lease-expired-exhausted', verdict: 'failed-instance', next_action: 'check owner service logs; backfill allowed', updated_at: iso(now) });
        summary.skipped++; continue;
      }
      if (await singleFlight(db, row.family, now, leaseMs)) { summary.skipped++; continue; }
      const reclaimed = await transition(db, { ...row, lease }, 'starting', 'starting', { worker_id: tickId, claimed_at: now, attempts, tick_id: tickId, seen_at: iso(now), reason_code: 'lease-reclaimed', updated_at: iso(now) });
      if (!reclaimed) { summary.skipped++; continue; }
      claimedFamilies.add(row.family);
      summary.claimed++;
      continue;
    }
    if (await singleFlight(db, row.family, now, leaseMs)) { summary.skipped++; continue; }
    const claimed = await transition(db, row, 'expected', 'starting',
      { start_result: 'none', workflow_state: 'unknown', worker_id: tickId, claimed_at: now, tick_id: tickId, seen_at: iso(now), updated_at: iso(now) });
    if (!claimed) { summary.skipped++; continue; }
    claimedFamilies.add(row.family);
    summary.claimed++;
  }
}

/** Reconcile claimed occurrences with an exact instance GET. A classification
 * is only written from a confirmed answer; an unreachable GET stays unknown. */
async function reconcileDue(db: LedgerDb, jobs: JobFile[], now: number,
  context: { reconcile: NonNullable<TickOptions['reconcile']>; summary: TickSummary }) {
  const { reconcile, summary } = context;
  const starting = await db.prepare(`SELECT job, expected_at, instance_id, worker_id, claimed_at, attempts, max_attempts FROM pipeline_runs
    WHERE status = 'starting' AND start_result = 'none' ORDER BY expected_at`)
    .bind().all<{ job: string; expected_at: number; instance_id: string; worker_id: string | null; claimed_at: number | null; attempts: number; max_attempts: number }>();
  const byId = new Map(jobs.map(job => [job.id, job]));
  for (const row of starting.results) {
    const job = byId.get(row.job);
    if (!job) continue;
    let state: string;
    try { state = await reconcile(job, row.instance_id); }
    catch { state = 'unreachable'; }
    summary.reconciled[state] = (summary.reconciled[state] ?? 0) + 1;
    const lease = row.worker_id !== null && row.claimed_at !== null ? { workerId: row.worker_id, claimedAt: row.claimed_at } : undefined;
    if (state === 'complete') {
      await transition(db, { ...row, lease }, 'starting', 'started', { start_result: 'created', workflow_state: 'complete',
        reason_code: 'instance-complete', next_action: 'await receipt and serving checks by owner service', updated_at: iso(now) });
    } else if (state === 'errored' || state === 'terminated') {
      const attempts = row.attempts + 1;
      if (attempts < row.max_attempts) {
        await transition(db, { ...row, lease }, 'starting', 'expected', { attempts, next_attempt_at: now + retryBackoffMs(attempts), worker_id: null, claimed_at: null, start_result: 'none', workflow_state: 'unknown', reason_code: 'retry-scheduled', verdict: null, next_action: 'retry after backoff', updated_at: iso(now) });
      } else {
        await transition(db, { ...row, lease }, 'starting', 'failed', { attempts, start_result: 'failed', workflow_state: state,
          reason_code: 'instance-' + state, verdict: 'failed-instance',
          next_action: 'check owner service logs; backfill allowed', updated_at: iso(now) });
      }
    } else if (state === 'missing') {
      // Only a confirmed absence may be classified; it is never assumed.
      await transition(db, { ...row, lease }, 'starting', 'failed', { workflow_state: 'missing',
        reason_code: 'missing-confirmed-by-exact-get', verdict: 'missing-confirmed-by-exact-get',
        next_action: 'escalate owner; verify schedule and script binding; backfill permitted', updated_at: iso(now) });
    } else {
      const code = state === 'unreachable' ? 'unreachable-unknown' : 'instance-' + state;
      if (lease) {
        await db.prepare('UPDATE pipeline_runs SET workflow_state = ?, reason_code = ?, updated_at = ? WHERE job = ? AND expected_at = ? AND worker_id = ? AND claimed_at = ?')
          .bind(state, code, iso(now), row.job, row.expected_at, lease.workerId, lease.claimedAt).run();
      } else {
        await db.prepare('UPDATE pipeline_runs SET workflow_state = ?, reason_code = ?, updated_at = ? WHERE job = ? AND expected_at = ?')
          .bind(state, code, iso(now), row.job, row.expected_at).run();
      }
    }
  }
}

/** With starts disabled, a claim settles as 'observed' in the same tick. */
async function settleShadow(db: LedgerDb, now: number, summary: TickSummary) {
  const settled = await db.prepare(`UPDATE pipeline_runs SET status = 'observed',
      reason = CASE WHEN reason IS NULL OR reason = '' THEN 'shadow: starts disabled'
        ELSE reason || ' · shadow: starts disabled' END,
      policy = ?, policy_version = ?,
      reason_code = 'observed-not-started-by-policy',
      verdict = CASE WHEN backfill = 1 THEN 'backfill' ELSE 'observed-not-started' END,
      next_action = 'none; starts are disabled in shadow mode', updated_at = ?
    WHERE status = 'starting' AND start_result = 'none'`)
    .bind(SHADOW_POLICY, SHADOW_POLICY, iso(now)).run() as { meta?: { changes?: number } };
  summary.observed += settled?.meta?.changes ?? 0;
}

export async function tick(db: LedgerDb, jobs: JobFile[], options: TickOptions): Promise<TickSummary> {
  const { now } = options;
  const lag = (options.maxLagMinutes ?? MAX_LAG_MINUTES) * MINUTE;
  const summary: TickSummary = { now, due: 0, admitted: 0, claimed: 0, observed: 0, backfill: 0,
    skipped: 0, reconciled: {}, errors: [] };
  await db.prepare(`INSERT INTO pipeline_heartbeats (id, at, tick_count) VALUES ('tick', ?, 1)
    ON CONFLICT(id) DO UPDATE SET at = excluded.at, tick_count = pipeline_heartbeats.tick_count + 1`).bind(now).run();
  await admitDue(db, jobs, now, lag, summary);
  await claimDue(db, now, lag, summary, options.claimLeaseMs ?? DEFAULT_CLAIM_LEASE_MS);
  if (options.reconcile) await reconcileDue(db, jobs, now, { reconcile: options.reconcile, summary });
  if (!await readFlag(db, 'starts_enabled')) await settleShadow(db, now, summary);
  return summary;
}

export { labels };
