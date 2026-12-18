import { sourceLaneSchema, type SourceLane } from './settings';

/**
 * Pure, local projection of one source × language × partition lane.
 *
 * This is neither hosted health evidence nor M06 qualification. In particular,
 * replay evidence is reported but can never satisfy a scheduled observation.
 */

export interface MonitoringLaneScope {
  source: string;
  language: 'en' | 'fr';
  partition: string;
}

export type MonitoringLaneSchedule =
  | {
    kind: 'scheduled';
    timezone: string;
    /** Explicit schedule expansion supplied by the settings owner; no cron is inferred here. */
    expectedAt: readonly string[];
    graceMs: number;
  }
  | { kind: 'unscheduled'; timezone: string };

export interface MonitoringLaneSettings {
  scope: MonitoringLaneScope;
  enabled: boolean;
  version: string;
  schedule: MonitoringLaneSchedule;
}

export type SourceLaneSettingState = 'persisted' | 'seeded' | 'invalid' | 'unavailable' | 'unmapped';

export interface SourceLaneRegistrySchedule {
  jobId: string;
  kind: 'cron' | 'coordinator' | 'manual' | 'unknown';
  crons: readonly string[];
  timezone: string | null;
  graceMinutes: number | null;
  /** Null when the registry cron shape has no safely comparable interval. */
  cadenceMinutes: number | null;
}

export interface SourceLaneExpectationProjection {
  jobId: string;
  state: SourceLaneSettingState;
  persisted: boolean | null;
  value: SourceLane | null;
  registry: SourceLaneRegistrySchedule;
  drift: {
    cadence: 'match' | 'mismatch' | 'unknown';
    grace: 'match' | 'mismatch' | 'unknown';
  };
  /** Configuration can say monitored/not-monitored, but never verified. */
  monitoring: 'monitored' | 'not-monitored' | 'unknown';
}

export type SourceLaneSettingRead =
  | { state: 'persisted' | 'seeded'; value: unknown; persisted: boolean }
  | { state: 'invalid' | 'unavailable' | 'unmapped'; value?: unknown; persisted?: boolean };

/** Infer only uncomplicated daily/weekly intervals for drift display. */
export function registryCadenceMinutes(crons: readonly string[]): number | null {
  if (!crons.length) return null;
  const intervals = crons.map(cron => {
    const fields = cron.trim().split(/\s+/u);
    if (fields.length !== 5 || fields[2] !== '*' || fields[3] !== '*') return null;
    if (!/^\d{1,2}$/u.test(fields[0]!) || Number(fields[0]) > 59
      || !/^\d{1,2}$/u.test(fields[1]!) || Number(fields[1]) > 23) return null;
    if (fields[4] === '*') return 24 * 60;
    if (/^(?:SUN|MON|TUE|WED|THU|FRI|SAT)$/u.test(fields[4]!)) return 7 * 24 * 60;
    return null;
  });
  if (intervals.some(interval => interval === null)) return null;
  const interval = intervals[0]!;
  if (!intervals.every(candidate => candidate === interval) || interval % crons.length !== 0) return null;
  return interval / crons.length;
}

/** Project typed settings beside the real registry schedule; it is not health evidence. */
export function projectSourceLaneExpectation(input: {
  jobId: string;
  setting: SourceLaneSettingRead;
  registry: SourceLaneRegistrySchedule;
}): SourceLaneExpectationProjection {
  const { jobId, registry } = input;
  const registryMatches = registry.jobId === jobId;
  const parsed = input.setting.state === 'persisted' || input.setting.state === 'seeded'
    ? sourceLaneSchema.safeParse(input.setting.value) : null;
  const value = parsed?.success && parsed.data.id === jobId && registryMatches ? parsed.data : null;
  const invalidValue = (parsed && (!parsed.success || parsed.data.id !== jobId)) || !registryMatches;
  const state: SourceLaneSettingState = input.setting.state === 'unmapped' || !registryMatches ? 'unmapped'
    : input.setting.state === 'invalid' || invalidValue ? 'invalid'
      : input.setting.state === 'unavailable' ? 'unavailable' : value ? input.setting.state : 'invalid';
  const available = value !== null && (state === 'persisted' || state === 'seeded');
  return {
    jobId,
    state,
    persisted: state === 'persisted' ? true : state === 'seeded' ? false : null,
    value: available ? value : null,
    registry,
    drift: {
      cadence: available && registry.cadenceMinutes !== null
        ? value.cadenceMinutes === registry.cadenceMinutes ? 'match' : 'mismatch' : 'unknown',
      grace: available && registry.graceMinutes !== null
        ? value.graceMinutes === registry.graceMinutes ? 'match' : 'mismatch' : 'unknown',
    },
    monitoring: !available ? 'unknown'
      : !value.enabled || value.paused ? 'not-monitored' : 'monitored',
  };
}

declare const validatedSettings: unique symbol;
export interface ValidatedMonitoringLaneSettings extends MonitoringLaneSettings {
  readonly [validatedSettings]: true;
}

export type SettingsValidation =
  | { valid: true; settings: ValidatedMonitoringLaneSettings }
  | { valid: false; errors: readonly string[] };

export type AcquisitionFreshnessStatus = 'verified' | 'late' | 'gap' | 'not-checked' | 'not-monitored';
export type ObservationOutcome = 'succeeded' | 'failed' | 'partial' | 'running' | 'skipped';

export interface KnownUncoveredInterval {
  id: string;
  from: string;
  to: string;
  reason?: string;
}

/** A source-lane scheduled attempt, kept distinct from its independent manifest. */
export interface LaneObservationAttempt {
  scope: MonitoringLaneScope;
  expectedAt: string;
  attemptedAt: string;
  completedAt?: string | null;
  outcome: ObservationOutcome;
  knownUncoveredIntervals?: readonly KnownUncoveredInterval[];
}

export interface LaneManifestReconciliation {
  scope: MonitoringLaneScope;
  expectedAt: string;
  reconciledAt: string;
  state: 'reconciled' | 'unreconciled';
  /** IDs of earlier known uncovered intervals reconciled by this independent manifest. */
  reconcilesIntervals?: readonly string[];
}

export type ReplayState = 'pending' | 'running' | 'succeeded' | 'failed' | 'unknown';
export interface LaneReplay {
  scope: MonitoringLaneScope;
  requestedAt: string;
  status: ReplayState;
}

export interface LanePosition {
  /** Opaque source/consumer cursor; this projection does not order opaque cursors. */
  cursor: string | null;
  /** Comparable UTC coverage watermark, when the producer exposes one. */
  through: string | null;
}

export interface MonitoringLanePositions {
  /** Independently reconciled source head, when available. */
  officialHead: LanePosition | null;
  /** Acquired source position; `through` is the known coverage watermark. */
  acquisition: LanePosition | null;
  indexing: LanePosition | null;
  matching: LanePosition | null;
  delivery: LanePosition | null;
}

export interface MonitoringHealthInput {
  scope: MonitoringLaneScope;
  now: string;
  /** Missing settings mean this lane has no configured collection/job. */
  /** Runtime settings are revalidated here; raw input keeps invalid persisted values representable. */
  settings?: MonitoringLaneSettings | null;
  attempts?: readonly LaneObservationAttempt[];
  manifests?: readonly LaneManifestReconciliation[];
  replays?: readonly LaneReplay[];
  positions?: MonitoringLanePositions;
}

export interface MonitoringHealthProjection {
  affectedScope: MonitoringLaneScope;
  acquisition: {
    status: AcquisitionFreshnessStatus;
    lastSuccess: { expectedAt: string; completedAt: string } | null;
    /** Coverage watermark of acquired source data, distinct from the official head. */
    coverageThrough: string | null;
    lastAttempt: { expectedAt: string; attemptedAt: string; outcome: ObservationOutcome } | null;
    lastFailure: { expectedAt: string; attemptedAt: string; outcome: 'failed' | 'partial'; uncoveredIntervals: readonly KnownUncoveredInterval[] } | null;
    nextExpectedCheck: { expectedAt: string; graceEndsAt: string } | null;
    affectedIntervals: readonly { from: string; to: string; reason: string }[];
    gapSince: string | null;
    gapAgeMs: number | null;
  };
  replayStatus: 'not-requested' | ReplayState;
  positions: MonitoringLanePositions;
  processing: {
    status: 'current' | 'lagging' | 'unknown';
    laggingStages: readonly ('indexing' | 'matching' | 'delivery')[];
  };
  /** Acquisition is not an all-clear while processing is behind or unknown. */
  allClearAllowed: boolean;
  evidenceBoundary: {
    basis: 'local-projection';
    hostedHealthEstablished: false;
    m06QualificationEvaluated: false;
  };
  settings: 'valid' | 'invalid' | 'missing';
}

const isUtcInstant = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === (value.includes('.') ? value : value.replace('Z', '.000Z'));
};

const validTimezone = (value: string): boolean => {
  if (!value.trim()) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

const sameScope = (left: MonitoringLaneScope, right: MonitoringLaneScope): boolean =>
  left.source === right.source && left.language === right.language && left.partition === right.partition;

const validScope = (scope: MonitoringLaneScope): boolean =>
  Boolean(scope.source.trim() && scope.partition.trim() && (scope.language === 'en' || scope.language === 'fr'));

/** Validate the explicit M19-shaped input without supplying cadence or grace defaults. */
export function validateMonitoringLaneSettings(input: MonitoringLaneSettings): SettingsValidation {
  const errors: string[] = [];
  if (!validScope(input.scope)) errors.push('scope-invalid');
  if (typeof input.enabled !== 'boolean') errors.push('enablement-invalid');
  if (!input.version.trim()) errors.push('version-required');
  if (!validTimezone(input.schedule.timezone)) errors.push('timezone-invalid');

  if (input.schedule.kind === 'scheduled') {
    if (!Number.isSafeInteger(input.schedule.graceMs) || input.schedule.graceMs <= 0) errors.push('grace-must-be-positive-integer');
    if (!input.schedule.expectedAt.length) errors.push('scheduled-lane-needs-occurrences');
    let previous = -Infinity;
    for (const expectedAt of input.schedule.expectedAt) {
      const timestamp = Date.parse(expectedAt);
      if (!isUtcInstant(expectedAt) || timestamp <= previous) {
        errors.push('occurrences-must-be-valid-unique-ascending-utc-instants');
        break;
      }
      previous = timestamp;
    }
  } else if (input.schedule.kind !== 'unscheduled') {
    errors.push('schedule-kind-invalid');
  }

  if (errors.length) return { valid: false, errors };
  const schedule = input.schedule.kind === 'scheduled'
    ? { ...input.schedule, expectedAt: Object.freeze([...input.schedule.expectedAt]) }
    : { ...input.schedule };
  const settings = Object.freeze({
    ...input,
    scope: Object.freeze({ ...input.scope }),
    schedule: Object.freeze(schedule),
  }) as ValidatedMonitoringLaneSettings;
  return { valid: true, settings };
}

const validInterval = (interval: KnownUncoveredInterval): boolean =>
  Boolean(interval.id.trim()) && isUtcInstant(interval.from) && isUtcInstant(interval.to)
  && Date.parse(interval.from) <= Date.parse(interval.to);

const validRecordScope = <T extends { scope: MonitoringLaneScope }>(record: T, scope: MonitoringLaneScope): boolean =>
  validScope(record.scope) && sameScope(record.scope, scope);

function positionsProjection(positions?: MonitoringLanePositions): MonitoringHealthProjection['positions'] {
  const normalize = (position?: LanePosition | null): LanePosition | null => position
    ? { cursor: position.cursor, through: position.through && isUtcInstant(position.through) ? position.through : null }
    : null;
  return {
    officialHead: normalize(positions?.officialHead),
    acquisition: normalize(positions?.acquisition),
    indexing: normalize(positions?.indexing),
    matching: normalize(positions?.matching),
    delivery: normalize(positions?.delivery),
  };
}

function processingProjection(positions: MonitoringHealthProjection['positions']): MonitoringHealthProjection['processing'] {
  const stages = ['indexing', 'matching', 'delivery'] as const;
  const laggingStages: Array<typeof stages[number]> = [];
  let upstream = positions.acquisition?.through;
  let unknown = !upstream || !isUtcInstant(upstream);

  for (const stage of stages) {
    const through = positions[stage]?.through;
    if (!through || !isUtcInstant(through) || !upstream || !isUtcInstant(upstream)) {
      unknown = true;
      upstream = through ?? null;
      continue;
    }
    if (Date.parse(through) < Date.parse(upstream)) laggingStages.push(stage);
    upstream = through;
  }

  return {
    status: laggingStages.length ? 'lagging' : unknown ? 'unknown' : 'current',
    laggingStages,
  };
}

/**
 * Classify acquisition against supplied expected occurrences and grace. This
 * function does not infer a cron, query infrastructure, or confer qualification.
 */
export function classifyMonitoringHealth(input: MonitoringHealthInput): MonitoringHealthProjection {
  const nowMs = Date.parse(input.now);
  const settingsResult = input.settings ? validateMonitoringLaneSettings(input.settings) : null;
  const settings = settingsResult?.valid ? settingsResult.settings : null;
  const configuration: MonitoringHealthProjection['settings'] = !input.settings ? 'missing'
    : settings ? 'valid' : 'invalid';
  const positions = positionsProjection(input.positions);
  const processing = processingProjection(positions);

  const attempts = (input.attempts ?? []).filter(record => validRecordScope(record, input.scope));
  const manifests = (input.manifests ?? []).filter(record => validRecordScope(record, input.scope));
  const replays = (input.replays ?? []).filter(record => validRecordScope(record, input.scope));
  const byAttemptedAt = <T extends { attemptedAt: string }>(a: T, b: T) => Date.parse(b.attemptedAt) - Date.parse(a.attemptedAt);
  const orderedAttempts = [...attempts].filter(record => isUtcInstant(record.attemptedAt)).sort(byAttemptedAt);
  const latestAttempt = orderedAttempts[0];
  const latestFailure = orderedAttempts.find(record => record.outcome === 'failed' || record.outcome === 'partial');
  const successfulAttempts = orderedAttempts.filter(record => record.outcome === 'succeeded' && record.completedAt && isUtcInstant(record.completedAt));
  const lastSuccess = successfulAttempts[0];
  const latestReplay = [...replays].filter(record => isUtcInstant(record.requestedAt))
    .sort((a, b) => Date.parse(b.requestedAt) - Date.parse(a.requestedAt))[0];

  const acquisition = {
    status: 'not-checked' as AcquisitionFreshnessStatus,
    lastSuccess: lastSuccess ? { expectedAt: lastSuccess.expectedAt, completedAt: lastSuccess.completedAt! } : null,
    coverageThrough: positions.acquisition?.through && isUtcInstant(positions.acquisition.through)
      ? positions.acquisition.through : null,
    lastAttempt: latestAttempt ? { expectedAt: latestAttempt.expectedAt, attemptedAt: latestAttempt.attemptedAt, outcome: latestAttempt.outcome } : null,
    lastFailure: latestFailure ? {
      expectedAt: latestFailure.expectedAt,
      attemptedAt: latestFailure.attemptedAt,
      outcome: latestFailure.outcome as 'failed' | 'partial',
      uncoveredIntervals: (latestFailure.knownUncoveredIntervals ?? []).filter(validInterval),
    } : null,
    nextExpectedCheck: null as { expectedAt: string; graceEndsAt: string } | null,
    affectedIntervals: [] as Array<{ from: string; to: string; reason: string }>,
    gapSince: null as string | null,
    gapAgeMs: null as number | null,
  };

  let replayStatus: MonitoringHealthProjection['replayStatus'] = latestReplay?.status ?? 'not-requested';
  if (configuration === 'invalid') {
    return {
      affectedScope: { ...input.scope }, acquisition, replayStatus, positions, processing,
      allClearAllowed: false,
      evidenceBoundary: { basis: 'local-projection', hostedHealthEstablished: false, m06QualificationEvaluated: false },
      settings: configuration,
    };
  }
  if (!input.settings || !settings || !sameScope(settings.scope, input.scope) || !settings.enabled || settings.schedule.kind === 'unscheduled') {
    acquisition.status = 'not-monitored';
    if (input.settings && configuration === 'valid' && !sameScope(settings!.scope, input.scope)) replayStatus = latestReplay?.status ?? 'not-requested';
    return {
      affectedScope: { ...input.scope }, acquisition, replayStatus, positions, processing,
      allClearAllowed: false,
      evidenceBoundary: { basis: 'local-projection', hostedHealthEstablished: false, m06QualificationEvaluated: false },
      settings: configuration,
    };
  }

  const schedule = settings.schedule;
  const expected = schedule.expectedAt.map(expectedAt => ({ expectedAt, at: Date.parse(expectedAt), cutoff: Date.parse(expectedAt) + schedule.graceMs }));
  const future = expected.find(slot => slot.at > nowMs);
  if (future) acquisition.nextExpectedCheck = { expectedAt: future.expectedAt, graceEndsAt: new Date(future.cutoff).toISOString() };

  const manifestByOccurrence = new Map<string, LaneManifestReconciliation[]>();
  for (const manifest of manifests) {
    const list = manifestByOccurrence.get(manifest.expectedAt) ?? [];
    list.push(manifest);
    manifestByOccurrence.set(manifest.expectedAt, list);
  }
  const validScheduledSuccesses = expected.flatMap(slot => {
    if (slot.at > nowMs) return [];
    const observation = successfulAttempts.find(record => record.expectedAt === slot.expectedAt
      && Date.parse(record.completedAt!) >= slot.at && Date.parse(record.completedAt!) <= slot.cutoff);
    const manifest = (manifestByOccurrence.get(slot.expectedAt) ?? []).find(record => record.state === 'reconciled'
      && isUtcInstant(record.reconciledAt) && Date.parse(record.reconciledAt) >= slot.at && Date.parse(record.reconciledAt) <= slot.cutoff);
    return observation && manifest ? [{ slot, observation, manifest }] : [];
  });
  const latestVerifiedAt = validScheduledSuccesses.at(-1)?.slot.at ?? -Infinity;

  const knownUncovered = attempts.flatMap(attempt => (attempt.knownUncoveredIntervals ?? [])
    .filter(validInterval)
    .map(interval => ({ attempt, interval })));
  const unresolvedUncovered = knownUncovered.filter(({ attempt, interval }) => !validScheduledSuccesses.some(success =>
    success.slot.at > Date.parse(attempt.expectedAt)
    && (success.manifest.reconcilesIntervals ?? []).includes(interval.id)));

  const missed = expected.filter(slot => slot.cutoff <= nowMs && slot.at > latestVerifiedAt);
  const latestVerifiedTime = validScheduledSuccesses.at(-1)?.slot.expectedAt;
  const trailingMissed = latestVerifiedTime ? missed.filter(slot => slot.expectedAt > latestVerifiedTime) : missed;

  for (const slot of trailingMissed) {
    const next = expected.find(candidate => candidate.at > slot.at);
    acquisition.affectedIntervals.push({
      from: slot.expectedAt,
      to: next?.expectedAt ?? input.now,
      reason: 'missed-scheduled-observation',
    });
  }
  for (const { attempt, interval } of unresolvedUncovered) {
    acquisition.affectedIntervals.push({ from: interval.from, to: interval.to, reason: interval.reason ?? `unreconciled:${interval.id}` });
    // Preserve the actual earliest uncovered interval as the start of the active gap.
    if (!acquisition.gapSince || Date.parse(interval.from) < Date.parse(acquisition.gapSince)) acquisition.gapSince = interval.from;
    void attempt;
  }

  if (trailingMissed.length) {
    const firstMissed = trailingMissed[0].expectedAt;
    if (!acquisition.gapSince || Date.parse(firstMissed) < Date.parse(acquisition.gapSince)) {
      acquisition.gapSince = firstMissed;
    }
  }
  if (unresolvedUncovered.length || trailingMissed.length >= 2) acquisition.status = 'gap';
  else if (trailingMissed.length === 1) acquisition.status = 'late';
  else if (validScheduledSuccesses.length) acquisition.status = 'verified';
  else acquisition.status = 'not-checked';

  if (acquisition.gapSince) acquisition.gapAgeMs = Math.max(0, nowMs - Date.parse(acquisition.gapSince));
  return {
    affectedScope: { ...input.scope }, acquisition, replayStatus, positions, processing,
    allClearAllowed: acquisition.status === 'verified' && processing.status === 'current',
    evidenceBoundary: { basis: 'local-projection', hostedHealthEstablished: false, m06QualificationEvaluated: false },
    settings: configuration,
  };
}
