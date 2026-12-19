import { createSearchParams, getOptionalStringParam, updateSearchParams } from '@chester-hill-solutions/search-params';
import {
  feedCoverageCell, feedSourceKeys, isoDateOnly,
  type FeedCoverage, type FeedCoverageCell, type FeedCoverageLanguage, type FeedCoverageState, type FeedFlag,
  type FeedMatchReason, type FeedMeta, type FeedObservation, type FeedRecord, type FeedSource, type ReaderContentState,
} from './policy-file-feed';

export type WorkspaceFeedLanguage = 'en' | 'fr';

/** Source-stated metadata only; derived or unknown values stay absent. */
export type WorkspaceFeedMeta = Pick<FeedMeta,
  'type' | 'subtype' | 'date' | 'dateISO' | 'language' | 'deadline' | 'deadlineAt' | 'deadlineDateISO' |
  'deadlineState' | 'chamber' | 'speaker' | 'committee' | 'committeeCode' | 'study' | 'meeting' | 'time' |
  'sitting' | 'reportNumber' | 'saved'> & {
  /** Source rights/licence notice from meta.body for funding and consultations only. */
  attribution?: string;
};

export type WorkspaceFeedRow = {
  fileId: string;
  fileTitle: string;
  recordKey: string;
  source: FeedSource;
  kind: string;
  title: string;
  meta: WorkspaceFeedMeta;
  /** Validated HTTPS official link, or null when the source did not provide one. */
  officialUrl: string | null;
  matchReasons: FeedMatchReason[];
  /** Actor flags already stored for this record; irrelevant rows stay filtered out. */
  flags: FeedFlag[];
  /** Whether this record is dismissed for the file's current term. Dismissed rows are excluded. */
  dismissed: boolean;
  saved: boolean;
  tracked: boolean;
  /** Whether this row's file supplies a watch term the dismissal can be scoped to. */
  dismissible?: boolean;
  /** Server-issued proof for proof-capable feed records only. */
  evidenceProof?: string;
  /** Canonical server-derived source key for proof-capable feed records only. */
  sourceKey?: string;
  /** Existing durable Gazette reference pointer for linked saved Gazette rows only. */
  gazetteEvent?: FeedRecord['gazetteEvent'];
  /** Retained LEGISinfo metadata for exact bill language editions only. */
  bill?: FeedRecord['bill'];
  /** D-08 metadata-only consultations catalogue fields for this language edition only. */
  consultation?: FeedRecord['consultation'];
  /** Reader content state, forced to metadata-only outside evidence/note rows. */
  readerContentState?: ReaderContentState;
  /** Bounded reader excerpt, only for evidence/note rows with excerpt/full content. */
  readerExcerpt?: string;
};

export type WorkspaceFeedFile = {
  id: string;
  title: string;
  state: 'available' | 'unavailable';
  hasCriteria: boolean;
  coverage: FeedCoverage[];
  observation: FeedObservation | null;
  checkedAt: string | null;
  /** Eligible, non-dismissed records returned for this file before the cross-file row cap. */
  rowCount: number;
  /** The per-file collection cap hid some eligible records. */
  truncated: boolean;
  /** Records hidden by this file's exclusion terms. */
  hiddenExclusionCount: number;
  /** Records hidden because an actor dismissed them for the file's current term. */
  dismissedCount: number;
};

export type WorkspaceFeedResult = {
  files: WorkspaceFeedFile[];
  rows: WorkspaceFeedRow[];
  fileCount: number;
  fileLimit: number;
  filesTruncated: boolean;
  rowLimit: number;
  totalRowCount: number;
  rowsTruncated: boolean;
  language: WorkspaceFeedLanguage;
  generatedAt: string;
};

/** Flags offered as Feed filters; irrelevant rows are hidden by the reader instead. */
export const workspaceFeedFilterFlags = ['priority', 'review', 'follow-up'] as const;
export type WorkspaceFeedFilterFlag = typeof workspaceFeedFilterFlags[number];
export type WorkspaceFeedSavedFilter = 'all' | 'saved' | 'tracked';

export type WorkspaceFeedFilters = {
  fileId: string;
  source: 'all' | FeedSource;
  language: 'all' | 'en' | 'fr';
  flag: 'all' | WorkspaceFeedFilterFlag;
  saved: WorkspaceFeedSavedFilter;
  from: string;
  to: string;
};

export const defaultWorkspaceFeedFilters: WorkspaceFeedFilters = {
  fileId: 'all', source: 'all', language: 'all', flag: 'all', saved: 'all', from: '', to: '',
};

export const workspaceFeedFilterParamKeys = ['file', 'source', 'language', 'flag', 'saved', 'from', 'to'] as const;
export type WorkspaceFeedFilterParamKey = typeof workspaceFeedFilterParamKeys[number];

/**
 * Truthful updated ordering key for a Feed row: the source-reported metadata
 * date reduced to an ISO calendar date. The source feed has no stored
 * pipeline/check/updated-at timestamp, so this source publication, event,
 * deadline or note date is the explicit updated-date key; it is never a
 * first-seen or check time. Returns null for undated source records.
 */
export function workspaceFeedRowUpdatedDate(row: Pick<WorkspaceFeedRow, 'meta'>): string | null {
  return row.meta.dateISO ?? isoDateOnly(row.meta.date) ?? null;
}

/** Filtering/date-range view of the same truthful source-reported date. */
export function workspaceFeedRowDate(row: Pick<WorkspaceFeedRow, 'meta'>): string | null {
  return workspaceFeedRowUpdatedDate(row);
}

function dateParam(params: URLSearchParams, key: string) {
  const value = getOptionalStringParam(params, key);
  if (!value || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return '';
  return isoDateOnly(value) === value ? value : '';
}

/** Parse URL filter params with safe fallbacks; unknown or invalid values never throw. */
export function readWorkspaceFeedFilters(params: URLSearchParams, options: { fileIds?: readonly string[] } = {}): WorkspaceFeedFilters {
  const rawFileId = getOptionalStringParam(params, 'file');
  const fileId = rawFileId && rawFileId.length <= 160 && (!options.fileIds || options.fileIds.includes(rawFileId))
    ? rawFileId : 'all';
  const rawSource = getOptionalStringParam(params, 'source');
  const source = rawSource && (feedSourceKeys as readonly string[]).includes(rawSource)
    ? rawSource as FeedSource : 'all';
  const rawLanguage = getOptionalStringParam(params, 'language');
  const language = rawLanguage === 'en' || rawLanguage === 'fr' ? rawLanguage : 'all';
  const rawFlag = getOptionalStringParam(params, 'flag');
  const flag = rawFlag && (workspaceFeedFilterFlags as readonly string[]).includes(rawFlag)
    ? rawFlag as WorkspaceFeedFilterFlag : 'all';
  const rawSaved = getOptionalStringParam(params, 'saved');
  const saved = rawSaved === 'saved' || rawSaved === 'tracked' ? rawSaved : 'all';
  return {
    fileId, source, language, flag, saved,
    from: dateParam(params, 'from'),
    to: dateParam(params, 'to'),
  };
}

/** URL updates for every filter key: null clears defaults so reset keeps non-filter params like lang. */
export function workspaceFeedFilterUpdates(filters: WorkspaceFeedFilters): Record<WorkspaceFeedFilterParamKey, string | null> {
  return {
    file: filters.fileId === 'all' ? null : filters.fileId,
    source: filters.source === 'all' ? null : filters.source,
    language: filters.language === 'all' ? null : filters.language,
    flag: filters.flag === 'all' ? null : filters.flag,
    saved: filters.saved === 'all' ? null : filters.saved,
    from: filters.from || null,
    to: filters.to || null,
  };
}

export function workspaceFeedFilterParams(filters: WorkspaceFeedFilters): URLSearchParams {
  return createSearchParams(workspaceFeedFilterUpdates(filters));
}

export function workspaceFeedFilterSearchParams(current: URLSearchParams, filters: WorkspaceFeedFilters): URLSearchParams {
  return updateSearchParams(current, workspaceFeedFilterUpdates(filters));
}

/** Conservative cross-file rollup state; disagreeing files are reported as mixed, never masked. */
export type WorkspaceFeedSourceSummaryState = FeedCoverageState | 'mixed';

/**
 * Source states across the authorized preview. Reads every file's coverage
 * for the source: none -> unavailable, all equal -> that state, otherwise
 * mixed. No strongest-state masking.
 */
export function workspaceFeedSourceStates(files: readonly WorkspaceFeedFile[]): Map<FeedSource, WorkspaceFeedSourceSummaryState> {
  const states = new Map<FeedSource, WorkspaceFeedSourceSummaryState>();
  for (const source of feedSourceKeys) {
    let seen: FeedCoverageState | null = null;
    let mixed = false;
    for (const file of files) for (const item of file.coverage) {
      if (item.source !== source) continue;
      if (seen === null) seen = item.state;
      else if (seen !== item.state) mixed = true;
    }
    states.set(source, mixed ? 'mixed' : seen ?? 'unavailable');
  }
  return states;
}

/** Per-file normalized language cell for one source, via the shared matrix contract. */
export function workspaceFeedSourceCell(
  file: Pick<WorkspaceFeedFile, 'coverage'> | undefined,
  source: FeedSource,
  language: FeedCoverageLanguage,
): FeedCoverageCell {
  return feedCoverageCell(file?.coverage.find(item => item.source === source), language);
}

/** Sources that can honestly be offered as connected filters: covered/partial or carrying rows. */
export function workspaceFeedConnectedSources(
  files: readonly WorkspaceFeedFile[], rows: readonly Pick<WorkspaceFeedRow, 'source'>[] = [],
) {
  const states = workspaceFeedSourceStates(files);
  const present = new Set(rows.map(row => row.source));
  return feedSourceKeys.filter(source => {
    const state = states.get(source);
    return state === 'covered' || state === 'partial' || present.has(source);
  });
}

function relevanceRank(row: Pick<WorkspaceFeedRow, 'saved' | 'tracked' | 'matchReasons'>) {
  if (row.saved || row.tracked || row.matchReasons.includes('structural-link')) return 3;
  if (row.matchReasons.includes('term')) return 2;
  if (row.matchReasons.includes('question')) return 1;
  return 0;
}

/** Locale-independent code-unit order so sorting is identical in every runtime. */
export function compareWorkspaceFeedText(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Explicit deterministic sort key: updated date, relevance, exact date, title, file, key. */
export type WorkspaceFeedRowUpdatedSortKey = {
  updatedDate: string | null;
  relevance: number;
  exactDate: string;
  title: string;
  fileTitle: string;
  fileId: string;
  recordKey: string;
};

export function workspaceFeedRowUpdatedSortKey(row: WorkspaceFeedRow): WorkspaceFeedRowUpdatedSortKey {
  return {
    updatedDate: workspaceFeedRowUpdatedDate(row),
    relevance: relevanceRank(row),
    exactDate: row.meta.date ?? '',
    title: row.title,
    fileTitle: row.fileTitle,
    fileId: row.fileId,
    recordKey: row.recordKey,
  };
}

/**
 * Newest source-reported updated date first; undated records stay after dated
 * ones. Ties prefer saved/tracked/linked records, then exact raw date, title,
 * file title, file id and record key, all in locale-independent code-unit
 * order, so every bounded preview/filter/refresh path is deterministic.
 */
export function compareWorkspaceFeedUpdatedSortKeys(
  left: WorkspaceFeedRowUpdatedSortKey, right: WorkspaceFeedRowUpdatedSortKey,
) {
  if (left.updatedDate !== right.updatedDate) {
    if (!left.updatedDate) return 1;
    if (!right.updatedDate) return -1;
    return compareWorkspaceFeedText(right.updatedDate, left.updatedDate);
  }
  return right.relevance - left.relevance
    || compareWorkspaceFeedText(right.exactDate, left.exactDate)
    || compareWorkspaceFeedText(left.title, right.title)
    || compareWorkspaceFeedText(left.fileTitle, right.fileTitle)
    || compareWorkspaceFeedText(left.fileId, right.fileId)
    || compareWorkspaceFeedText(left.recordKey, right.recordKey);
}

export function compareWorkspaceFeedRows(left: WorkspaceFeedRow, right: WorkspaceFeedRow) {
  return compareWorkspaceFeedUpdatedSortKeys(
    workspaceFeedRowUpdatedSortKey(left), workspaceFeedRowUpdatedSortKey(right));
}

/** Trimmed watch term to store for a dismissal; empty when criteria supply no usable term. */
export function workspaceFeedDismissalTerm(
  criteria: { termEn: string; termFr: string } | null | undefined,
  rowLanguage: 'en' | 'fr' | null | undefined,
  uiLanguage: 'en' | 'fr',
): string {
  const candidates = [
    rowLanguage === 'fr' ? criteria?.termFr : rowLanguage === 'en' ? criteria?.termEn : undefined,
    uiLanguage === 'fr' ? criteria?.termFr : criteria?.termEn,
    uiLanguage === 'fr' ? criteria?.termEn : criteria?.termFr,
  ];
  for (const candidate of candidates) {
    const term = candidate?.trim() ?? '';
    if (!term) continue;
    return term.length > 300 ? '' : term;
  }
  return '';
}

export function workspaceFeedRowMatchesFilters(row: WorkspaceFeedRow, filters: WorkspaceFeedFilters) {
  if (filters.fileId !== 'all' && row.fileId !== filters.fileId) return false;
  if (filters.source !== 'all' && row.source !== filters.source) return false;
  if (filters.language !== 'all' && row.meta.language !== filters.language) return false;
  if (filters.flag !== 'all' && !row.flags.includes(filters.flag)) return false;
  if (filters.saved === 'saved' && !row.saved) return false;
  if (filters.saved === 'tracked' && !row.tracked) return false;
  const date = workspaceFeedRowDate(row);
  if (filters.from && (!date || date < filters.from)) return false;
  if (filters.to && (!date || date > filters.to)) return false;
  return true;
}

export function filterWorkspaceFeedRows(rows: readonly WorkspaceFeedRow[], filters: WorkspaceFeedFilters) {
  return rows.filter(row => workspaceFeedRowMatchesFilters(row, filters));
}

export function activeWorkspaceFeedFilterCount(filters: WorkspaceFeedFilters) {
  return Object.values(workspaceFeedFilterUpdates(filters)).filter(value => value !== null).length;
}
