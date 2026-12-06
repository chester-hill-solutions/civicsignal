import { dueOccurrences } from './scheduler';
import { admit, labels, readFlag, singleFlight, transition, type LedgerDb } from './ledger';
import { jobCrons, renderInstance, renderReceipt, type JobFile } from './registry';

/** A backfill is an occurrence the scheduler found late: keep its original
 * scheduledTime as identity, label it, and never let it count as on-time. */
export const MAX_LAG_MINUTES = 26 * 60;
export const SHADOW_POLICY = 'shadow-v1';
const MINUTE = 60_000;

export interface TickOptions {
  now: number;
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

async function admitDue(db: LedgerDb, jobs: JobFile[], now: number, lag: number, summary: TickSummary) {
  const from = now - lag;
  const tickId = `tick-${now}`;
  for (const job of jobs) {
    try {
      const occurrences = new Set<number>();
      for (const cron of jobCrons(job)) for (const at of dueOccurrences(cron, from, now + 1)) occurrences.add(at);
      for (const at of [...occurrences].sort((a, b) => a - b)) {
        summary.due++;
        const instanceId = renderInstance(job, at);
        const backfill = at < now - job.expectedWindow.graceMinutes * MINUTE ? 1 : 0;
        const cron = jobCrons(job)[0] ?? 'manual';
        await admit(db, {
          job: job.id, service: job.target.service, cron, expected_at: at,
          family: job.family, scheduler_id: `${job.family}-${at}`, instance_id: instanceId,
          receipt_key: renderReceipt(job, instanceId, at), backfill, admitted_at: iso(now),
          reason: `cron ${cron} (UTC)` + (backfill ? ' · late occurrence' : ''), tick_id: tickId, policy_version: SHADOW_POLICY,
        });
        summary.admitted++;
        if (backfill) summary.backfill++;
      }
    } catch (error) {
      summary.errors.push({ job: job.id, message: error instanceof Error ? error.message : String(error) });
    }
  }
}

async function claimDue(db: LedgerDb, now: number, lag: number, summary: TickSummary) {
  const waiting = await db.prepare(`SELECT job, expected_at, family FROM pipeline_runs
    WHERE status = 'expected' AND expected_at >= ? ORDER BY expected_at`)
    .bind(now - lag).all<{ job: string; expected_at: number; family: string }>();
  const claimedFamilies = new Set<string>();
  for (const row of waiting.results) {
    if (claimedFamilies.has(row.family) || await singleFlight(db, row.family)) { summary.skipped++; continue; }
    const claimed = await transition(db, row, 'expected', 'starting',
      { start_result: 'none', workflow_state: 'unknown', tick_id: `tick-${now}`, seen_at: iso(now), updated_at: iso(now) });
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
  const starting = await db.prepare(`SELECT job, expected_at, instance_id FROM pipeline_runs
    WHERE status = 'starting' AND start_result = 'none' ORDER BY expected_at`)
    .bind().all<{ job: string; expected_at: number; instance_id: string }>();
  const byId = new Map(jobs.map(job => [job.id, job]));
  for (const row of starting.results) {
    const job = byId.get(row.job);
    if (!job) continue;
    let state: string;
    try { state = await reconcile(job, row.instance_id); }
    catch { state = 'unreachable'; }
    summary.reconciled[state] = (summary.reconciled[state] ?? 0) + 1;
    if (state === 'complete') {
      await transition(db, row, 'starting', 'started', { start_result: 'created', workflow_state: 'complete',
        reason_code: 'instance-complete', next_action: 'await receipt and serving checks by owner service', updated_at: iso(now) });
    } else if (state === 'errored' || state === 'terminated') {
      await transition(db, row, 'starting', 'failed', { start_result: 'failed', workflow_state: state,
        reason_code: 'instance-' + state, verdict: 'failed-instance',
        next_action: 'check owner service logs; backfill allowed', updated_at: iso(now) });
    } else if (state === 'missing') {
      // Only a confirmed absence may be classified; it is never assumed.
      await transition(db, row, 'starting', 'failed', { workflow_state: 'missing',
        reason_code: 'missing-confirmed-by-exact-get', verdict: 'missing-confirmed-by-exact-get',
        next_action: 'escalate owner; verify schedule and script binding; backfill permitted', updated_at: iso(now) });
    } else {
      await db.prepare('UPDATE pipeline_runs SET workflow_state = ?, reason_code = ?, updated_at = ? WHERE job = ? AND expected_at = ?')
        .bind(state, state === 'unreachable' ? 'unreachable-unknown' : 'instance-' + state, iso(now), row.job, row.expected_at).run();
    }
  }
}

/** With starts disabled, a claim settles as 'observed' in the same tick. */
async function settleShadow(db: LedgerDb, now: number, summary: TickSummary) {
  const settled = await db.prepare(`UPDATE pipeline_runs SET status = 'observed',
      reason = 'shadow: starts disabled', policy = ?, policy_version = ?,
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
  await claimDue(db, now, lag, summary);
  if (options.reconcile) await reconcileDue(db, jobs, now, { reconcile: options.reconcile, summary });
  if (!await readFlag(db, 'starts_enabled')) await settleShadow(db, now, summary);
  return summary;
}

export { labels };
