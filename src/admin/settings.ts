import { z } from 'zod';
import { featureKeys, featureRegistry } from '../../services/home/app/gates';
export { featureKeys };

export type Language = 'en' | 'fr';

export const runtimeSettingGroups = [
  'source-lane',
  'feature-gates',
  'brief-sharing',
  'notifications',
  'qualification',
] as const;

export type RuntimeSettingGroup = typeof runtimeSettingGroups[number];
export type RuntimeSettingScopeType = 'platform' | 'workspace' | 'qualification';
export type UnsupportedRuntimeSettingGroup = 'credentials' | 'rbac';
export type UnavailableRuntimeSettingGroup = {
  state: 'unavailable';
  group: UnsupportedRuntimeSettingGroup;
  reason: 'outside-this-wave';
};

export function unavailableRuntimeSettingGroup(group: UnsupportedRuntimeSettingGroup): UnavailableRuntimeSettingGroup {
  return { state: 'unavailable', group, reason: 'outside-this-wave' };
}

const featureKeySchema = z.enum(featureKeys);
const planSchema = z.enum(['free', 'metered', 'enterprise']);
const featureBooleanMapSchema = z.partialRecord(featureKeySchema, z.boolean());

/** Platform gate policy. Role permissions remain in the M18 capability service. */
export const featureGatePlatformSettingsSchema = z.object({
  plan: planSchema,
  disabled: z.boolean(),
  quotaExhausted: z.boolean(),
  killSwitch: z.array(z.union([z.literal('all'), featureKeySchema])).max(featureKeys.length + 1),
  allowlist: z.partialRecord(featureKeySchema, z.array(z.string().trim().min(1).max(200))),
  overrides: featureBooleanMapSchema,
  planEntitlements: z.partialRecord(featureKeySchema, z.object({
    free: z.boolean().optional(),
    metered: z.boolean().optional(),
    enterprise: z.boolean().optional(),
  }).strict()),
}).strict();

export type FeatureGatePlatformSettings = z.infer<typeof featureGatePlatformSettingsSchema>;

/** Workspace-specific inputs mirror gates.server.ts; they do not contain role grants. */
export const workspaceFeatureGateOverridesSchema = z.object({
  plan: planSchema.optional(),
  disabled: z.boolean().optional(),
  quotaExhausted: z.boolean().optional(),
  features: featureBooleanMapSchema.optional(),
}).strict();

export type WorkspaceFeatureGateOverrides = z.infer<typeof workspaceFeatureGateOverridesSchema>;

export const DEFAULT_FEATURE_GATE_SETTINGS: FeatureGatePlatformSettings = {
  plan: 'free',
  disabled: false,
  quotaExhausted: false,
  killSwitch: [],
  allowlist: {},
  overrides: {},
  // Keep the existing feature registry as the sole plan-entitlement catalogue.
  planEntitlements: Object.fromEntries(featureKeys.map(key => [key, { ...featureRegistry[key].plans }])),
};

export const briefShareDefaultsSchema = z.object({
  lifetimeDays: z.union([z.literal(7), z.literal(30)]),
}).strict();

export type BriefShareDefaults = z.infer<typeof briefShareDefaultsSchema>;
export const DEFAULT_BRIEF_SHARE_DEFAULTS: BriefShareDefaults = { lifetimeDays: 7 };

export const notificationEventClasses = [
  'meeting.moved',
  'meeting.cancelled',
  'deadline.added',
  'deadline.shortened',
] as const;

const quietHoursSchema = z.object({
  startLocalTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable(),
  endLocalTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable(),
  timeZone: z.string().trim().min(1).max(100).nullable(),
}).strict().superRefine((quietHours, context) => {
  const configured = [quietHours.startLocalTime, quietHours.endLocalTime, quietHours.timeZone]
    .filter(value => value !== null).length;
  if (configured !== 0 && configured !== 3) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'quiet hours require both local times and an IANA timezone, or all three fields null' });
  }
  if (quietHours.timeZone) {
    try { new Intl.DateTimeFormat('en', { timeZone: quietHours.timeZone }); }
    catch { context.addIssue({ code: z.ZodIssueCode.custom, path: ['timeZone'], message: 'timeZone must be a supported IANA timezone' }); }
  }
});

/** Policy only: no user preferences, channels, provider configuration, or send switch. */
export const notificationPolicySchema = z.object({
  allowedUrgentEventClasses: z.array(z.enum(notificationEventClasses)).max(notificationEventClasses.length),
  deadlineHorizonDays: z.literal(7),
  dailyCap: z.number().int().positive().safe().nullable(),
  quietHours: quietHoursSchema,
  digestMode: z.literal('preview-only'),
  deliveryEnabled: z.literal(false),
  providerEnabled: z.literal(false),
}).strict();

export type NotificationPolicy = z.infer<typeof notificationPolicySchema>;
export const DEFAULT_NOTIFICATION_POLICY: NotificationPolicy = {
  allowedUrgentEventClasses: [],
  deadlineHorizonDays: 7,
  dailyCap: null,
  quietHours: { startLocalTime: null, endLocalTime: null, timeZone: null },
  digestMode: 'preview-only',
  deliveryEnabled: false,
  providerEnabled: false,
};

function cronFieldIsValid(field: string, minimum: number, maximum: number, names: Record<string, number> = {}): boolean {
  const numberOf = (value: string) => names[value] ?? (value !== '' && /^\d+$/.test(value) ? Number(value) : undefined);
  return field.split(',').every(part => {
    const [range, step, ...extra] = part.split('/');
    if (!range || extra.length > 0 || (step !== undefined && (!/^\d+$/.test(step) || Number(step) < 1))) return false;
    if (range === '*') return true;
    const [startText, endText, ...rangeExtra] = range.split('-');
    if (rangeExtra.length > 0) return false;
    const start = numberOf(startText ?? '');
    const end = endText === undefined ? start : numberOf(endText);
    return start !== undefined && end !== undefined
      && start >= minimum && start <= maximum && end >= minimum && end <= maximum && start <= end;
  });
}

/** Accept a five-field cron expectation, not a scheduler mutation. */
export function isExpectedCron(value: string): boolean {
  const fields = value.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const monthNames = Object.fromEntries(['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'].map((name, index) => [name, index + 1]));
  const weekdayNames = Object.fromEntries(['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].map((name, index) => [name, index]));
  return cronFieldIsValid(fields[0]!, 0, 59)
    && cronFieldIsValid(fields[1]!, 0, 23)
    && cronFieldIsValid(fields[2]!, 1, 31)
    && cronFieldIsValid(fields[3]!, 1, 12, monthNames)
    && cronFieldIsValid(fields[4]!, 0, 7, weekdayNames);
}

export const qualificationExpectationSchema = z.object({
  /** Configuration completeness only; this is never a monitoring/qualification result. */
  configurationStatus: z.enum(['configured', 'unconfigured', 'not-monitored']),
  expectedSchedule: z.string().trim().min(1).max(100).nullable(),
  timeZone: z.string().trim().min(1).max(100).nullable(),
  graceMinutes: z.number().int().positive().safe().nullable(),
  lateAfterMinutes: z.number().int().positive().safe().nullable(),
  gapAfterMinutes: z.number().int().positive().safe().nullable(),
  owner: z.string().trim().min(1).max(200).nullable(),
  evidence: z.string().trim().min(1).max(2000).nullable(),
  rationale: z.string().trim().min(1).max(2000).nullable(),
  effectiveAt: z.string().datetime({ offset: true }).nullable(),
}).strict().superRefine((expectation, context) => {
  const fields = [expectation.expectedSchedule, expectation.timeZone, expectation.graceMinutes,
    expectation.lateAfterMinutes, expectation.gapAfterMinutes, expectation.owner,
    expectation.evidence, expectation.rationale, expectation.effectiveAt];
  if (expectation.configurationStatus !== 'configured') {
    if (fields.some(value => value !== null)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'unconfigured and not-monitored scopes must not contain partial schedule expectations' });
    }
    return;
  }
  if (fields.some(value => value === null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'configured expectations require schedule, timezone, thresholds, owner, evidence, rationale, and effective time' });
  }
  if (expectation.expectedSchedule && !isExpectedCron(expectation.expectedSchedule)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['expectedSchedule'], message: 'expectedSchedule must be a valid five-field cron expression' });
  }
  if (expectation.timeZone) {
    try { new Intl.DateTimeFormat('en', { timeZone: expectation.timeZone }); }
    catch { context.addIssue({ code: z.ZodIssueCode.custom, path: ['timeZone'], message: 'timeZone must be a supported IANA timezone' }); }
  }
  if (expectation.graceMinutes !== null && expectation.lateAfterMinutes !== null
    && expectation.lateAfterMinutes < expectation.graceMinutes) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['lateAfterMinutes'], message: 'late threshold cannot precede grace' });
  }
  if (expectation.lateAfterMinutes !== null && expectation.gapAfterMinutes !== null
    && expectation.gapAfterMinutes <= expectation.lateAfterMinutes) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['gapAfterMinutes'], message: 'gap threshold must follow the late threshold' });
  }
});

export type QualificationExpectation = z.infer<typeof qualificationExpectationSchema>;
export const UNCONFIGURED_QUALIFICATION_EXPECTATION: QualificationExpectation = {
  configurationStatus: 'unconfigured',
  expectedSchedule: null,
  timeZone: null,
  graceMinutes: null,
  lateAfterMinutes: null,
  gapAfterMinutes: null,
  owner: null,
  evidence: null,
  rationale: null,
  effectiveAt: null,
};

export type PlatformSettingScope = { type: 'platform' };
export type WorkspaceSettingScope = { type: 'workspace'; workspaceId: string };
export type QualificationSettingScope = {
  type: 'qualification';
  sourceId: string | null;
  jobId: string | null;
  partition: string | null;
  language: Language | null;
};

export type RuntimeSettingIdentity =
  | { group: 'source-lane'; scope: PlatformSettingScope; key: KnownSourceLaneId }
  | { group: 'feature-gates'; scope: PlatformSettingScope; key: 'policy' }
  | { group: 'feature-gates'; scope: WorkspaceSettingScope; key: 'overrides' }
  | { group: 'brief-sharing'; scope: PlatformSettingScope | WorkspaceSettingScope; key: 'defaults' }
  | { group: 'notifications'; scope: PlatformSettingScope; key: 'policy' }
  | { group: 'qualification'; scope: QualificationSettingScope; key: 'expectation' };

export const NOTIFICATION_POLICY_IDENTITY = {
  group: 'notifications',
  scope: { type: 'platform' },
  key: 'policy',
} as const satisfies RuntimeSettingIdentity;

export type RuntimeSettingValue<I extends RuntimeSettingIdentity> =
  I extends { group: 'source-lane' } ? SourceLane
    : I extends { group: 'feature-gates'; scope: PlatformSettingScope } ? FeatureGatePlatformSettings
      : I extends { group: 'feature-gates'; scope: WorkspaceSettingScope } ? WorkspaceFeatureGateOverrides
        : I extends { group: 'brief-sharing' } ? BriefShareDefaults
          : I extends { group: 'notifications' } ? NotificationPolicy
            : I extends { group: 'qualification' } ? QualificationExpectation
              : never;

/**
 * Source lane configuration for runtime settings.
 * Freshness thresholds (verified/late/gap) are derived from cadenceMinutes and graceMinutes,
 * not hard-coded hours. A lane is:
 * - Verified: an expected occurrence completes within its grace window.
 * - Late: one expected occurrence has passed its grace window without completion.
 * - Gap: two successive expected occurrences have missed their grace windows,
 *   or a failed/partial occurrence leaves a known official item uncovered.
 * - Not checked: no successful observation yet.
 * - Not monitored: disabled, paused, or no configured collection.
 */
export const sourceLaneSchema = z.object({
  id: z.string().trim().min(1).max(200),
  enabled: z.boolean(),
  paused: z.boolean(),
  cadenceMinutes: z.number().int().positive().min(5),
  graceMinutes: z.number().int().min(0),
  languages: z.array(z.enum(['en', 'fr'])).min(1),
}).strict();

export type SourceLane = z.infer<typeof sourceLaneSchema>;

export const runtimeSettingsSchema = z.object({
  schemaVersion: z.number().int().positive(),
  sourceLanes: z.array(sourceLaneSchema),
}).strict();

export type RuntimeSettings = z.infer<typeof runtimeSettingsSchema>;

/**
 * Known source lane IDs from the pipeline-control job registry and
 * publication-monitoring curated families. These are the valid lane IDs
 * for the bounded M19 slice. Unknown IDs are rejected at validation.
 * Derived from services/pipeline-control/jobs/*.json and
 * src/admin/publication-monitoring.ts monitoredStagingPublications.
 */
export const KNOWN_SOURCE_LANE_IDS = [
  // Gazette
  'gazette.refresh',
  // Daily coordinator and its child jobs
  'daily.refresh',
  'daily.house',
  'daily.consultations',
  'daily.esdc',
  'daily.nserc',
  'daily.serving-check',
  // Committee Senate
  'committee-senate.discovery',
  'committee-replay.replay',
  // Chamber agenda
  'chamber-agenda.house',
  'chamber-agenda.senate',
  // Hansard
  'hansard.house',
  'hansard.senate',
  // Consultations
  'consultation-notices.notices',
  // Publications curated families (from publication-monitoring.ts)
  // FIN-07: cihr-funding-opportunities
  'publications.cihr-funding-opportunities',
  // REG-16: health-canada-notices-of-compliance
  'publications.health-canada-notices-of-compliance',
  // FIN-13: canadabuys-tender-notices
  'publications.canadabuys-tender-notices',
  // PAR-05: parliament-business-status
  'publications.parliament-business-status',
  // PAR-06: house-business-status
  'publications.house-business-status',
  // REG-10: crtc-proceedings
  'publications.crtc-proceedings',
  // REG-17: health-canada-recalls
  'publications.health-canada-recalls',
  // GOV-20: federal-announcements
  'publications.federal-announcements',
  // DAT-01: statcan-daily
  'publications.statcan-daily',
  // LAW-04: justice-public-statutes-table
  'publications.justice-public-statutes-table',
  // PAR-15: charter-statements
  'publications.charter-statements',
  // Parliament bills (PAR-04 family)
  'publications.parliament-bills',
  // Federal register
  'federal-register.discovery',
  // Institution coverage
  'institution-coverage.coverage',
  // Library summaries
  'library-summaries.refresh',
  // Pipeline ingestion
  'pipeline.ingestion',
  // Procurement
  'procurement.dnd-refresh',
  // Snapshot jobs
  'snapshot.corpus',
  'snapshot.qualification-cleanup-backup',
  'snapshot.qualification-cleanup-primary',
  'snapshot.qualification-final-read',
  'snapshot.qualification-operator',
  // Statutes export
  'statutes-export.export',
  // Written questions
  'written-questions.refresh',
] as const;

export type KnownSourceLaneId = (typeof KNOWN_SOURCE_LANE_IDS)[number];

const knownIdsSet = new Set<string>(KNOWN_SOURCE_LANE_IDS);

/**
 * Default cadenceMinutes derived from the primary cron schedule of each job.
 * Daily jobs: 1440, Weekly: 10080, Twice-daily: 720, Manual: 1440 (placeholder).
 * These are seed values; operators can adjust them in the admin portal.
 */
const DEFAULT_CADENCE_MINUTES: Record<string, number> = {
  'gazette.refresh': 10080,
  'daily.refresh': 1440,
  'daily.house': 1440,
  'daily.consultations': 1440,
  'daily.esdc': 1440,
  'daily.nserc': 1440,
  'daily.serving-check': 1440,
  'committee-senate.discovery': 10080,
  'committee-replay.replay': 1440,
  'chamber-agenda.house': 720,
  'chamber-agenda.senate': 720,
  'hansard.house': 10080,
  'hansard.senate': 10080,
  'consultation-notices.notices': 10080,
  'publications.cihr-funding-opportunities': 1440,
  'publications.health-canada-notices-of-compliance': 1440,
  'publications.canadabuys-tender-notices': 1440,
  'publications.parliament-business-status': 1440,
  'publications.house-business-status': 1440,
  'publications.crtc-proceedings': 1440,
  'publications.health-canada-recalls': 1440,
  'publications.federal-announcements': 1440,
  'publications.statcan-daily': 1440,
  'publications.justice-public-statutes-table': 10080,
  'publications.charter-statements': 10080,
  'publications.parliament-bills': 10080,
  'federal-register.discovery': 10080,
  'institution-coverage.coverage': 10080,
  'library-summaries.refresh': 10080,
  'pipeline.ingestion': 1440,
  'procurement.dnd-refresh': 1440,
  'snapshot.corpus': 1440,
  'snapshot.qualification-cleanup-backup': 1440,
  'snapshot.qualification-cleanup-primary': 1440,
  'snapshot.qualification-final-read': 1440,
  'snapshot.qualification-operator': 1440,
  'statutes-export.export': 10080,
  'written-questions.refresh': 10080,
};

/**
 * Default graceMinutes from the job registry expectedWindow.graceMinutes.
 * These are seed values from services/pipeline-control/jobs/*.json.
 */
const DEFAULT_GRACE_MINUTES: Record<string, number> = {
  'gazette.refresh': 240,
  'daily.refresh': 90,
  'daily.house': 90,
  'daily.consultations': 90,
  'daily.esdc': 90,
  'daily.nserc': 90,
  'daily.serving-check': 30,
  'committee-senate.discovery': 180,
  'committee-replay.replay': 1440,
  'chamber-agenda.house': 120,
  'chamber-agenda.senate': 120,
  'hansard.house': 240,
  'hansard.senate': 240,
  'consultation-notices.notices': 180,
  'publications.cihr-funding-opportunities': 180,
  'publications.health-canada-notices-of-compliance': 180,
  'publications.canadabuys-tender-notices': 180,
  'publications.parliament-business-status': 180,
  'publications.house-business-status': 180,
  'publications.crtc-proceedings': 180,
  'publications.health-canada-recalls': 180,
  'publications.federal-announcements': 180,
  'publications.statcan-daily': 180,
  'publications.justice-public-statutes-table': 180,
  'publications.charter-statements': 180,
  'publications.parliament-bills': 180,
  'federal-register.discovery': 240,
  'institution-coverage.coverage': 240,
  'library-summaries.refresh': 240,
  'pipeline.ingestion': 240,
  'procurement.dnd-refresh': 180,
  'snapshot.corpus': 240,
  'snapshot.qualification-cleanup-backup': 180,
  'snapshot.qualification-cleanup-primary': 180,
  'snapshot.qualification-final-read': 180,
  'snapshot.qualification-operator': 180,
  'statutes-export.export': 240,
  'written-questions.refresh': 240,
};

/**
 * Default languages per lane. Most lanes support both EN and FR.
 * Manual/replay jobs may have unknown language handling; default to both.
 */
const DEFAULT_LANGUAGES: Record<string, Language[]> = {
  'gazette.refresh': ['en', 'fr'],
  'daily.refresh': ['en', 'fr'],
  'daily.house': ['en', 'fr'],
  'daily.consultations': ['en', 'fr'],
  'daily.esdc': ['en', 'fr'],
  'daily.nserc': ['en', 'fr'],
  'daily.serving-check': ['en', 'fr'],
  'committee-senate.discovery': ['en', 'fr'],
  'committee-replay.replay': ['en', 'fr'],
  'chamber-agenda.house': ['en', 'fr'],
  'chamber-agenda.senate': ['en', 'fr'],
  'hansard.house': ['en', 'fr'],
  'hansard.senate': ['en', 'fr'],
  'consultation-notices.notices': ['en', 'fr'],
  'publications.cihr-funding-opportunities': ['en', 'fr'],
  'publications.health-canada-notices-of-compliance': ['en', 'fr'],
  'publications.canadabuys-tender-notices': ['en', 'fr'],
  'publications.parliament-business-status': ['en', 'fr'],
  'publications.house-business-status': ['en', 'fr'],
  'publications.crtc-proceedings': ['en', 'fr'],
  'publications.health-canada-recalls': ['en', 'fr'],
  'publications.federal-announcements': ['en', 'fr'],
  'publications.statcan-daily': ['en', 'fr'],
  'publications.justice-public-statutes-table': ['en', 'fr'],
  'publications.charter-statements': ['en', 'fr'],
  'publications.parliament-bills': ['en', 'fr'],
  'federal-register.discovery': ['en', 'fr'],
  'institution-coverage.coverage': ['en', 'fr'],
  'library-summaries.refresh': ['en', 'fr'],
  'pipeline.ingestion': ['en', 'fr'],
  'procurement.dnd-refresh': ['en', 'fr'],
  'snapshot.corpus': ['en', 'fr'],
  'snapshot.qualification-cleanup-backup': ['en', 'fr'],
  'snapshot.qualification-cleanup-primary': ['en', 'fr'],
  'snapshot.qualification-final-read': ['en', 'fr'],
  'snapshot.qualification-operator': ['en', 'fr'],
  'statutes-export.export': ['en', 'fr'],
  'written-questions.refresh': ['en', 'fr'],
};

/**
 * Default enablement: all known lanes enabled by default, not paused.
 * Operators can disable/pause via the admin portal.
 */
function buildDefaultSourceLanes(): SourceLane[] {
  return KNOWN_SOURCE_LANE_IDS.map(id => ({
    id,
    enabled: true,
    paused: false,
    cadenceMinutes: DEFAULT_CADENCE_MINUTES[id] ?? 1440,
    graceMinutes: DEFAULT_GRACE_MINUTES[id] ?? 180,
    languages: DEFAULT_LANGUAGES[id] ?? ['en', 'fr'],
  }));
}

export const DEFAULT_RUNTIME_SETTINGS: RuntimeSettings = {
  schemaVersion: 1,
  sourceLanes: buildDefaultSourceLanes(),
};

/** Select the one validated value shape for an identity; no generic JSON bag exists. */
export function runtimeSettingValueSchema(identity: RuntimeSettingIdentity): z.ZodType<unknown> {
  switch (identity.group) {
    case 'source-lane': return sourceLaneSchema;
    case 'feature-gates': return identity.scope.type === 'platform'
      ? featureGatePlatformSettingsSchema : workspaceFeatureGateOverridesSchema;
    case 'brief-sharing': return briefShareDefaultsSchema;
    case 'notifications': return notificationPolicySchema;
    case 'qualification': return qualificationExpectationSchema;
  }
}

/** Unpersisted values are explicit seeds, never inferred qualification or delivery claims. */
export function defaultRuntimeSettingValue<I extends RuntimeSettingIdentity>(identity: I): RuntimeSettingValue<I> {
  let value: unknown;
  switch (identity.group) {
    case 'source-lane':
      value = DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(lane => lane.id === identity.key);
      break;
    case 'feature-gates':
      value = identity.scope.type === 'platform' ? DEFAULT_FEATURE_GATE_SETTINGS : {};
      break;
    case 'brief-sharing':
      value = DEFAULT_BRIEF_SHARE_DEFAULTS;
      break;
    case 'notifications':
      value = DEFAULT_NOTIFICATION_POLICY;
      break;
    case 'qualification':
      value = {
        ...UNCONFIGURED_QUALIFICATION_EXPECTATION,
        configurationStatus: identity.scope.sourceId !== null && identity.scope.jobId !== null
          && identity.scope.partition !== null && identity.scope.language !== null
          ? 'unconfigured' : 'not-monitored',
      };
      break;
  }
  const parsed = runtimeSettingValueSchema(identity).safeParse(value);
  if (!parsed.success) throw new Error('invalid runtime settings seed');
  return parsed.data as RuntimeSettingValue<I>;
}

/**
 * Validate a RuntimeSettings object with additional business rules:
 * - All lane IDs must be known (from KNOWN_SOURCE_LANE_IDS)
 * - No duplicate lane IDs
 * - No 'start', 'deploy', 'pipeline.start' style keys
 * - cadenceMinutes >= 5, graceMinutes >= 0
 * - languages non-empty, only 'en'/'fr'
 */
export function validateRuntimeSettings(input: unknown): { valid: true; settings: RuntimeSettings } | { valid: false; errors: string[] } {
  const parsed = runtimeSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return { valid: false, errors: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`) };
  }
  const settings = parsed.data;
  const errors: string[] = [];

  // Check for duplicate lane IDs
  const seenIds = new Set<string>();
  for (const lane of settings.sourceLanes) {
    if (seenIds.has(lane.id)) {
      errors.push(`duplicate lane id: ${lane.id}`);
    }
    seenIds.add(lane.id);

    // Must be a known lane ID
    if (!knownIdsSet.has(lane.id)) {
      errors.push(`unknown lane id: ${lane.id}`);
    }

    // Reject start/deploy/pipeline.start style keys
    const forbiddenPatterns = [
      /^start$/i,
      /^deploy$/i,
      /^pipeline\.start$/i,
      /^pipeline\.deploy$/i,
      /^start\./i,
      /^deploy\./i,
    ];
    if (forbiddenPatterns.some(p => p.test(lane.id))) {
      errors.push(`forbidden lane id pattern (starts stay disabled): ${lane.id}`);
    }

    // cadenceMinutes >= 5 (already enforced by schema min(5))
    if (lane.cadenceMinutes < 5) {
      errors.push(`lane ${lane.id}: cadenceMinutes must be >= 5`);
    }
    // graceMinutes >= 0 (already enforced by schema min(0))
    if (lane.graceMinutes < 0) {
      errors.push(`lane ${lane.id}: graceMinutes must be >= 0`);
    }
    // languages non-empty (already enforced by schema min(1))
    if (lane.languages.length === 0) {
      errors.push(`lane ${lane.id}: languages must not be empty`);
    }
  }

  if (errors.length) return { valid: false, errors };
  return { valid: true, settings };
}

/**
 * Preview the effective settings after applying a patch, without writing.
 * Returns a validated diff showing which lanes changed and their new values.
 * Never mutates the effective settings.
 * Patch merges lane-by-lane by ID; unspecified lanes are unchanged.
 */
export function previewSettings(
  effective: RuntimeSettings,
  patch: Partial<RuntimeSettings>
): { valid: true; diff: Array<{ laneId: string; field: string; from: unknown; to: unknown }>; preview: RuntimeSettings } | { valid: false; errors: string[] } {
  // Build the candidate merged settings: start with effective, apply patch lanes by ID
  const candidateLanes = [...effective.sourceLanes];
  if (patch.sourceLanes) {
    const patchById = new Map(patch.sourceLanes.map(l => [l.id, l]));
    for (let i = 0; i < candidateLanes.length; i++) {
      const patched = patchById.get(candidateLanes[i].id);
      if (patched) candidateLanes[i] = patched;
    }
    // Any patch lanes not in effective are additions
    for (const patched of patch.sourceLanes) {
      if (!effective.sourceLanes.some(l => l.id === patched.id)) {
        candidateLanes.push(patched);
      }
    }
  }
  const candidate: RuntimeSettings = {
    schemaVersion: patch.schemaVersion ?? effective.schemaVersion,
    sourceLanes: candidateLanes,
  };

  const validation = validateRuntimeSettings(candidate);
  if (!validation.valid) return validation;

  // Compute diff against effective
  const diff: Array<{ laneId: string; field: string; from: unknown; to: unknown }> = [];
  const effectiveById = new Map(effective.sourceLanes.map(l => [l.id, l]));
  const candidateById = new Map(candidate.sourceLanes.map(l => [l.id, l]));

  // Lanes in candidate
  for (const [id, lane] of candidateById) {
    const old = effectiveById.get(id);
    if (!old) {
      diff.push({ laneId: id, field: 'lane', from: null, to: lane });
      continue;
    }
    // Compare each field
    (['enabled', 'paused', 'cadenceMinutes', 'graceMinutes'] as const).forEach(field => {
      if (lane[field] !== old[field]) {
        diff.push({ laneId: id, field, from: old[field], to: lane[field] });
      }
    });
    // Compare languages array
    const oldLangs = old.languages.join(',');
    const newLangs = lane.languages.join(',');
    if (oldLangs !== newLangs) {
      diff.push({ laneId: id, field: 'languages', from: old.languages, to: lane.languages });
    }
  }
  // Lanes removed
  for (const [id] of effectiveById) {
    if (!candidateById.has(id)) {
      diff.push({ laneId: id, field: 'lane', from: effectiveById.get(id), to: null });
    }
  }

  return { valid: true, diff, preview: validation.settings };
}

/**
 * Secret-key guard: throws if a value looks like a secret key name.
 * Never serializes secret-like values; used as a defense-in-depth check
 * before any settings value is written to storage or audit.
 * Matches names containing secret|token|key|credential (case-insensitive).
 */
export function maskSecrets(_value: unknown, keyPath: string): void {
  if (/secret|token|key|credential/i.test(keyPath)) {
    throw new Error(`settings key path "${keyPath}" resembles a secret name; secret values must never be stored in settings`);
  }
}

/**
 * Read helper for consumers (M01/M06/M11, M16/M18) to get source lane settings
 * from the effective RuntimeSettings. Returns undefined if lane not found.
 */
export function readSourceLaneSettings(
  effective: RuntimeSettings,
  laneId: string
): SourceLane | undefined {
  return effective.sourceLanes.find(l => l.id === laneId);
}

/**
 * Compute freshness thresholds for a lane from its cadence and grace.
 * - verifiedCutoffMs: expectedAt + graceMinutes
 * - lateThresholdMs: expectedAt + cadenceMinutes + graceMinutes (one missed window)
 * - gapThresholdMs: expectedAt + 2 * cadenceMinutes + graceMinutes (two missed windows)
 * These are used by monitoring-health.ts classification logic.
 */
export function computeFreshnessThresholds(lane: SourceLane): {
  verifiedCutoffMs: number;
  lateThresholdMs: number;
  gapThresholdMs: number;
} {
  const cadenceMs = lane.cadenceMinutes * 60_000;
  const graceMs = lane.graceMinutes * 60_000;
  return {
    verifiedCutoffMs: graceMs,
    lateThresholdMs: cadenceMs + graceMs,
    gapThresholdMs: 2 * cadenceMs + graceMs,
  };
}
