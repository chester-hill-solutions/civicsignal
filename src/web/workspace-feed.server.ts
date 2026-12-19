import { createPolicyFileCriteria } from './policy-criteria.server';
import { createPolicyFiles } from './policy-files.server';
import { readPolicyFileFeed } from './policy-file-feed.server';
import { createPolicySetups } from './policy-setup.server';
import { feedAttributionFor, type FeedCoverage, type FeedMeta, type FeedObservation, type FeedRecord } from './policy-file-feed';
import { safeHttpsSourceUrl } from './policy-reader';
import { createWorkspaceAccess } from './workspace-access.server';
import {
  compareWorkspaceFeedRows,
  compareWorkspaceFeedText,
  workspaceFeedRowDate,
  type WorkspaceFeedFile,
  type WorkspaceFeedLanguage,
  type WorkspaceFeedMeta,
  type WorkspaceFeedResult,
  type WorkspaceFeedRow,
} from './workspace-feed';

type WorkspaceActor = { workspaceId: string; userId: string };

export const WORKSPACE_FEED_DEFAULT_FILE_LIMIT = 12;
export const WORKSPACE_FEED_MAX_FILE_LIMIT = 20;
export const WORKSPACE_FEED_DEFAULT_ROW_LIMIT = 60;
export const WORKSPACE_FEED_MAX_ROW_LIMIT = 100;
export const WORKSPACE_FEED_PER_FILE_ROW_LIMIT = 50;

export type WorkspaceFeedOptions = {
  language?: WorkspaceFeedLanguage;
  committeeRequest?: (path: string, query: Record<string, string | number>) => Promise<Response>;
  evidenceSecret?: string;
  fileLimit?: number;
  rowLimit?: number;
  /** Bounded backoff between preview GET attempts; tests may set 0. */
  previewRetryDelayMs?: number;
};

function boundedLimit(value: number | undefined, fallback: number, maximum: number) {
  if (value === undefined || !Number.isSafeInteger(value) || value < 1) return fallback;
  return Math.min(value, maximum);
}

function pickedMeta(meta: FeedMeta): WorkspaceFeedMeta {
  return {
    type: meta.type,
    ...(meta.subtype !== undefined ? { subtype: meta.subtype } : {}),
    ...(meta.date !== undefined ? { date: meta.date } : {}),
    ...(meta.dateISO !== undefined ? { dateISO: meta.dateISO } : {}),
    ...(meta.language === 'en' || meta.language === 'fr' ? { language: meta.language } : {}),
    ...(meta.deadline !== undefined ? { deadline: meta.deadline } : {}),
    ...(meta.deadlineAt !== undefined ? { deadlineAt: meta.deadlineAt } : {}),
    ...(meta.deadlineDateISO !== undefined ? { deadlineDateISO: meta.deadlineDateISO } : {}),
    ...(meta.deadlineState !== undefined ? { deadlineState: meta.deadlineState } : {}),
    ...(meta.chamber !== undefined ? { chamber: meta.chamber } : {}),
    ...(meta.speaker !== undefined ? { speaker: meta.speaker } : {}),
    ...(meta.committee !== undefined ? { committee: meta.committee } : {}),
    ...(meta.committeeCode !== undefined ? { committeeCode: meta.committeeCode } : {}),
    ...(meta.study !== undefined ? { study: meta.study } : {}),
    ...(meta.meeting !== undefined ? { meeting: meta.meeting } : {}),
    ...(meta.time !== undefined ? { time: meta.time } : {}),
    ...(meta.sitting !== undefined ? { sitting: meta.sitting } : {}),
    ...(meta.reportNumber !== undefined ? { reportNumber: meta.reportNumber } : {}),
    ...(meta.saved ? { saved: true } : {}),
  };
}

function validGazetteEvent(value: unknown): value is NonNullable<FeedRecord['gazetteEvent']> {
  if (!value || typeof value !== 'object') return false;
  const event = value as Record<string, unknown>;
  return typeof event.position === 'number' && Number.isInteger(event.position) && event.position > 0
    && typeof event.nativeId === 'string' && event.nativeId.length > 0 && event.nativeId.length <= 500
    && typeof event.revisionId === 'string' && event.revisionId.length > 0 && event.revisionId.length <= 500
    && (event.language === 'en' || event.language === 'fr');
}

function readerProjection(record: FeedRecord) {
  const allowed = record.source === 'evidence' || record.source === 'note';
  const state = allowed
    && (record.reader?.contentState === 'excerpt' || record.reader?.contentState === 'full'
      || record.reader?.contentState === 'metadata-only')
    ? record.reader.contentState : 'metadata-only' as const;
  return {
    readerContentState: state,
    ...(allowed && (state === 'excerpt' || state === 'full') && typeof record.excerpt === 'string'
      ? { readerExcerpt: record.excerpt } : {}),
  };
}

function workspaceFeedRow(file: { id: string; title: string }, record: FeedRecord, dismissed: boolean, dismissible: boolean): WorkspaceFeedRow {
  const meta = pickedMeta(record.meta);
  const attribution = feedAttributionFor(record.source, record.meta);
  if (attribution) meta.attribution = attribution;
  const row: WorkspaceFeedRow = {
    fileId: file.id,
    fileTitle: file.title,
    recordKey: record.recordKey,
    source: record.source,
    kind: record.kind,
    title: record.title,
    meta,
    officialUrl: safeHttpsSourceUrl(record.meta.officialUrl),
    matchReasons: record.matchReasons,
    flags: [...record.flags],
    dismissed,
    saved: record.saved,
    tracked: record.tracked,
    dismissible,
    ...readerProjection(record),
  };

  const proofSource = record.source === 'committee' || record.source === 'committee-report'
    || record.source === 'hansard' || record.source === 'bill'
    || (record.source === 'consultation' && Boolean(record.consultation));
  const savedStatute = record.source === 'evidence' && record.kind === 'Provision' && record.saved === true;
  if (proofSource || savedStatute) {
    if (typeof record.evidenceProof === 'string' && record.evidenceProof.length > 0) row.evidenceProof = record.evidenceProof;
    if (typeof record.sourceKey === 'string' && record.sourceKey.length > 0) row.sourceKey = record.sourceKey;
  }
  if (record.source === 'gazette' && record.saved === true && record.kind !== 'Gazette watch term'
    && validGazetteEvent(record.gazetteEvent)) {
    if (typeof record.sourceKey === 'string' && record.sourceKey.length > 0) row.sourceKey = record.sourceKey;
    row.gazetteEvent = record.gazetteEvent;
  }
  if (record.source === 'bill' && record.bill && typeof record.bill === 'object') row.bill = record.bill;
  if (record.source === 'consultation' && record.consultation && typeof record.consultation === 'object') {
    row.consultation = record.consultation;
  }
  return row;
}

type FileReadOutcome = {
  file: { id: string; title: string };
  feed: Awaited<ReturnType<typeof readPolicyFileFeed>>;
  dismissible: boolean;
};

/**
 * Authorized cross-file live preview. Reuses the file feed reader and its
 * bounded 20-record live contract for every readable file in the workspace;
 * it never writes read receipts or review baselines. Work is bounded by a
 * file cap and a cross-file row cap, and both truncation flags stay visible.
 */
export async function readWorkspaceFeed(
  database: D1Database,
  actor: WorkspaceActor,
  options: WorkspaceFeedOptions = {},
): Promise<WorkspaceFeedResult> {
  await createWorkspaceAccess(database).requireWorkspace(actor);
  const { files: authorized } = await createPolicyFiles(database).list(actor);
  const fileLimit = boundedLimit(options.fileLimit, WORKSPACE_FEED_DEFAULT_FILE_LIMIT, WORKSPACE_FEED_MAX_FILE_LIMIT);
  const rowLimit = boundedLimit(options.rowLimit, WORKSPACE_FEED_DEFAULT_ROW_LIMIT, WORKSPACE_FEED_MAX_ROW_LIMIT);
  const language = options.language === 'fr' ? 'fr' : 'en';
  const visibleFiles = authorized.slice(0, fileLimit);
  const criteriaService = createPolicyFileCriteria(database);

  const settled = await Promise.allSettled(visibleFiles.map(async file => {
    const fileActor = { workspaceId: actor.workspaceId, userId: actor.userId, fileId: file.id };
    // Current criteria revision wins over any legacy setup snapshot; a missing
    // or unreadable criteria record falls back to the feed reader's setup read.
    const criteria = await criteriaService.read(fileActor).catch(() => null);
    const feed = await readPolicyFileFeed(database, fileActor, {
      committeeRequest: options.committeeRequest,
      language,
      evidenceSecret: options.evidenceSecret,
      criteria: criteria?.revision.criteria,
      previewRetryDelayMs: options.previewRetryDelayMs,
    });
    // Mirror the dismissal action's term source so rows without a usable term
    // never offer a Dismiss control that the server must reject.
    const dismissalSource = criteria?.revision.criteria
      ?? (await createPolicySetups(database).readFileSetup(fileActor).catch(() => null))?.draft
      ?? null;
    const dismissible = Boolean(dismissalSource?.termEn?.trim() || dismissalSource?.termFr?.trim());
    return { file, feed, dismissible } satisfies FileReadOutcome;
  }));

  const files: WorkspaceFeedFile[] = [];
  const collected: WorkspaceFeedRow[] = [];
  const latestDateByFile = new Map<string, string>();

  settled.forEach((outcome, index) => {
    const file = visibleFiles[index];
    if (!file) return;
    if (outcome.status === 'rejected') {
      files.push({
        id: file.id,
        title: file.title,
        state: 'unavailable',
        hasCriteria: false,
        coverage: [] as FeedCoverage[],
        observation: null as FeedObservation | null,
        checkedAt: null,
        rowCount: 0,
        truncated: false,
        hiddenExclusionCount: 0,
        dismissedCount: 0,
      });
      return;
    }
    const { feed, dismissible } = outcome.value;
    // Reuse the file feed's own current-term dismissal match rather than re-deriving terms here.
    const dismissedRecordKeys = new Set(feed.dismissedRecordKeys ?? []);
    const notExcluded = feed.rows.filter(record => !record.excludedBy && !record.flags.includes('irrelevant'));
    const dismissedCount = notExcluded.filter(record => dismissedRecordKeys.has(record.recordKey)).length;
    const eligible = notExcluded.filter(record => !dismissedRecordKeys.has(record.recordKey));
    // Sort eligible rows by newest source-reported updated date BEFORE the
    // per-file collection cap so newer records beyond the cap are not dropped.
    const eligibleRows = eligible
      .map(record => workspaceFeedRow(file, record, dismissedRecordKeys.has(record.recordKey), dismissible));
    eligibleRows.sort(compareWorkspaceFeedRows);
    const selected = eligibleRows.slice(0, WORKSPACE_FEED_PER_FILE_ROW_LIMIT);
    for (const row of selected) {
      collected.push(row);
      const date = workspaceFeedRowDate(row);
      if (date) {
        const latest = latestDateByFile.get(file.id);
        if (!latest || date > latest) latestDateByFile.set(file.id, date);
      }
    }
    files.push({
      id: file.id,
      title: file.title,
      state: 'available',
      hasCriteria: feed.hasCriteria,
      coverage: feed.coverage,
      observation: feed.observation,
      checkedAt: feed.checkedAt,
      rowCount: eligible.length,
      truncated: eligible.length > selected.length,
      hiddenExclusionCount: feed.hiddenExclusionCount,
      dismissedCount,
    });
  });

  collected.sort(compareWorkspaceFeedRows);
  const totalRowCount = collected.length;
  const rows = collected.slice(0, rowLimit);
  const rowsTruncated = totalRowCount > rows.length;

  // Files rail: unavailable files first, then available files by latest
  // source-reported updated date (undated last), then title and id deterministically.
  files.sort((left, right) => {
    if (left.state !== right.state) return left.state === 'unavailable' ? -1 : 1;
    const leftDate = latestDateByFile.get(left.id) ?? '';
    const rightDate = latestDateByFile.get(right.id) ?? '';
    if (leftDate !== rightDate) {
      if (!leftDate) return 1;
      if (!rightDate) return -1;
      return compareWorkspaceFeedText(rightDate, leftDate);
    }
    return compareWorkspaceFeedText(left.title, right.title) || compareWorkspaceFeedText(left.id, right.id);
  });

  return {
    files,
    rows,
    fileCount: authorized.length,
    fileLimit,
    filesTruncated: authorized.length > visibleFiles.length,
    rowLimit,
    totalRowCount,
    rowsTruncated,
    language,
    generatedAt: new Date().toISOString(),
  };
}
