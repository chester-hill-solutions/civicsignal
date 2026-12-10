/**
 * Owner heartbeat for the ParlVu caption capture occurrence.
 *
 * pipeline-control owns the ledger: its tick admits the occurrence spine
 * (pipeline_occurrences) and the run outcome (pipeline_runs) for every
 * registered job. A capture tick is not a pipeline-control start, so this
 * module records the capture owner's outcome on the same (job, expected_at)
 * identity instead of adding a second heartbeat product. Admin reads it
 * through src/admin/pipeline-ledger.ts; pipeline_heartbeats stays the
 * scheduler's row and is never written here.
 *
 * Nothing in this module throws into the cron path: a ledger problem is
 * logged as one compact ids-only line and the capture tick continues.
 */

export const CAPTURE_JOB = 'parlvu-captions.capture';
export const CAPTURE_FAMILY = 'parlvu-captions';
export const CAPTURE_COLLECTION = 'capture';
export const CAPTURE_SERVICE = 'civicsignal-stage-parlvu-captions';

/** The two cron expressions configured on this Worker (wrangler.jsonc). */
export const CAPTURE_CRONS = ['*/5 12-23 * * 1-5', '*/5 0-1 * * 2-6'] as const;

/** The cron fires every five minutes, so every occurrence is a 5-minute boundary. */
export const CAPTURE_BUCKET_MS = 5 * 60_000;

/**
 * The occurrence identity of one cron tick.
 *
 * pipeline-control admits an occurrence at the exact epoch of the cron match
 * (dueOccurrences floors to the minute and the expression only matches minute
 * 0, 5, ...), while ScheduledController.scheduledTime may carry the seconds
 * and milliseconds of the actual dispatch. Flooring to the 5-minute bucket
 * recovers the admitted identity; without it the UPDATE would miss the row and
 * every tick would insert a second outcome at a different expected_at.
 */
export function expectedAtFor(scheduledTime: number): number {
  return Math.floor(scheduledTime / CAPTURE_BUCKET_MS) * CAPTURE_BUCKET_MS;
}

export type CaptureHeartbeatOutcome = 'complete' | 'degraded' | 'failed' | 'skipped';

export interface CaptureHeartbeatInput {
  /** Epoch ms of the cron tick, already floored to its 5-minute bucket. */
  expectedAt: number;
  /** 'skipped' means the tick did no capture work (outside the sitting window, no events, disabled). */
  outcome: CaptureHeartbeatOutcome;
  /** Short machine code, stored as reason_code. */
  reason?: string;
  /** Operator-readable detail, stored in the reason column. */
  detail?: string;
  /** Clock override for tests; defaults to Date.now(). */
  now?: number;
}

/** The narrow D1 surface this write needs; a real D1Database satisfies it. */
export interface CaptureLedgerDb {
  prepare(query: string): {
    bind(...values: unknown[]): {
      run(): Promise<{ meta?: { changes?: number } } | undefined>;
    };
  };
}

interface Disposition {
  status: 'complete' | 'degraded' | 'failed' | 'skipped';
  verdict: string;
  reasonCode: string | null;
  nextAction: string;
  workflow: string;
  receipt: string;
  coverage: string;
  serving: string;
}

function disposition(input: CaptureHeartbeatInput): Disposition {
  switch (input.outcome) {
    case 'complete':
      // Capture really ran: discovery answered and every event got a trigger.
      return {
        status: 'complete', verdict: 'capture-started', reasonCode: null,
        nextAction: 'none; capture was started for this occurrence',
        workflow: 'complete', receipt: 'complete', coverage: 'complete', serving: 'current',
      };
    case 'degraded':
      // Some events started and some failed: partial, never a silent success.
      return {
        status: 'degraded', verdict: 'failed', reasonCode: input.reason ?? 'capture-partial',
        nextAction: 'check owner service logs; backfill allowed',
        workflow: 'complete', receipt: 'degraded', coverage: 'partial', serving: 'unknown',
      };
    case 'failed':
      return {
        status: 'failed', verdict: 'failed', reasonCode: input.reason ?? 'capture-error',
        nextAction: 'check owner service logs; backfill allowed',
        workflow: 'errored', receipt: 'unknown', coverage: 'unknown', serving: 'unknown',
      };
    case 'skipped':
      // No work, not a failure: outside the sitting window, no events, or disabled.
      return {
        status: 'skipped', verdict: 'no-work', reasonCode: input.reason ?? 'no-work',
        nextAction: 'none; the tick did no capture work',
        workflow: 'skipped', receipt: 'unknown', coverage: 'unknown', serving: 'unknown',
      };
  }
}

const LOCAL_ZONE = 'America/Toronto';
const localFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: LOCAL_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function expectedTimes(ms: number): { utc: string; local: string } {
  const parts = localFormatter.formatToParts(new Date(ms));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? '';
  return {
    utc: new Date(ms).toISOString().replace('.000Z', 'Z'),
    local: `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')} ${LOCAL_ZONE}`,
  };
}

/** The cron label for a fallback row: the matched expression when the bucket
 * falls inside one of the two configured bands, the first expression otherwise. */
function captureCron(expectedAt: number): string {
  const at = new Date(expectedAt);
  const hour = at.getUTCHours();
  const weekday = at.getUTCDay();
  if (hour >= 12 && hour <= 23 && weekday >= 1 && weekday <= 5) return CAPTURE_CRONS[0];
  if (hour <= 1 && weekday >= 2 && weekday <= 6) return CAPTURE_CRONS[1];
  return CAPTURE_CRONS[0];
}

const UPDATE_RUN = `UPDATE pipeline_runs SET status = ?, verdict = ?, reason_code = ?, next_action = ?,
    workflow_state = ?, receipt_state = ?, coverage = ?, serving = ?, updated_at = ?
  WHERE job = ? AND expected_at = ? AND status NOT IN ('starting', 'started')`;

// The occurrence is the spine Admin reads: an outcome without one is invisible
// in LEDGER_QUERY. This insert only runs when the update found no run row and
// keeps the tick's row if it has already admitted the occurrence.
const INSERT_OCCURRENCE = `INSERT OR IGNORE INTO pipeline_occurrences
  (job, expected_at, service, collection, inventory_id, crons, instance_id, receipt_key,
   registry_version, expected_at_utc, expected_at_local, admitted_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

// 0002 replaced 'started' with start_result: 'none' is the not-started value.
const INSERT_RUN = `INSERT OR IGNORE INTO pipeline_runs
  (job, service, cron, cron_owner, crons, expected_at, expected_at_utc, expected_at_local,
   family, collection, scheduler_id, instance_id, status, reason, tick_id, seen_at,
   start_result, workflow_state, receipt_state, coverage, serving, verdict, reason_code,
   next_action, receipt_key, backfill, admitted_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 'none', ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?)`;

/**
 * Record one capture tick on the parlvu-captions.capture occurrence.
 *
 * The UPDATE is guarded so a scheduler-owned claim ('starting'/'started') is
 * never overwritten. When no row is updated (no outcome yet, or a claim) an
 * INSERT OR IGNORE fills the missing occurrence and run with honest fallback
 * provenance; a claim keeps its row because the primary key conflicts.
 */
export async function recordCaptureHeartbeat(db: CaptureLedgerDb | undefined, input: CaptureHeartbeatInput): Promise<void> {
  try {
    if (!db) {
      console.error(JSON.stringify({ at: 'parlvu-captions/heartbeat', job: CAPTURE_JOB, skip: 'no-ledger-binding' }));
      return;
    }
    if (!Number.isFinite(input.expectedAt)) {
      console.error(JSON.stringify({ at: 'parlvu-captions/heartbeat', job: CAPTURE_JOB, skip: 'invalid-expected-at' }));
      return;
    }
    const expectedAt = input.expectedAt;
    const now = Number.isFinite(input.now) ? input.now as number : Date.now();
    const updatedAt = new Date(now).toISOString();
    const times = expectedTimes(expectedAt);
    const row = disposition(input);
    const reason = input.detail ?? input.reason ?? null;

    const updated = await db.prepare(UPDATE_RUN).bind(
      row.status, row.verdict, row.reasonCode, row.nextAction,
      row.workflow, row.receipt, row.coverage, row.serving, updatedAt,
      CAPTURE_JOB, expectedAt,
    ).run();
    if ((updated?.meta?.changes ?? 0) > 0) return;

    const cron = captureCron(expectedAt);
    const instanceId = `parlvu-captions-${expectedAt}`;
    await db.prepare(INSERT_OCCURRENCE).bind(
      CAPTURE_JOB, expectedAt, CAPTURE_SERVICE, CAPTURE_COLLECTION, CAPTURE_FAMILY,
      JSON.stringify([cron]), instanceId, '', 'unversioned-admit',
      times.utc, times.local, updatedAt, updatedAt,
    ).run();
    await db.prepare(INSERT_RUN).bind(
      CAPTURE_JOB, CAPTURE_SERVICE, cron, CAPTURE_SERVICE, JSON.stringify([cron]),
      expectedAt, times.utc, times.local, CAPTURE_FAMILY, CAPTURE_COLLECTION,
      `${CAPTURE_FAMILY}-${expectedAt}`, instanceId, row.status, reason, updatedAt,
      row.workflow, row.receipt, row.coverage, row.serving, row.verdict, row.reasonCode,
      row.nextAction, updatedAt, updatedAt,
    ).run();
  } catch (error) {
    console.error(JSON.stringify({
      at: 'parlvu-captions/heartbeat', job: CAPTURE_JOB, expectedAt: input?.expectedAt,
      outcome: input?.outcome, error: error instanceof Error ? error.message : 'failed',
    }));
  }
}
