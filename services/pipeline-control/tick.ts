import { dueOccurrences, matchesCron } from './scheduler';
import { admit, admitOccurrence, claimOccurrence, DEFAULT_CLAIM_LEASE_MS, labels, readStartAuthority, retryBackoffMs, startRefusal, transition, type LedgerDb, type StartAuthority, type StartRefusal } from './ledger';
import { startOccurrence, type WorkflowStarter } from './start';
import { cronBindings, cronOwner, jobCrons, registryVersion, renderInstance, renderReceipt, type JobFile } from './registry';

/** A backfill is an occurrence the scheduler found late: keep its original
 * scheduledTime as identity, label it, and never let it count as on-time. */
export const MAX_LAG_MINUTES = 26 * 60;
/** Bounded forward horizon: occurrences are generated ahead of time so the
 * schedule spine exists before anything is due. */
export const OCCURRENCE_HORIZON_MINUTES = 24 * 60;
export const SHADOW_POLICY = 'shadow-v1';
/** Owner receipts read per tick; the rest stay 'unknown' for a later tick. */
export const MAX_RECEIPT_READS_PER_TICK = 25;
/** Reads of one receipt before it is terminalized, for rows admitted
 * before 0010 that carry no receipt deadline. Rows with a deadline are read
 * until the owner's expected window closes instead. */
export const MAX_RECEIPT_ATTEMPTS = 3;
/** The script that owns the heartbeat row; readers outside it watch for silence. */
export const HEARTBEAT_SCRIPT_NAME = 'civicsignal-stage-pipeline-control';
const MINUTE = 60_000;

export interface TickOptions {
  now: number;
  claimLeaseMs?: number;
  maxLagMinutes?: number;
  /** Exact instance GET. Returns a Workflow instance status, or 'missing' only
   * when the instance is confirmed absent. A transport failure is 'unreachable'. */
  reconcile?: (job: JobFile, instanceId: string) => Promise<string>;
  /** Owner-receipt reader. Returns the receipt text, null when the object is
   * absent, or 'unreadable' when it must not be parsed. */
  readReceipt?: (key: string) => Promise<string | null>;
  /** Cross-script Workflow bindings keyed by the job's target binding.
   * A job whose binding is absent keeps its claim 'starting' as in shadow. */
  starters?: Record<string, WorkflowStarter>;
}

export interface TickSummary {
  now: number;
  due: number;
  admitted: number;
  /** Forward occurrences (expected_at > now) newly inserted this tick. */
  forward: number;
  /** Occurrence rows newly inserted this tick, due and forward. */
  occurrences: number;
  claimed: number;
  /** Occurrences this tick created (or confirmed existing) as Workflow instances. */
  started: number;
  /** Of started, the ones an exact GET confirmed instead of a fresh create. */
  startReused: number;
  /** Create attempts that failed and were scheduled for retry or closed. */
  startFailed: number;
  /** Claims deliberately not started by a gate (family or kill switch). */
  blocked: number;
  observed: number;
  backfill: number;
  skipped: number;
  /** Compare-and-set writes that matched no row: a stale guard or lease, not an error. */
  casMisses: number;
  reconciled: Record<string, number>;
  /** Rows whose receipt_state was classified and written this tick. */
  receipts: number;
  errors: { job: string; message: string }[];
}

const iso = (ms: number) => new Date(ms).toISOString();

/** The crons that scheduled one occurrence. Every configured cron matching
 * the minute is recorded, deduped in registry order; the first is the
 * deterministic label and the rest are also named as ambiguity. An occurrence
 * no cron matches keeps the first cron as a safe fallback instead of
 * inventing a label. */
export function occurrenceCron(crons: string[], at: number): { cron: string; crons: string[]; ambiguous: string[]; unmatched: boolean } {
  const matched = [...new Set(crons)].filter(cron => matchesCron(cron, new Date(at)));
  const cron = matched[0] ?? crons[0] ?? 'manual';
  return { cron, crons: matched.length ? matched : [cron], ambiguous: matched.slice(1), unmatched: matched.length === 0 };
}

/** D1 allows 100 bound parameters per statement; four per binding. */
const CRON_BINDING_CHUNK = 20;

/** Mirror the loaded registry's cron ownership into pipeline_crons. Upsert
 * only: a binding that disappears from the registry is not silently reassigned
 * here. The canonical question is answered by:
 *   SELECT DISTINCT script_name FROM pipeline_crons WHERE cron = ? */
async function syncCronOwners(db: LedgerDb, jobs: JobFile[]) {
  const bindings = jobs.flatMap(cronBindings);
  for (let index = 0; index < bindings.length; index += CRON_BINDING_CHUNK) {
    const chunk = bindings.slice(index, index + CRON_BINDING_CHUNK);
    await db.prepare(`INSERT INTO pipeline_crons (script_name, cron, job, family) VALUES
      ${chunk.map(() => '(?,?,?,?)').join(',')}
      ON CONFLICT(script_name, cron, job) DO UPDATE SET family = excluded.family`)
      .bind(...chunk.flatMap(binding => [binding.script_name, binding.cron, binding.job, binding.family])).run();
  }
}

async function admitDue(db: LedgerDb, jobs: JobFile[], now: number, lag: number, summary: TickSummary) {
  const from = now - lag;
  const to = now + OCCURRENCE_HORIZON_MINUTES * MINUTE;
  const tickId = `tick-${now}`;
  const version = registryVersion(jobs);
  for (const job of jobs) {
    try {
      const crons = jobCrons(job);
      // A manual job has no schedule: it generates no occurrences.
      if (crons.length === 0) continue;
      const occurrences = new Set<number>();
      for (const cron of crons) for (const at of dueOccurrences(cron, from, to)) occurrences.add(at);
      for (const at of [...occurrences].sort((a, b) => a - b)) {
        const isDue = at <= now;
        if (isDue) summary.due++;
        const instanceId = renderInstance(job, at);
        const label = occurrenceCron(crons, at);
        // The occurrence is the spine: write it before any outcome row.
        const inserted = await admitOccurrence(db, {
          job: job.id, expected_at: at, service: job.target.service, collection: job.collection,
          inventory_id: job.family, crons: label.crons, instance_id: instanceId,
          receipt_key: renderReceipt(job, instanceId, at), registry_version: version,
          admitted_at: iso(now), updated_at: iso(now),
        });
        if (inserted) summary.occurrences++;
        if (inserted && !isDue) summary.forward++;
        if (!isDue) continue;
        const backfill = at < now - job.expectedWindow.graceMinutes * MINUTE ? 1 : 0;
        const reason = `cron ${label.cron} (UTC)`
          + (label.ambiguous.length ? ` · ambiguous: also matches ${label.ambiguous.join(', ')}` : '')
          + (label.unmatched ? ' · unmatched: no configured cron matches this occurrence' : '')
          + (backfill ? ' · late occurrence' : '');
        await admit(db, {
          job: job.id, service: job.target.service, cron: label.cron, crons: label.crons,
          cron_owner: cronOwner(job), expected_at: at,
          family: job.family, scheduler_id: `${job.family}-${at}`, instance_id: instanceId,
          receipt_key: renderReceipt(job, instanceId, at), backfill, admitted_at: iso(now),
          receipt_deadline: at + job.expectedWindow.graceMinutes * MINUTE,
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
    WHERE (status = 'expected' AND expected_at >= ? AND expected_at <= ? AND (next_attempt_at IS NULL OR next_attempt_at <= ?))
       OR (status = 'starting' AND start_result = 'none' AND claimed_at IS NOT NULL AND claimed_at < ?)
    ORDER BY expected_at`)
    .bind(now - lag, now, now, now - leaseMs).all<{ job: string; expected_at: number; family: string; status: string; worker_id: string | null; claimed_at: number | null; attempts: number; max_attempts: number }>();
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
      // The reclaim is one guarded UPDATE: the single-flight check is in its
      // WHERE clause, so an overlapping tick cannot claim the same job twice.
      const reclaimed = await claimOccurrence(db, { job: row.job, expected_at: row.expected_at, status: 'starting', lease },
        now, leaseMs, tickId);
      if (!reclaimed) { summary.skipped++; continue; }
      claimedFamilies.add(row.family);
      summary.claimed++;
      continue;
    }
    const claimed = await claimOccurrence(db, { job: row.job, expected_at: row.expected_at, status: 'expected' },
      now, leaseMs, tickId);
    if (!claimed) { summary.skipped++; continue; }
    claimedFamilies.add(row.family);
    summary.claimed++;
  }
}

function refusalNextAction(refusal: StartRefusal): string {
  if (refusal === 'global-starts-disabled') return 'set pipeline_flags.starts_enabled=1 when starts are approved';
  if (refusal === 'global-kill-switch') return 'clear pipeline_flags.kill_switch before starting';
  if (refusal === 'family-starts-disabled') return 'enable family_flags.starts_enabled for the family';
  return 'clear family_flags.kill_switch for the family';
}

/** Start this tick's fresh claims that pass the authority gates. A denied
 * claim is settled as 'observed' with the named gate, never left as a stuck
 * 'starting' row; a permitted claim is handed to startOccurrence, whose only
 * success signal is the ledger transition. */
async function startDue(db: LedgerDb, jobs: JobFile[], now: number,
  context: { starters: Record<string, WorkflowStarter>; authority: StartAuthority; summary: TickSummary }) {
  const { starters, authority, summary } = context;
  const tickId = 'tick-' + now;
  const rows = await db.prepare(`SELECT job, expected_at, family, instance_id, worker_id, claimed_at, attempts, max_attempts, reason
    FROM pipeline_runs WHERE status = 'starting' AND start_result = 'none' AND worker_id = ?
    ORDER BY expected_at`).bind(tickId)
    .all<{ job: string; expected_at: number; family: string; instance_id: string; worker_id: string | null;
      claimed_at: number | null; attempts: number; max_attempts: number; reason: string | null }>();
  const byId = new Map(jobs.map(job => [job.id, job]));
  for (const row of rows.results) {
    if (row.worker_id === null || row.claimed_at === null) continue;
    const refusal = startRefusal(authority, row.family);
    if (refusal) {
      const landed = await transition(db, { job: row.job, expected_at: row.expected_at,
        lease: { workerId: row.worker_id, claimedAt: row.claimed_at } }, 'starting', 'observed', {
        reason: (row.reason ? row.reason + ' · ' : '') + 'not started: ' + refusal,
        policy: 'start-gate-v1', policy_version: 'start-gate-v1',
        reason_code: refusal, verdict: 'observed-not-started',
        next_action: refusalNextAction(refusal), updated_at: iso(now),
      });
      if (landed) summary.blocked++;
      else summary.casMisses++;
      continue;
    }
    // A permitted family with no registry job cannot be started: there is no
    // target or identity to start. It stays for reconcile/lease handling.
    const job = byId.get(row.job);
    if (!job) continue;
    const starter = starters[job.target.binding];
    if (!starter) {
      // A permitted family whose owner binding this deploy does not carry
      // (for example a bulk-lane trigger that deliberately owns its own
      // schedule) is settled as observed with the named reason. It is never
      // started and never left as a stuck 'starting' claim.
      const landed = await transition(db, { job: row.job, expected_at: row.expected_at,
        lease: { workerId: row.worker_id, claimedAt: row.claimed_at } }, 'starting', 'observed', {
        reason: (row.reason ? row.reason + ' · ' : '') + 'not started: no-start-binding',
        policy: 'start-gate-v1', policy_version: 'start-gate-v1',
        reason_code: 'no-start-binding', verdict: 'observed-not-started',
        next_action: 'the owner trigger remains the only starter for this family',
        updated_at: iso(now),
      });
      if (landed) summary.blocked++;
      else summary.casMisses++;
      continue;
    }
    const outcome = await startOccurrence(db, { ...row, worker_id: row.worker_id, claimed_at: row.claimed_at },
      job, starter, now);
    if (outcome.started) {
      summary.started++;
      if (outcome.reused) summary.startReused++;
    } else {
      summary.startFailed++;
    }
  }
}

/** Expire started occurrences that outlived the maximum lag. A started row
 * is otherwise only closed by a receipt (qualification) or an instance answer,
 * so one stuck occurrence would block its job forever. The outcome is honest:
 * degraded and unverified, never a fabricated 'complete'. The guarded
 * transition makes the sweep idempotent and blind to non-started rows. */
async function expireStarted(db: LedgerDb, now: number) {
  const stale = await db.prepare(`SELECT job, expected_at FROM pipeline_runs
    WHERE status = 'started' AND expected_at < ? ORDER BY expected_at`)
    .bind(now - MAX_LAG_MINUTES * MINUTE).all<{ job: string; expected_at: number }>();
  for (const row of stale.results) {
    await transition(db, row, 'started', 'degraded', {
      reason_code: 'started-expired', verdict: 'unverified-expired',
      next_action: 'verify owner receipt; backfill allowed', updated_at: iso(now),
    });
  }
}

/** Compare occurrences with the exact instance GET.
 *
 * A starting row is a live claim: an exact answer decides its fate. An
 * observed row is terminal for the scheduler but not for the instance: it is
 * still compared with the real workflow, an existing instance is recorded and
 * watched until terminal, a confirmed absence is recorded as such, and an
 * unreachable GET stays 'unknown' with a retry rather than being frozen as a
 * terminal observation. One GET per family per tick (single-flight).
 */
async function reconcileDue(db: LedgerDb, jobs: JobFile[], now: number,
  context: { reconcile: NonNullable<TickOptions['reconcile']>; summary: TickSummary }) {
  const { reconcile, summary } = context;
  const starting = await db.prepare(`SELECT job, expected_at, family, instance_id, worker_id, claimed_at, attempts, max_attempts FROM pipeline_runs
    WHERE status = 'starting' AND start_result = 'none' ORDER BY expected_at`)
    .bind().all<{ job: string; expected_at: number; family: string; instance_id: string; worker_id: string | null; claimed_at: number | null; attempts: number; max_attempts: number }>();
  const observed = await db.prepare(`SELECT job, expected_at, family, instance_id, workflow_state, attempts FROM pipeline_runs
    WHERE status = 'observed' AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
      AND workflow_state NOT IN ('missing', 'complete', 'errored', 'terminated')
    ORDER BY expected_at`)
    .bind(now).all<{ job: string; expected_at: number; family: string; instance_id: string; workflow_state: string; attempts: number }>();
  // A started row's workflow_state initially comes from the start answer
  // ('queued'), not from the instance. Compare it while it is non-terminal so
  // the recorded state is the instance's. Status stays 'started': only the
  // owner receipt is completion evidence.
  const started = await db.prepare(`SELECT job, expected_at, family, instance_id, attempts FROM pipeline_runs
    WHERE status = 'started' AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
      AND workflow_state NOT IN ('complete', 'errored', 'terminated')
    ORDER BY expected_at`)
    .bind(now).all<{ job: string; expected_at: number; family: string; instance_id: string; attempts: number }>();
  const byId = new Map(jobs.map(job => [job.id, job]));
  const families = new Set<string>();
  const ask = async (job: JobFile, instanceId: string) => {
    try { return (await reconcile(job, instanceId)) || 'unreachable'; }
    catch { return 'unreachable'; }
  };
  const count = (state: string) => { summary.reconciled[state] = (summary.reconciled[state] ?? 0) + 1; };
  /** A guarded write that matched no row is a miss, not a success. */
  const recordOrMiss = async (key: { job: string; expected_at: number; lease?: { workerId: string; claimedAt: number } },
    patch: Record<string, unknown>, guard?: string) => {
    if (await record(db, key, patch, guard) === 0) summary.casMisses++;
  };

  for (const row of starting.results) {
    const job = byId.get(row.job);
    if (!job) continue;
    families.add(row.family);
    const state = await ask(job, row.instance_id);
    count(state);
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
    } else if (state === 'unreachable') {
      // Not a classification: keep the answer unknown and retry after a
      // backoff. settleShadow preserves this marker instead of rewriting the
      // row as a terminal observation it never earned.
      await recordOrMiss({ ...row, lease }, { workflow_state: 'unknown', reason_code: 'unreachable-unknown',
        verdict: null, next_action: 'retry instance GET after backoff',
        next_attempt_at: now + retryBackoffMs(1), updated_at: iso(now) });
    } else {
      // A confirmed instance state: record it. The observed sweep keeps
      // watching non-terminal states.
      await recordOrMiss({ ...row, lease }, { workflow_state: state, reason_code: 'instance-' + state,
        next_attempt_at: null, updated_at: iso(now) });
    }
  }

  for (const row of observed.results) {
    const job = byId.get(row.job);
    if (!job) continue;
    if (families.has(row.family)) { summary.skipped++; continue; }
    families.add(row.family);
    const state = await ask(job, row.instance_id);
    count(state);
    if (state === 'unreachable') {
      const attempts = row.attempts + 1;
      await recordOrMiss(row, { workflow_state: 'unknown', reason_code: 'unreachable-unknown', verdict: null,
        next_action: 'retry instance GET after backoff', attempts,
        next_attempt_at: now + retryBackoffMs(attempts), updated_at: iso(now) }, "status = 'observed'");
      continue;
    }
    const disposition = state === 'missing'
      ? { reason_code: 'missing-confirmed-by-exact-get', verdict: 'observed-not-started', next_action: 'none; shadow: instance confirmed absent' }
      : state === 'complete'
        ? { reason_code: 'instance-complete', verdict: 'observed-instance-complete', next_action: 'await receipt and serving checks by owner service' }
        : state === 'errored' || state === 'terminated'
          ? { reason_code: 'instance-' + state, verdict: 'failed-instance', next_action: 'check owner service logs; backfill allowed' }
          : { reason_code: 'instance-' + state, verdict: 'observed-instance-active', next_action: 'owner service is running this occurrence; await receipt' };
    await recordOrMiss(row, { workflow_state: state, ...disposition, next_attempt_at: null, updated_at: iso(now) }, "status = 'observed'");
  }

  const reconcileStarted = async (rows: { job: string; expected_at: number; family: string; instance_id: string; attempts: number }[]) => {
    for (const row of rows) {
      const job = byId.get(row.job);
      if (!job) continue;
      if (families.has(row.family)) { summary.skipped++; continue; }
      families.add(row.family);
      const state = await ask(job, row.instance_id);
      count(state);
      if (state === 'unreachable') {
        const attempts = row.attempts + 1;
        await recordOrMiss(row, { reason_code: 'unreachable-unknown',
          next_action: 'retry instance GET after backoff', attempts,
          next_attempt_at: now + retryBackoffMs(attempts), updated_at: iso(now) }, "status = 'started'");
        continue;
      }
      // Record the instance's answer, not the start answer. No status
      // transition: the receipt decides completion, this only makes the
      // recorded workflow state true.
      await recordOrMiss(row, { workflow_state: state, reason_code: 'instance-' + state,
        next_action: state === 'complete' ? 'await owner receipt'
          : state === 'missing' ? 'escalate owner; verify the instance id'
            : 'owner service is running this occurrence; await receipt',
        next_attempt_at: null, updated_at: iso(now) }, "status = 'started'");
    }
  };
  await reconcileStarted(started.results);
}

/** Populate ONLY the receipt phase from the run's own owner receipt. A
 * complete receipt is 'verified' and a degraded one is 'degraded'; absent,
 * oversized/unreadable, unparseable or unrecognised receipts stay 'unknown'.
 * coverage and serving are deliberately not mapped here: they keep 'unknown'
 * until a documented per-owner mapping is approved. Bounded: at most
 * MAX_RECEIPT_READS_PER_TICK reads per tick. */
async function populateReceipts(db: LedgerDb, now: number,
  reader: NonNullable<TickOptions['readReceipt']>, summary: TickSummary) {
  // A row with a deadline is read until expected_at + graceMinutes closes,
  // however many ticks its owner needs; a pre-0010 row keeps the attempt cap.
  const rows = await db.prepare(`SELECT job, expected_at, receipt_key, instance_id, status, workflow_state, receipt_attempts, receipt_deadline
    FROM pipeline_runs
    WHERE receipt_state = 'unknown' AND receipt_key IS NOT NULL AND receipt_key <> ''
      AND (receipt_deadline IS NOT NULL OR receipt_attempts < ?)
      AND (status IN ('started','complete','degraded','failed')
        OR (status = 'observed' AND workflow_state NOT IN ('unknown','missing')))
    -- A started instance first: its receipt is the one an operator is waiting
    -- for. Then never-read receipts, then retries, oldest first.
    ORDER BY CASE WHEN start_result = 'created' THEN 0 ELSE 1 END, receipt_attempts, expected_at
    LIMIT ?`)
    .bind(MAX_RECEIPT_ATTEMPTS, MAX_RECEIPT_READS_PER_TICK)
    .all<{ job: string; expected_at: number; receipt_key: string; instance_id: string;
      status: string; workflow_state: string; receipt_attempts: number; receipt_deadline: number | null }>();
  for (const row of rows.results) {
    let state: 'verified' | 'degraded' | null = null;
    let miss: 'absent' | 'unreadable' | null = null;
    try {
      const text = await reader(row.receipt_key);
      if (text === null) miss = 'absent';
      else if (text === 'unreadable') miss = 'unreadable';
      else {
        const parsed = JSON.parse(text) as { status?: unknown; instanceId?: unknown };
        if (parsed.status === 'complete') state = 'verified';
        else if (parsed.status === 'degraded') state = 'degraded';
        // Some owners write a receipt without a status field. A receipt that
        // names this exact instance is still completion evidence: it is only
        // written after the occurrence's work.
        else if (parsed.instanceId === row.instance_id) state = 'verified';
        else miss = 'unreadable';
      }
    } catch {
      // A throwing reader or malformed JSON is not a classification: it counts
      // as an unusable read and the tick continues.
      miss = 'unreadable';
    }
    const attempts = row.receipt_attempts + 1;
    const patch: Record<string, unknown> = { receipt_attempts: attempts, updated_at: iso(now) };
    const terminal = row.receipt_deadline === null ? attempts >= MAX_RECEIPT_ATTEMPTS : now >= row.receipt_deadline;
    if (state) {
      patch.receipt_state = state;
      // A receipt is the owner's outcome: a started occurrence is settled by
      // it. Verified is completion evidence and closes the run so the age
      // sweep cannot degrade a run that succeeded; a degraded receipt is a
      // terminal unverified outcome and must not stay 'started' blocking the
      // job's next occurrence through single-flight.
      if (row.status === 'started') {
        if (state === 'verified') {
          patch.status = 'complete';
          if (!['errored', 'terminated'].includes(row.workflow_state)) patch.workflow_state = 'complete';
        } else {
          patch.status = 'degraded';
          patch.verdict = 'receipt-degraded';
          patch.next_action = 'inspect the owner report; backfill allowed';
        }
      }
    } else if (terminal) {
      // Terminal, named: the owner's window has closed (or a legacy row hit
      // the attempt cap), so no more reads and the queue moves on. A still
      // running owner inside its window stays 'unknown', never 'absent'.
      patch.receipt_state = miss ?? 'unreadable';
      if (row.status === 'started') {
        patch.status = 'degraded';
        patch.verdict = 'receipt-unverified';
        patch.next_action = 'verify the owner instance and receipt; backfill allowed';
      }
    }
    const landed = await record(db, row, patch,
      `receipt_state = 'unknown' AND receipt_attempts = ${row.receipt_attempts}`);
    if (landed > 0 && state) summary.receipts++;
  }
}

/** Compare-and-set update on one occurrence. The guard keeps a write from
 * landing on a row another tick already moved. Returns the changed-row count:
 * 0 means the guard was stale and nothing was written. */
export async function record(db: LedgerDb, key: { job: string; expected_at: number; lease?: { workerId: string; claimedAt: number } },
  patch: Record<string, unknown>, guard?: string): Promise<number> {
  const fields = Object.keys(patch);
  let where = 'job = ? AND expected_at = ?';
  const binds: unknown[] = [...fields.map(name => patch[name]), key.job, key.expected_at];
  if (key.lease) { where += ' AND worker_id = ? AND claimed_at = ?'; binds.push(key.lease.workerId, key.lease.claimedAt); }
  if (guard) where += ' AND ' + guard;
  const result = await db.prepare(`UPDATE pipeline_runs SET ${fields.map(name => name + ' = ?').join(', ')} WHERE ${where}`)
    .bind(...binds).run() as { meta?: { changes?: number } };
  return result?.meta?.changes ?? 0;
}

/** With starts disabled, a claim settles as 'observed' in the same tick, but
 * only a claim this tick may own: its own worker id (the id claimDue uses), an
 * unheld row, or an expired lease. Reconcile evidence is never overwritten: a
 * row whose workflow state or reason code was written by reconcileDue stays as
 * the reconciliation left it. */
async function settleShadow(db: LedgerDb, now: number, summary: TickSummary, leaseMs: number) {
  const tickId = 'tick-' + now;
  const settled = await db.prepare(`UPDATE pipeline_runs SET status = 'observed',
      reason = CASE WHEN reason IS NULL OR reason = '' THEN 'shadow: starts disabled'
        ELSE reason || ' · shadow: starts disabled' END,
      policy = ?, policy_version = ?,
      reason_code = 'observed-not-started-by-policy',
      verdict = CASE WHEN backfill = 1 THEN 'backfill' ELSE 'observed-not-started' END,
      next_action = 'none; starts are disabled in shadow mode',
      updated_at = ?
    WHERE status = 'starting' AND start_result = 'none'
      AND (worker_id = ? OR claimed_at IS NULL OR claimed_at < ?)
      AND workflow_state = 'unknown'
      AND (reason_code IS NULL OR reason_code = 'lease-reclaimed')`)
    .bind(SHADOW_POLICY, SHADOW_POLICY, iso(now), tickId, now - leaseMs).run() as { meta?: { changes?: number } };
  summary.observed += settled?.meta?.changes ?? 0;
}

export async function tick(db: LedgerDb, jobs: JobFile[], options: TickOptions): Promise<TickSummary> {
  const { now } = options;
  const lag = (options.maxLagMinutes ?? MAX_LAG_MINUTES) * MINUTE;
  const summary: TickSummary = { now, due: 0, admitted: 0, forward: 0, occurrences: 0, claimed: 0,
    started: 0, startReused: 0, startFailed: 0, blocked: 0, observed: 0, backfill: 0,
    skipped: 0, casMisses: 0, reconciled: {}, receipts: 0, errors: [] };
  const authority = await readStartAuthority(db);
  await db.prepare(`INSERT INTO pipeline_heartbeats (id, at, tick_count, script_name) VALUES ('tick', ?, 1, ?)
    ON CONFLICT(id) DO UPDATE SET at = excluded.at, tick_count = pipeline_heartbeats.tick_count + 1, script_name = excluded.script_name`)
    .bind(now, HEARTBEAT_SCRIPT_NAME).run();
  await syncCronOwners(db, jobs);
  await admitDue(db, jobs, now, lag, summary);
  await expireStarted(db, now);
  await claimDue(db, now, lag, summary, options.claimLeaseMs ?? DEFAULT_CLAIM_LEASE_MS);
  // Start before reconcile: a fresh claim has start_result 'none', which the
  // reconcile sweep would otherwise read as a missing instance.
  if (options.starters && authority.startsEnabled) await startDue(db, jobs, now, { starters: options.starters, authority, summary });
  if (options.reconcile) await reconcileDue(db, jobs, now, { reconcile: options.reconcile, summary });
  if (options.readReceipt) await populateReceipts(db, now, options.readReceipt, summary);
  if (!authority.startsEnabled) await settleShadow(db, now, summary, options.claimLeaseMs ?? DEFAULT_CLAIM_LEASE_MS);
  return summary;
}

export { labels };
