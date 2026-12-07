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

export interface LedgerAttempt {
  collection: string;
  /** Occurrence time the row was admitted for, ISO-8601 UTC. */
  expectedAt: string;
  status: string;
  outcome: AttemptOutcome;
  verdict: string | null;
  reasonCode: string | null;
  nextAction: string | null;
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
  /** Newest attempt; the "latest attempt" state on its own. */
  latestAttempt: LedgerAttempt | null;
  /** Newest occurrence whose owner receipt was verified. Survives later failures. */
  lastVerified: LedgerVerified | null;
  /** Newest serving verification. Independent of attempt and verified data. */
  serving: LedgerServing | null;
  /** True when verified data predates a later failed or degraded attempt. */
  retained: boolean;
  /** Union of known-degraded child phases across the latest attempt per collection. */
  degradedPhases: LedgerPhase[];
}

/** The columns Admin reads. Nothing else leaves the ledger. */
export interface LedgerRunRow {
  family: string;
  collection: string;
  expected_at: number;
  status: string;
  verdict: string | null;
  reason_code: string | null;
  next_action: string | null;
  workflow_state: string;
  receipt_state: string;
  coverage: string;
  serving: string;
  receipt_key: string | null;
  backfill: number;
}

/**
 * One SELECT. Per family it returns the newest occurrence of every collection,
 * plus the newest occurrence for each distinct receipt state and each distinct
 * serving state. The phase vocabulary stays in TypeScript below, so the SQL
 * never decides by itself which state means verified.
 */
export const LEDGER_QUERY = `SELECT family, collection, expected_at, status, verdict, reason_code, next_action,
       workflow_state, receipt_state, coverage, serving, receipt_key, backfill
FROM (
  SELECT family, collection, expected_at, status, verdict, reason_code, next_action,
         workflow_state, receipt_state, coverage, serving, receipt_key, backfill,
         RANK() OVER (PARTITION BY family, collection ORDER BY expected_at DESC) AS latest_rank,
         RANK() OVER (PARTITION BY family, receipt_state ORDER BY expected_at DESC) AS receipt_rank,
         RANK() OVER (PARTITION BY family, serving ORDER BY expected_at DESC) AS serving_rank
  FROM pipeline_runs
)
WHERE latest_rank = 1
   OR (receipt_rank = 1 AND receipt_state NOT IN ('unknown', ''))
   OR (serving_rank = 1 AND serving NOT IN ('unknown', ''))
ORDER BY family, expected_at DESC, collection`;

/** The narrow D1 surface this read needs; a real D1Database satisfies it. */
export interface LedgerDatabase {
  prepare(query: string): { bind(...values: unknown[]): { all<T>(): Promise<{ results: T[] }> } };
}

export interface LedgerRead {
  available: boolean;
  families: Partial<Record<string, FamilyLedger>>;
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

function cleanState(value: string | null | undefined) {
  return (value ?? '').trim().toLowerCase() || 'unknown';
}

function iso(ms: number) {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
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

export function attemptOutcome(status: string | null | undefined): AttemptOutcome {
  return ATTEMPT_OUTCOMES[cleanState(status)] ?? 'unknown';
}

function attemptOf(row: LedgerRunRow): LedgerAttempt {
  const phases = {
    workflow: phaseReading('workflow', row.workflow_state),
    receipt: phaseReading('receipt', row.receipt_state),
    coverage: phaseReading('coverage', row.coverage),
    serving: phaseReading('serving', row.serving),
  };
  return {
    collection: row.collection,
    expectedAt: iso(row.expected_at),
    status: cleanState(row.status),
    outcome: attemptOutcome(row.status),
    verdict: row.verdict || null,
    reasonCode: row.reason_code || null,
    nextAction: row.next_action || null,
    backfill: row.backfill === 1,
    phases,
    degradedPhases: LEDGER_PHASES.filter(phase => phases[phase].tone === 'degraded'),
  };
}

function summarizeFamily(rows: readonly LedgerRunRow[]): FamilyLedger {
  const newestFirst = [...rows].sort((left, right) =>
    right.expected_at - left.expected_at || left.collection.localeCompare(right.collection));

  const latestByCollection = new Map<string, LedgerRunRow>();
  for (const row of newestFirst) if (!latestByCollection.has(row.collection)) latestByCollection.set(row.collection, row);
  const attempts = [...latestByCollection.values()].map(attemptOf);
  const latestAttempt = attempts[0] ?? null;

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

  const retained = lastVerified !== null && attempts.some(attempt =>
    Date.parse(attempt.expectedAt) > Date.parse(lastVerified.expectedAt)
    && (attempt.outcome === 'failed' || attempt.outcome === 'degraded'));
  const degradedPhases = LEDGER_PHASES.filter(phase => attempts.some(attempt => attempt.degradedPhases.includes(phase)));

  return { attempts, latestAttempt, lastVerified, serving, retained, degradedPhases };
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

/** Never throws: a missing binding or an unreadable ledger is unavailable, which
 * is not the same as a family with no ledger row. */
export async function readPipelineLedger(database: LedgerDatabase | undefined): Promise<LedgerRead> {
  if (!database) return { available: false, families: {} };
  try {
    // Guard even though LEDGER_QUERY is a constant: a future edit to a write
    // statement must fail before it reaches the database, not run from Admin.
    if (!/^\s*SELECT\b/iu.test(LEDGER_QUERY)) throw new Error('The Admin ledger read must stay a SELECT.');
    const { results } = await database.prepare(LEDGER_QUERY).bind().all<LedgerRunRow>();
    return { available: true, families: summarizeLedger(results) };
  } catch {
    return { available: false, families: {} };
  }
}
