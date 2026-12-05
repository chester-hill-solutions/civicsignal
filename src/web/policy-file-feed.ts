import { z } from 'zod';
import { normalizeForSearch } from '../text';

export const feedSourceKeys = [
  'committee', 'committee-report', 'hansard', 'gazette', 'evidence', 'note',
  'bill', 'consultation', 'publication', 'funding', 'written-question',
] as const;
export type FeedSource = typeof feedSourceKeys[number];

export const feedCoverageStates = ['covered', 'partial', 'not-covered', 'unavailable'] as const;
export type FeedCoverageState = typeof feedCoverageStates[number];
export type FeedCoverage = { source: FeedSource; state: FeedCoverageState; note?: string };

export const readerContentStates = ['excerpt', 'full', 'metadata-only', 'unavailable'] as const;
export type ReaderContentState = typeof readerContentStates[number];

export const feedMatchReasons = ['saved', 'term', 'question', 'study-link', 'structural-link', 'flagged', 'excluded'] as const;
export type FeedMatchReason = typeof feedMatchReasons[number];

export const feedGroups = ['changed', 'flagged', 'coming-up', 'all'] as const;
export const feedRelevanceGroups = ['likely', 'passing'] as const;
export type FeedRelevanceGroup = typeof feedRelevanceGroups[number];
export type FeedGroup = typeof feedGroups[number];

export const feedFlagKeys = ['priority', 'review', 'follow-up', 'irrelevant'] as const;
export type FeedFlag = typeof feedFlagKeys[number];

export type FeedMeta = { type: string; subtype?: string; body?: string; date?: string; language?: 'en' | 'fr'; saved?: boolean;
  chamber?: 'house' | 'senate'; speaker?: string; sitting?: string; committee?: string; committeeCode?: string;
  study?: string; meeting?: string; time?: string; reportNumber?: string; deadline?: string; deadlineAt?: string;
  officialUrl?: string };
export type FeedRecord = {
  recordKey: string;
  source: FeedSource;
  kind: string;
  title: string;
  meta: FeedMeta;
  matchReasons: FeedMatchReason[];
  excludedBy?: string;
  hiddenExclusionCount: number;
  flags: FeedFlag[];
  saved: boolean;
  tracked: boolean;
  excerpt?: string;
  reader: { path: string; contentState: ReaderContentState };
};

export const feedRecordSchema = z.object({
  recordKey: z.string().min(1).max(300), source: z.enum(feedSourceKeys), kind: z.string().min(1).max(80),
  title: z.string().min(1), meta: z.object({ type: z.string().min(1), subtype: z.string().optional(), body: z.string().optional(),
    date: z.string().optional(), language: z.enum(['en', 'fr']).optional(), saved: z.boolean().optional(),
    chamber: z.enum(['house', 'senate']).optional(), speaker: z.string().optional(), sitting: z.string().optional(),
    committee: z.string().optional(), committeeCode: z.string().optional(), study: z.string().optional(),
    meeting: z.string().optional(), time: z.string().optional(), reportNumber: z.string().optional(),
    deadline: z.string().optional(), deadlineAt: z.iso.datetime().optional(),
    officialUrl: z.string().optional() }),
  matchReasons: z.array(z.enum(feedMatchReasons)), excludedBy: z.string().optional(),
  flags: z.array(z.enum(feedFlagKeys)).default([]), saved: z.boolean(), tracked: z.boolean(), excerpt: z.string().optional(),
  reader: z.object({ path: z.string(), contentState: z.enum(readerContentStates) }),
});

export const feedResponseSchema = z.object({
  records: z.array(feedRecordSchema).max(50),
  coverage: z.array(z.object({ source: z.enum(feedSourceKeys), state: z.enum(feedCoverageStates), note: z.string().optional() })),
  hiddenExclusionCount: z.number().int().nonnegative(),
  checkedAt: z.iso.datetime().nullable(),
});


function stemWord(word: string) {
  if (word.length > 5 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

export function termStems(value: string) {
  return normalizeForSearch(value).split(/[^a-z0-9]+/u).filter(Boolean).map(stemWord);
}

export function containsTermStem(text: string, term: string) {
  const reader = termStems(text);
  const wanted = termStems(term);
  if (!wanted.length) return false;
  if (wanted.length > reader.length) return false;
  for (let start = 0; start <= reader.length - wanted.length; start += 1) {
    if (wanted.every((word, offset) => reader[start + offset] === word)) return true;
  }
  return false;
}

export function relevanceFor(record: FeedRecord, term: string): FeedRelevanceGroup {
  // A Gazette watch term is the file's own search criterion, not a found
  // record: it never counts as likely-related merely because its title is the term.
  if (record.source === 'gazette' && record.recordKey.startsWith('gazette-term:')) return 'passing';
  if (record.saved || record.tracked || record.matchReasons.includes('structural-link') || record.flags.some(flag => flag !== 'irrelevant')) return 'likely';
  if (term && [record.title, record.meta.study ?? ''].some(value => containsTermStem(value, term))) return 'likely';
  return 'passing';
}

export function passingTag(record: FeedRecord) {
  return record.matchReasons.includes('term') ? 'term-only' as const : 'one-mention' as const;
}

export type FeedGroupResult = { group: FeedGroup; records: FeedRecord[]; total?: number; hasMore?: boolean };
export type FeedCoverageSummary = { coverage: FeedCoverage[]; checkedAt: string | null };

export const feedFilterSchema = z.object({
  type: z.enum(['all', ...feedSourceKeys]).default('all'),
  committee: z.string().trim().max(120).default(''),
  language: z.enum(['all', 'en', 'fr']).default('all'),
  from: z.string().trim().max(10).default(''),
  to: z.string().trim().max(10).default(''),
  flag: z.enum(['all', ...feedFlagKeys]).default('all'),
  saved: z.enum(['all', 'saved', 'tracked']).default('all'),
  includeExcluded: z.boolean().default(false),
});
export type FeedFilters = z.infer<typeof feedFilterSchema>;

const filterKeys = Object.keys(feedFilterSchema.shape) as (keyof FeedFilters)[];

export function readFeedFilters(params: URLSearchParams): FeedFilters {
  return feedFilterSchema.parse({
    type: params.get('type') ?? undefined,
    committee: params.get('committee') ?? undefined,
    language: params.get('language') ?? undefined,
    from: params.get('from') ?? undefined,
    to: params.get('to') ?? undefined,
    flag: params.get('flag') ?? undefined,
    saved: params.get('saved') ?? undefined,
    includeExcluded: params.get('excluded') === '1',
  });
}

export function feedFilterParams(filters: FeedFilters): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of filterKeys) {
    const value = filters[key];
    if (key === 'type' && value === 'all') continue;
    if (key === 'committee' && value === '') continue;
    if (key === 'language' && value === 'all') continue;
    if ((key === 'from' || key === 'to') && value === '') continue;
    if (key === 'flag' && value === 'all') continue;
    if (key === 'saved' && value === 'all') continue;
    if (key === 'includeExcluded') { if (value === true) params.set('excluded', '1'); continue; }
    params.set(key, String(value));
  }
  return params;
}

export function defaultFeedCoverage(): FeedCoverage[] {
  return [
    { source: 'committee', state: 'not-covered', note: 'Committee corpus is staged, but the preview API is not connected yet.' },
    { source: 'committee-report', state: 'not-covered', note: 'Committee reports are staged, but the preview API is not connected yet.' },
    { source: 'hansard', state: 'not-covered', note: 'The 45-1 House and Senate Hansard corpus is absent from the deployed database.' },
    { source: 'gazette', state: 'partial', note: 'Saved Gazette references only until the preview API reports a checked regular Parts I–II range. Extras, supplements and Part III are not checked.' },
    { source: 'evidence', state: 'covered' },
    { source: 'note', state: 'covered' },
    { source: 'bill', state: 'not-covered' },
    { source: 'consultation', state: 'not-covered' },
    { source: 'publication', state: 'not-covered' },
    { source: 'funding', state: 'not-covered' },
    { source: 'written-question', state: 'not-covered' },
  ];
}

export const upcomingWindowMs = 14 * 24 * 60 * 60 * 1000;

export function upcomingRecordKeys(rows: readonly FeedRecord[], now: number) {
  return rows.filter(record => {
    if (!['committee', 'committee-report'].includes(record.source)) return false;
    if (record.kind !== 'meeting' && !record.meta.deadlineAt) return false;
    const value = record.meta.deadlineAt ?? record.meta.date;
    const at = value ? Date.parse(value) : Number.NaN;
    return Number.isFinite(at) && at >= now && at <= now + upcomingWindowMs;
  }).map(record => record.recordKey);
}

export function coverageFor(coverage: readonly FeedCoverage[], source: FeedSource) {
  return coverage.find(item => item.source === source)?.state ?? 'unavailable';
}

export function feedState(coverage: readonly FeedCoverage[], recordCount: number, hasCriteria: boolean) {
  if (!hasCriteria) return 'no-criteria' as const;
  if (recordCount > 0) return coverage.some(item => item.state !== 'covered') ? 'partial' as const : 'covered' as const;
  if (coverage.some(item => item.state === 'not-covered' || item.state === 'unavailable')) return 'partial' as const;
  return 'empty' as const;
}
