import { z } from 'zod';
import { CONSULTATION_ATTRIBUTIONS, ConsultationFeedMetadataSchema, type ConsultationFeedMetadata } from '../corpora/consultations';
import { detailsByCollection, keyPattern, ParliamentEdition, ParliamentSession } from '../corpora/parliament-catalogue';
import { normalizeForSearch } from '../text';
import { billEvidenceOfficialUrl, billEvidenceSourceId } from './policy-source-evidence';

export { ConsultationFeedMetadataSchema as consultationFeedMetadataSchema };
export type { ConsultationFeedMetadata };

export { billEvidenceOfficialUrl as billFeedOfficialUrl };

export const feedSourceKeys = [
  'committee', 'committee-report', 'hansard', 'gazette', 'evidence', 'note',
  'bill', 'consultation', 'publication', 'funding', 'written-question',
] as const;
export type FeedSource = typeof feedSourceKeys[number];

export const feedCoverageStates = ['covered', 'partial', 'not-covered', 'unavailable'] as const;
export type FeedCoverageState = typeof feedCoverageStates[number];

/**
 * Additive S9 source × language coverage matrix contract.
 *
 * Matrix states and reasons are closed vocabularies so a cell never carries
 * raw SQL/operator prose. Legacy aggregate `state`/`note` remain on
 * FeedCoverage for older clients but must not be used to fabricate cells.
 */
export const feedCoverageMatrixStates = ['checked', 'partial', 'failed', 'unavailable', 'not-checked', 'not-configured', 'not-connected', 'not-retained', 'unknown'] as const;
export type FeedCoverageMatrixState = typeof feedCoverageMatrixStates[number];
export const feedCoverageReasonCodes = ['configured-checked', 'partial-source-window', 'failed-attempt', 'metadata-only-gaps', 'missing-language-terms', 'no-observation', 'producer-language-not-reported', 'staged-not-connected', 'preview-disabled', 'no-retained-inventory', 'storage-unavailable', 'truncated-read', 'unknown'] as const;
export type FeedCoverageReasonCode = typeof feedCoverageReasonCodes[number];
export type FeedCoverageLanguage = 'en' | 'fr';
export type FeedCoverageCell = {
  state: FeedCoverageMatrixState;
  reason?: FeedCoverageReasonCode;
  coverageThrough?: string | null;
  runComplete?: boolean;
  knownGapCount?: number;
};
export type FeedCoverageLanguages = Partial<Record<FeedCoverageLanguage, FeedCoverageCell>>;
export type FeedCoverage = { source: FeedSource; state: FeedCoverageState; note?: string; languages?: FeedCoverageLanguages };

export const feedCoverageCellSchema = z.strictObject({
  state: z.enum(feedCoverageMatrixStates),
  reason: z.enum(feedCoverageReasonCodes).optional(),
  coverageThrough: z.iso.date().nullable().optional(),
  runComplete: z.boolean().optional(),
  knownGapCount: z.number().int().nonnegative().optional(),
});

export const feedCoverageLanguagesSchema = z.object({
  en: feedCoverageCellSchema.optional(),
  fr: feedCoverageCellSchema.optional(),
});

export const feedCoverageItemSchema = z.object({
  source: z.enum(feedSourceKeys),
  state: z.enum(feedCoverageStates),
  note: z.string().optional(),
  languages: feedCoverageLanguagesSchema.optional(),
});

/**
 * Normalized language cell for a coverage item. Missing cells become
 * unknown/producer-language-not-reported; aggregate state is never inferred
 * into a language cell.
 */
export function feedCoverageCell(item: Pick<FeedCoverage, 'languages'> | undefined,
  language: FeedCoverageLanguage): FeedCoverageCell {
  return item?.languages?.[language] ?? { state: 'unknown', reason: 'producer-language-not-reported' };
}

/** Both en and fr cells for every coverage item, normalized through feedCoverageCell. */
export function feedCoverageMatrixCells(coverage: readonly FeedCoverage[]): Array<{
  source: FeedSource; language: FeedCoverageLanguage; cell: FeedCoverageCell;
}> {
  const languages: readonly FeedCoverageLanguage[] = ['en', 'fr'];
  return coverage.flatMap(item => languages.map(language => ({
    source: item.source, language, cell: feedCoverageCell(item, language),
  })));
}

/**
 * True only when the matrix is non-empty and every cell is explicitly
 * checked. Any other state (including unknown from missing cells) blocks
 * all-clear. Accepts plain cells or { cell } entries.
 */
export function feedCoverageMatrixAllClear(
  cells: readonly FeedCoverageCell[] | readonly { cell: FeedCoverageCell }[],
): boolean {
  if (!cells.length) return false;
  return (cells as readonly (FeedCoverageCell | { cell: FeedCoverageCell })[]).every(entry => {
    const cell = 'cell' in entry ? entry.cell : entry;
    return cell.state === 'checked';
  });
}

/** Build both language cells for a producer; unconfigured languages are always not-configured. */
export function feedCoverageLanguagesFor(
  configured: readonly FeedCoverageLanguage[],
  cellFor: (language: FeedCoverageLanguage) => FeedCoverageCell,
): FeedCoverageLanguages {
  const configuredSet = new Set(configured);
  const resolve = (language: FeedCoverageLanguage): FeedCoverageCell => configuredSet.has(language)
    ? cellFor(language) : { state: 'not-configured', reason: 'missing-language-terms' };
  return { en: resolve('en'), fr: resolve('fr') };
}

export const feedObservationSchema = z.object({
  outcome: z.enum(['unknown', 'failed', 'partial', 'success']),
  attemptedAt: z.iso.datetime().nullable(),
  lastSuccessAt: z.iso.datetime().nullable(),
  coverageThrough: z.iso.date().nullable(),
  latestDocumentAt: z.iso.date().nullable(),
  monitoredLanguages: z.array(z.enum(['en', 'fr'])),
  /**
   * Additive read-time signal for a transient preview-fetch failure. When
   * true, outcome/lastSuccessAt/attemptedAt still describe the durable
   * observation (prior outcome preserved; attemptedAt is the latest attempt)
   * and coverage must not be treated as an all-clear. Absent on normal reads.
   */
  previewUnavailable: z.boolean().optional(),
});
export type FeedObservation = z.infer<typeof feedObservationSchema>;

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

export const feedDeadlineStates = ['stated', 'not-stated'] as const;
export type FeedDeadlineState = typeof feedDeadlineStates[number];

export type FeedMeta = { type: string; subtype?: string; body?: string; date?: string; language?: 'en' | 'fr'; saved?: boolean;
  chamber?: 'house' | 'senate'; speaker?: string; sitting?: string; committee?: string; committeeCode?: string;
  study?: string; meeting?: string; time?: string; reportNumber?: string; deadline?: string; deadlineAt?: string;
  // Phase-5 emission-boundary normalization (see normalizeFeedRecordDates):
  // dateISO is meta.date reduced to an ISO calendar date; deadlineDateISO is
  // the ISO calendar date of a stated deadline. Both are derived only from
  // source-stated values — never inferred from titles or neighbouring rows.
  dateISO?: string; deadlineDateISO?: string;
  // Present only on action-bearing kinds whose source deadline field was
  // actually examined (committee calls; live Gazette records with a
  // consultation-deadline column). Absent on every other kind AND when the
  // source deadline was not checked: unavailable is absence, never
  // "not-stated". Gazette supplements carry no consultation-deadline field
  // in their schema, so they stay absent until source evidence exists.
  deadlineState?: FeedDeadlineState;
  officialUrl?: string };

/**
 * Rights attribution already present on a source record's meta.body.
 * Only sources whose body is a rights/licence notice are carried; other
 * sources use body for non-rights metadata and must not be mislabelled.
 */
export function feedAttributionFor(source: FeedSource, meta: Pick<FeedMeta, 'body'>): string | undefined {
  if (source !== 'funding' && source !== 'consultation') return undefined;
  if (typeof meta.body !== 'string') return undefined;
  const notice = meta.body.replace(/\s+/gu, ' ').trim();
  if (!notice || notice.length > 4000) return undefined;
  return notice;
}

export type FeedAttributionSegment = { kind: 'text' | 'link'; value: string; href?: string };

function isSafeHttpsHref(value: string) {
  if (!/^https:\/\/[^/?#@]+(?:[/?#]|$)/iu.test(value) || /[\s\p{Cc}\p{Cf}\\]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}

/** Split a rights notice into readable sentences, turning bare HTTPS URLs into links. */
export function feedAttributionSentences(attribution: string | undefined | null): FeedAttributionSegment[][] {
  if (!attribution) return [];
  const notice = attribution.replace(/\s+/gu, ' ').trim();
  if (!notice) return [];
  const sentences = notice.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{Lt}])/u).filter(Boolean);
  return sentences.map(sentence => {
    const segments: FeedAttributionSegment[] = [];
    const pattern = /https:\/\/[^\s<>"']+/gu;
    let last = 0;
    for (const match of sentence.matchAll(pattern)) {
      const start = match.index ?? 0;
      let url = match[0];
      const trailing = /[.,;:)\]]+$/u.exec(url)?.[0] ?? '';
      if (trailing) url = url.slice(0, -trailing.length);
      if (start > last) segments.push({ kind: 'text', value: sentence.slice(last, start) });
      if (isSafeHttpsHref(url)) segments.push({ kind: 'link', value: url, href: url });
      else segments.push({ kind: 'text', value: url });
      if (trailing) segments.push({ kind: 'text', value: trailing });
      last = start + match[0].length;
    }
    if (last < sentence.length) segments.push({ kind: 'text', value: sentence.slice(last) });
    return segments.filter(segment => segment.value.length > 0);
  }).filter(segments => segments.length > 0);
}

const billFeedMetadataSchema = z.object({
  session: ParliamentSession, key: ParliamentEdition.shape.key.regex(keyPattern('bills')),
  legisInfoId: detailsByCollection.bills.shape.legisInfoId, status: detailsByCollection.bills.shape.status,
  firstReadingDate: ParliamentEdition.shape.date,
});

export function billFeedRecordKey(session: string, key: string, language: 'en' | 'fr') {
  return `bill:${billEvidenceSourceId(session, key)}:${language}`;
}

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
  /** Short-lived actor/file-scoped token for server-resolved eligible evidence only. */
  evidenceProof?: string;
  /** Canonical server-derived revision identity for explicit brief selection. */
  sourceKey?: string;
  /** Existing durable Gazette reference pointer; absent on opaque legacy keys. */
  gazetteEvent?: { position: number; nativeId: string; revisionId: string; language: 'en' | 'fr' };
  /** Retained LEGISinfo metadata for an exact language edition. */
  bill?: z.infer<typeof billFeedMetadataSchema>;
  /** D-08 metadata-only consultation catalogue fields for this language edition. */
  consultation?: ConsultationFeedMetadata;
  reader: { path: string; contentState: ReaderContentState };
};

function consultationRecordKeyMatches(recordKey: string, id: string, language: 'en' | 'fr') {
  const plain = `consultation:${id}:${language}`;
  if (plain.length <= 300) return recordKey === plain;
  return /^consultation:[a-f0-9]{64}$/u.test(recordKey);
}

type FeedRecordRefinementInput = {
  recordKey: string; source: FeedSource; kind: string; title: string;
  meta: { type: string; body?: string; language?: 'en' | 'fr'; officialUrl?: string; date?: string; dateISO?: string;
    deadline?: string; deadlineAt?: string; deadlineDateISO?: string; deadlineState?: FeedDeadlineState };
  excerpt?: string; consultation?: ConsultationFeedMetadata;
  reader: { contentState: ReaderContentState };
};

function refineConsultationRecord(record: FeedRecordRefinementInput, ctx: z.RefinementCtx) {
  const consultation = record.consultation;
  if (!consultation) return;
  const language = record.meta.language;
  const invalid = record.source !== 'consultation' || record.kind !== 'consultation' || !language
    || consultation.language !== language || consultation.title !== record.title
    || record.meta.officialUrl !== consultation.officialUrl
    || record.meta.body !== CONSULTATION_ATTRIBUTIONS[consultation.language]
    || (consultation.startDate ?? undefined) !== (record.meta.date ?? undefined)
    || (consultation.startDate !== null && record.meta.dateISO !== undefined
      && record.meta.dateISO !== consultation.startDate)
    || (consultation.startDate === null && record.meta.dateISO !== undefined)
    || (consultation.endDate !== null
      ? record.meta.deadline !== consultation.endDate || record.meta.deadlineAt !== undefined
        || record.meta.deadlineDateISO !== consultation.endDate || record.meta.deadlineState !== 'stated'
      : record.meta.deadline !== undefined || record.meta.deadlineAt !== undefined
        || record.meta.deadlineDateISO !== undefined || record.meta.deadlineState !== undefined)
    || record.excerpt !== undefined
    || record.reader.contentState !== 'metadata-only'
    || !consultationRecordKeyMatches(record.recordKey, consultation.id, consultation.language);
  if (invalid) {
    ctx.addIssue({ code: 'custom', path: ['consultation'],
      message: 'Expected an exact metadata-only Open Dialogue consultation edition.' });
  }
}

const feedRecordObject = z.object({
  recordKey: z.string().min(1).max(300), source: z.enum(feedSourceKeys), kind: z.string().min(1).max(80),
  title: z.string().min(1), meta: z.object({ type: z.string().min(1), subtype: z.string().optional(), body: z.string().optional(),
    date: z.string().optional(), language: z.enum(['en', 'fr']).optional(), saved: z.boolean().optional(),
    chamber: z.enum(['house', 'senate']).optional(), speaker: z.string().optional(), sitting: z.string().optional(),
    committee: z.string().optional(), committeeCode: z.string().optional(), study: z.string().optional(),
    meeting: z.string().optional(), time: z.string().optional(), reportNumber: z.string().optional(),
    deadline: z.string().optional(), deadlineAt: z.iso.datetime().optional(),
    dateISO: z.iso.date().optional(), deadlineDateISO: z.iso.date().optional(),
    deadlineState: z.enum(feedDeadlineStates).optional(),
    officialUrl: z.string().optional() }).superRefine((meta, ctx) => {
      if (meta.deadlineState === 'stated' && !meta.deadline && !meta.deadlineAt) {
        ctx.addIssue({ code: 'custom', path: ['deadlineState'],
          message: 'A stated deadline requires a source deadline or deadlineAt value.' });
      }
      if (meta.deadlineState === 'not-stated' && (meta.deadline || meta.deadlineAt || meta.deadlineDateISO)) {
        ctx.addIssue({ code: 'custom', path: ['deadlineState'],
          message: 'A not-stated deadline must not carry deadline values.' });
      }
    }),
  matchReasons: z.array(z.enum(feedMatchReasons)), excludedBy: z.string().optional(),
  flags: z.array(z.enum(feedFlagKeys)).default([]), saved: z.boolean(), tracked: z.boolean(), excerpt: z.string().optional(),
  evidenceProof: z.string().min(1).max(16_384).optional(), sourceKey: z.string().min(1).max(1500).optional(),
  gazetteEvent: z.object({ position: z.number().int().positive(), nativeId: z.string().min(1).max(500),
    revisionId: z.string().min(1).max(500), language: z.enum(['en', 'fr']) }).optional(),
  bill: billFeedMetadataSchema.optional(),
  consultation: ConsultationFeedMetadataSchema.optional(),
  reader: z.object({ path: z.string(), contentState: z.enum(readerContentStates) }),
});

export const feedRecordSchema = feedRecordObject.superRefine((record, ctx) => {
  refineConsultationRecord(record, ctx);
});

const apiFeedRecordSchema = feedRecordObject.omit({ evidenceProof: true, sourceKey: true, gazetteEvent: true })
  .superRefine((record, ctx) => {
    refineConsultationRecord(record, ctx);
    if (record.source !== 'bill' && !record.bill) return;
    const { bill, meta: { language, officialUrl, date, dateISO } } = record;
    if (record.source !== 'bill' || record.kind !== 'bill' || !bill || !language
      || record.recordKey !== billFeedRecordKey(bill.session, bill.key, language)
      || officialUrl !== billEvidenceOfficialUrl(bill.session, bill.key, language)
      || date !== (bill.firstReadingDate ?? undefined)
      || (dateISO !== undefined && dateISO !== bill.firstReadingDate)
      || record.excerpt !== undefined || record.reader.contentState !== 'metadata-only') {
      ctx.addIssue({ code: 'custom', path: ['bill'], message: 'Expected an exact metadata-only LEGISinfo edition.' });
    }
  });

export const feedResponseSchema = z.object({
  records: z.array(apiFeedRecordSchema).max(50),
  coverage: z.array(feedCoverageItemSchema),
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
    { source: 'gazette', state: 'partial', note: 'Saved Gazette references only until the API reports a checked Gazette range. Part III is not term-checked in this feed.' },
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

// --- Phase-5 emission-boundary date normalization -------------------------
// meta.date is emitted by many producers in several shapes (ISO date,
// ISO datetime, a YYYY-MM-DD extracted from a title, English/French
// long-form). isoDateOnly reduces the recognized shapes to an ISO calendar
// date; anything else stays uncounted rather than guessed. Timezone-aware
// datetimes take their UTC calendar date; naive datetimes take their stated
// date prefix. This is deterministic in every runtime (no local-TZ drift).

const frenchMonthNumbers: Record<string, number> = {
  janvier: 0, fevrier: 1, mars: 2, avril: 3, mai: 4, juin: 5, juillet: 6,
  aout: 7, septembre: 8, octobre: 9, novembre: 10, decembre: 11,
};
const englishMonthNumbers: Record<string, number> = {
  january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6,
  august: 7, september: 8, october: 9, november: 10, december: 11,
};

function validISODate(year: number, month: number, day: number): string | undefined {
  if (!Number.isInteger(year) || month < 0 || month > 11 || day < 1 || day > 31) return undefined;
  const date = new Date(Date.UTC(year, month, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return undefined;
  return date.toISOString().slice(0, 10);
}

export function isoDateOnly(value: string | undefined | null): string | undefined {
  if (!value) return undefined;
  const text = value.trim();
  if (!text) return undefined;
  const iso = /^(\d{4})-(\d{2})-(\d{2})(.*)$/u.exec(text);
  if (iso) {
    const plain = validISODate(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    if (!plain) return undefined;
    const rest = iso[4] ?? '';
    if (!/^T\d{2}:\d{2}/u.test(rest)) return plain;
    if (/(?:Z|[+-]\d{2}:?\d{2})$/u.test(rest.trim())) {
      const at = Date.parse(text);
      return Number.isFinite(at) ? new Date(at).toISOString().slice(0, 10) : undefined;
    }
    return plain;
  }
  const french = /(\d{1,2})\s+([\p{L}']+)\s+(\d{4})/iu.exec(text);
  if (french) {
    const monthName = (french[2] ?? '').normalize('NFD').replace(/[\u0300-\u036f]/gu, '').toLowerCase();
    const month = frenchMonthNumbers[monthName];
    if (month !== undefined) return validISODate(Number(french[3]), month, Number(french[1]));
  }
  const english = /(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})/iu.exec(text);
  if (english) {
    const month = englishMonthNumbers[(english[1] ?? '').toLowerCase()];
    if (month !== undefined) return validISODate(Number(english[3]), month, Number(english[2]));
  }
  return undefined;
}

export function addISODateDays(isoDate: string, days: number): string | undefined {
  const plain = isoDateOnly(isoDate);
  if (!plain || !Number.isInteger(days)) return undefined;
  const at = Date.parse(plain + 'T00:00:00Z');
  return Number.isFinite(at) ? new Date(at + days * 86_400_000).toISOString().slice(0, 10) : undefined;
}

function torontoISODate(instant: string): string | undefined {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto',
      year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(instant));
    const part = (type: string) => parts.find(item => item.type === type)?.value;
    const year = part('year'), month = part('month'), day = part('day');
    return year && month && day ? validISODate(Number(year), Number(month) - 1, Number(day)) : undefined;
  } catch { return undefined; }
}

/** ISO calendar date of a stated deadline, from its source text or instant. */
export function deadlineDateISOFor(meta: Pick<FeedMeta, 'deadline' | 'deadlineAt'>): string | undefined {
  return isoDateOnly(meta.deadline) ?? (meta.deadlineAt
    ? torontoISODate(meta.deadlineAt) ?? isoDateOnly(meta.deadlineAt) : undefined);
}

/**
 * Deadline fields for a producer that examined a source deadline field.
 * examined=false means the deadline was not checked (source unavailable or
 * not extracted): emit no deadlineState at all, never "not-stated".
 */
export function feedDeadlineMeta(input: { text?: string | null; at?: string | null; examined: boolean }):
  Pick<FeedMeta, 'deadline' | 'deadlineAt' | 'deadlineState' | 'deadlineDateISO'> {
  const deadline = input.text?.trim() ? input.text : undefined;
  const at = input.at?.trim() && Number.isFinite(Date.parse(input.at)) ? input.at : undefined;
  if (deadline || at) return { deadline, deadlineAt: at, deadlineState: 'stated',
    deadlineDateISO: deadlineDateISOFor({ deadline, deadlineAt: at }) };
  if (!input.examined) return {};
  return { deadlineState: 'not-stated' };
}

/**
 * The single emission boundary for record dates: fill dateISO, and derive
 * deadlineState/deadlineDateISO from source-stated deadline values already
 * on the row. Idempotent; never invents a deadline or a date.
 */
export function normalizeFeedRecordDates(record: FeedRecord): FeedRecord {
  const meta = { ...record.meta };
  const dateISO = isoDateOnly(meta.date) ?? meta.dateISO;
  if (dateISO !== undefined) meta.dateISO = dateISO; else delete meta.dateISO;
  if (!meta.deadlineState && (meta.deadline || meta.deadlineAt)) meta.deadlineState = 'stated';
  if (meta.deadlineState === 'stated') {
    meta.deadlineDateISO = meta.deadlineDateISO ?? deadlineDateISOFor(meta);
  } else if (meta.deadlineState === 'not-stated') {
    meta.deadline = undefined; meta.deadlineAt = undefined; meta.deadlineDateISO = undefined;
  }
  return { ...record, meta };
}

/**
 * Truthful updated ordering key for a source record: the source-reported
 * metadata date reduced to an ISO calendar date. Feed records carry no
 * stored pipeline/check/updated-at timestamp; this source publication,
 * event, deadline or note date is the only available update-date signal and
 * is never a first-seen or check time. Returns null when no date was stated.
 */
export function feedRecordUpdatedDate(record: Pick<FeedRecord, 'meta'>): string | null {
  return record.meta.dateISO ?? isoDateOnly(record.meta.date) ?? null;
}

export function latestFeedDateISO(rows: readonly FeedRecord[]): string | undefined {
  let latest: string | undefined;
  for (const row of rows) {
    const dateISO = row.meta.dateISO ?? isoDateOnly(row.meta.date);
    if (dateISO && (!latest || dateISO > latest)) latest = dateISO;
  }
  return latest;
}

// --- Phase-5 deterministic week-change ------------------------------------
// Publication-date novelty only, mirroring procurement watch semantics
// (src/procurement/chain.ts buildWatchView): a per-user Reviewed baseline,
// window membership/strict-after asymmetry at day granularity, date-string
// comparison. Feed records are immutable publications with no per-record
// changedAt, so v1 emits "new" only — never "changed". No change journal:
// this is a pure aggregation over the rows the feed already returns.
// Input rows are the caller's classified scope (Likely + Passing, matching
// the UI); dismissals are excluded here by record key.

export const feedWeekChangeStates = ['new', 'quiet', 'partial-coverage', 'unavailable', 'no-criteria'] as const;
export type FeedWeekChangeState = typeof feedWeekChangeStates[number];

export const feedWeekChangeRecordSchema = z.object({
  recordKey: z.string().min(1).max(300), source: z.enum(feedSourceKeys), kind: z.string().min(1).max(80),
  title: z.string().min(1), dateISO: z.iso.date(), unread: z.boolean(),
});
export type FeedWeekChangeRecord = z.infer<typeof feedWeekChangeRecordSchema>;

export const feedWeekChangeSchema = z.object({
  contract: z.literal('civicsignal.policy-file.week-change.v1'),
  state: z.enum(feedWeekChangeStates),
  count: z.number().int().nonnegative(),
  usingBaseline: z.boolean(),
  baseline: z.iso.date().nullable(), reviewedAt: z.iso.date().nullable(),
  since: z.iso.date().nullable(), until: z.iso.date().nullable(),
  // A real check instant, or a date-only latest-record fallback.
  checkedAt: z.iso.datetime().or(z.iso.date()).nullable(),
  undatedCount: z.number().int().nonnegative(),
  dismissedCount: z.number().int().nonnegative(),
  unavailableSources: z.array(z.enum(feedSourceKeys)),
  coverage: z.array(feedCoverageItemSchema),
  records: z.array(feedWeekChangeRecordSchema),
});
export type FeedWeekChange = z.infer<typeof feedWeekChangeSchema>;

export type FeedWeekChangeOptions = {
  /** Per-user-per-file Reviewed baseline (ISO date or datetime). */
  reviewedAt?: string | null;
  /** Alias for reviewedAt, for callers that already speak of a baseline. */
  baseline?: string | null;
  checkedAt?: string | null;
  /** Record keys dismissed for the current term; excluded from the count. */
  dismissedRecordKeys?: readonly string[];
  hasCriteria?: boolean;
  /** Clock injection for tests; defaults to checkedAt, then latest record date. */
  now?: string;
};

export function buildFeedWeekChange(rows: readonly FeedRecord[], coverage: readonly FeedCoverage[],
  options: FeedWeekChangeOptions = {}): FeedWeekChange {
  const dismissed = new Set(options.dismissedRecordKeys ?? []);
  const baseline = isoDateOnly(options.baseline ?? options.reviewedAt) ?? null;
  const dated = (record: FeedRecord) => record.meta.dateISO ?? isoDateOnly(record.meta.date);
  const visible = rows.filter(record => !dismissed.has(record.recordKey));
  const latest = latestFeedDateISO(visible);
  const until = isoDateOnly(options.now) ?? isoDateOnly(options.checkedAt) ?? latest
    ?? isoDateOnly(new Date().toISOString()) ?? null;
  const since = baseline ?? (until ? addISODateDays(until, -6) ?? until : null);
  const inWindow = (dateISO: string) => since === null || until === null ? false
    : baseline !== null ? dateISO > baseline && dateISO <= until
    : dateISO >= since && dateISO <= until;
  const undatedCount = visible.filter(record => !dated(record)).length;
  const dismissedCount = rows.filter(record => {
    if (!dismissed.has(record.recordKey)) return false;
    const dateISO = dated(record);
    return dateISO ? inWindow(dateISO) : false;
  }).length;
  const unavailableSources = coverage
    .filter(item => item.state === 'not-covered' || item.state === 'unavailable').map(item => item.source);
  const checked = coverage.some(item => item.state === 'covered' || item.state === 'partial');
  if (options.hasCriteria === false) {
    return feedWeekChangeSchema.parse({ contract: 'civicsignal.policy-file.week-change.v1',
      state: 'no-criteria', count: 0, usingBaseline: baseline !== null, baseline, reviewedAt: baseline,
      since, until, checkedAt: options.checkedAt ?? null, undatedCount: 0, dismissedCount: 0,
      unavailableSources, coverage, records: [] });
  }
  const records = visible.flatMap(record => {
    const dateISO = dated(record);
    if (!dateISO || !inWindow(dateISO)) return [];
    return [{ recordKey: record.recordKey, source: record.source, kind: record.kind,
      title: record.title, dateISO, unread: true }];
  }).sort((a, b) => b.dateISO.localeCompare(a.dateISO) || a.recordKey.localeCompare(b.recordKey));
  const state: FeedWeekChangeState = !checked ? 'unavailable'
    : unavailableSources.length ? 'partial-coverage'
    : records.length ? 'new' : 'quiet';
  return feedWeekChangeSchema.parse({ contract: 'civicsignal.policy-file.week-change.v1',
    state, count: records.length, usingBaseline: baseline !== null, baseline, reviewedAt: baseline,
    since, until, checkedAt: options.checkedAt ?? null, undatedCount, dismissedCount,
    unavailableSources, coverage, records });
}
