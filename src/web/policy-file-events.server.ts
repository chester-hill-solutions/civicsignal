import { allowedPolicyFileMember } from './policy-files.server';

/**
 * Private per-file revision history in Home auth D1.
 *
 * Source-lane checkpoints and observations are deliberately separate from
 * event identity and personal read receipts. This module stores coverage
 * evidence; it does not calculate freshness or qualify a source lane.
 */

export type PolicyFileEventLanguage = 'en' | 'fr' | 'unknown';
export type PolicyFileEventKind = 'added' | 'corrected' | 'removed' | 'published' | 'changed' | 'withdrawn' | 'translated' | 'status-change';
export type PolicyFileEventDatePrecision = 'instant' | 'day' | 'month' | 'year';

export type PolicyFileEventJson = null | boolean | number | string | PolicyFileEventJson[] | { [key: string]: PolicyFileEventJson };

export type PolicyFileEventDate = {
  value: string;
  precision: PolicyFileEventDatePrecision;
  timezone: string | null;
} | null;

export type PolicyFileEventInput = {
  source: string;
  nativeId: string;
  language: PolicyFileEventLanguage;
  revisionFingerprint: string;
  eventKind: PolicyFileEventKind;
  jurisdiction?: string | null;
  session?: string | null;
  sourceUrl?: string | null;
  published?: PolicyFileEventDate;
  effective?: PolicyFileEventDate;
  event?: PolicyFileEventDate;
  firstObservedAt: string;
  predecessorFingerprint?: string | null;
  /**
   * `payload`, `before`, and `after` are rights-filtered data only. For
   * metadata-only/cite-only lanes they contain permitted metadata only, never
   * raw source content; omit comparison values when rights do not permit them.
   */
  payload: PolicyFileEventJson;
  before?: PolicyFileEventJson | null;
  after?: PolicyFileEventJson | null;
  provenance: PolicyFileEventJson;
};

export type PolicyFileEventMatchReasonCode = 'watch-term-before' | 'watch-term-after';
export type PolicyFileEventMatchOrigin = 'live' | 'backfill';

/**
 * A positive rule match is stored separately from event identity and payload.
 * The workspace/file and source identity fields must identify an event in the
 * same committed page; reason codes describe the matched side, not its text.
 */
export type PolicyFileEventMatchInput = {
  workspaceId: string;
  fileId: string;
  source: string;
  nativeId: string;
  language: PolicyFileEventLanguage;
  revisionFingerprint: string;
  eventKind: PolicyFileEventKind;
  ruleRevisionId: string;
  reasonCodes: PolicyFileEventMatchReasonCode[];
  origin?: PolicyFileEventMatchOrigin;
};

export type PolicyFileSourceLaneState = {
  cursor: string | null;
  laneVersion: number;
  ruleVersion: number;
};

export type PolicyFileEventGap = {
  kind: 'malformed-item' | 'omitted-item' | 'cursor-gap' | 'fetch-failure' | 'other';
  detail: string;
  nativeId?: string | null;
};

export type PolicyFileSourceOutcome = 'success' | 'partial' | 'failed';

export type PolicyFileSourcePageObservation = {
  runId: string;
  pageId: string;
  cursorStart: string | null;
  cursorEnd: string | null;
  startedAt: string;
  endedAt: string;
  outcome: PolicyFileSourceOutcome;
  coverageThrough: string | null;
  knownGaps: PolicyFileEventGap[];
  /** Source-provided head evidence only; null means unknown, not complete. */
  officialHeadEvidence: PolicyFileEventJson | null;
  /** Means this acquisition run reached its stated end, not that it is verified. */
  runComplete: boolean;
};

export type PolicyFileSourceLane = {
  workspaceId: string;
  fileId: string;
  source: string;
  language: PolicyFileEventLanguage;
  partition: string;
};

export type PolicyFileSourcePageLease = PolicyFileSourceLane & {
  token: string;
  expectedCursor: string | null;
  expectedLaneVersion: number;
  ruleVersion: number;
  expiresAt: number;
  /** Present for user-driven acquisition; absent only for trusted system writers. */
  authorizedUserId?: string;
};

export type ReservePolicyFileSourcePageInput = PolicyFileSourceLane & {
  expectedCursor: string | null;
  expectedLaneVersion: number;
  ruleVersion: number;
  /** Pass the authenticated actor to re-check workspace.policy.write at reserve and commit. */
  authorizedUserId?: string;
  now?: number;
  leaseMilliseconds?: number;
};

export type CommitPolicyFileSourcePageInput = {
  lease: PolicyFileSourcePageLease;
  nextCursor: string | null;
  events: PolicyFileEventInput[];
  matches?: PolicyFileEventMatchInput[];
  observation: PolicyFileSourcePageObservation;
  now?: number;
};

export type PolicyFileEventFilters = {
  source?: string;
  language?: PolicyFileEventLanguage;
  eventKind?: PolicyFileEventKind;
};

export type PolicyFileEventSnapshot = {
  workspaceId: string;
  fileId: string;
  highWater: number;
  /** Match-log high-water, captured independently from the event position. */
  matchHighWater: number;
  filters: PolicyFileEventFilters;
  filterKey: string;
};

export type PolicyFileEventPageCursor = PolicyFileEventSnapshot & {
  afterPosition: number;
};

export type PolicyFileEvent = PolicyFileEventInput & {
  eventId: string;
  workspaceId: string;
  fileId: string;
  position: number;
  /** Read time for this event by the requesting member, or null if unread. */
  readAt: string | null;
};

/**
 * One separately stored event/rule association. For response bounds, pages
 * expose the newest observation per rule revision and at most 20 revisions
 * per event; `matchObservationsTruncatedPositions` identifies capped events.
 */
export type PolicyFileEventMatchObservation = {
  matchPosition: number;
  eventPosition: number;
  observationId: string;
  ruleRevisionId: string;
  reasonCodes: PolicyFileEventMatchReasonCode[];
  /** Source-local observation end time is preserved verbatim. */
  observationEndedAt: string;
};

export type ListPolicyFileEventsInput = {
  workspaceId: string;
  fileId: string;
  userId: string;
  filters?: PolicyFileEventFilters;
  limit?: number;
  cursor?: PolicyFileEventPageCursor;
};

export type PolicyFileEventPage = {
  snapshot: PolicyFileEventSnapshot;
  events: PolicyFileEvent[];
  /** Separate from event identity and payload; all rows are bounded by matchHighWater. */
  matchObservations: PolicyFileEventMatchObservation[];
  matchObservationsTruncatedPositions: number[];
  nextCursor: PolicyFileEventPageCursor | null;
};

export type MarkPolicyFileEventsReadInput = {
  userId: string;
  snapshot: PolicyFileEventSnapshot;
  positions: number[];
  readAt?: string;
};

export type MarkPolicyFileEventsReadResult = {
  positions: number[];
  insertedCount: number;
};

export class PolicyFileEventsError extends Error {
  constructor(readonly status: 400 | 404 | 409, message: string) {
    super(message);
    this.name = 'PolicyFileEventsError';
  }
}

export class StalePolicyFileSourcePageError extends PolicyFileEventsError {
  constructor() {
    super(409, 'Source page lease, cursor, or rule version is stale.');
    this.name = 'StalePolicyFileSourcePageError';
  }
}

export class ConflictingPolicyFileSourcePageError extends PolicyFileEventsError {
  constructor() {
    super(409, 'This source page identity was already committed with different content.');
    this.name = 'ConflictingPolicyFileSourcePageError';
  }
}

export type CommitPolicyFileSourcePageResult = {
  replayed: boolean;
  laneVersion: number;
  cursor: string | null;
  positions: Array<{ source: string; nativeId: string; language: PolicyFileEventLanguage;
    revisionFingerprint: string; eventKind: PolicyFileEventKind; position: number }>;
};

export type PolicyFileEventStore = {
  /** System-level checkpoint read; routes must authorize the actor before exposing it. */
  readSourceLane(input: PolicyFileSourceLane): Promise<PolicyFileSourceLaneState | null>;
  /** Omitting authorizedUserId is reserved for trusted internal/system page writers. */
  reserveSourcePage(input: ReservePolicyFileSourcePageInput): Promise<PolicyFileSourcePageLease | null>;
  /** Re-checks an actor carried by the lease inside the guarded checkpoint CAS. */
  commitSourcePage(input: CommitPolicyFileSourcePageInput): Promise<CommitPolicyFileSourcePageResult>;
  listPage(input: ListPolicyFileEventsInput): Promise<PolicyFileEventPage>;
  markRead(input: MarkPolicyFileEventsReadInput): Promise<MarkPolicyFileEventsReadResult>;
};

const MAX_PAGE_EVENTS = 100;
const MAX_PAGE_MATCHES = 100;
const MAX_PAGE_SIZE = 100;
const MAX_MATCH_OBSERVATIONS_PER_EVENT = 20;
const MAX_GAPS = 200;
const MAX_LEASE_MS = 30 * 60 * 1000;

type EventIdentity = Pick<PolicyFileEventInput, 'source' | 'nativeId' | 'language' | 'revisionFingerprint' | 'eventKind'>;

function badRequest(message: string): never {
  throw new PolicyFileEventsError(400, message);
}

function nonEmpty(value: string, label: string, max = 500): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > max) badRequest(`Invalid ${label}.`);
  return value;
}

function integer(value: number, label: string, minimum = 0): number {
  if (!Number.isSafeInteger(value) || value < minimum) badRequest(`Invalid ${label}.`);
  return value;
}

function timestamp(value: string, label: string): string {
  nonEmpty(value, label, 80);
  if (!/(?:Z|[+-]\d{2}:\d{2})$/u.test(value) || !Number.isFinite(Date.parse(value))) badRequest(`Invalid ${label}.`);
  return value;
}

function validateLanguage(value: string): asserts value is PolicyFileEventLanguage {
  if (value !== 'en' && value !== 'fr' && value !== 'unknown') badRequest('Invalid source language.');
}

function canonicalJson(value: PolicyFileEventJson): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) badRequest('Event JSON contains a non-finite number.');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item)).join(',')}]`;
  if (typeof value === 'object') {
    const record = value as Record<string, PolicyFileEventJson>;
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(record[key]!)}`).join(',')}}`;
  }
  return badRequest('Event payload must be JSON serializable.');
}

async function sha256(value: PolicyFileEventJson): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJson(value)));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function validateDate(value: PolicyFileEventDate | undefined, label: string): PolicyFileEventDate {
  if (value == null) return null;
  nonEmpty(value.value, `${label} value`, 100);
  if (!['instant', 'day', 'month', 'year'].includes(value.precision)) badRequest(`Invalid ${label} precision.`);
  if (value.timezone != null) nonEmpty(value.timezone, `${label} timezone`, 100);
  if (value.precision === 'instant' && !value.timezone) badRequest(`${label} instant requires its source timezone.`);
  return value;
}

function validateLane(input: PolicyFileSourceLane): void {
  nonEmpty(input.workspaceId, 'workspace id');
  nonEmpty(input.fileId, 'file id');
  nonEmpty(input.source, 'source');
  validateLanguage(input.language);
  nonEmpty(input.partition, 'source partition');
}

async function requireFileMember(db: D1Database, workspaceId: string, fileId: string, userId: string): Promise<void> {
  nonEmpty(userId, 'user id');
  const member = await db.prepare(`SELECT file.id FROM policy_file AS file
    WHERE file.workspace_id=?1 AND file.id=?3 AND ${allowedPolicyFileMember('workspace.read')}`)
    .bind(workspaceId, userId, fileId).first<{ id: string }>();
  if (!member) throw new PolicyFileEventsError(404, 'Workspace member or file was not found.');
}

function identityKey(event: EventIdentity): string {
  return [event.source, event.nativeId, event.language, event.revisionFingerprint, event.eventKind]
    .map(value => `${value.length}:${value}`).join('|');
}

function normalizedEvent(event: PolicyFileEventInput, lane: PolicyFileSourceLane): PolicyFileEventInput {
  nonEmpty(event.source, 'event source');
  nonEmpty(event.nativeId, 'native event id');
  validateLanguage(event.language);
  nonEmpty(event.revisionFingerprint, 'revision fingerprint');
  if (!['added', 'corrected', 'removed', 'published', 'changed', 'withdrawn', 'translated', 'status-change'].includes(event.eventKind)) {
    badRequest('Invalid event kind.');
  }
  if (event.source !== lane.source || event.language !== lane.language) badRequest('Every event must match its source lane.');
  if (event.jurisdiction != null) nonEmpty(event.jurisdiction, 'jurisdiction');
  if (event.session != null) nonEmpty(event.session, 'session');
  if (event.sourceUrl != null) nonEmpty(event.sourceUrl, 'source URL', 4000);
  timestamp(event.firstObservedAt, 'first-observed time');
  if (event.predecessorFingerprint != null) nonEmpty(event.predecessorFingerprint, 'predecessor fingerprint');
  if (event.payload === undefined || event.provenance === undefined) badRequest('Payload and provenance are required.');
  canonicalJson(event.payload);
  canonicalJson(event.provenance);
  if (event.before !== undefined && event.before !== null) canonicalJson(event.before);
  if (event.after !== undefined && event.after !== null) canonicalJson(event.after);
  return {
    ...event,
    jurisdiction: event.jurisdiction ?? null,
    session: event.session ?? null,
    sourceUrl: event.sourceUrl ?? null,
    published: validateDate(event.published, 'published date'),
    effective: validateDate(event.effective, 'effective date'),
    event: validateDate(event.event, 'event date'),
    predecessorFingerprint: event.predecessorFingerprint ?? null,
    before: event.before ?? null,
    after: event.after ?? null,
  };
}

function normalizeEvents(events: PolicyFileEventInput[], lane: PolicyFileSourceLane): PolicyFileEventInput[] {
  if (!Array.isArray(events) || events.length > MAX_PAGE_EVENTS) badRequest(`A source page may contain at most ${MAX_PAGE_EVENTS} events.`);
  const byIdentity = new Map<string, PolicyFileEventInput>();
  for (const raw of events) {
    const event = normalizedEvent(raw, lane);
    const key = identityKey(event);
    const previous = byIdentity.get(key);
    if (previous && canonicalJson(previous as PolicyFileEventJson) !== canonicalJson(event as PolicyFileEventJson)) {
      badRequest('A source page contains conflicting copies of one logical event.');
    }
    byIdentity.set(key, event);
  }
  return [...byIdentity.values()].sort((left, right) => identityKey(left).localeCompare(identityKey(right)));
}

function normalizedMatchIdentity(match: PolicyFileEventMatchInput): EventIdentity {
  return { source: match.source, nativeId: match.nativeId, language: match.language,
    revisionFingerprint: match.revisionFingerprint, eventKind: match.eventKind };
}

function normalizeMatches(
  matches: PolicyFileEventMatchInput[] | undefined,
  events: PolicyFileEventInput[],
  lane: PolicyFileSourceLane,
): PolicyFileEventMatchInput[] {
  if (matches === undefined) return [];
  if (!Array.isArray(matches) || matches.length > MAX_PAGE_MATCHES) {
    badRequest(`A source page may contain at most ${MAX_PAGE_MATCHES} rule matches.`);
  }
  const eventIdentities = new Set(events.map(identityKey));
  const byAssociation = new Map<string, PolicyFileEventMatchInput>();
  for (const raw of matches) {
    if (raw.workspaceId !== lane.workspaceId || raw.fileId !== lane.fileId) {
      badRequest('Every rule match must belong to this source page workspace and file.');
    }
    nonEmpty(raw.source, 'matched event source');
    nonEmpty(raw.nativeId, 'matched event native id');
    validateLanguage(raw.language);
    nonEmpty(raw.revisionFingerprint, 'matched event revision fingerprint');
    if (!['added', 'corrected', 'removed', 'published', 'changed', 'withdrawn', 'translated', 'status-change'].includes(raw.eventKind)) {
      badRequest('Invalid matched event kind.');
    }
    const identity = normalizedMatchIdentity(raw);
    const eventKey = identityKey(identity);
    if (!eventIdentities.has(eventKey)) badRequest('Every rule match must reference an event in this source page.');

    const ruleRevisionId = nonEmpty(raw.ruleRevisionId, 'rule revision id', 200);
    const origin = raw.origin ?? 'live';
    if (origin !== 'live' && origin !== 'backfill') badRequest('Invalid rule-match origin.');
    if (!Array.isArray(raw.reasonCodes) || raw.reasonCodes.length === 0 || raw.reasonCodes.length > 2) {
      badRequest('A rule match must contain one or more allowlisted reason codes.');
    }
    const reasons = new Set<PolicyFileEventMatchReasonCode>();
    for (const reason of raw.reasonCodes) {
      if (reason !== 'watch-term-before' && reason !== 'watch-term-after') {
        badRequest('Invalid rule-match reason code.');
      }
      if (reasons.has(reason)) badRequest('A rule match cannot repeat a reason code.');
      reasons.add(reason);
    }
    const reasonCodes: PolicyFileEventMatchReasonCode[] = [
      ...(reasons.has('watch-term-before') ? ['watch-term-before' as const] : []),
      ...(reasons.has('watch-term-after') ? ['watch-term-after' as const] : []),
    ];
    const associationKey = `${eventKey}|${ruleRevisionId.length}:${ruleRevisionId}`;
    if (byAssociation.has(associationKey)) badRequest('A source page cannot repeat an event and rule revision match.');
    byAssociation.set(associationKey, { workspaceId: lane.workspaceId, fileId: lane.fileId,
      ...identity, ruleRevisionId, reasonCodes, origin });
  }
  return [...byAssociation.values()].sort((left, right) => {
    const identityOrder = identityKey(left).localeCompare(identityKey(right));
    return identityOrder || left.ruleRevisionId.localeCompare(right.ruleRevisionId);
  });
}

function normalizeFilters(filters: PolicyFileEventFilters = {}): PolicyFileEventFilters {
  if (filters.source != null) nonEmpty(filters.source, 'source filter');
  if (filters.language != null) validateLanguage(filters.language);
  if (filters.eventKind != null && !['added', 'corrected', 'removed', 'published', 'changed', 'withdrawn', 'translated', 'status-change'].includes(filters.eventKind)) {
    badRequest('Invalid event-kind filter.');
  }
  return {
    ...(filters.source == null ? {} : { source: filters.source }),
    ...(filters.language == null ? {} : { language: filters.language }),
    ...(filters.eventKind == null ? {} : { eventKind: filters.eventKind }),
  };
}

function filterKey(filters: PolicyFileEventFilters): string {
  return canonicalJson({ source: filters.source ?? null, language: filters.language ?? null,
    eventKind: filters.eventKind ?? null });
}

/** Resume unfiltered history with the exact event at the head of the page. */
export function policyFileEventHistoryCursor(
  workspaceId: string, fileId: string, position: number, matchHighWater: number,
): PolicyFileEventPageCursor {
  const filters = normalizeFilters();
  return {
    workspaceId, fileId, highWater: position, matchHighWater,
    filters, filterKey: filterKey(filters), afterPosition: position + 1,
  };
}

function validateObservation(
  observation: PolicyFileSourcePageObservation,
  lease: PolicyFileSourcePageLease,
  nextCursor: string | null,
  events: PolicyFileEventInput[],
): void {
  nonEmpty(observation.runId, 'source run id');
  nonEmpty(observation.pageId, 'source page id');
  if (observation.cursorStart !== lease.expectedCursor || observation.cursorEnd !== nextCursor) {
    badRequest('Observation cursor range must match the guarded page cursor range.');
  }
  timestamp(observation.startedAt, 'source run start');
  timestamp(observation.endedAt, 'source run end');
  if (Date.parse(observation.endedAt) < Date.parse(observation.startedAt)) badRequest('Source run end precedes its start.');
  if (!['success', 'partial', 'failed'].includes(observation.outcome)) badRequest('Invalid source outcome.');
  if (!Array.isArray(observation.knownGaps) || observation.knownGaps.length > MAX_GAPS) badRequest('Invalid known-gap list.');
  for (const gap of observation.knownGaps) {
    if (!['malformed-item', 'omitted-item', 'cursor-gap', 'fetch-failure', 'other'].includes(gap.kind)) badRequest('Invalid source gap kind.');
    nonEmpty(gap.detail, 'source gap detail', 2000);
    if (gap.nativeId != null) nonEmpty(gap.nativeId, 'gap native id');
  }
  if (observation.coverageThrough != null) nonEmpty(observation.coverageThrough, 'coverage-through evidence', 500);
  if (observation.officialHeadEvidence != null) canonicalJson(observation.officialHeadEvidence);
  if (observation.outcome === 'success' && observation.knownGaps.length > 0) badRequest('A successful page cannot contain known gaps.');
  if (observation.outcome === 'partial' && observation.knownGaps.length === 0) badRequest('A partial page must record its known gaps.');
  if (observation.outcome === 'failed' && (events.length > 0 || nextCursor !== lease.expectedCursor || observation.knownGaps.length === 0)) {
    badRequest('A failed fetch must record a gap, accept no events, and keep the cursor unchanged.');
  }
  if (observation.runComplete && (observation.outcome !== 'success' || observation.knownGaps.length > 0
    || observation.coverageThrough == null || observation.officialHeadEvidence == null)) {
    badRequest('A run is complete only with explicit successful coverage-through and official-head evidence.');
  }
}

function pageFingerprintValue(input: CommitPolicyFileSourcePageInput, events: PolicyFileEventInput[],
  matches: PolicyFileEventMatchInput[]): PolicyFileEventJson {
  return {
    lane: { workspaceId: input.lease.workspaceId, fileId: input.lease.fileId, source: input.lease.source,
      language: input.lease.language, partition: input.lease.partition },
    nextCursor: input.nextCursor,
    events: events as unknown as PolicyFileEventJson,
    matches: matches as unknown as PolicyFileEventJson,
    observation: input.observation as unknown as PolicyFileEventJson,
  };
}

function dateColumns(value: PolicyFileEventDate | undefined): [string | null, string | null, string | null] {
  return value == null ? [null, null, null] : [value.value, value.precision, value.timezone];
}

function eventValues(event: PolicyFileEventInput) {
  const [publishedAt, publishedPrecision, publishedTimezone] = dateColumns(event.published);
  const [effectiveAt, effectivePrecision, effectiveTimezone] = dateColumns(event.effective);
  const [eventAt, eventPrecision, eventTimezone] = dateColumns(event.event);
  return {
    eventId: crypto.randomUUID(),
    source: event.source,
    nativeId: event.nativeId,
    language: event.language,
    revisionFingerprint: event.revisionFingerprint,
    eventKind: event.eventKind,
    jurisdiction: event.jurisdiction ?? null,
    session: event.session ?? null,
    sourceUrl: event.sourceUrl ?? null,
    publishedAt,
    publishedPrecision,
    publishedTimezone,
    effectiveAt,
    effectivePrecision,
    effectiveTimezone,
    eventAt,
    eventPrecision,
    eventTimezone,
    firstObservedAt: event.firstObservedAt,
    predecessorFingerprint: event.predecessorFingerprint ?? null,
    payloadJson: canonicalJson(event.payload),
    beforeJson: event.before == null ? null : canonicalJson(event.before),
    afterJson: event.after == null ? null : canonicalJson(event.after),
    provenanceJson: canonicalJson(event.provenance),
  };
}

function eventInsert(db: D1Database, lane: PolicyFileSourceLane, lease: PolicyFileSourcePageLease,
  observation: PolicyFileSourcePageObservation, nextCursor: string | null, event: PolicyFileEventInput) {
  // Each INSERT runs in the same D1 batch as the guarded checkpoint update.
  // D1 serializes the batch transaction; MAX(position)+1 therefore assigns a
  // unique next file position while identity conflicts consume no position.
  const value = eventValues(event);
  return db.prepare(`INSERT INTO policy_file_event (
    event_id,workspace_id,file_id,position,source,native_id,language,revision_fingerprint,event_kind,
    jurisdiction,session,source_url,published_at,published_precision,published_timezone,
    effective_at,effective_precision,effective_timezone,event_at,event_precision,event_timezone,
    first_observed_at,predecessor_fingerprint,payload_json,before_json,after_json,provenance_json
  ) SELECT ?1,?2,?3,
    COALESCE((SELECT MAX(position) + 1 FROM policy_file_event WHERE workspace_id=?2 AND file_id=?3),1),
    ?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,?26
    WHERE EXISTS (
      SELECT 1 FROM policy_file_event_lane
      WHERE workspace_id=?2 AND file_id=?3 AND source=?4 AND language=?6 AND partition_key=?27
        AND last_commit_token=?28 AND cursor IS ?29 AND lane_version=?30
    )
      AND NOT EXISTS (
        SELECT 1 FROM policy_file_event WHERE workspace_id=?2 AND file_id=?3 AND source=?4 AND native_id=?5
          AND language=?6 AND revision_fingerprint=?7 AND event_kind=?8
      )
    ON CONFLICT(workspace_id,file_id,source,native_id,language,revision_fingerprint,event_kind) DO NOTHING`)
    .bind(value.eventId, lane.workspaceId, lane.fileId, event.source, event.nativeId, event.language,
      event.revisionFingerprint, event.eventKind, value.jurisdiction, value.session, value.sourceUrl,
      value.publishedAt, value.publishedPrecision, value.publishedTimezone,
      value.effectiveAt, value.effectivePrecision, value.effectiveTimezone,
      value.eventAt, value.eventPrecision, value.eventTimezone, value.firstObservedAt,
      value.predecessorFingerprint, value.payloadJson, value.beforeJson, value.afterJson, value.provenanceJson,
      lane.partition, lease.token, nextCursor, lease.expectedLaneVersion + 1);
}

type SourcePageMatchContext = {
  lane: PolicyFileSourceLane;
  lease: PolicyFileSourcePageLease;
  observation: PolicyFileSourcePageObservation;
  observationId: string;
  pageFingerprint: string;
  nextCursor: string | null;
};

function matchInsert(db: D1Database, context: SourcePageMatchContext, match: PolicyFileEventMatchInput) {
  const { lane, lease, observation, observationId, pageFingerprint, nextCursor } = context;
  return db.prepare(`INSERT INTO policy_file_event_match (
      workspace_id,file_id,event_position,observation_id,rule_revision_id,reason_codes_json,origin
    ) SELECT ?1,?2,event.position,?8,?9,?10,?11
    FROM policy_file_event AS event
    WHERE event.workspace_id=?1 AND event.file_id=?2 AND event.source=?3 AND event.native_id=?4
      AND event.language=?5 AND event.revision_fingerprint=?6 AND event.event_kind=?7
      AND EXISTS (
        SELECT 1 FROM policy_file_event_lane
        WHERE workspace_id=?1 AND file_id=?2 AND source=?3 AND language=?5 AND partition_key=?12
          AND last_commit_token=?13 AND cursor IS ?14 AND lane_version=?15
      )
      AND EXISTS (
        SELECT 1 FROM policy_file_event_source_observation
        WHERE observation_id=?8 AND workspace_id=?1 AND file_id=?2 AND run_id=?16 AND page_id=?17
          AND page_fingerprint=?18
      )
    ON CONFLICT(workspace_id,file_id,event_position,observation_id,rule_revision_id) DO NOTHING`)
    .bind(lane.workspaceId, lane.fileId, match.source, match.nativeId, match.language,
      match.revisionFingerprint, match.eventKind, observationId, match.ruleRevisionId,
      canonicalJson(match.reasonCodes as unknown as PolicyFileEventJson), match.origin ?? 'live', lane.partition, lease.token,
      nextCursor, lease.expectedLaneVersion + 1, observation.runId, observation.pageId, pageFingerprint);
}

function reviewErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    const cause = error.cause instanceof Error ? error.cause.message : '';
    return `${error.message} ${cause}`;
  }
  return String(error);
}

function isMissingReviewTable(error: unknown): boolean {
  const message = reviewErrorMessage(error);
  return /no such table/iu.test(message) && message.includes('policy_file_event_read_review');
}

/**
 * True only when all three additive migration 0030 review tables exist and
 * are readable. Callers keep legacy receipt behavior when false.
 */
export async function policyFileEventReviewTablesAvailable(database: D1Database): Promise<boolean> {
  try {
    await database.prepare(`SELECT
      (SELECT 1 FROM policy_file_event_read_review LIMIT 1) AS review,
      (SELECT 1 FROM policy_file_event_read_review_event LIMIT 1) AS review_event,
      (SELECT 1 FROM policy_file_event_read_review_undo LIMIT 1) AS review_undo`).first();
    return true;
  } catch (error) {
    if (isMissingReviewTable(error)) return false;
    throw error;
  }
}

/** Active (not undone) exact shown-set review coverage for one event alias. */
export function activeReviewEventSql(eventAlias: string, workspaceParam: string, userParam: string): string {
  return `EXISTS (
    SELECT 1 FROM policy_file_event_read_review_event AS review_event
    JOIN policy_file_event_read_review AS review
      ON review.review_id = review_event.review_id
      AND review.workspace_id = review_event.workspace_id
      AND review.user_id = review_event.user_id
    WHERE review_event.workspace_id = ${workspaceParam}
      AND review_event.user_id = ${userParam}
      AND review_event.file_id = ${eventAlias}.file_id
      AND review_event.position = ${eventAlias}.position
      AND review_event.event_id = ${eventAlias}.event_id
      AND NOT EXISTS (
        SELECT 1 FROM policy_file_event_read_review_undo AS review_undo
        WHERE review_undo.review_id = review.review_id
          AND review_undo.workspace_id = review.workspace_id
          AND review_undo.user_id = review.user_id
      )
  )`;
}

/** Latest active shown-set review capture time for one event alias, or null. */
export function activeReviewReadTimestampSql(eventAlias: string, workspaceParam: string, userParam: string): string {
  return `(SELECT review.captured_at
    FROM policy_file_event_read_review_event AS review_event
    JOIN policy_file_event_read_review AS review
      ON review.review_id = review_event.review_id
      AND review.workspace_id = review_event.workspace_id
      AND review.user_id = review_event.user_id
    WHERE review_event.workspace_id = ${workspaceParam}
      AND review_event.user_id = ${userParam}
      AND review_event.file_id = ${eventAlias}.file_id
      AND review_event.position = ${eventAlias}.position
      AND review_event.event_id = ${eventAlias}.event_id
      AND NOT EXISTS (
        SELECT 1 FROM policy_file_event_read_review_undo AS review_undo
        WHERE review_undo.review_id = review.review_id
          AND review_undo.workspace_id = review.workspace_id
          AND review_undo.user_id = review.user_id
      )
    ORDER BY julianday(review.captured_at) DESC, review.captured_at DESC, review.review_id DESC
    LIMIT 1)`;
}

function latestEventReadAt(legacy: unknown, review: unknown): string | null {
  const values = [legacy, review].filter((value): value is string => typeof value === 'string');
  if (values.length === 0) return null;
  return values.reduce((latest, candidate) => {
    const latestMs = Date.parse(latest);
    const candidateMs = Date.parse(candidate);
    if (Number.isFinite(latestMs) && Number.isFinite(candidateMs) && candidateMs !== latestMs) {
      return candidateMs > latestMs ? candidate : latest;
    }
    return candidate > latest ? candidate : latest;
  });
}

function rowToEvent(row: Record<string, unknown>): PolicyFileEvent {
  const date = (prefix: string): PolicyFileEventDate => {
    const value = row[`${prefix}_at`];
    const precision = row[`${prefix}_precision`];
    if (typeof value !== 'string' || typeof precision !== 'string') return null;
    return { value, precision: precision as PolicyFileEventDatePrecision,
      timezone: typeof row[`${prefix}_timezone`] === 'string' ? row[`${prefix}_timezone`] as string : null };
  };
  return {
    eventId: String(row.event_id), workspaceId: String(row.workspace_id), fileId: String(row.file_id),
    position: Number(row.position), source: String(row.source), nativeId: String(row.native_id),
    language: row.language as PolicyFileEventLanguage, revisionFingerprint: String(row.revision_fingerprint),
    eventKind: row.event_kind as PolicyFileEventKind,
    jurisdiction: typeof row.jurisdiction === 'string' ? row.jurisdiction : null,
    session: typeof row.session === 'string' ? row.session : null,
    sourceUrl: typeof row.source_url === 'string' ? row.source_url : null,
    published: date('published'), effective: date('effective'), event: date('event'),
    firstObservedAt: String(row.first_observed_at),
    predecessorFingerprint: typeof row.predecessor_fingerprint === 'string' ? row.predecessor_fingerprint : null,
    payload: JSON.parse(String(row.payload_json)) as PolicyFileEventJson,
    before: row.before_json == null ? null : JSON.parse(String(row.before_json)) as PolicyFileEventJson,
    after: row.after_json == null ? null : JSON.parse(String(row.after_json)) as PolicyFileEventJson,
    provenance: JSON.parse(String(row.provenance_json)) as PolicyFileEventJson,
    readAt: latestEventReadAt(row.read_at, row.review_read_at),
  };
}

function rowToMatchObservation(row: Record<string, unknown>): PolicyFileEventMatchObservation {
  const reasonCodes: unknown = JSON.parse(String(row.reason_codes_json));
  if (!Array.isArray(reasonCodes) || reasonCodes.length === 0 || reasonCodes.length > 2
    || reasonCodes.some(reason => reason !== 'watch-term-before' && reason !== 'watch-term-after')) {
    throw new Error('Stored event match contains an unsupported reason code.');
  }
  return {
    matchPosition: Number(row.match_position),
    eventPosition: Number(row.event_position),
    observationId: String(row.observation_id),
    ruleRevisionId: String(row.rule_revision_id),
    reasonCodes: reasonCodes as PolicyFileEventMatchReasonCode[],
    observationEndedAt: String(row.observation_ended_at),
  };
}

async function listMatchObservations(
  db: D1Database,
  input: Pick<ListPolicyFileEventsInput, 'workspaceId' | 'fileId' | 'userId'>,
  matchHighWater: number,
  events: PolicyFileEvent[],
) {
  if (events.length === 0 || matchHighWater === 0) {
    return { matchObservations: [] as PolicyFileEventMatchObservation[], matchObservationsTruncatedPositions: [] as number[] };
  }

  const truncatedLimit = MAX_MATCH_OBSERVATIONS_PER_EVENT + 1;
  const bindings: unknown[] = [input.workspaceId, input.userId, input.fileId, matchHighWater,
    JSON.stringify(events.map(event => event.position)), truncatedLimit];
  const result = await db.prepare(`WITH rule_observations AS (
      SELECT association.match_position,association.event_position,association.observation_id,
        association.rule_revision_id,association.reason_codes_json,observation.ended_at AS observation_ended_at,
        ROW_NUMBER() OVER (PARTITION BY association.event_position,association.rule_revision_id
          ORDER BY association.match_position DESC) AS rule_observation_rank
      FROM policy_file_event_match AS association
      JOIN policy_file_event_source_observation AS observation
        ON observation.observation_id=association.observation_id
          AND observation.workspace_id=association.workspace_id AND observation.file_id=association.file_id
      WHERE association.workspace_id=?1 AND association.file_id=?3 AND association.match_position<=?4
        AND association.event_position IN (SELECT CAST(value AS INTEGER) FROM json_each(?5))
        AND ${allowedPolicyFileMember('workspace.read')}
    ), latest_per_rule AS (
      SELECT match_position,event_position,observation_id,rule_revision_id,reason_codes_json,observation_ended_at
      FROM rule_observations WHERE rule_observation_rank=1
    ), bounded AS (
      SELECT match_position,event_position,observation_id,rule_revision_id,reason_codes_json,observation_ended_at,
        ROW_NUMBER() OVER (PARTITION BY event_position ORDER BY match_position DESC,rule_revision_id ASC) AS event_match_rank
      FROM latest_per_rule
    )
    SELECT match_position,event_position,observation_id,rule_revision_id,reason_codes_json,observation_ended_at,event_match_rank
    FROM bounded WHERE event_match_rank<=?6
    ORDER BY event_position DESC,event_match_rank ASC`).bind(...bindings).all<Record<string, unknown>>();

  const matchObservations: PolicyFileEventMatchObservation[] = [];
  const truncatedPositions = new Set<number>();
  for (const row of result.results ?? []) {
    const eventPosition = Number(row.event_position);
    if (Number(row.event_match_rank) > MAX_MATCH_OBSERVATIONS_PER_EVENT) {
      truncatedPositions.add(eventPosition);
    } else {
      matchObservations.push(rowToMatchObservation(row));
    }
  }
  return { matchObservations, matchObservationsTruncatedPositions: [...truncatedPositions].sort((a, b) => b - a) };
}

function eventSelect(reviewAvailable: boolean): string {
  return `SELECT event.event_id,event.workspace_id,event.file_id,event.position,event.source,event.native_id,
  event.language,event.revision_fingerprint,event.event_kind,event.jurisdiction,event.session,event.source_url,
  event.published_at,event.published_precision,event.published_timezone,event.effective_at,event.effective_precision,
  event.effective_timezone,event.event_at,event.event_precision,event.event_timezone,event.first_observed_at,
  event.predecessor_fingerprint,event.payload_json,event.before_json,event.after_json,event.provenance_json,
  receipt.read_at AS read_at,
  ${reviewAvailable ? `${activeReviewReadTimestampSql('event', '?1', '?2')} AS review_read_at` : 'NULL AS review_read_at'}
  FROM policy_file_event AS event
  LEFT JOIN policy_file_event_read_receipt AS receipt
    ON receipt.workspace_id=event.workspace_id AND receipt.file_id=event.file_id
      AND receipt.position=event.position AND receipt.user_id=?2`;
}

async function lookupPositions(db: D1Database, lane: PolicyFileSourceLane, events: PolicyFileEventInput[]) {
  if (events.length === 0) return [];
  const results = await db.batch(events.map(event => db.prepare(`SELECT position FROM policy_file_event
    WHERE workspace_id=?1 AND file_id=?2 AND source=?3 AND native_id=?4 AND language=?5
      AND revision_fingerprint=?6 AND event_kind=?7`)
    .bind(lane.workspaceId, lane.fileId, event.source, event.nativeId, event.language,
      event.revisionFingerprint, event.eventKind)));
  return events.map((event, index) => {
    const result = results[index] as D1Result<{ position: number }> | undefined;
    const position = result?.results?.[0]?.position;
    if (typeof position !== 'number') throw new Error('Committed event identity has no file position.');
    return { source: event.source, nativeId: event.nativeId, language: event.language,
      revisionFingerprint: event.revisionFingerprint, eventKind: event.eventKind, position };
  });
}

async function findCommittedPage(db: D1Database, lane: PolicyFileSourceLane, observation: PolicyFileSourcePageObservation) {
  return db.prepare(`SELECT page_fingerprint,run_complete FROM policy_file_event_source_observation
    WHERE workspace_id=?1 AND file_id=?2 AND source=?3 AND language=?4 AND partition_key=?5 AND run_id=?6 AND page_id=?7`)
    .bind(lane.workspaceId, lane.fileId, lane.source, lane.language, lane.partition, observation.runId, observation.pageId)
    .first<{ page_fingerprint: string; lane_complete: number }>();
}

async function readPolicyFileSourceLane(db: D1Database, input: PolicyFileSourceLane): Promise<PolicyFileSourceLaneState | null> {
  validateLane(input);
  const lane = await db.prepare(`SELECT cursor,lane_version,rule_version FROM policy_file_event_lane
    WHERE workspace_id=?1 AND file_id=?2 AND source=?3 AND language=?4 AND partition_key=?5`)
    .bind(input.workspaceId, input.fileId, input.source, input.language, input.partition)
    .first<{ cursor: string | null; lane_version: number; rule_version: number }>();
  return lane ? { cursor: lane.cursor, laneVersion: Number(lane.lane_version),
    ruleVersion: Number(lane.rule_version) } : null;
}

export function createPolicyFileEventStore(db: D1Database): PolicyFileEventStore {
  return {
    readSourceLane: input => readPolicyFileSourceLane(db, input),

    async reserveSourcePage(input) {
      validateLane(input);
      integer(input.expectedLaneVersion, 'expected lane version');
      integer(input.ruleVersion, 'rule version', 1);
      if (input.authorizedUserId != null) nonEmpty(input.authorizedUserId, 'authorized user id');
      const now = integer(input.now ?? Date.now(), 'lease start time');
      const leaseMilliseconds = integer(input.leaseMilliseconds ?? 60_000, 'lease duration', 1);
      if (leaseMilliseconds > MAX_LEASE_MS) badRequest('Source page lease is too long.');
      const token = crypto.randomUUID();
      const expiresAt = now + leaseMilliseconds;
      const result = await db.prepare(`INSERT INTO policy_file_event_lane (
          workspace_id,file_id,source,language,partition_key,cursor,lane_version,rule_version,lease_token,lease_until_ms,last_commit_token
        ) SELECT ?1,?3,?4,?5,?6,NULL,0,?7,?8,?9,NULL
        WHERE ((?10 IS NULL AND ?11=0) OR EXISTS (
          SELECT 1 FROM policy_file_event_lane WHERE workspace_id=?1 AND file_id=?3 AND source=?4
            AND language=?5 AND partition_key=?6
        )) AND (?2 IS NULL OR ${allowedPolicyFileMember('workspace.policy.write')})
        ON CONFLICT(workspace_id,file_id,source,language,partition_key) DO UPDATE SET
          lease_token=excluded.lease_token, lease_until_ms=excluded.lease_until_ms
        WHERE policy_file_event_lane.cursor IS ?10
          AND policy_file_event_lane.lane_version=?11
          AND policy_file_event_lane.rule_version=?7
          AND (policy_file_event_lane.lease_token IS NULL OR policy_file_event_lane.lease_until_ms<=?12)
          AND (?2 IS NULL OR ${allowedPolicyFileMember('workspace.policy.write')})`)
        .bind(input.workspaceId, input.authorizedUserId ?? null, input.fileId, input.source, input.language,
          input.partition, input.ruleVersion, token, expiresAt, input.expectedCursor, input.expectedLaneVersion, now).run();
      if (result.meta.changes !== 1) return null;
      return { workspaceId: input.workspaceId, fileId: input.fileId, source: input.source,
        language: input.language, partition: input.partition, token, expectedCursor: input.expectedCursor,
        expectedLaneVersion: input.expectedLaneVersion, ruleVersion: input.ruleVersion, expiresAt,
        ...(input.authorizedUserId == null ? {} : { authorizedUserId: input.authorizedUserId }) };
    },

    async commitSourcePage(input) {
      const { lease } = input;
      validateLane(lease);
      nonEmpty(lease.token, 'source page lease token');
      if (lease.authorizedUserId != null) nonEmpty(lease.authorizedUserId, 'authorized user id');
      integer(lease.expectedLaneVersion, 'expected lane version');
      integer(lease.ruleVersion, 'rule version', 1);
      integer(lease.expiresAt, 'lease expiry');
      if (input.nextCursor != null) nonEmpty(input.nextCursor, 'next cursor', 4000);
      const now = integer(input.now ?? Date.now(), 'commit time');
      const events = normalizeEvents(input.events, lease);
      const matches = normalizeMatches(input.matches, events, lease);
      validateObservation(input.observation, lease, input.nextCursor, events);
      const fingerprint = await sha256(pageFingerprintValue(input, events, matches));
      const previous = await findCommittedPage(db, lease, input.observation);
      if (previous) {
        if (previous.page_fingerprint !== fingerprint) throw new ConflictingPolicyFileSourcePageError();
        const positions = await lookupPositions(db, lease, events);
        const lane = await db.prepare(`SELECT cursor,lane_version FROM policy_file_event_lane
          WHERE workspace_id=?1 AND file_id=?2 AND source=?3 AND language=?4 AND partition_key=?5`)
          .bind(lease.workspaceId, lease.fileId, lease.source, lease.language, lease.partition)
          .first<{ cursor: string | null; lane_version: number }>();
        return { replayed: true, laneVersion: lane?.lane_version ?? lease.expectedLaneVersion + 1,
          cursor: lane?.cursor ?? input.nextCursor, positions };
      }

      const observationId = crypto.randomUUID();
      const batch = [
        // User-driven leases re-check write capability at the CAS. Omitting
        // authorizedUserId is the explicit trusted internal/system path.
        db.prepare(`UPDATE policy_file_event_lane SET cursor=?7,lane_version=lane_version+1,
            lease_token=NULL,lease_until_ms=NULL,last_commit_token=?8
          WHERE workspace_id=?1 AND file_id=?3 AND source=?4 AND language=?5 AND partition_key=?6
            AND cursor IS ?9 AND lane_version=?10 AND rule_version=?11 AND lease_token=?8
            AND lease_until_ms>?12
            AND (?2 IS NULL OR ${allowedPolicyFileMember('workspace.policy.write')})`)
          .bind(lease.workspaceId, lease.authorizedUserId ?? null, lease.fileId, lease.source, lease.language,
            lease.partition, input.nextCursor, lease.token, lease.expectedCursor, lease.expectedLaneVersion,
            lease.ruleVersion, now),
        ...events.map(event => eventInsert(db, lease, lease, input.observation, input.nextCursor, event)),
        db.prepare(`INSERT INTO policy_file_event_source_observation (
            observation_id,workspace_id,file_id,source,language,partition_key,run_id,page_id,page_fingerprint,
            cursor_start,cursor_end,started_at,ended_at,outcome,coverage_through,known_gaps_json,
            official_head_evidence_json,run_complete
          ) SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18
          WHERE EXISTS (
            SELECT 1 FROM policy_file_event_lane WHERE workspace_id=?2 AND file_id=?3 AND source=?4
              AND language=?5 AND partition_key=?6 AND last_commit_token=?19
              AND cursor IS ?11 AND lane_version=?20
          )
          ON CONFLICT(workspace_id,file_id,source,language,partition_key,run_id,page_id) DO NOTHING`)
          .bind(observationId, lease.workspaceId, lease.fileId, lease.source, lease.language, lease.partition,
            input.observation.runId, input.observation.pageId, fingerprint, input.observation.cursorStart,
            input.observation.cursorEnd, input.observation.startedAt, input.observation.endedAt,
            input.observation.outcome, input.observation.coverageThrough, canonicalJson(input.observation.knownGaps as unknown as PolicyFileEventJson),
            input.observation.officialHeadEvidence == null ? null : canonicalJson(input.observation.officialHeadEvidence),
            Number(input.observation.runComplete), lease.token, lease.expectedLaneVersion + 1),
        ...matches.map(match => matchInsert(db, { lane: lease, lease, observation: input.observation,
          observationId, pageFingerprint: fingerprint, nextCursor: input.nextCursor }, match)),
        // Consume the transient guard token before the batch commits. Reusing
        // an old lease cannot authorize a different page after this point.
        db.prepare(`UPDATE policy_file_event_lane SET last_commit_token=NULL
          WHERE workspace_id=?1 AND file_id=?2 AND source=?3 AND language=?4 AND partition_key=?5
            AND last_commit_token=?6 AND cursor IS ?7 AND lane_version=?8`)
          .bind(lease.workspaceId, lease.fileId, lease.source, lease.language, lease.partition,
            lease.token, input.nextCursor, lease.expectedLaneVersion + 1),
      ];
      const results = await db.batch(batch);
      const committed = await findCommittedPage(db, lease, input.observation);
      if (!committed) throw new StalePolicyFileSourcePageError();
      if (committed.page_fingerprint !== fingerprint) throw new ConflictingPolicyFileSourcePageError();
      const positions = await lookupPositions(db, lease, events);
      const lane = await db.prepare(`SELECT cursor,lane_version FROM policy_file_event_lane
        WHERE workspace_id=?1 AND file_id=?2 AND source=?3 AND language=?4 AND partition_key=?5`)
        .bind(lease.workspaceId, lease.fileId, lease.source, lease.language, lease.partition)
        .first<{ cursor: string | null; lane_version: number }>();
      const guardedUpdate = results[0] as D1Result<unknown> | undefined;
      return { replayed: guardedUpdate?.meta.changes !== 1,
        laneVersion: lane?.lane_version ?? lease.expectedLaneVersion + 1,
        cursor: lane?.cursor ?? input.nextCursor, positions };
    },

    async listPage(input) {
      nonEmpty(input.workspaceId, 'workspace id');
      nonEmpty(input.fileId, 'file id');
      await requireFileMember(db, input.workspaceId, input.fileId, input.userId);
      const cursorFilters = input.cursor ? normalizeFilters(input.cursor.filters) : undefined;
      const filters = normalizeFilters(input.filters ?? cursorFilters ?? {});
      const expectedFilterKey = filterKey(filters);
      const limit = integer(input.limit ?? 50, 'page size', 1);
      if (limit > MAX_PAGE_SIZE) badRequest(`Event pages may contain at most ${MAX_PAGE_SIZE} rows.`);
      let highWater: number;
      let matchHighWater: number;
      let afterPosition: number | null = null;
      if (input.cursor) {
        const cursor = input.cursor;
        if (cursor.workspaceId !== input.workspaceId || cursor.fileId !== input.fileId
          || cursor.filterKey !== expectedFilterKey || filterKey(normalizeFilters(cursor.filters)) !== expectedFilterKey) {
          badRequest('Continuation cursor does not match the file and filters.');
        }
        highWater = integer(cursor.highWater, 'snapshot high-water');
        matchHighWater = integer(cursor.matchHighWater, 'match snapshot high-water');
        afterPosition = integer(cursor.afterPosition, 'continuation position', 1);
      } else {
        // Both independently monotonic boundaries are captured in this one
        // D1 statement so the first rendered page cannot pair different snapshots.
        const row = await db.prepare(`SELECT
          COALESCE((SELECT MAX(event.position) FROM policy_file_event AS event
            WHERE event.workspace_id=?1 AND event.file_id=?3 AND ${allowedPolicyFileMember('workspace.read')}),0) AS high_water,
          COALESCE((SELECT MAX(association.match_position) FROM policy_file_event_match AS association
            WHERE association.workspace_id=?1 AND association.file_id=?3 AND ${allowedPolicyFileMember('workspace.read')}),0) AS match_high_water
          WHERE ${allowedPolicyFileMember('workspace.read')}`)
          .bind(input.workspaceId, input.userId, input.fileId)
          .first<{ high_water: number; match_high_water: number }>();
        if (!row) {
          await requireFileMember(db, input.workspaceId, input.fileId, input.userId);
          throw new PolicyFileEventsError(404, 'Workspace member or file was not found.');
        }
        highWater = Number(row?.high_water ?? 0);
        matchHighWater = Number(row?.match_high_water ?? 0);
      }
      const snapshot: PolicyFileEventSnapshot = { workspaceId: input.workspaceId, fileId: input.fileId,
        highWater, matchHighWater, filters, filterKey: expectedFilterKey };
      const conditions = ['event.workspace_id=?1', 'event.file_id=?3', 'event.position<=?4',
        allowedPolicyFileMember('workspace.read')];
      const bindings: unknown[] = [input.workspaceId, input.userId, input.fileId, highWater];
      if (filters.source != null) { bindings.push(filters.source); conditions.push(`event.source=?${bindings.length}`); }
      if (filters.language != null) { bindings.push(filters.language); conditions.push(`event.language=?${bindings.length}`); }
      if (filters.eventKind != null) { bindings.push(filters.eventKind); conditions.push(`event.event_kind=?${bindings.length}`); }
      if (afterPosition != null) { bindings.push(afterPosition); conditions.push(`event.position<?${bindings.length}`); }
      bindings.push(limit + 1);
      const reviewAvailable = await policyFileEventReviewTablesAvailable(db);
      const result = await db.prepare(`${eventSelect(reviewAvailable)} WHERE ${conditions.join(' AND ')} ORDER BY event.position DESC LIMIT ?${bindings.length}`)
        .bind(...bindings).all<Record<string, unknown>>();
      const rows = result.results ?? [];
      const hasMore = rows.length > limit;
      const events = rows.slice(0, limit).map(rowToEvent);
      const associations = await listMatchObservations(db, input, matchHighWater, events);
      const last = events.at(-1);
      return { snapshot, events, ...associations,
        nextCursor: hasMore && last ? { ...snapshot, afterPosition: last.position } : null };
    },

    async markRead(input) {
      const { snapshot } = input;
      nonEmpty(snapshot.workspaceId, 'workspace id');
      nonEmpty(snapshot.fileId, 'file id');
      await requireFileMember(db, snapshot.workspaceId, snapshot.fileId, input.userId);
      integer(snapshot.highWater, 'snapshot high-water');
      integer(snapshot.matchHighWater, 'match snapshot high-water');
      const filters = normalizeFilters(snapshot.filters);
      if (snapshot.filterKey !== filterKey(filters)) badRequest('Snapshot filter identity is invalid.');
      if (!Array.isArray(input.positions) || input.positions.length > MAX_PAGE_SIZE) badRequest('Invalid displayed event positions.');
      if (input.positions.length === 0) return { positions: [], insertedCount: 0 };
      nonEmpty(input.userId, 'user id');
      const positions = [...new Set(input.positions)];
      for (const position of positions) {
        integer(position, 'event position', 1);
        if (position > snapshot.highWater) badRequest('An event after the captured snapshot cannot be marked read.');
      }
      const eventRows = await db.batch(positions.map(position => db.prepare(`SELECT source,language,event_kind FROM policy_file_event
        WHERE workspace_id=?1 AND file_id=?3 AND position=?4 AND position<=?5
          AND ${allowedPolicyFileMember('workspace.read')}`)
        .bind(snapshot.workspaceId, input.userId, snapshot.fileId, position, snapshot.highWater)));
      const displayed = eventRows.map(result => (result as D1Result<{ source: string; language: string; event_kind: string }>).results?.[0]);
      if (displayed.some(row => !row)) {
        await requireFileMember(db, snapshot.workspaceId, snapshot.fileId, input.userId);
        badRequest('Every read receipt must reference an event in this file snapshot.');
      }
      if (displayed.some(row => (filters.source != null && row!.source !== filters.source)
        || (filters.language != null && row!.language !== filters.language)
        || (filters.eventKind != null && row!.event_kind !== filters.eventKind))) {
        badRequest('A read receipt must reference an event displayed by the snapshot filters.');
      }
      const readAt = timestamp(input.readAt ?? new Date().toISOString(), 'read time');
      const statements = positions.map(position => db.prepare(`INSERT INTO policy_file_event_read_receipt
        (workspace_id,user_id,file_id,position,read_at)
        SELECT ?1,?2,?3,?4,?5 WHERE EXISTS (
          SELECT 1 FROM policy_file_event WHERE workspace_id=?1 AND file_id=?3 AND position=?4 AND position<=?6
        ) AND ${allowedPolicyFileMember('workspace.read')}
        ON CONFLICT(workspace_id,user_id,file_id,position) DO NOTHING`)
        .bind(snapshot.workspaceId, input.userId, snapshot.fileId, position, readAt, snapshot.highWater));
      const writes = await db.batch(statements);
      return { positions, insertedCount: writes.reduce((count, result) => count + Number(result.meta.changes ?? 0), 0) };
    },
  };
}
