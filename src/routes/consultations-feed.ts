import { AccessError } from '../access';
import {
  CONSULTATION_ATTRIBUTIONS, ConsultationFeedMetadataSchema,
  type ConsultationCoverage, type ConsultationFeedMetadata,
} from '../corpora/consultations';
import { normalizeForSearch } from '../text';
import type { Env } from '../types';
import { feedCoverageLanguagesFor, feedDeadlineMeta, isoDateOnly,
  type FeedCoverage, type FeedCoverageCell, type FeedCoverageLanguage, type FeedMeta, type FeedRecord } from '../web/policy-file-feed';
import { consultationHasBaseItemsTable, readConsultationCatalogueMeta, readConsultationCoverage } from './consultations';

export type ConsultationScope = { language: 'en' | 'fr'; term: string; exclusions: string[] };

type ConsultationCatalogueHead = { observedAt: string; revision: string };

type ConsultationEditionRow = {
  id: string;
  ownerOrg: string | null;
  registrationNumber: string | null;
  statusCode: string | null;
  startDate: string | null;
  endDate: string | null;
  institutionEn: string | null;
  institutionFr: string | null;
  statusLabelEn: string | null;
  statusLabelFr: string | null;
  titleEn: string | null;
  titleFr: string | null;
  profileKindEn: string | null;
  profileUrlEn: string | null;
  profileKindFr: string | null;
  profileUrlFr: string | null;
  observedAt: string | null;
  firstObservedAt: string | null;
  revision: number | null;
};

type ConsultationCandidate = {
  id: string;
  ownerOrg: string;
  registrationNumber: string;
  statusCode: string;
  title: string;
  issuer: string;
  status: string;
  profileKind: string;
  profileUrl: string | null;
  startDate: string | null;
  endDate: string | null;
  observedAt: string | null;
  firstObservedAt: string | null;
  revision: number | null;
};

type ValidConsultationEdition = ConsultationCandidate & { officialUrl: string };

type ConsultationSearchState = {
  head?: ConsultationCatalogueHead;
  coverage?: ConsultationCoverage;
  inventoryFailure?: 'no retained inventory' | 'retained snapshot could not be read';
  searchFailures: Set<string>;
  languageSearched: Partial<Record<FeedCoverageLanguage, boolean>>;
  invalid: number;
  seen: Set<string>;
};

type IndexedConsultation = { row: ConsultationEditionRow; haystack: string };
type ConsultationIndex = { en: IndexedConsultation[]; fr: IndexedConsultation[] };

/**
 * Short-lived per-isolate snapshot cache for the shared consultations
 * catalogue. Keyed by observedAt/revision so a new staged snapshot is picked
 * up immediately; it prevents a workspace feed page (one API request per
 * authorized file) from repeating the same full-catalogue reads concurrently.
 */
const SNAPSHOT_TTL_MS = 60_000;
type CachedPromise<T> = { expiresAt: number; promise: Promise<T> };
const coverageCache = new Map<string, CachedPromise<ConsultationCoverage>>();
const indexCache = new Map<string, CachedPromise<ConsultationIndex>>();

export function clearConsultationFeedCache() {
  coverageCache.clear();
  indexCache.clear();
}

function boundedCacheSet<T>(cache: Map<string, CachedPromise<T>>, key: string, value: CachedPromise<T>) {
  if (cache.size >= 8) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

function cachedSnapshot<T>(cache: Map<string, CachedPromise<T>>, key: string, load: () => Promise<T>) {
  const now = Date.now();
  const existing = cache.get(key);
  if (existing && existing.expiresAt > now) return existing.promise;
  const promise = load().catch(error => { cache.delete(key); throw error; });
  boundedCacheSet(cache, key, { expiresAt: now + SNAPSHOT_TTL_MS, promise });
  return promise;
}

const typeLabels = { en: 'Consultation', fr: 'Consultation' } as const;

function textValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function sourceDate(value: unknown): string | null {
  const text = textValue(value);
  return text && /^\d{4}-\d{2}-\d{2}$/u.test(text) ? text : null;
}

function sourceRevision(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/u.test(value) ? Number(value) : Number.NaN;
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function officialConsultationUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (!/^https:\/\/[^/?#@]+(?:[/?#]|$)/iu.test(value) || /[\s\p{Cc}\p{Cf}\\]/u.test(value)) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? value : null;
  } catch { return null; }
}

export async function consultationRecordKey(id: string, language: 'en' | 'fr') {
  const key = `consultation:${id}:${language}`;
  if (key.length <= 300) return key;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${id}:${language}`));
  return 'consultation:' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function candidateFromRow(row: ConsultationEditionRow, language: 'en' | 'fr'): ConsultationCandidate {
  const english = language === 'en';
  return {
    id: textValue(row.id) ?? '',
    ownerOrg: textValue(row.ownerOrg) ?? '',
    registrationNumber: textValue(row.registrationNumber) ?? '',
    statusCode: textValue(row.statusCode) ?? '',
    title: textValue(english ? row.titleEn : row.titleFr) ?? '',
    issuer: textValue(english ? row.institutionEn : row.institutionFr) ?? textValue(row.ownerOrg) ?? '',
    status: textValue(english ? row.statusLabelEn : row.statusLabelFr) ?? textValue(row.statusCode) ?? '',
    profileKind: textValue(english ? row.profileKindEn : row.profileKindFr) ?? '',
    profileUrl: textValue(english ? row.profileUrlEn : row.profileUrlFr),
    startDate: sourceDate(row.startDate),
    endDate: sourceDate(row.endDate),
    observedAt: textValue(row.observedAt),
    firstObservedAt: textValue(row.firstObservedAt),
    revision: sourceRevision(row.revision),
  };
}

function validEdition(candidate: ConsultationCandidate): ValidConsultationEdition | null {
  if (!candidate.id || !candidate.ownerOrg || !candidate.registrationNumber
    || !candidate.title || !candidate.issuer || !candidate.status) return null;
  if (!/^[A-Z]{1,3}$/u.test(candidate.statusCode)) return null;
  if (!candidate.observedAt || !candidate.firstObservedAt || candidate.revision === null) return null;
  if (candidate.profileKind !== 'official') return null;
  const officialUrl = officialConsultationUrl(candidate.profileUrl);
  return officialUrl ? { ...candidate, officialUrl } : null;
}

function consultationFeedMetadata(edition: ValidConsultationEdition, language: 'en' | 'fr'): ConsultationFeedMetadata | null {
  const parsed = ConsultationFeedMetadataSchema.safeParse({
    id: edition.id,
    ownerOrg: edition.ownerOrg,
    registrationNumber: edition.registrationNumber,
    language,
    title: edition.title,
    issuer: edition.issuer,
    statusCode: edition.statusCode,
    status: edition.status,
    startDate: edition.startDate,
    endDate: edition.endDate,
    officialUrl: edition.officialUrl,
    sourceLinkKind: 'official',
    sourceLinkGap: false,
    observedAt: edition.observedAt,
    revision: edition.revision,
    firstObservedAt: edition.firstObservedAt,
  });
  return parsed.success ? parsed.data : null;
}

/** Metadata-only record: no description, submission, outcome report, participation notice or inferred deadline. */
async function consultationRecord(edition: ValidConsultationEdition, language: 'en' | 'fr',
  consultation: ConsultationFeedMetadata): Promise<FeedRecord> {
  const meta: FeedMeta = {
    type: typeLabels[language],
    subtype: `${edition.issuer} · ${edition.status}`,
    body: CONSULTATION_ATTRIBUTIONS[language],
    language,
    officialUrl: edition.officialUrl,
    ...(edition.startDate ? { date: edition.startDate } : {}),
    ...(edition.endDate ? feedDeadlineMeta({ text: edition.endDate, examined: false }) : {}),
  };
  return {
    recordKey: await consultationRecordKey(edition.id, language),
    source: 'consultation', kind: 'consultation', title: edition.title,
    meta, consultation,
    matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    reader: { path: '', contentState: 'metadata-only' },
  };
}

async function loadConsultationInventory(db: D1Database, state: ConsultationSearchState) {
  try {
    const raw = await readConsultationCatalogueMeta(db);
    const observedAt = textValue(raw.observedAt);
    const revision = textValue(raw.revision);
    if (!observedAt || !revision) throw new Error('Consultation catalogue metadata is incomplete.');
    const key = `${observedAt}|${revision}`;
    const coverage = await cachedSnapshot(coverageCache, key, () =>
      readConsultationCoverage(db, undefined, observedAt));
    state.head = { observedAt, revision };
    state.coverage = coverage;
  } catch (error) {
    state.inventoryFailure = error instanceof AccessError && error.code === 'UNSUPPORTED_COVERAGE'
      ? 'no retained inventory' : 'retained snapshot could not be read';
  }
}

type PreparedConsultationScope = ConsultationScope & { phrase: string };

/**
 * One bounded snapshot read for the whole consultations catalogue. The exact
 * metadata-only haystack stays authoritative in JS, so description-only
 * matches are discarded and never emitted or counted.
 */
async function loadConsultationRows(db: D1Database, useBase: boolean) {
  const alias = 'i';
  const registration = useBase
    ? `json_extract(${alias}.facts_json, '$.registrationNumber')`
    : `${alias}.registration_number`;
  const statusCode = useBase
    ? `json_extract(${alias}.facts_json, '$.statusCode')`
    : `${alias}.status_code`;
  const source = useBase
    ? `consultation_items ${alias} LEFT JOIN consultations_catalogues catalogue ON catalogue.source = 'canada'`
    : `consultations_records ${alias}`;
  const observedAt = useBase
    ? `COALESCE(${alias}.last_seen_before_removal, catalogue.observed_at)`
    : `${alias}.observed_at`;
  const result = await db.prepare(`SELECT ${alias}.id,
      ${alias}.owner_org AS ownerOrg, ${registration} AS registrationNumber, ${statusCode} AS statusCode,
      ${alias}.start_date AS startDate, ${alias}.end_date AS endDate,
      ${observedAt} AS observedAt, ${alias}.first_observed_at AS firstObservedAt, ${alias}.revision AS revision,
      json_extract(${alias}.facts_json, '$.institution.en') AS institutionEn,
      json_extract(${alias}.facts_json, '$.institution.fr') AS institutionFr,
      json_extract(${alias}.facts_json, '$.status.label.en') AS statusLabelEn,
      json_extract(${alias}.facts_json, '$.status.label.fr') AS statusLabelFr,
      json_extract(${alias}.facts_json, '$.editions.en.title') AS titleEn,
      json_extract(${alias}.facts_json, '$.editions.fr.title') AS titleFr,
      json_extract(${alias}.facts_json, '$.editions.en.profile.kind') AS profileKindEn,
      json_extract(${alias}.facts_json, '$.editions.en.profile.url') AS profileUrlEn,
      json_extract(${alias}.facts_json, '$.editions.fr.profile.kind') AS profileKindFr,
      json_extract(${alias}.facts_json, '$.editions.fr.profile.url') AS profileUrlFr
    FROM ${source}
    WHERE ${alias}.removed_at IS NULL
    ORDER BY ${alias}.start_date DESC, ${alias}.id`)
    .all<ConsultationEditionRow>();
  return result.results;
}

function haystackFor(row: ConsultationEditionRow, language: 'en' | 'fr') {
  const candidate = candidateFromRow(row, language);
  return normalizeForSearch([candidate.id, candidate.ownerOrg, candidate.registrationNumber,
    candidate.title, candidate.issuer, candidate.status, candidate.statusCode].join(' '));
}

function indexConsultations(rows: ConsultationEditionRow[]): ConsultationIndex {
  const index: ConsultationIndex = { en: [], fr: [] };
  for (const row of rows) {
    index.en.push({ row, haystack: haystackFor(row, 'en') });
    index.fr.push({ row, haystack: haystackFor(row, 'fr') });
  }
  return index;
}

async function collectConsultationScopes(
  db: D1Database, scopes: ConsultationScope[], state: ConsultationSearchState,
) {
  if (!state.head && !state.inventoryFailure) await loadConsultationInventory(db, state);
  if (!state.head || !state.coverage) return { records: [] as FeedRecord[], hidden: 0, searched: false };
  for (const scope of scopes) state.languageSearched[scope.language] = state.languageSearched[scope.language] ?? false;
  const prepared: PreparedConsultationScope[] = [];
  for (const scope of scopes) {
    const phrase = normalizeForSearch(scope.term);
    if (phrase) prepared.push({ ...scope, phrase });
  }
  if (!prepared.length) return { records: [] as FeedRecord[], hidden: 0, searched: true };
  let index: ConsultationIndex;
  try {
    const key = `${state.head.observedAt}|${state.head.revision}`;
    index = await cachedSnapshot(indexCache, key, async () => {
      const useBase = await consultationHasBaseItemsTable(db);
      return indexConsultations(await loadConsultationRows(db, useBase));
    });
  } catch {
    state.searchFailures.add('retained snapshot could not be read');
    return { records: [] as FeedRecord[], hidden: 0, searched: false };
  }
  const records: FeedRecord[] = [];
  let hidden = 0;
  for (const scope of prepared) {
    state.languageSearched[scope.language] = true;
    const excluded = scope.exclusions.map(normalizeForSearch).filter(Boolean);
    for (const entry of index[scope.language]) {
      if (!entry.haystack.includes(scope.phrase)) continue;
      const candidate = candidateFromRow(entry.row, scope.language);
      const edition = validEdition(candidate);
      if (!edition) { state.invalid += 1; continue; }
      if (excluded.some(exclusion => entry.haystack.includes(exclusion))) { hidden += 1; continue; }
      const metadata = consultationFeedMetadata(edition, scope.language);
      if (!metadata) { state.invalid += 1; continue; }
      const key = await consultationRecordKey(edition.id, scope.language);
      if (state.seen.has(key)) continue;
      state.seen.add(key);
      records.push(await consultationRecord(edition, scope.language, metadata));
    }
  }
  return { records, hidden, searched: true };
}

function statusCodeSummary(codes: Record<string, number>) {
  const entries = Object.entries(codes).sort(([left], [right]) => left.localeCompare(right));
  return entries.length ? entries.map(([code, count]) => `${code} ${count}`).join(', ') : 'none';
}

function coverageSummary(state: ConsultationSearchState) {
  const coverage = state.coverage;
  const head = state.head;
  if (!coverage || !head) return '';
  const { byState, statusCodes } = coverage.counts;
  const kinds = coverage.editions.profileLinkKinds;
  const skipped = state.invalid
    ? ` ${state.invalid} matched edition(s) lacked a source-stated title, issuer/status or HTTPS official profile link and were skipped.`
    : '';
  return `Open Dialogue federal consultations catalogue observed ${coverage.observedAt}; revision ${head.revision}; `
    + `${coverage.counts.total} current records at observation (${byState.open} open, ${byState.planned} planned, `
    + `${byState.closed} closed, ${byState.unknown} unknown; status codes ${statusCodeSummary(statusCodes)}); `
    + `${coverage.counts.removed} removed; ${coverage.counts.stale} stale; ${coverage.revisions.total} revisions recorded. `
    + `Gaps: ${coverage.editions.missingTitleFr} missing FR title; ${coverage.editions.missingDescriptionFr} missing FR description (not emitted); `
    + `EN profile links ${kinds.official} official, ${kinds['third-party-wrapper']} wrapped, ${kinds.missing} missing, `
    + `${kinds.unparsable} unparsable; ${coverage.reports.available} with published report link (reports not emitted).` + skipped;
}

function consultationNotes(state: ConsultationSearchState, recordCount: number, searched: boolean) {
  const notes: string[] = [];
  if (state.coverage && state.head) {
    notes.push(coverageSummary(state));
    for (const failure of state.searchFailures) notes.push(`Open Dialogue consultations: ${failure}.`);
  } else if (state.inventoryFailure === 'no retained inventory') {
    notes.push('Open Dialogue consultations: no retained catalogue inventory.');
  } else if (state.inventoryFailure) {
    notes.push('Open Dialogue consultations: retained snapshot could not be read.');
  }
  if (!searched) {
    notes.push('The retained Open Dialogue consultations catalogue was not searched for this request.');
    return notes;
  }
  notes.unshift('Retained Open Dialogue federal consultations catalogue, bounded exact-term search of metadata only; no completeness claim.');
  if (!recordCount) notes.push('No exact-term matches in the checked metadata.');
  if (state.coverage?.counts.total === 0) notes.push('The retained catalogue contains no current consultation records.');
  notes.push('Official consultation notices are authoritative. Emitted fields are limited to source-stated title, issuer, status, '
    + 'day-precision start/end dates when published, language, official HTTPS profile link and attribution; '
    + 'descriptions, submissions, outcome reports, participation notices and inferred deadlines are not included.');
  return notes;
}

export async function collectConsultations(env: Env, terms: ConsultationScope[]) {
  const records: FeedRecord[] = [];
  const db = env.CONSULTATIONS_DB ?? env.CIVIC_DB;
  const configured = [...new Set(terms.map(scope => scope.language))];
  let hidden = 0;
  let state: FeedCoverage['state'] = 'not-covered';
  let note = '';
  let languages = feedCoverageLanguagesFor(configured, () => ({ state: 'not-connected', reason: 'preview-disabled' }));
  if (env.CONSULTATIONS_PREVIEW !== 'on') {
    note = 'The retained Open Dialogue consultations catalogue preview is disabled.';
  } else if (!db) {
    state = 'unavailable';
    note = 'Retained consultations catalogue storage is unavailable.';
    languages = feedCoverageLanguagesFor(configured, () => ({ state: 'unavailable', reason: 'storage-unavailable' }));
  } else if (!terms.length) {
    note = 'The retained Open Dialogue consultations catalogue was not searched: no watch term supplied.';
  } else {
    const search: ConsultationSearchState = { searchFailures: new Set(), languageSearched: {}, invalid: 0, seen: new Set() };
    const result = await collectConsultationScopes(db, terms, search);
    records.push(...result.records);
    hidden += result.hidden;
    const searched = result.searched;
    if (searched) state = search.coverage?.counts.total === 0 ? 'not-covered' : 'partial';
    else if (search.inventoryFailure === 'no retained inventory') state = 'not-covered';
    else if (search.inventoryFailure || search.searchFailures.size) state = 'unavailable';
    note = consultationNotes(search, records.length, searched).join(' ');
    const coverageThrough = isoDateOnly(search.coverage?.observedAt);
    languages = feedCoverageLanguagesFor(configured, (language): FeedCoverageCell => {
      if (!search.languageSearched[language]) {
        if (search.inventoryFailure === 'no retained inventory') return { state: 'not-retained', reason: 'no-retained-inventory' };
        if (search.inventoryFailure || search.searchFailures.size) return { state: 'failed', reason: 'failed-attempt' };
        return { state: 'not-retained', reason: 'no-retained-inventory' };
      }
      if (search.coverage?.counts.total === 0) return { state: 'not-retained', reason: 'no-retained-inventory' };
      return { state: 'partial', reason: 'metadata-only-gaps',
        ...(coverageThrough ? { coverageThrough } : {}) };
    });
  }
  const coverage: FeedCoverage = { source: 'consultation', state, note, languages };
  return { records, hidden, coverage };
}
