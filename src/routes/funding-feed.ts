import { AccessError } from '../access';
import type { FundingSource } from '../corpora/funding';
import { normalizeForSearch } from '../text';
import type { Env } from '../types';
import { feedCoverageLanguagesFor, isoDateOnly,
  type FeedCoverage, type FeedCoverageCell, type FeedCoverageLanguage, type FeedRecord } from '../web/policy-file-feed';
import { listFundingPrograms, readFundingCoverage } from './funding';

export type FundingScope = { language: 'en' | 'fr'; term: string; exclusions: string[] };
type FundingHit = Awaited<ReturnType<typeof listFundingPrograms>>['items'][number];
type FundingCoverage = Awaited<ReturnType<typeof readFundingCoverage>>;

const FUNDING_SOURCES: FundingSource[] = ['nserc', 'esdc'];
const issuerLabels = {
  nserc: { en: 'NSERC', fr: 'CRSNG' },
  esdc: { en: 'ESDC', fr: 'EDSC' },
} as const;
const termsUrl = 'https://www.canada.ca/en/transparency/terms.html';
const attributions = {
  nserc: {
    en: `Source: Natural Sciences and Engineering Research Council of Canada (NSERC) funding opportunities, Government of Canada. Metadata only; not the official version and not endorsed by the Government of Canada. Non-commercial use only under the Canada.ca Terms and conditions (${termsUrl}); commercial reproduction is not approved. Consult the official page for program terms.`,
    fr: `Source : Conseil de recherches en sciences naturelles et en génie du Canada (CRSNG), possibilités de financement, Gouvernement du Canada. Métadonnées seulement; version non officielle et non approuvée par le gouvernement du Canada. Usage non commercial seulement selon les Conditions d'utilisation de Canada.ca (${termsUrl}); la reproduction commerciale n'est pas approuvée. Consultez la page officielle pour les conditions du programme.`,
  },
  esdc: {
    en: `Source: Employment and Social Development Canada (ESDC) funding programs, Government of Canada. Metadata only; not the official version and not endorsed by the Government of Canada. Non-commercial use only under the Canada.ca Terms and conditions (${termsUrl}); commercial reproduction is not approved. Consult the official page for program terms.`,
    fr: `Source : Emploi et Développement social Canada (EDSC), programmes de financement, Gouvernement du Canada. Métadonnées seulement; version non officielle et non approuvée par le gouvernement du Canada. Usage non commercial seulement selon les Conditions d'utilisation de Canada.ca (${termsUrl}); la reproduction commerciale n'est pas approuvée. Consultez la page officielle pour les conditions du programme.`,
  },
} as const;
const typeLabels = { en: 'Funding opportunity', fr: 'Possibilité de financement' } as const;
const statusLabels = {
  en: { open: 'Open', closed: 'Closed', upcoming: 'Upcoming', ongoing: 'Ongoing',
    'invitation-only': 'Invitation only', unknown: 'Status not stated' },
  fr: { open: 'Ouvert', closed: 'Fermé', upcoming: 'À venir', ongoing: 'Continu',
    'invitation-only': 'Sur invitation', unknown: 'État non indiqué' },
} as const;

type FundingSearchState = {
  coverages: Map<FundingSource, FundingCoverage>;
  failures: Map<FundingSource, Set<string>>;
  languageSearched: Partial<Record<FeedCoverageLanguage, boolean>>;
  languageFailures: Partial<Record<FeedCoverageLanguage, Set<string>>>;
  invalid: Map<FundingSource, number>;
  editions: Map<string, FundingHit[]>;
  seen: Set<string>;
};

function officialFundingUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}

async function fundingRecordKey(id: string, language: 'en' | 'fr') {
  const key = `funding:${id}:${language}`;
  if (key.length <= 300) return key;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${id}:${language}`));
  return 'funding:' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Metadata-only record: no sections, excerpts, derived deadlines, awards or recipients. */
async function fundingRecord(item: FundingHit, source: FundingSource, language: 'en' | 'fr'): Promise<FeedRecord> {
  const status = item.statusText?.trim() || statusLabels[language][item.status];
  return {
    recordKey: await fundingRecordKey(item.id, language),
    source: 'funding', kind: 'funding', title: item.title.trim(),
    meta: {
      type: typeLabels[language],
      subtype: `${issuerLabels[source][language]} · ${status}`,
      body: attributions[source][language],
      language,
      officialUrl: item.url,
    },
    matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    reader: { path: '', contentState: 'metadata-only' },
  };
}

async function loadFundingEditions(db: D1Database, source: FundingSource, language: 'en' | 'fr', cache: Map<string, FundingHit[]>) {
  const cacheKey = `${source}:${language}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;
  const items: FundingHit[] = [];
  let offset = 0;
  for (let page = 0; page < 20; page += 1) {
    const result = await listFundingPrograms(db, { source, language, offset, limit: 100 });
    items.push(...result.items);
    if (result.nextOffset === null) {
      cache.set(cacheKey, items);
      return items;
    }
    offset = result.nextOffset;
  }
  throw new Error('Funding catalogue pagination exceeds the supported bound.');
}

function failureMessage(error: unknown) {
  return error instanceof AccessError && error.code === 'UNSUPPORTED_COVERAGE'
    ? 'no retained inventory' : 'retained snapshot could not be read';
}

function markFailure(state: FundingSearchState, source: FundingSource, error: unknown) {
  const messages = state.failures.get(source) ?? new Set<string>();
  messages.add(failureMessage(error));
  state.failures.set(source, messages);
}

function markLanguageFailure(state: FundingSearchState, language: FeedCoverageLanguage, error: unknown) {
  const messages = state.languageFailures[language] ?? new Set<string>();
  messages.add(failureMessage(error));
  state.languageFailures[language] = messages;
}

function validFundingItem(item: FundingHit, source: FundingSource, language: 'en' | 'fr') {
  return item.language === language && item.id.startsWith(source + '-')
    && Boolean(item.title.trim()) && officialFundingUrl(item.url);
}

async function matchFundingEditions(input: {
  editions: FundingHit[]; source: FundingSource; language: 'en' | 'fr';
  phrase: string; excluded: string[]; state: FundingSearchState;
}) {
  const { editions, source, language, phrase, excluded, state } = input;
  const records: FeedRecord[] = [];
  let hidden = 0;
  for (const item of editions) {
    if (!validFundingItem(item, source, language)) {
      state.invalid.set(source, (state.invalid.get(source) ?? 0) + 1);
      continue;
    }
    const haystack = normalizeForSearch([item.id, item.title, item.statusText ?? ''].join(' '));
    if (!haystack.includes(phrase)) continue;
    if (excluded.some(exclusion => haystack.includes(exclusion))) { hidden += 1; continue; }
    const key = await fundingRecordKey(item.id, language);
    if (state.seen.has(key)) continue;
    state.seen.add(key);
    records.push(await fundingRecord(item, source, language));
  }
  return { records, hidden };
}

async function searchFundingScope(db: D1Database, scope: FundingScope, state: FundingSearchState) {
  const phrase = normalizeForSearch(scope.term);
  const excluded = scope.exclusions.map(normalizeForSearch).filter(Boolean);
  const records: FeedRecord[] = [];
  let hidden = 0;
  let searched = false;
  state.languageSearched[scope.language] = state.languageSearched[scope.language] ?? false;
  for (const source of FUNDING_SOURCES) {
    if (!state.coverages.has(source)) {
      try { state.coverages.set(source, await readFundingCoverage(db, source)); }
      catch (error) {
        markFailure(state, source, error);
        markLanguageFailure(state, scope.language, error);
        continue;
      }
    }
    try {
      const editions = await loadFundingEditions(db, source, scope.language, state.editions);
      const matched = await matchFundingEditions({ editions, source, language: scope.language, phrase, excluded, state });
      searched = true;
      state.languageSearched[scope.language] = true;
      records.push(...matched.records);
      hidden += matched.hidden;
    } catch (error) {
      markFailure(state, source, error);
      markLanguageFailure(state, scope.language, error);
    }
  }
  return { records, hidden, searched };
}

function coverageSummary(source: FundingSource, coverage: FundingCoverage, invalid: number) {
  const languageSummary = (language: 'en' | 'fr') => {
    const counts = coverage.recordsPerLanguage[language];
    const gaps = coverage.gaps.filter(gap => gap.language === language).length;
    return `${language.toUpperCase()} ${counts.total} editions (${counts.searchable} published, ${counts.metadataOnly} metadata-only, ${gaps} recorded gaps)`;
  };
  return `${source.toUpperCase()}: retained catalogue observed ${coverage.observedAt.slice(0, 10)}; `
    + `${languageSummary('en')}; ${languageSummary('fr')}.`
    + (invalid ? ` ${invalid} retained edition(s) lacked valid metadata and were skipped.` : '');
}

function fundingNotes(state: FundingSearchState, recordCount: number, searched: boolean) {
  const notes: string[] = [];
  for (const source of FUNDING_SOURCES) {
    const coverage = state.coverages.get(source);
    const failures = [...(state.failures.get(source) ?? [])];
    if (coverage) {
      notes.push(coverageSummary(source, coverage, state.invalid.get(source) ?? 0));
      if (failures.length) notes.push(`${source.toUpperCase()}: ${failures.join('; ')}.`);
    } else if (failures.includes('no retained inventory')) {
      notes.push(`${source.toUpperCase()}: no retained inventory.`);
    } else if (failures.length) {
      notes.push(`${source.toUpperCase()}: retained snapshot could not be read.`);
    }
  }
  if (!searched) {
    notes.push('No retained funding catalogue snapshot was searched for this request.');
    return notes;
  }
  notes.unshift('Retained NSERC and ESDC funding catalogues, bounded exact-term search of metadata only; no completeness claim.');
  if (!recordCount) notes.push('No exact-term matches in the checked metadata.');
  notes.push('Official publisher pages are authoritative. Emitted fields are limited to linked title, issuer, publisher-stated status, language and official URL; program terms, excerpts, award or recipient data and structured deadlines are not included.');
  return notes;
}

export async function collectFunding(env: Env, terms: FundingScope[]) {
  const records: FeedRecord[] = [];
  const db = env.FUNDING_DB ?? env.CIVIC_DB;
  const configured = [...new Set(terms.map(scope => scope.language))];
  let hidden = 0;
  let state: FeedCoverage['state'] = 'not-covered';
  let note = '';
  let languages = feedCoverageLanguagesFor(configured, () => ({ state: 'not-connected', reason: 'preview-disabled' }));
  if (env.FUNDING_PREVIEW !== 'on') note = 'The retained funding programme preview is disabled.';
  else if (!db) {
    state = 'unavailable';
    note = 'Retained funding catalogue storage is unavailable.';
    languages = feedCoverageLanguagesFor(configured, () => ({ state: 'unavailable', reason: 'storage-unavailable' }));
  } else if (!terms.length) note = 'The retained NSERC and ESDC funding catalogues were not searched: no watch term supplied.';
  else {
    const search: FundingSearchState = { coverages: new Map(), failures: new Map(),
      languageSearched: {}, languageFailures: {}, invalid: new Map(), editions: new Map(), seen: new Set() };
    let searched = false;
    for (const scope of terms) {
      const result = await searchFundingScope(db, scope, search);
      records.push(...result.records);
      hidden += result.hidden;
      searched ||= result.searched;
    }
    if (searched) state = 'partial';
    else if ([...search.failures.values()].some(messages => messages.has('retained snapshot could not be read'))) state = 'unavailable';
    note = fundingNotes(search, records.length, searched).join(' ');
    const coverageThrough = [...search.coverages.values()]
      .map(coverage => isoDateOnly(coverage.observedAt))
      .filter((value): value is string => Boolean(value))
      .sort().at(-1);
    languages = feedCoverageLanguagesFor(configured, (language): FeedCoverageCell => {
      if (search.languageSearched[language]) {
        return { state: 'partial', reason: 'metadata-only-gaps',
          ...(coverageThrough ? { coverageThrough } : {}) };
      }
      const messages = search.languageFailures[language];
      if (messages?.has('retained snapshot could not be read')) return { state: 'failed', reason: 'failed-attempt' };
      return { state: 'not-retained', reason: 'no-retained-inventory' };
    });
  }
  const coverage: FeedCoverage = { source: 'funding', state, note, languages };
  return { records, hidden, coverage };
}
