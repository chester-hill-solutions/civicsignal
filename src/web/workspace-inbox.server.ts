import { NOTIFICATION_POLICY_IDENTITY, type NotificationPolicy } from '../admin/settings';
import { createRuntimeSettings } from '../admin/settings.server';
import { RequestInputError } from '../http';
import {
  activeReviewEventSql,
  policyFileEventHistoryCursor,
  policyFileEventReviewTablesAvailable,
  type PolicyFileEventDatePrecision,
  type PolicyFileEventKind,
  type PolicyFileEventLanguage,
  type PolicyFileEventPageCursor,
} from './policy-file-events.server';
import { allowedPolicyFileMember } from './policy-files.server';
import {
  policyEventWorkflowKey,
  readPolicyEventWorkflow,
  type PolicyEventWorkflowState,
} from './policy-file-workflow.server';
import { createWorkspaceAccess, WorkspaceAccessError } from './workspace-access.server';
import { parseInboxCursorToken, validateInboxCursor, type WorkspaceInboxCursor } from './workspace-inbox-cursor';

export { encodeWorkspaceInboxCursor, type WorkspaceInboxCursor } from './workspace-inbox-cursor';

/**
 * Authorized workspace inbox: per-member unread counts and stored coverage
 * evidence across every policy file the member can read.
 *
 * Unread is personal. A file's unread count is the number of durable events whose
 * position is greater than that member's highest read receipt for the file, so
 * there is no shared team "reviewed" baseline and one member marking events read
 * never clears another member's inbox.
 *
 * Coverage is derived only from stored source observations and configured
 * criteria: a configured lane with no observation is "not checked", a failed or
 * partial observation is a gap, and a file with no lane and no configured
 * language is "not monitored". A saved or published date is never treated as a
 * health signal, and cadence/grace are not stored here, so this module does not
 * claim Verified or Late.
 *
 * The recent-change list is bounded until durable inbox paging lands (M05); the
 * bound and its truncation flag are returned so the UI can label the preview.
 * Shared per-event assignment, backup, due date and resolution come from the
 * append-only workflow store and never alter unread counts or receipts. When the
 * workflow migration is not present yet, items carry no workflow state and the
 * result reports `assignmentsAvailable: false` instead of inventing an owner.
 */

type WorkspaceActor = { workspaceId: string; userId: string };

export type WorkspaceInboxReadState = 'read' | 'unread';
export type WorkspaceInboxCoverageState = 'success' | 'gap' | 'not-checked' | 'not-monitored' | 'unknown';
export type WorkspaceInboxLaneState = 'success' | 'partial' | 'failed' | 'not-checked';

export type WorkspaceInboxLane = {
  source: string;
  language: PolicyFileEventLanguage;
  partition: string;
  state: WorkspaceInboxLaneState;
  lastObservationAt: string | null;
  coverageThrough: string | null;
  runComplete: boolean;
  knownGapCount: number;
};

export type WorkspaceInboxFileCoverage = {
  state: WorkspaceInboxCoverageState;
  lanes: WorkspaceInboxLane[];
  /** Languages with a monitoring term in the current criteria revision. */
  configuredLanguages: Array<'en' | 'fr'>;
  /** Configured languages with no successful observation yet. */
  missingLanguages: Array<'en' | 'fr'>;
  lastSuccessAt: string | null;
};

export type WorkspaceInboxFile = {
  id: string;
  title: string;
  unreadCount: number;
  latestEventAt: string | null;
  coverage: WorkspaceInboxFileCoverage;
};

export type WorkspaceInboxItem = {
  eventId: string;
  fileId: string;
  fileTitle: string;
  position: number;
  source: string;
  language: PolicyFileEventLanguage;
  eventKind: PolicyFileEventKind;
  /** Source-reported publication date and its precision, when the source supplied one. */
  sourceDate: { value: string; precision: PolicyFileEventDatePrecision } | null;
  firstObservedAt: string;
  /** The bounded list only carries events after the member's highest receipt. */
  readState: WorkspaceInboxReadState;
  /** Shared assignment/resolution state, independent of this member's read state. */
  workflow: PolicyEventWorkflowState | null;
};

export type WorkspaceDigestItem = Readonly<Omit<WorkspaceInboxItem, 'fileId' | 'fileTitle' | 'readState' | 'sourceDate' | 'workflow'> & {
  sourceDate: Readonly<NonNullable<WorkspaceInboxItem['sourceDate']>> | null;
  sourceUrl: string | null;
  nativeId: string;
  revisionFingerprint: string;
  historyCursor: Readonly<PolicyFileEventPageCursor>;
}>;

export type WorkspaceDigestGroup = Readonly<{
  fileId: string;
  fileTitle: string;
  items: readonly WorkspaceDigestItem[];
}>;

export type WorkspaceDigestPreview = Readonly<{
  limit: number;
  /** More eligible unread events exist than are shown. */
  truncated: boolean;
  /** The inbox has incomplete, missing or bounded coverage evidence. See inbox.files. */
  coverageLimited: boolean;
} & (
  | ({ state: 'ready'; groups: readonly WorkspaceDigestGroup[] }
    & Pick<NotificationPolicy, 'digestMode' | 'deliveryEnabled' | 'providerEnabled'>)
  | { state: 'unavailable'; groups: readonly never[] }
)>;

export type WorkspaceInbox = {
  files: WorkspaceInboxFile[];
  /** Readable files in the workspace, including any beyond the bounded file list. */
  fileCount: number;
  unreadTotal: number;
  unreadFileCount: number;
  items: WorkspaceInboxItem[];
  limit: number;
  truncated: boolean;
  /** Keyset continuation for the next page, or null on the final page. */
  nextCursor: WorkspaceInboxCursor | null;
  filesTruncated: boolean;
  coverageTruncated: boolean;
  /** True when the shared event workflow table is available. */
  assignmentsAvailable: boolean;
  /** True when the shared event workflow table is available. */
  workflowAvailable: boolean;
  /** True when the additive 0030 shown-set review tables are available. */
  reviewAvailable: boolean;
  /** Read-only, latest eligible unread events. Empty groups do not establish an all-clear. */
  digestPreview?: WorkspaceDigestPreview;
};

export type WorkspaceInboxOptions = {
  limit?: number;
  includeDigestPreview?: boolean;
  cursor?: WorkspaceInboxCursor | null;
};

const DEFAULT_ITEM_LIMIT = 20;
const MAX_ITEM_LIMIT = 50;
const FILE_LIMIT = 200;
const LANE_LIMIT = 1000;

const INVALID_CURSOR_MESSAGE = 'Invalid inbox cursor.';

export function parseWorkspaceInboxCursor(token: string, workspaceId: string): WorkspaceInboxCursor {
  const cursor = parseInboxCursorToken(token, workspaceId);
  if (!cursor) throw new RequestInputError(INVALID_CURSOR_MESSAGE);
  return cursor;
}

function requireInboxCursor(value: unknown, workspaceId: string): WorkspaceInboxCursor {
  const cursor = validateInboxCursor(value, workspaceId);
  if (!cursor) throw new RequestInputError(INVALID_CURSOR_MESSAGE);
  return cursor;
}

const readable = allowedPolicyFileMember('workspace.read');

// ?1 is the workspace, ?2 is the member. The predicate re-resolves the member's
// current capability so a revoked role cannot read a cached inbox.
const readPositionCte = `WITH read_position AS (
  SELECT file_id AS fileId, MAX(position) AS position
  FROM policy_file_event_read_receipt
  WHERE workspace_id = ?1 AND user_id = ?2
  GROUP BY file_id
)`;

const activeReviewGuard = (eventAlias: string, reviewAvailable: boolean) =>
  reviewAvailable ? `\n      AND NOT ${activeReviewEventSql(eventAlias, '?1', '?2')}` : '';

function filesQuery(reviewAvailable: boolean) {
  return `${readPositionCte}
SELECT file.id AS id, file.title AS title,
  COALESCE((SELECT COUNT(*) FROM policy_file_event AS event
    WHERE event.workspace_id = ?1 AND event.file_id = file.id
      AND event.position > COALESCE((SELECT position FROM read_position WHERE fileId = file.id), 0)${activeReviewGuard('event', reviewAvailable)}), 0) AS unreadCount,
  (SELECT event.first_observed_at FROM policy_file_event AS event
    WHERE event.workspace_id = ?1 AND event.file_id = file.id
    ORDER BY event.position DESC LIMIT 1) AS latestEventAt
FROM policy_file AS file
WHERE file.workspace_id = ?1 AND ${readable}
ORDER BY unreadCount DESC, latestEventAt DESC, file.title COLLATE NOCASE, file.id
LIMIT ?3`;
}

function totalsQuery(reviewAvailable: boolean) {
  return `${readPositionCte}
SELECT COUNT(*) AS fileCount,
  COALESCE(SUM(unread), 0) AS unreadTotal,
  COALESCE(SUM(CASE WHEN unread > 0 THEN 1 ELSE 0 END), 0) AS unreadFileCount
FROM (
  SELECT (SELECT COUNT(*) FROM policy_file_event AS event
    WHERE event.workspace_id = ?1 AND event.file_id = file.id
      AND event.position > COALESCE((SELECT position FROM read_position WHERE fileId = file.id), 0)${activeReviewGuard('event', reviewAvailable)}) AS unread
  FROM policy_file AS file
  WHERE file.workspace_id = ?1 AND ${readable}
)`;
}

const inboxItemColumns = `event.event_id AS eventId, event.file_id AS fileId, file.title AS fileTitle,
  event.position AS position, event.source AS source, event.language AS language,
  event.event_kind AS eventKind, event.published_at AS publishedAt,
  event.published_precision AS publishedPrecision, event.first_observed_at AS firstObservedAt`;

function unreadEvents(reviewAvailable: boolean) {
  return `FROM policy_file_event AS event
JOIN policy_file AS file ON file.workspace_id = event.workspace_id AND file.id = event.file_id
WHERE event.workspace_id = ?1
  AND event.position > COALESCE((SELECT position FROM read_position WHERE fileId = event.file_id), 0)${activeReviewGuard('event', reviewAvailable)}
  AND ${readable}`;
}

const itemOrderTieBreak = 'position DESC, fileId ASC, eventId ASC';
const inboxItemOrder = `ORDER BY firstObservedAt DESC, ${itemOrderTieBreak}`;
const digestItemOrder = `ORDER BY julianday(firstObservedAt) DESC, ${itemOrderTieBreak}`;

const inboxCursorPredicate = `  AND (
    event.first_observed_at < ?4
    OR (event.first_observed_at = ?4 AND event.position < ?5)
    OR (event.first_observed_at = ?4 AND event.position = ?5 AND event.file_id > ?6)
    OR (event.first_observed_at = ?4 AND event.position = ?5 AND event.file_id = ?6 AND event.event_id > ?7)
  )`;

function itemsQuery(cursor: WorkspaceInboxCursor | null, reviewAvailable: boolean) {
  return `${readPositionCte}
SELECT ${inboxItemColumns}
${unreadEvents(reviewAvailable)}${cursor ? `\n${inboxCursorPredicate}` : ''}
${inboxItemOrder}
LIMIT ?3`;
}

// The first recorded association must be live and from the acquisition that
// first observed the event. A later live match cannot promote a backfill or a
// history-only row. Require a retained criteria revision: origin alone does
// not prove live acquisition for legacy matches defaulted by migration 0018.
function digestQuery(reviewAvailable: boolean) {
  return `${readPositionCte}, eligible AS (
  SELECT ${inboxItemColumns}, event.source_url AS sourceUrl, event.native_id AS nativeId,
    event.revision_fingerprint AS revisionFingerprint
  ${unreadEvents(reviewAvailable)}
    AND EXISTS (
      SELECT 1
      FROM policy_file_event_match AS association
      JOIN policy_file_event_source_observation AS observation
        ON observation.workspace_id = association.workspace_id AND observation.file_id = association.file_id
        AND observation.observation_id = association.observation_id
      JOIN policy_file_criteria_revision AS revision
        ON revision.workspace_id = association.workspace_id AND revision.file_id = association.file_id
        AND revision.revision_id = association.rule_revision_id
      WHERE association.match_position = (
        SELECT first.match_position FROM policy_file_event_match AS first
        WHERE first.workspace_id = event.workspace_id AND first.file_id = event.file_id
          AND first.event_position = event.position
        ORDER BY first.match_position LIMIT 1
      )
        AND association.origin = 'live'
        AND observation.source = event.source AND observation.language = event.language
        AND observation.outcome IN ('success', 'partial')
        AND julianday(event.first_observed_at) BETWEEN julianday(observation.started_at) AND julianday(observation.ended_at)
        AND NOT EXISTS (
          SELECT 1 FROM policy_file_event_match AS backfill
          WHERE backfill.workspace_id = association.workspace_id AND backfill.file_id = association.file_id
            AND backfill.event_position = association.event_position AND backfill.observation_id = association.observation_id
            AND backfill.origin = 'backfill'
        )
    )
  ${digestItemOrder}
  LIMIT ?3
)
SELECT eligible.*, COALESCE((SELECT MAX(association.match_position) FROM policy_file_event_match AS association
  WHERE association.workspace_id = ?1 AND association.file_id = eligible.fileId), 0) AS matchHighWater
FROM eligible
${digestItemOrder}`;
}

// One latest observation per configured lane, ordered so a replay of the same
// ended_at still resolves deterministically.
const lanesQuery = `SELECT lane.file_id AS fileId, lane.source AS source, lane.language AS language,
  lane.partition_key AS partition, observation.ended_at AS lastObservationAt,
  observation.outcome AS outcome, observation.coverage_through AS coverageThrough,
  observation.run_complete AS runComplete, observation.known_gaps_json AS knownGapsJson
FROM policy_file_event_lane AS lane
LEFT JOIN policy_file_event_source_observation AS observation
  ON observation.observation_id = (
    SELECT latest.observation_id FROM policy_file_event_source_observation AS latest
    WHERE latest.workspace_id = lane.workspace_id AND latest.file_id = lane.file_id
      AND latest.source = lane.source AND latest.language = lane.language
      AND latest.partition_key = lane.partition_key
    ORDER BY latest.ended_at DESC, latest.observation_id DESC LIMIT 1
  )
WHERE lane.workspace_id = ?1 AND ${readable}
ORDER BY lane.file_id, lane.source, lane.language, lane.partition_key
LIMIT ?3`;

const criteriaQuery = `SELECT head.file_id AS fileId, revision.criteria_json AS criteriaJson
FROM policy_file_criteria_head AS head
JOIN policy_file_criteria_revision AS revision
  ON revision.workspace_id = head.workspace_id AND revision.file_id = head.file_id
    AND revision.revision_id = head.current_revision_id
WHERE head.workspace_id = ?1 AND ${readable}
LIMIT ?3`;

type FileRow = { id: string; title: string; unreadCount: number; latestEventAt: string | null };
type TotalsRow = { fileCount: number; unreadTotal: number; unreadFileCount: number };
type ItemRow = {
  eventId: string; fileId: string; fileTitle: string; position: number; source: string;
  language: string; eventKind: string; publishedAt: string | null; publishedPrecision: string | null;
  firstObservedAt: string;
};
type DigestRow = ItemRow & {
  sourceUrl: string | null;
  nativeId: string;
  revisionFingerprint: string;
  matchHighWater: number;
};
type LaneRow = {
  fileId: string; source: string; language: string; partition: string;
  lastObservationAt: string | null; outcome: string | null; coverageThrough: string | null;
  runComplete: number | null; knownGapsJson: string | null;
};
type CriteriaRow = { fileId: string; criteriaJson: string };

function boundedLimit(value: number | undefined) {
  if (value === undefined || !Number.isSafeInteger(value) || value < 1) return DEFAULT_ITEM_LIMIT;
  return Math.min(value, MAX_ITEM_LIMIT);
}

function eventLanguage(value: string): PolicyFileEventLanguage {
  return value === 'en' || value === 'fr' ? value : 'unknown';
}

const eventKinds: PolicyFileEventKind[] = ['added', 'corrected', 'removed', 'published', 'changed',
  'withdrawn', 'translated', 'status-change'];

function eventKind(value: string): PolicyFileEventKind {
  const kind = eventKinds.find(candidate => candidate === value);
  if (!kind) throw new Error('Stored policy-file event has an unsupported event kind.');
  return kind;
}

function datePrecision(value: string | null): PolicyFileEventDatePrecision | null {
  return value === 'instant' || value === 'day' || value === 'month' || value === 'year' ? value : null;
}

function laneOutcome(value: string | null) {
  return value === 'success' || value === 'partial' || value === 'failed' ? value : null;
}

function knownGapCount(raw: string | null) {
  if (!raw) return 0;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

function laneFromRow(row: LaneRow): WorkspaceInboxLane {
  const outcome = laneOutcome(row.outcome);
  return {
    source: row.source,
    language: eventLanguage(row.language),
    partition: row.partition,
    state: row.lastObservationAt && outcome ? outcome : 'not-checked',
    lastObservationAt: row.lastObservationAt,
    coverageThrough: row.coverageThrough,
    runComplete: Number(row.runComplete ?? 0) === 1,
    knownGapCount: knownGapCount(row.knownGapsJson),
  };
}

function configuredLanguages(criteriaJson: string | undefined): Array<'en' | 'fr'> {
  if (!criteriaJson) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(criteriaJson);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const criteria = parsed as { termEn?: unknown; termFr?: unknown };
  const termEn = typeof criteria.termEn === 'string' ? criteria.termEn.trim() : '';
  const termFr = typeof criteria.termFr === 'string' ? criteria.termFr.trim() : '';
  return [...(termEn ? ['en' as const] : []), ...(termFr ? ['fr' as const] : [])];
}

function successfulLanguages(lanes: WorkspaceInboxLane[]) {
  const succeeded = new Set<'en' | 'fr'>();
  for (const lane of lanes) {
    if (lane.state === 'success' && (lane.language === 'en' || lane.language === 'fr')) succeeded.add(lane.language);
  }
  return succeeded;
}

function lastSuccess(lanes: WorkspaceInboxLane[]) {
  const successes = lanes
    .filter(lane => lane.state === 'success' && lane.lastObservationAt !== null)
    .map(lane => lane.lastObservationAt)
    .filter((value): value is string => value !== null)
    .sort();
  return successes.at(-1) ?? null;
}

// A file is a gap when any lane failed, was partial, or did not confirm coverage
// through; when some lanes have evidence and others do not; or when a configured
// language has never been observed successfully.
function coverageState(lanes: WorkspaceInboxLane[], missing: Array<'en' | 'fr'>, truncated: boolean) {
  // Positive failure evidence remains a known gap, but a truncated lane or
  // criteria read cannot support an all-clear or a complete configuration claim.
  if (lanes.some(lane => lane.state === 'failed' || lane.state === 'partial'
    || (lane.state === 'success' && !lane.runComplete))) return 'gap' as const;
  if (truncated) return 'unknown' as const;
  if (lanes.length === 0) {
    return missing.length > 0 ? 'not-checked' as const : 'not-monitored' as const;
  }
  const observed = lanes.filter(lane => lane.state !== 'not-checked');
  if (observed.length === 0) return 'not-checked' as const;
  if (observed.length > 0 && observed.length < lanes.length) return 'gap' as const;
  if (missing.length > 0) return 'gap' as const;
  return 'success' as const;
}

function fileCoverage(lanes: WorkspaceInboxLane[], criteriaJson: string | undefined,
  truncated: boolean): WorkspaceInboxFileCoverage {
  const configured = configuredLanguages(criteriaJson);
  const succeeded = successfulLanguages(lanes);
  const missing = configured.filter(language => !succeeded.has(language));
  return {
    state: coverageState(lanes, missing, truncated),
    lanes,
    configuredLanguages: configured,
    missingLanguages: missing,
    lastSuccessAt: lastSuccess(lanes),
  };
}

function itemFromRow(row: ItemRow): WorkspaceInboxItem {
  const precision = datePrecision(row.publishedPrecision);
  return {
    eventId: row.eventId,
    fileId: row.fileId,
    fileTitle: row.fileTitle,
    position: Number(row.position),
    source: row.source,
    language: eventLanguage(row.language),
    eventKind: eventKind(row.eventKind),
    sourceDate: row.publishedAt && precision ? { value: row.publishedAt, precision } : null,
    firstObservedAt: row.firstObservedAt,
    readState: 'unread',
    workflow: null,
  };
}

function httpsSourceUrl(value: string | null): string | null {
  // Require an explicit, non-empty authority without userinfo before parsing.
  if (!value || !/^https:\/\/[^/?#@]+(?:[/?#]|$)/iu.test(value) || /[\s\p{Cc}\p{Cf}\\]/u.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? value : null;
  } catch {
    return null;
  }
}

async function readDigestPreview(
  database: D1Database, actor: WorkspaceActor, inbox: WorkspaceInbox,
): Promise<WorkspaceDigestPreview> {
  const { limit, files, filesTruncated, coverageTruncated } = inbox;
  const coverageLimited = files.length === 0 || filesTruncated || coverageTruncated
    || files.some(({ coverage }) => coverage.state !== 'success');
  try {
    const { value: { digestMode, deliveryEnabled, providerEnabled } } =
      await createRuntimeSettings(database).getDocument(NOTIFICATION_POLICY_IDENTITY);
    const { results } = await database.prepare(digestQuery(inbox.reviewAvailable))
      .bind(actor.workspaceId, actor.userId, limit + 1).all<DigestRow>();
    const groups = new Map<string, { fileId: string; fileTitle: string; items: WorkspaceDigestItem[] }>();
    for (const row of results.slice(0, limit)) {
      const { fileId, fileTitle, readState: _readState, workflow: _workflow, ...item } = itemFromRow(row);
      const group = groups.get(fileId) ?? { fileId, fileTitle, items: [] };
      group.items.push({
        ...item,
        sourceUrl: httpsSourceUrl(row.sourceUrl),
        nativeId: row.nativeId,
        revisionFingerprint: row.revisionFingerprint,
        historyCursor: policyFileEventHistoryCursor(actor.workspaceId, fileId, item.position, Number(row.matchHighWater)),
      });
      groups.set(fileId, group);
    }
    return {
      state: 'ready', groups: [...groups.values()], limit, truncated: results.length > limit, coverageLimited,
      digestMode, deliveryEnabled, providerEnabled,
    };
  } catch {
    return { state: 'unavailable', groups: [], limit, truncated: false, coverageLimited };
  }
}

function coverageByFile(laneRows: readonly LaneRow[], criteriaRows: readonly CriteriaRow[]) {
  const lanesByFile = new Map<string, WorkspaceInboxLane[]>();
  for (const row of laneRows.slice(0, LANE_LIMIT)) {
    const lane = laneFromRow(row);
    const current = lanesByFile.get(row.fileId);
    if (current) current.push(lane);
    else lanesByFile.set(row.fileId, [lane]);
  }
  const criteriaByFile = new Map<string, string>();
  for (const row of criteriaRows.slice(0, FILE_LIMIT)) criteriaByFile.set(row.fileId, row.criteriaJson);
  return { lanesByFile, criteriaByFile };
}

async function attachEventWorkflow(database: D1Database, actor: WorkspaceActor,
  items: WorkspaceInboxItem[]): Promise<boolean> {
  try {
    const workflow = await readPolicyEventWorkflow(database, actor, items.map(item => ({
      fileId: item.fileId, eventId: item.eventId, position: item.position,
    })));
    if (!workflow.available) return false;
    for (const item of items) {
      item.workflow = workflow.states[policyEventWorkflowKey(item.fileId, item.position)] ?? null;
    }
    return true;
  } catch (error) {
    // A membership revoked between the inbox batch and the workflow read leaves
    // the already-authorized preview intact, as with the digest read.
    if (error instanceof WorkspaceAccessError && error.code === 'not-found') return false;
    throw error;
  }
}

function itemQueryBindings(actor: WorkspaceActor, limit: number, cursor: WorkspaceInboxCursor | null) {
  const base = [actor.workspaceId, actor.userId, limit + 1];
  return cursor
    ? [...base, cursor.firstObservedAt, cursor.position, cursor.fileId, cursor.eventId]
    : base;
}

function pageNextCursor(workspaceId: string, itemRows: readonly ItemRow[],
  visibleItems: readonly WorkspaceInboxItem[], limit: number): WorkspaceInboxCursor | null {
  const lastVisible = visibleItems.at(-1);
  if (itemRows.length <= limit || !lastVisible) return null;
  return {
    workspaceId,
    firstObservedAt: lastVisible.firstObservedAt,
    position: lastVisible.position,
    fileId: lastVisible.fileId,
    eventId: lastVisible.eventId,
  };
}

export async function readWorkspaceInbox(database: D1Database, actor: WorkspaceActor,
  options: WorkspaceInboxOptions = {}): Promise<WorkspaceInbox> {
  await createWorkspaceAccess(database).requireWorkspace(actor);
  const limit = boundedLimit(options.limit);
  const cursor = options.cursor == null ? null : requireInboxCursor(options.cursor, actor.workspaceId);
  const itemBindings = itemQueryBindings(actor, limit, cursor);
  const reviewAvailable = await policyFileEventReviewTablesAvailable(database);
  const [files, totals, items, lanes, criteria] = await database.batch<Record<string, unknown>>([
    database.prepare(filesQuery(reviewAvailable)).bind(actor.workspaceId, actor.userId, FILE_LIMIT + 1),
    database.prepare(totalsQuery(reviewAvailable)).bind(actor.workspaceId, actor.userId),
    database.prepare(itemsQuery(cursor, reviewAvailable)).bind(...itemBindings),
    database.prepare(lanesQuery).bind(actor.workspaceId, actor.userId, LANE_LIMIT + 1),
    database.prepare(criteriaQuery).bind(actor.workspaceId, actor.userId, FILE_LIMIT + 1),
  ]);

  const fileRows = (files?.results ?? []) as FileRow[];
  const total = (totals?.results?.[0] as TotalsRow | undefined) ?? { fileCount: 0, unreadTotal: 0, unreadFileCount: 0 };
  const itemRows = (items?.results ?? []) as ItemRow[];
  const laneRows = (lanes?.results ?? []) as LaneRow[];
  const criteriaRows = (criteria?.results ?? []) as CriteriaRow[];

  const filesTruncated = fileRows.length > FILE_LIMIT;
  const visibleFiles = fileRows.slice(0, FILE_LIMIT);
  const coverageTruncated = laneRows.length > LANE_LIMIT || criteriaRows.length > FILE_LIMIT;

  const { lanesByFile, criteriaByFile } = coverageByFile(laneRows, criteriaRows);

  const visibleItems = itemRows.slice(0, limit).map(itemFromRow);
  const nextCursor = pageNextCursor(actor.workspaceId, itemRows, visibleItems, limit);
  const truncated = nextCursor !== null;
  const workflowAvailable = await attachEventWorkflow(database, actor, visibleItems);

  const inbox: WorkspaceInbox = {
    files: visibleFiles.map(file => ({
      id: file.id,
      title: file.title,
      unreadCount: Number(file.unreadCount ?? 0),
      latestEventAt: file.latestEventAt,
      coverage: fileCoverage(lanesByFile.get(file.id) ?? [], criteriaByFile.get(file.id), coverageTruncated),
    })),
    fileCount: Number(total.fileCount ?? 0),
    unreadTotal: Number(total.unreadTotal ?? 0),
    unreadFileCount: Number(total.unreadFileCount ?? 0),
    items: visibleItems,
    limit,
    truncated,
    nextCursor,
    filesTruncated,
    coverageTruncated,
    assignmentsAvailable: workflowAvailable,
    workflowAvailable,
    reviewAvailable,
  };
  if (options.includeDigestPreview) inbox.digestPreview = await readDigestPreview(database, actor, inbox);
  return inbox;
}

export type WorkspaceInboxReviewItem = {
  fileId: string;
  position: number;
  eventId: string;
};

export type WorkspaceInboxShownReviewInput = {
  items: ReadonlyArray<WorkspaceInboxReviewItem>;
};

export type WorkspaceInboxShownReviewOptions = {
  now?: string;
  reviewId?: string;
};

export type WorkspaceInboxShownReviewResult =
  | {
    state: 'success';
    reviewId: string;
    capturedAt: string;
    shownCount: number;
    newlyReadCount: number;
    alreadyReadCount: number;
  }
  | { state: 'invalid' }
  | { state: 'unavailable' };

export type WorkspaceInboxReviewUndoOptions = {
  now?: string;
};

export type WorkspaceInboxReviewUndoResult =
  | { state: 'undone'; reviewId: string; undoneAt: string; restoredCount: number }
  | { state: 'already-undone'; reviewId: string; undoneAt: string; restoredCount: 0 }
  | { state: 'not-found' }
  | { state: 'invalid' }
  | { state: 'unavailable' };

const MAX_REVIEW_ITEMS = 50;
const MAX_REVIEW_ID = 200;
const MAX_REVIEW_ITEM_ID = 256;

function validReviewId(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    && value === value.trim() && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}

function validReviewTimestamp(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 80
    && /(?:Z|[+-]\d{2}:\d{2})$/u.test(value) && Number.isFinite(Date.parse(value));
}

function reviewErrorText(error: unknown): string {
  if (error instanceof Error) {
    const cause = error.cause instanceof Error ? error.cause.message : '';
    return `${error.message} ${cause}`;
  }
  return String(error);
}

function parseShownReviewItems(input: WorkspaceInboxShownReviewInput | null | undefined): WorkspaceInboxReviewItem[] | null {
  if (!input || typeof input !== 'object') return null;
  const items = (input as { items?: unknown }).items;
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_REVIEW_ITEMS) return null;
  const seenPositions = new Set<string>();
  const seenEvents = new Set<string>();
  const parsed: WorkspaceInboxReviewItem[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') return null;
    const candidate = raw as { fileId?: unknown; position?: unknown; eventId?: unknown };
    if (!validReviewId(candidate.fileId, MAX_REVIEW_ITEM_ID)
      || !validReviewId(candidate.eventId, MAX_REVIEW_ITEM_ID)
      || typeof candidate.position !== 'number' || !Number.isSafeInteger(candidate.position)
      || candidate.position < 1) return null;
    const positionKey = `${candidate.fileId}\u0000${candidate.position}`;
    if (seenPositions.has(positionKey) || seenEvents.has(candidate.eventId)) return null;
    seenPositions.add(positionKey);
    seenEvents.add(candidate.eventId);
    parsed.push({ fileId: candidate.fileId, position: candidate.position, eventId: candidate.eventId });
  }
  return parsed;
}

const reviewItemsCheckQuery = `WITH submitted AS (
  SELECT json_extract(input_items.value, '$.fileId') AS fileId,
    CAST(json_extract(input_items.value, '$.position') AS INTEGER) AS position,
    json_extract(input_items.value, '$.eventId') AS eventId
  FROM json_each(?3) AS input_items
)
SELECT submitted.fileId AS fileId, submitted.position AS position, submitted.eventId AS eventId,
  event.event_id AS storedEventId,
  CASE WHEN EXISTS (
    SELECT 1 FROM policy_file_event_read_receipt AS legacy
    WHERE legacy.workspace_id = ?1 AND legacy.user_id = ?2
      AND legacy.file_id = submitted.fileId AND legacy.position >= submitted.position
  ) THEN 1 ELSE 0 END AS legacyCovered,
  CASE WHEN ${activeReviewEventSql('event', '?1', '?2')} THEN 1 ELSE 0 END AS reviewCovered
FROM submitted
LEFT JOIN policy_file_event AS event
  ON event.workspace_id = ?1 AND event.file_id = submitted.fileId
    AND event.position = submitted.position
WHERE ${allowedPolicyFileMember('workspace.read')}`;

const reviewInsertQuery = `INSERT INTO policy_file_event_read_review
  (review_id, workspace_id, user_id, kind, captured_at, shown_count)
  SELECT ?3, ?1, ?2, 'inbox-shown', ?4, ?5
  WHERE ${allowedPolicyFileMember('workspace.read')}`;

const reviewEventsInsertQuery = `INSERT INTO policy_file_event_read_review_event
  (review_id, workspace_id, user_id, file_id, position, event_id)
  SELECT ?3, ?1, ?2,
    json_extract(submitted.value, '$.fileId'),
    CAST(json_extract(submitted.value, '$.position') AS INTEGER),
    json_extract(submitted.value, '$.eventId')
  FROM json_each(?4) AS submitted
  WHERE EXISTS (
    SELECT 1 FROM policy_file_event_read_review AS review
    WHERE review.review_id = ?3 AND review.workspace_id = ?1 AND review.user_id = ?2
      AND review.kind = 'inbox-shown' AND review.captured_at = ?5 AND review.shown_count = ?6
  )
  AND EXISTS (
    SELECT 1 FROM policy_file_event AS event
    WHERE event.workspace_id = ?1
      AND event.file_id = json_extract(submitted.value, '$.fileId')
      AND event.position = CAST(json_extract(submitted.value, '$.position') AS INTEGER)
      AND event.event_id = json_extract(submitted.value, '$.eventId')
  )
  AND ${allowedPolicyFileMember('workspace.read')}`;

/**
 * Record a personal shown-set inbox review for exactly the submitted events.
 * Only the exact captured event identities (never a watermark or range) become
 * read, so arrivals after capture and older unshown events stay unread.
 */
export async function reviewWorkspaceInboxShown(
  database: D1Database,
  actor: WorkspaceActor,
  input: WorkspaceInboxShownReviewInput,
  options: WorkspaceInboxShownReviewOptions = {},
): Promise<WorkspaceInboxShownReviewResult> {
  await createWorkspaceAccess(database).requireWorkspace(actor);
  const items = parseShownReviewItems(input);
  if (!items) return { state: 'invalid' };
  const capturedAt = options.now ?? new Date().toISOString();
  if (!validReviewTimestamp(capturedAt)) return { state: 'invalid' };
  const reviewId = options.reviewId ?? crypto.randomUUID();
  if (!validReviewId(reviewId, MAX_REVIEW_ID)) return { state: 'invalid' };
  if (!await policyFileEventReviewTablesAvailable(database)) return { state: 'unavailable' };

  const existing = await database.prepare(
    'SELECT 1 AS found FROM policy_file_event_read_review WHERE review_id = ?1',
  ).bind(reviewId).first<{ found: number }>();
  if (existing) return { state: 'invalid' };

  const checked = await database.prepare(reviewItemsCheckQuery)
    .bind(actor.workspaceId, actor.userId, JSON.stringify(items))
    .all<{ fileId: string; position: number; eventId: string; storedEventId: string | null;
      legacyCovered: number; reviewCovered: number }>();
  const rows = checked.results ?? [];
  if (rows.length !== items.length) return { state: 'invalid' };
  const rowsByKey = new Map(rows.map(row => [`${row.fileId}\u0000${Number(row.position)}`, row]));
  let newlyReadCount = 0;
  for (const item of items) {
    const row = rowsByKey.get(`${item.fileId}\u0000${item.position}`);
    if (!row || row.storedEventId !== item.eventId || row.eventId !== item.eventId) return { state: 'invalid' };
    if (Number(row.legacyCovered) !== 1 && Number(row.reviewCovered) !== 1) newlyReadCount += 1;
  }
  const alreadyReadCount = items.length - newlyReadCount;

  let writes: D1Result[];
  try {
    writes = await database.batch([
      database.prepare(reviewInsertQuery)
        .bind(actor.workspaceId, actor.userId, reviewId, capturedAt, items.length),
      database.prepare(reviewEventsInsertQuery)
        .bind(actor.workspaceId, actor.userId, reviewId, JSON.stringify(items), capturedAt, items.length),
    ]);
  } catch (error) {
    const message = reviewErrorText(error);
    if (/no such table/iu.test(message) && message.includes('policy_file_event_read_review')) {
      return { state: 'unavailable' };
    }
    if (/UNIQUE constraint failed|PRIMARY KEY/iu.test(message)) return { state: 'invalid' };
    throw error;
  }
  const reviewChanges = Number((writes[0] as D1Result | undefined)?.meta.changes ?? 0);
  const eventChanges = Number((writes[1] as D1Result | undefined)?.meta.changes ?? 0);
  if (reviewChanges !== 1 || eventChanges !== items.length) return { state: 'invalid' };
  return {
    state: 'success',
    reviewId,
    capturedAt,
    shownCount: items.length,
    newlyReadCount,
    alreadyReadCount,
  };
}

const reviewLookupQuery = `SELECT review.review_id AS reviewId, undo.undone_at AS undoneAt
FROM policy_file_event_read_review AS review
LEFT JOIN policy_file_event_read_review_undo AS undo
  ON undo.review_id = review.review_id
  AND undo.workspace_id = review.workspace_id
  AND undo.user_id = review.user_id
WHERE review.review_id = ?3 AND review.workspace_id = ?1 AND review.user_id = ?2`;

const reviewUndoInsertQuery = `INSERT INTO policy_file_event_read_review_undo
  (review_id, workspace_id, user_id, undone_at)
  SELECT ?3, ?1, ?2, ?4
  WHERE EXISTS (
    SELECT 1 FROM policy_file_event_read_review AS review
    WHERE review.review_id = ?3 AND review.workspace_id = ?1 AND review.user_id = ?2
  )
  AND ${allowedPolicyFileMember('workspace.read')}
  ON CONFLICT(review_id) DO NOTHING`;

const reviewUndoRestoredQuery = `SELECT COUNT(*) AS restoredCount
FROM policy_file_event_read_review_event AS reviewed
WHERE reviewed.review_id = ?3 AND reviewed.workspace_id = ?1 AND reviewed.user_id = ?2
  AND NOT EXISTS (
    SELECT 1 FROM policy_file_event_read_receipt AS legacy
    WHERE legacy.workspace_id = ?1 AND legacy.user_id = ?2
      AND legacy.file_id = reviewed.file_id AND legacy.position >= reviewed.position
  )
  AND NOT EXISTS (
    SELECT 1 FROM policy_file_event_read_review_event AS other
    JOIN policy_file_event_read_review AS other_review
      ON other_review.review_id = other.review_id
      AND other_review.workspace_id = other.workspace_id
      AND other_review.user_id = other.user_id
    WHERE other.workspace_id = ?1 AND other.user_id = ?2
      AND other.file_id = reviewed.file_id AND other.position = reviewed.position
      AND other.event_id = reviewed.event_id
      AND other.review_id <> ?3
      AND NOT EXISTS (
        SELECT 1 FROM policy_file_event_read_review_undo AS other_undo
        WHERE other_undo.review_id = other_review.review_id
          AND other_undo.workspace_id = other_review.workspace_id
          AND other_undo.user_id = other_review.user_id
      )
  )`;

/**
 * Append one undo row for the acting member's own shown-set review. Reviewed
 * events return to unread unless a legacy receipt or another active review
 * still covers them; receipts and review rows are never deleted or updated.
 */
export async function undoWorkspaceInboxReview(
  database: D1Database,
  actor: WorkspaceActor,
  reviewId: string,
  options: WorkspaceInboxReviewUndoOptions = {},
): Promise<WorkspaceInboxReviewUndoResult> {
  await createWorkspaceAccess(database).requireWorkspace(actor);
  if (!validReviewId(reviewId, MAX_REVIEW_ID)) return { state: 'invalid' };
  const undoneAt = options.now ?? new Date().toISOString();
  if (!validReviewTimestamp(undoneAt)) return { state: 'invalid' };
  if (!await policyFileEventReviewTablesAvailable(database)) return { state: 'unavailable' };

  const existing = await database.prepare(reviewLookupQuery)
    .bind(actor.workspaceId, actor.userId, reviewId)
    .first<{ reviewId: string; undoneAt: string | null }>();
  if (!existing) return { state: 'not-found' };
  if (typeof existing.undoneAt === 'string') {
    return { state: 'already-undone', reviewId, undoneAt: existing.undoneAt, restoredCount: 0 };
  }

  const write = await database.prepare(reviewUndoInsertQuery)
    .bind(actor.workspaceId, actor.userId, reviewId, undoneAt).run();
  if (Number(write.meta.changes ?? 0) !== 1) {
    const current = await database.prepare(reviewLookupQuery)
      .bind(actor.workspaceId, actor.userId, reviewId)
      .first<{ reviewId: string; undoneAt: string | null }>();
    if (!current) return { state: 'not-found' };
    if (typeof current.undoneAt === 'string') {
      return { state: 'already-undone', reviewId, undoneAt: current.undoneAt, restoredCount: 0 };
    }
    return { state: 'invalid' };
  }

  const restored = await database.prepare(reviewUndoRestoredQuery)
    .bind(actor.workspaceId, actor.userId, reviewId)
    .first<{ restoredCount: number }>();
  return { state: 'undone', reviewId, undoneAt, restoredCount: Number(restored?.restoredCount ?? 0) };
}
