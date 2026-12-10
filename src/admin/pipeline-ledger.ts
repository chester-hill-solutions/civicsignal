/** Read-only join of the pipeline-control run ledger into the Admin pipeline view.
 *
 * One ledger row is one job occurrence. Beside its lifecycle `status`, the row
 * keeps the phases separate (`workflow_state`, `receipt_state`, `coverage`,
 * `serving`). Admin must never collapse them into one badge: a failed attempt
 * neither invalidates the last verified data nor verifies serving (the FIN-07
 * model), and a degraded child phase stays visible on its own.
 *
 * Absence of a row is unknown, never healthy. Every statement issued here is a
 * SELECT; the ledger is owned and written by services/pipeline-control.
 */

export const LEDGER_PHASES = ['workflow', 'receipt', 'coverage', 'serving'] as const;
export type LedgerPhase = typeof LEDGER_PHASES[number];
export type PhaseTone = 'ok' | 'degraded' | 'pending' | 'unknown';
export type AttemptOutcome = 'succeeded' | 'degraded' | 'failed' | 'running' | 'pending' | 'observed' | 'skipped' | 'unknown';

export interface PhaseReading {
  state: string;
  tone: PhaseTone;
}

/** The operator action for one occurrence, structured and spelled out. */
export interface LedgerAction {
  /** Script that owns the occurrence: cron owner, registry owner, then service. */
  owner: string;
  /** Operator runbook, a constant. */
  runbook: string;
  /** True only for a failed occurrence or a failure verdict. */
  backfillAllowed: boolean;
  /** The state in words, never colour alone. */
  text: string;
}

export interface LedgerAttempt {
  job: string;
  collection: string;
  /** Occurrence time the row was admitted for, ISO-8601 UTC. */
  expectedAt: string;
  /** Stored UTC text, or the ISO occurrence time when the row predates 0005. */
  expectedAtUtc: string;
  /** Stored America/Toronto text, or derived from the occurrence time. */
  expectedAtLocal: string;
  /** Resolved owner: cron_owner, then pipeline_crons, then service. */
  cronOwner: string;
  /** Every configured cron that matched this occurrence. */
  crons: string[];
  status: string;
  outcome: AttemptOutcome;
  verdict: string | null;
  reasonCode: string | null;
  /** The ledger's own next-action text, if it wrote one. */
  nextAction: string | null;
  /** Owner, runbook and backfill decision for this occurrence. */
  action: LedgerAction;
  backfill: boolean;
  /** This occurrence's phase readings, kept separate from each other. */
  phases: Record<LedgerPhase, PhaseReading>;
  /** Phases of this occurrence whose recorded state is known-degraded. */
  degradedPhases: LedgerPhase[];
}

export interface LedgerVerified {
  collection: string;
  expectedAt: string;
  receiptState: string;
  coverage: string;
  receiptKey: string | null;
}

export interface LedgerServing {
  collection: string;
  expectedAt: string;
  state: string;
}

export interface FamilyLedger {
  /** Latest occurrence per collection, newest first. */
  attempts: LedgerAttempt[];
  /** Every occurrence in the bounded window, newest first. */
  allAttempts: LedgerAttempt[];
  /** Newest attempt; the "latest attempt" state on its own. */
  latestAttempt: LedgerAttempt | null;
  /** Newest occurrence whose owner receipt was verified. Survives later failures. */
  lastVerified: LedgerVerified | null;
  /** Newest serving verification. Independent of attempt and verified data. */
  serving: LedgerServing | null;
  /** True when verified data predates a later failed or degraded attempt. */
  retained: boolean;
  /** Union of known-degraded child phases across the whole window. */
  degradedPhases: LedgerPhase[];
  /** True when any row of the family, in or out of the window, is degraded. */
  familyDegraded: boolean;
}

/** The columns Admin reads. Nothing else leaves the ledger.
 *
 * The occurrence is the spine, so its identity columns are always present;
 * the run is the outcome extension, so every run-side column is nullable. A
 * forward occurrence with no outcome yet has no status and no phase states:
 * it is pending, never missing and never healthy. */
export interface LedgerRunRow {
  job: string;
  family: string;
  collection: string;
  service: string;
  cron: string;
  /** Every configured cron that matched the occurrence, as JSON text. */
  crons: string | null;
  /** Resolved owner from the query: cron_owner, then registry, then service. */
  cron_owner: string | null;
  expected_at: number;
  expected_at_utc: string | null;
  expected_at_local: string | null;
  status: string | null;
  verdict: string | null;
  reason_code: string | null;
  next_action: string | null;
  workflow_state: string | null;
  receipt_state: string | null;
  coverage: string | null;
  serving: string | null;
  receipt_key: string | null;
  backfill: number | null;
  /** 1 when any row of the family is degraded, in or out of the window. */
  family_degraded: number | null;
}

const PHASE_VOCABULARY: Record<LedgerPhase, { ok: readonly string[]; degraded: readonly string[] }> = {
  workflow: { ok: ['complete', 'succeeded'], degraded: ['errored', 'terminated', 'missing', 'unreachable', 'failed'] },
  receipt: { ok: ['verified', 'complete'], degraded: ['degraded', 'partial', 'mismatch', 'missing', 'failed'] },
  coverage: { ok: ['complete'], degraded: ['partial', 'incomplete', 'missing'] },
  serving: { ok: ['verified', 'current'], degraded: ['stale', 'unverified', 'mismatch', 'failed'] },
};

const ATTEMPT_OUTCOMES: Record<string, AttemptOutcome> = {
  expected: 'pending', starting: 'running', started: 'running', observed: 'observed',
  complete: 'succeeded', degraded: 'degraded', failed: 'failed', skipped: 'skipped',
};

/** Lifecycle states that always mean the family is degraded. */
const DEGRADED_STATUSES = ['failed', 'degraded'] as const;
/** Verdicts that always mean the family is degraded (and backfill is allowed). */
const DEGRADED_VERDICTS = ['failed-instance', 'missing-confirmed-by-exact-get', 'unverified-expired'] as const;
const BACKFILL_VERDICTS = new Set<string>(DEGRADED_VERDICTS);

/** The one operator runbook named by every next action. */
export const NEXT_ACTION_RUNBOOK = 'docs/REFRESH.md';

/** Occurrences older than this are kept only when they are the newest of their job. */
export const LEDGER_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** The scheduler ticks every five minutes: four missed ticks is a dead scheduler. */
export const HEARTBEAT_STALE_MINUTES = 20;

const sqlList = (values: readonly string[]) => values.map(value => `'${value.replaceAll("'", "''")}'`).join(', ');

/**
 * One SELECT over the occurrence spine. The occurrence is the schedule, the
 * run is its outcome extension joined on the same (job, expected_at)
 * identity: a forward occurrence without an outcome yet still returns, as a
 * pending row with unknown phases, instead of disappearing. The window keeps
 * every occurrence of the last seven days plus the newest occurrence of each
 * job, so nothing recent is hidden and an old-but-latest row is kept.
 * `family_degraded` is decided over ALL runs, not the window: a degraded
 * occurrence outside the window still marks its family, which is how a
 * degraded family stays visible without enumerating it. Owner falls back
 * cron_owner -> pipeline_crons -> service. The single bound value is the
 * window cutoff (now - LEDGER_WINDOW_MS).
 */
export const LEDGER_QUERY = `WITH degraded AS (
  SELECT family,
         MAX(CASE WHEN lower(status) IN (${sqlList(DEGRADED_STATUSES)})
                    OR lower(verdict) IN (${sqlList(DEGRADED_VERDICTS)})
                    OR lower(workflow_state) IN (${sqlList(PHASE_VOCABULARY.workflow.degraded)})
                    OR lower(receipt_state) IN (${sqlList(PHASE_VOCABULARY.receipt.degraded)})
                    OR lower(coverage) IN (${sqlList(PHASE_VOCABULARY.coverage.degraded)})
                    OR lower(serving) IN (${sqlList(PHASE_VOCABULARY.serving.degraded)})
                  THEN 1 ELSE 0 END) AS family_degraded
  FROM pipeline_runs
  GROUP BY family
),
newest AS (
  SELECT job, MAX(expected_at) AS expected_at
  FROM pipeline_occurrences
  GROUP BY job
)
SELECT o.job,
       COALESCE(r.family, o.inventory_id) AS family,
       COALESCE(r.collection, o.collection) AS collection,
       COALESCE(r.service, o.service) AS service,
       COALESCE(r.cron, '') AS cron,
       COALESCE(r.crons, o.crons) AS crons,
       COALESCE(r.cron_owner, pc.script_name, r.service, o.service) AS cron_owner,
       o.expected_at,
       COALESCE(r.expected_at_utc, o.expected_at_utc) AS expected_at_utc,
       COALESCE(r.expected_at_local, o.expected_at_local) AS expected_at_local,
       r.status, r.verdict, r.reason_code, r.next_action,
       COALESCE(r.workflow_state, 'unknown') AS workflow_state,
       COALESCE(r.receipt_state, 'unknown') AS receipt_state,
       COALESCE(r.coverage, 'unknown') AS coverage,
       COALESCE(r.serving, 'unknown') AS serving,
       COALESCE(r.receipt_key, o.receipt_key) AS receipt_key,
       COALESCE(r.backfill, 0) AS backfill,
       COALESCE(d.family_degraded, 0) AS family_degraded
FROM pipeline_occurrences o
LEFT JOIN pipeline_runs r ON r.job = o.job AND r.expected_at = o.expected_at
LEFT JOIN (SELECT job, MIN(script_name) AS script_name FROM pipeline_crons GROUP BY job) pc ON pc.job = o.job
LEFT JOIN newest n ON n.job = o.job
LEFT JOIN degraded d ON d.family = COALESCE(r.family, o.inventory_id)
WHERE o.expected_at >= ? OR o.expected_at = n.expected_at
ORDER BY COALESCE(d.family_degraded, 0) DESC, COALESCE(r.family, o.inventory_id), o.expected_at DESC, o.job`;

/** The narrow D1 surface this read needs; a real D1Database satisfies it. */
export interface LedgerDatabase {
  prepare(query: string): { bind(...values: unknown[]): { all<T>(): Promise<{ results: T[] }> } };
}

export interface LedgerRead {
  available: boolean;
  families: Partial<Record<string, FamilyLedger>>;
}

/** The newest heartbeat row, as stored. script_name is NULL before 0006. */
export interface HeartbeatRow {
  at: number;
  tick_count: number | null;
  script_name: string | null;
}

/** Age and staleness of one heartbeat time. Absence is stale, never healthy. */
export interface HeartbeatReading {
  /** Newest heartbeat, ISO-8601 UTC; null when there is none. */
  at: string | null;
  /** Whole minutes since the newest heartbeat, clamped at zero. */
  ageMinutes: number | null;
  stale: boolean;
}

export interface HeartbeatRead extends HeartbeatReading {
  /** True only when a heartbeat row was actually read. */
  available: boolean;
  tickCount: number | null;
  scriptName: string | null;
}

/** One SELECT: the newest heartbeat row. Read by Admin and the dead-man check. */
export const HEARTBEAT_QUERY = 'SELECT at, tick_count, script_name FROM pipeline_heartbeats ORDER BY at DESC LIMIT 1';

/** Classify one heartbeat time against the caller's clock. A missing or
 * unreadable time is stale: a dead-man check must fail closed. */
export function heartbeatReading(at: number | null | undefined, now: number): HeartbeatReading {
  if (at === null || at === undefined || !Number.isFinite(at) || !Number.isFinite(now)) {
    return { at: null, ageMinutes: null, stale: true };
  }
  return {
    at: new Date(at).toISOString(),
    ageMinutes: Math.max(0, Math.floor((now - at) / 60_000)),
    stale: at < now - HEARTBEAT_STALE_MINUTES * 60_000,
  };
}

const LOCAL_ZONE = 'America/Toronto';
const localFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: LOCAL_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function cleanState(value: string | null | undefined) {
  return (value ?? '').trim().toLowerCase() || 'unknown';
}

function iso(ms: number) {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
}

/** Operator-local occurrence text for rows that predate the stored 0005 columns. */
function localTime(ms: number) {
  if (!Number.isFinite(ms)) return '';
  const parts = localFormatter.formatToParts(new Date(ms));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(entry => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')} ${LOCAL_ZONE}`;
}

function cronsOf(value: string | null) {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [];
  } catch {
    return [];
  }
}

/** Classify one phase value. A value outside the known vocabulary is pending,
 * never silently promoted to healthy. */
export function phaseReading(phase: LedgerPhase, value: string | null | undefined): PhaseReading {
  const state = cleanState(value);
  if (state === 'unknown') return { state, tone: 'unknown' };
  if (PHASE_VOCABULARY[phase].ok.includes(state)) return { state, tone: 'ok' };
  if (PHASE_VOCABULARY[phase].degraded.includes(state)) return { state, tone: 'degraded' };
  return { state, tone: 'pending' };
}

/** A row without a run is a forward occurrence whose outcome has not been
 * written yet: pending, never healthy and never missing. */
export function attemptOutcome(status: string | null | undefined): AttemptOutcome {
  if (!status || !status.trim()) return 'pending';
  return ATTEMPT_OUTCOMES[cleanState(status)] ?? 'unknown';
}

const OUTCOME_WORDS: Record<AttemptOutcome, string> = {
  succeeded: 'Complete', degraded: 'Degraded', failed: 'Failed', running: 'Running',
  pending: 'Pending', observed: 'Observed, not started', skipped: 'Skipped', unknown: 'Unknown',
};

function backfillWords(outcome: AttemptOutcome) {
  if (outcome === 'observed') return 'no backfill: the occurrence was observed, not started';
  if (outcome === 'pending') return 'no backfill: the occurrence has not started';
  if (outcome === 'running') return 'no backfill: the occurrence is still running';
  if (outcome === 'succeeded') return 'no backfill: the occurrence completed';
  if (outcome === 'skipped') return 'no backfill: the occurrence was skipped';
  return 'no backfill for this state';
}

/** Owner, runbook and backfill decision for one occurrence, in words.
 * Backfill is allowed only for a failed occurrence or a failure verdict; an
 * observed-not-started, pending, running or complete occurrence never gets it. */
export function nextAction(row: Pick<LedgerRunRow, 'status' | 'verdict' | 'cron_owner' | 'service'>): LedgerAction {
  const owner = row.cron_owner || row.service;
  const status = cleanState(row.status);
  const verdict = cleanState(row.verdict);
  // The raw value, not the cleaned one: an absent status is pending, while a
  // stored 'unknown' stays unknown.
  const outcome = attemptOutcome(row.status);
  const backfillAllowed = status === 'failed' || BACKFILL_VERDICTS.has(verdict);
  const words = backfillAllowed ? 'backfill allowed once the cause is understood' : backfillWords(outcome);
  const state = verdict === 'unknown' ? OUTCOME_WORDS[outcome] : `${OUTCOME_WORDS[outcome]} (${verdict})`;
  return {
    owner, runbook: NEXT_ACTION_RUNBOOK, backfillAllowed,
    text: `${state}. ${words}. Owner ${owner}; runbook ${NEXT_ACTION_RUNBOOK}.`,
  };
}

function attemptOf(row: LedgerRunRow): LedgerAttempt {
  const phases = {
    workflow: phaseReading('workflow', row.workflow_state),
    receipt: phaseReading('receipt', row.receipt_state),
    coverage: phaseReading('coverage', row.coverage),
    serving: phaseReading('serving', row.serving),
  };
  return {
    job: row.job,
    collection: row.collection,
    expectedAt: iso(row.expected_at),
    expectedAtUtc: row.expected_at_utc || iso(row.expected_at),
    expectedAtLocal: row.expected_at_local || localTime(row.expected_at),
    cronOwner: row.cron_owner || row.service,
    crons: cronsOf(row.crons),
    status: cleanState(row.status),
    outcome: attemptOutcome(row.status),
    verdict: row.verdict || null,
    reasonCode: row.reason_code || null,
    nextAction: row.next_action || null,
    action: nextAction(row),
    backfill: row.backfill === 1,
    phases,
    degradedPhases: LEDGER_PHASES.filter(phase => phases[phase].tone === 'degraded'),
  };
}

function summarizeFamily(rows: readonly LedgerRunRow[]): FamilyLedger {
  const newestFirst = [...rows].sort((left, right) =>
    right.expected_at - left.expected_at || left.collection.localeCompare(right.collection) || left.job.localeCompare(right.job));

  // The whole window, not just the latest row: an older degraded occurrence
  // still counts, and an old-but-latest occurrence stays visible.
  const allAttempts = newestFirst.map(attemptOf);

  const latestByCollection = new Map<string, LedgerRunRow>();
  for (const row of newestFirst) if (!latestByCollection.has(row.collection)) latestByCollection.set(row.collection, row);
  const attempts = [...latestByCollection.values()].map(attemptOf);
  const latestAttempt = allAttempts[0] ?? null;

  const verifiedRow = newestFirst.find(row => phaseReading('receipt', row.receipt_state).tone === 'ok') ?? null;
  const servingRow = newestFirst.find(row => phaseReading('serving', row.serving).tone !== 'unknown') ?? null;
  const lastVerified: LedgerVerified | null = verifiedRow ? {
    collection: verifiedRow.collection,
    expectedAt: iso(verifiedRow.expected_at),
    receiptState: cleanState(verifiedRow.receipt_state),
    coverage: cleanState(verifiedRow.coverage),
    receiptKey: verifiedRow.receipt_key,
  } : null;
  const serving: LedgerServing | null = servingRow ? {
    collection: servingRow.collection,
    expectedAt: iso(servingRow.expected_at),
    state: cleanState(servingRow.serving),
  } : null;

  const retained = lastVerified !== null && allAttempts.some(attempt =>
    Date.parse(attempt.expectedAt) > Date.parse(lastVerified.expectedAt)
    && (attempt.outcome === 'failed' || attempt.outcome === 'degraded'));
  const degradedPhases = LEDGER_PHASES.filter(phase => allAttempts.some(attempt => attempt.degradedPhases.includes(phase)));

  return {
    attempts, allAttempts, latestAttempt, lastVerified, serving, retained, degradedPhases,
    familyDegraded: rows.some(row => row.family_degraded === 1),
  };
}

/** Group ledger rows into per-family evidence. Rows may be the bounded set from
 * LEDGER_QUERY or a complete history: the newest per state wins either way. */
export function summarizeLedger(rows: readonly LedgerRunRow[]): Partial<Record<string, FamilyLedger>> {
  const grouped = new Map<string, LedgerRunRow[]>();
  for (const row of rows) {
    const group = grouped.get(row.family);
    if (group) group.push(row);
    else grouped.set(row.family, [row]);
  }
  const families: Partial<Record<string, FamilyLedger>> = {};
  for (const [family, group] of grouped) families[family] = summarizeFamily(group);
  return families;
}

/** One ledger family that has no row in the public publication inventory. */
export interface OperationalFamily {
  /** Ledger family id (pipeline_runs.family / occurrence inventory_id). */
  id: string;
  family: FamilyLedger;
}

/**
 * Ledger families that are absent from the public inventory.
 *
 * The public inventory is a publication catalogue, so an internal operational
 * family (for example parlvu-captions) must not be forced into it. This view
 * keeps that work visible beside the catalogue instead, using the same family
 * summary as an inventory row: attempts, phases, verdict and family_degraded.
 *
 * Search matches the family id, a job id or a collection; priority and
 * inventory status are public-catalogue filters and do not apply here. The
 * caller renders the group only when this list is non-empty.
 */
export function operationalFamilies(
  families: Partial<Record<string, FamilyLedger>>,
  inventoryIds: Iterable<string>,
  needle = '',
): OperationalFamily[] {
  const known = new Set(inventoryIds);
  const search = needle.trim().toLowerCase();
  const extra: OperationalFamily[] = [];
  for (const [id, family] of Object.entries(families)) {
    if (!family || known.has(id)) continue;
    if (search && !id.toLowerCase().includes(search)
      && !family.allAttempts.some(attempt => attempt.job.toLowerCase().includes(search)
        || attempt.collection.toLowerCase().includes(search))) continue;
    extra.push({ id, family });
  }
  // A degraded family is the first thing an operator should see; stable by id.
  return extra.sort((left, right) =>
    Number(right.family.familyDegraded) - Number(left.family.familyDegraded) || left.id.localeCompare(right.id));
}

/** Never throws: a missing binding or an unreadable ledger is unavailable, which
 * is not the same as a family with no ledger row. `now` is the caller's clock:
 * the query itself never reads one. */
export async function readPipelineLedger(database: LedgerDatabase | undefined, now: number): Promise<LedgerRead> {
  if (!database) return { available: false, families: {} };
  try {
    // Guard even though LEDGER_QUERY is a constant: a future edit to a write
    // statement must fail before it reaches the database, not run from Admin.
    const readOnly = /^\s*(?:WITH|SELECT)\b[\s\S]*\bSELECT\b/iu;
    const write = /\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|ATTACH|DETACH|PRAGMA|REPLACE|CREATE|VACUUM|REINDEX)\b/iu;
    if (!readOnly.test(LEDGER_QUERY) || write.test(LEDGER_QUERY)) throw new Error('The Admin ledger read must stay a SELECT.');
    const { results } = await database.prepare(LEDGER_QUERY).bind(now - LEDGER_WINDOW_MS).all<LedgerRunRow>();
    return { available: true, families: summarizeLedger(results) };
  } catch {
    return { available: false, families: {} };
  }
}

/** The independent dead-man read: one SELECT of the newest heartbeat row.
 * Never throws. An absent or unreadable row is unavailable AND stale, so a
 * stopped scheduler cannot look healthy by having written nothing. */
export async function readHeartbeat(database: LedgerDatabase | undefined, now: number): Promise<HeartbeatRead> {
  const unavailable: HeartbeatRead = {
    available: false, ...heartbeatReading(null, now), tickCount: null, scriptName: null,
  };
  if (!database) return unavailable;
  try {
    // Same guard as the ledger read: Admin may only ever issue a SELECT.
    const readOnly = /^\s*SELECT\b/iu;
    const write = /\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|ATTACH|DETACH|PRAGMA|REPLACE|CREATE|VACUUM|REINDEX)\b/iu;
    if (!readOnly.test(HEARTBEAT_QUERY) || write.test(HEARTBEAT_QUERY)) throw new Error('The Admin heartbeat read must stay a SELECT.');
    const { results } = await database.prepare(HEARTBEAT_QUERY).bind().all<HeartbeatRow>();
    const row = results[0];
    if (!row) return unavailable;
    return {
      available: true, ...heartbeatReading(row.at, now),
      tickCount: row.tick_count ?? null, scriptName: row.script_name ?? null,
    };
  } catch {
    return unavailable;
  }
}
