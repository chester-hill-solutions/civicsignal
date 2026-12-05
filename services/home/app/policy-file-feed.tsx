import { useEffect, useState } from 'react';
import { useFetcher, useSearchParams } from 'react-router';
import { readFeedFilters, type FeedCoverage, type FeedRecord, type FeedSource, type FeedFlag } from '../../../src/web/policy-file-feed';
import type { ReaderRecord } from '../../../src/web/policy-reader';
import { PolicyReaderSheet } from './policy-reader-sheet';

type Language = 'en' | 'fr';
type Criteria = { question: string; termEn: string; termFr: string };
type FeedData = { rows: FeedRecord[]; coverage: FeedCoverage[]; hiddenExclusionCount: number; hasCriteria: boolean;
  comingUpKeys: string[]; checkedAt: null };
type FlagResult = { state: 'saved' | 'cleared' | 'invalid' | 'unavailable'; flag?: FeedFlag; recordKey?: string };

const sourceLabels: Record<Language, Record<FeedSource, string>> = {
  en: {
    committee: 'Committees', 'committee-report': 'Committee reports', hansard: 'Hansard', gazette: 'Gazette',
    evidence: 'Evidence', note: 'Notes', bill: 'Bills', consultation: 'Consultations', publication: 'Publications',
    funding: 'Funding', 'written-question': 'Written questions',
  },
  fr: {
    committee: 'Comités', 'committee-report': 'Rapports du comité', hansard: 'Hansard', gazette: 'Gazette',
    evidence: 'Preuves', note: 'Notes', bill: 'Projets de loi', consultation: 'Consultations', publication: 'Publications',
    funding: 'Financement', 'written-question': 'Questions écrites',
  },
};
const shortSourceLabels: Record<Language, Record<FeedSource, string>> = {
  en: {
    committee: 'Committees', 'committee-report': 'Reports', hansard: 'Hansard', gazette: 'Gazette',
    evidence: 'Evidence', note: 'Notes', bill: 'Bills', consultation: 'Consultations', publication: 'Publications',
    funding: 'Funding', 'written-question': 'Written questions',
  },
  fr: {
    committee: 'Comités', 'committee-report': 'Rapports', hansard: 'Hansard', gazette: 'Gazette',
    evidence: 'Preuves', note: 'Notes', bill: 'Projets de loi', consultation: 'Consultations', publication: 'Publications',
    funding: 'Financement', 'written-question': 'Questions écrites',
  },
};
const coverageLabels: Record<Language, Record<FeedCoverage['state'], string>> = {
  en: { covered: 'Covered', partial: 'Partial', 'not-covered': 'Not connected', unavailable: 'Unavailable' },
  fr: { covered: 'Couvert', partial: 'Partiel', 'not-covered': 'Non connecté', unavailable: 'Indisponible' },
};
const flagLabels: Record<Language, Record<FeedFlag, string>> = {
  en: { priority: 'Priority', review: 'Review', 'follow-up': 'Follow-up', irrelevant: 'Irrelevant' },
  fr: { priority: 'Priorité', review: 'À revoir', 'follow-up': 'Relance', irrelevant: 'Non pertinent' },
};
const subtypeLabelsFr: Record<string, string> = {
  Evidence: 'Preuve', Meeting: 'Réunion', Study: 'Étude', 'Committee report': 'Rapport du comité',
  'Government response': 'Réponse du gouvernement', 'Order paper': 'Feuilleton', 'Call for briefs': 'Appel de mémoires',
  'Gazette watch': 'Veille de la Gazette', 'Saved Gazette reference': 'Référence de la Gazette',
  'Saved source': 'Source enregistrée', 'Followed provision': 'Disposition suivie', 'Shared note': 'Note partagée',
};

const copy = {
  en: {
    heading: 'Feed', scope: 'File scope', noCriteria: 'Add a question or watch term to build this feed.',
    empty: 'No matches in the covered sources.', filtersOnly: 'No matches for these filters.',
    hidden: (count: number) => `${count} excluded ${count === 1 ? 'record' : 'records'}`,
    filters: 'Filters', include: 'Include excluded', allTypes: 'All types', allFlags: 'All flags', allLanguages: 'All languages',
    saved: 'Saved / tracked', flagged: 'Flagged', comingUp: 'Coming up', allMatches: 'All matches',
    flag: 'Flag options', undo: 'Undo', savedMark: 'Saved', trackedMark: 'Tracked',
    partialLower: 'partial', notConnected: (count: number) => `${count} ${count === 1 ? 'source' : 'sources'} not connected`,
    partialCount: (count: number) => `${count} partial`, shortNotConnected: (count: number) => `${count} not connected`,
    matchedTerm: (term: string) => `Matched “${term}”`, matchedQuestion: 'Matched the policy question',
    linkedToStudy: 'Linked to study', savedToFile: 'Saved to this file', due: 'Due',
    house: 'House of Commons', senate: 'Senate', sitting: 'Sitting', issue: 'Issue',
    reader: { type: 'Type', committee: 'Committee', study: 'Study', witness: 'Witness', speaker: 'Speaker', chamber: 'Chamber', sitting: 'Sitting',
      date: 'Date', time: 'Time', deadline: 'Deadline' },
  },
  fr: {
    heading: 'Fil', scope: 'Portée du dossier', noCriteria: 'Ajoutez une question ou un terme de veille pour construire ce fil.',
    empty: 'Aucun résultat dans les sources couvertes.', filtersOnly: 'Aucun résultat pour ces filtres.',
    hidden: (count: number) => `${count} ${count === 1 ? 'document exclu' : 'documents exclus'}`,
    filters: 'Filtres', include: 'Inclure les exclus', allTypes: 'Tous les types', allFlags: 'Tous les drapeaux', allLanguages: 'Toutes les langues',
    saved: 'Enregistré / suivi', flagged: 'Drapeaux', comingUp: 'À venir', allMatches: 'Tous les résultats',
    flag: 'Options de drapeau', undo: 'Annuler', savedMark: 'Enregistré', trackedMark: 'Suivi',
    partialLower: 'partiels', notConnected: (count: number) => `${count} source${count === 1 ? '' : 's'} non connectée${count === 1 ? '' : 's'}`,
    partialCount: (count: number) => `${count} partiel${count === 1 ? '' : 's'}`, shortNotConnected: (count: number) => `${count} non connectée${count === 1 ? '' : 's'}`,
    matchedTerm: (term: string) => `Correspond à « ${term} »`, matchedQuestion: 'Correspond à la question du dossier',
    linkedToStudy: 'Lié à une étude', savedToFile: 'Enregistré dans ce dossier', due: 'Échéance',
    house: 'Chambre des communes', senate: 'Sénat', sitting: 'Séance', issue: 'Numéro',
    reader: { type: 'Type', committee: 'Comité', study: 'Étude', witness: 'Témoin', speaker: 'Orateur', chamber: 'Chambre', sitting: 'Séance',
      date: 'Date', time: 'Heure', deadline: 'Échéance' },
  },
};

const frenchMonths: Record<string, number> = {
  janvier: 0, février: 1, mars: 2, avril: 3, mai: 4, juin: 5, juillet: 6, août: 7,
  septembre: 8, octobre: 9, novembre: 10, décembre: 11,
};

function parseFrenchDate(value: string) {
  const match = value.match(/(\d{1,2})\s+(janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\s+(\d{4})/iu);
  if (!match) return Number.NaN;
  return Date.UTC(Number(match[3]), frenchMonths[match[2].toLowerCase()], Number(match[1]));
}

function formatDate(value: string, language: Language) {
  const locale = language === 'fr' ? 'fr-CA' : 'en-CA';
  if (/T\d{2}:\d{2}/u.test(value)) {
    return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'America/Toronto' }).format(new Date(value));
  }
  const plain = value.replace(/^[A-Za-z]+,\s*/u, '');
  const parsed = Date.parse(`${plain} UTC`);
  if (!Number.isFinite(parsed)) {
    const french = parseFrenchDate(value);
    if (!Number.isFinite(french)) return value;
    return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(french);
  }
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(parsed);
}

function subtypeLabel(value: string, language: Language) {
  return language === 'fr' ? subtypeLabelsFr[value] ?? value : value;
}

function normalize(value: string) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').toLowerCase();
}

function hansardMeta(record: FeedRecord, language: Language) {
  const t = copy[language];
  const date = record.meta.date ? formatDate(record.meta.date, language) : undefined;
  const chamber = record.meta.chamber === 'house' ? t.house : record.meta.chamber === 'senate' ? t.senate : undefined;
  const sitting = record.meta.sitting ? `${record.meta.chamber === 'house' ? t.sitting : t.issue} ${record.meta.sitting}` : undefined;
  return [chamber, sitting, date].filter(Boolean);
}

function committeeMeta(record: FeedRecord, language: Language, subtype: string, code: string | undefined) {
  const t = copy[language];
  const date = record.meta.date ? formatDate(record.meta.date, language) : undefined;
  const due = record.meta.deadlineAt ? `${t.due} ${formatDate(record.meta.deadlineAt, language)}`
    : record.meta.deadline;
  switch (record.kind) {
    case 'evidence': return [subtype, code, date].filter(Boolean);
    case 'meeting': return [record.meta.study, date, record.meta.time].filter(Boolean);
    case 'study': return [subtype, code].filter(Boolean);
    case 'report': return record.meta.study && record.title === record.meta.study
      ? [subtype, code, date].filter(Boolean) : [date].filter(Boolean);
    case 'government-response': return record.meta.study && record.title !== record.meta.study
      ? [record.meta.study].filter(Boolean) : [date].filter(Boolean);
    case 'order-of-reference': return [date].filter(Boolean);
    case 'call': return [due].filter(Boolean);
    default: return [subtype, code].filter(Boolean);
  }
}

function metaSegments(record: FeedRecord, language: Language) {
  const subtype = subtypeLabel(record.meta.subtype ?? record.meta.type, language);
  if (record.source === 'hansard') return hansardMeta(record, language);
  if (record.source === 'committee' || record.source === 'committee-report') {
    return committeeMeta(record, language, subtype, record.meta.committeeCode);
  }
  const date = record.meta.date ? formatDate(record.meta.date, language) : undefined;
  return [subtype, record.meta.speaker, date].filter(Boolean);
}

function mobileMetaSegments(record: FeedRecord, language: Language) {
  const segments = metaSegments(record, language);
  if (record.source === 'hansard') return segments.length >= 3 ? [segments[0], segments[2]] : segments.slice(0, 2);
  if (record.kind === 'evidence' || record.kind === 'meeting') return segments.slice(-2);
  if (record.kind === 'report' && record.meta.study) return segments.slice(-2);
  return segments.slice(0, 2);
}

function metaParts(segments: Array<string | undefined>) {
  return segments.filter((part): part is string => Boolean(part)).map((part, index) => <span key={index}>{part}</span>);
}

function whyClause(record: FeedRecord, criteria: Criteria, language: Language, segments: Array<string | undefined>) {
  const t = copy[language];
  if (record.matchReasons.includes('term')) {
    const term = record.meta.language === 'fr' ? criteria.termFr : criteria.termEn;
    if (!term) return t.matchedQuestion;
    const visible = normalize(`${record.title} ${segments.join(' ')}`);
    return visible.includes(normalize(term)) ? null : t.matchedTerm(term);
  }
  if (record.matchReasons.includes('question')) return t.matchedQuestion;
  if (record.kind === 'report' && record.matchReasons.includes('study-link')) return t.linkedToStudy;
  if (record.saved) return t.savedToFile;
  return null;
}

function rowState(record: FeedRecord, language: Language) {
  const t = copy[language];
  return [record.saved ? t.savedMark : '', record.tracked ? t.trackedMark : ''].filter(Boolean).join(' · ');
}

function coverageLine(coverage: FeedCoverage[], language: Language) {
  const t = copy[language];
  const partial = coverage.filter(item => item.state === 'partial').map(item => shortSourceLabels[language][item.source]);
  const disconnected = coverage.filter(item => item.state === 'not-covered' || item.state === 'unavailable').length;
  return [partial.length ? `${partial.join(', ')} ${t.partialLower}` : '', disconnected ? t.notConnected(disconnected) : '']
    .filter(Boolean).join(' · ');
}

function coverageShortLine(coverage: FeedCoverage[], language: Language) {
  const t = copy[language];
  const partial = coverage.filter(item => item.state === 'partial').length;
  const disconnected = coverage.filter(item => item.state === 'not-covered' || item.state === 'unavailable').length;
  return [partial ? t.partialCount(partial) : '', disconnected ? t.shortNotConnected(disconnected) : ''].filter(Boolean).join(' · ');
}

function shownRows(rows: FeedRecord[], filters: ReturnType<typeof readFeedFilters>) {
  return rows.filter(record => {
    if (!filters.includeExcluded && record.excludedBy) return false;
    if (filters.type !== 'all' && record.source !== filters.type) return false;
    if (filters.language !== 'all' && record.meta.language !== filters.language) return false;
    if (filters.flag !== 'all' && !record.flags.includes(filters.flag)) return false;
    if (filters.saved === 'saved' && !record.saved) return false;
    if (filters.saved === 'tracked' && !record.tracked) return false;
    if (filters.flag !== 'irrelevant' && record.flags.includes('irrelevant')) return false;
    return true;
  });
}

function buildReader(record: FeedRecord, language: Language): ReaderRecord {
  const t = copy[language].reader;
  return {
    recordKey: record.recordKey,
    caption: `${sourceLabels[language][record.source]} · ${record.kind}`,
    title: record.title,
    meta: [record.meta.type, [record.meta.committeeCode, record.meta.committee].filter(Boolean).join(' '),
      record.meta.chamber === 'house' ? copy[language].house : record.meta.chamber === 'senate' ? copy[language].senate : undefined,
      record.meta.sitting, record.meta.meeting,
      [record.meta.date ? formatDate(record.meta.date, language) : undefined, record.meta.time].filter(Boolean).join(' '),
      record.meta.language?.toUpperCase()].filter(Boolean).join(' · '),
    contentState: record.reader.contentState,
    body: record.excerpt ?? null,
    metadata: [{ label: t.type, value: subtypeLabel(record.meta.type, language) },
      ...(record.meta.committee ? [{ label: t.committee, value: [record.meta.committeeCode, record.meta.committee].filter(Boolean).join(' ') }] : []),
      ...(record.meta.study ? [{ label: t.study, value: record.meta.study }] : []),
      ...(record.meta.speaker ? [{ label: record.source === 'hansard' ? t.speaker : t.witness, value: record.meta.speaker }] : []),
      ...(record.meta.chamber ? [{ label: t.chamber, value: record.meta.chamber === 'house' ? copy[language].house : copy[language].senate }] : []),
      ...(record.meta.sitting ? [{ label: t.sitting, value: record.meta.sitting }] : []),
      ...(record.meta.date ? [{ label: t.date, value: formatDate(record.meta.date, language) }] : []),
      ...(record.meta.time ? [{ label: t.time, value: record.meta.time }] : []),
      ...(record.meta.deadline ? [{ label: t.deadline, value: record.meta.deadline }] : [])],
    related: [], officialUrl: record.meta.officialUrl ?? null, primaryAction: null,
  };
}

function feedGroups(visible: FeedRecord[], comingUp: FeedRecord[], flagged: FeedRecord[],
  titles: { comingUp: string; flagged: string; all: string }) {
  return [
    ...(comingUp.length ? [{ id: 'coming-up', title: titles.comingUp, rows: comingUp }] : []),
    ...(flagged.length ? [{ id: 'flagged', title: titles.flagged, rows: flagged }] : []),
    { id: 'all', title: titles.all, rows: visible },
  ];
}

function RowFlags({ record, language, enabled }: { record: FeedRecord; language: Language; enabled: boolean }) {
  const t = copy[language];
  const fetcher = useFetcher<FlagResult>();
  const [last, setLast] = useState<{ flag: FeedFlag; recordKey: string } | null>(null);
  useEffect(() => {
    if (fetcher.data?.state === 'saved' && fetcher.data.flag && fetcher.data.recordKey) {
      setLast({ flag: fetcher.data.flag, recordKey: fetcher.data.recordKey });
    }
  }, [fetcher.data]);
  if (!enabled) return null;
  return <details className="feed-flags">
    <summary aria-label={t.flag} title={t.flag}>⋯</summary>
    <div className="feed-flag-menu">
      {Object.entries(flagLabels[language]).map(([flag, label]) => <fetcher.Form method="post" key={flag}>
        <input type="hidden" name="recordKey" value={record.recordKey} />
        <input type="hidden" name="intent" value={record.flags.includes(flag as FeedFlag) ? 'unflag' : 'flag'} />
        <input type="hidden" name="flag" value={flag} />
        <button type="submit" className="feed-flag-option" data-active={record.flags.includes(flag as FeedFlag) || undefined}>{label}</button>
      </fetcher.Form>)}
      {last && <button type="button" className="feed-flag-option" onClick={() => {
        void fetcher.submit({ intent: 'unflag', recordKey: last.recordKey, flag: last.flag }, { method: 'post' });
      }}>{t.undo}</button>}
    </div>
  </details>;
}

export function PolicyFileFeed({ feed, criteria, language, flagsEnabled, readerEnabled }: {
  feed: FeedData; criteria: Criteria; language: Language; flagsEnabled: boolean; readerEnabled: boolean;
}) {
  const t = copy[language];
  const [params, setParams] = useSearchParams();
  const filters = readFeedFilters(params);
  const readerKey = params.get('reader');
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null);

  const visible = shownRows(feed.rows, filters);
  const comingUpKeys = new Set(feed.comingUpKeys);
  const comingUp = visible.filter(record => comingUpKeys.has(record.recordKey));
  const flagged = visible.filter(record => record.flags.some(flag => flag !== 'irrelevant'));
  const readerRecord = readerKey ? visible.find(record => record.recordKey === readerKey) : undefined;
  const activeFilters = [filters.flag !== 'all', filters.language !== 'all', filters.includeExcluded].filter(Boolean).length;
  const coverageSummary = coverageLine(feed.coverage, language);
  const coverageShort = coverageShortLine(feed.coverage, language);
  const groups = feedGroups(visible, comingUp, flagged, { comingUp: t.comingUp, flagged: t.flagged, all: t.allMatches });

  const setFilter = (key: keyof typeof filters, value: string | boolean) => {
    const next = new URLSearchParams(params);
    if (key === 'includeExcluded') {
      if (value) next.set('excluded', '1'); else next.delete('excluded');
    } else if (key === 'type' || key === 'language' || key === 'flag' || key === 'saved') {
      if (value === 'all' || value === '') next.delete(key); else next.set(key, String(value));
    }
    setParams(next, { replace: true });
  };
  const openReader = (record: FeedRecord, element: HTMLButtonElement) => {
    if (!readerEnabled) return;
    setReturnFocus(element);
    const next = new URLSearchParams(params);
    next.set('reader', record.recordKey);
    setParams(next);
  };
  const closeReader = () => {
    if (!readerKey) return;
    const next = new URLSearchParams(params);
    next.delete('reader');
    setParams(next, { replace: true });
  };
  const reader = readerRecord ? buildReader(readerRecord, language) : null;

  return <section className="workspace-section policy-file-feed" aria-labelledby="policy-file-feed-title">
    <header className="policy-file-feed-head">
      <div><h2 id="policy-file-feed-title">{t.heading}</h2><p className="muted">{t.scope}</p></div>
      <span className="policy-file-feed-count">{visible.length}</span>
    </header>
    <div className="feed-filter-bar">
      <label className="sr-only" htmlFor="feed-type">{t.allTypes}</label>
      <select id="feed-type" value={filters.type} onChange={event => setFilter('type', event.currentTarget.value)}>
        <option value="all">{t.allTypes}</option>
        {Object.entries(sourceLabels[language]).map(([source, label]) => <option value={source} key={source}>{label}</option>)}
      </select>
      <details className="feed-filters">
        <summary>{t.filters}{activeFilters ? ` · ${activeFilters}` : ''}</summary>
        <div className="feed-filters-panel">
          <select aria-label={t.allFlags} value={filters.flag} onChange={event => setFilter('flag', event.currentTarget.value)}>
            <option value="all">{t.allFlags}</option>
            {Object.entries(flagLabels[language]).map(([flag, label]) => <option value={flag} key={flag}>{label}</option>)}
          </select>
          <select aria-label={t.allLanguages} value={filters.language} onChange={event => setFilter('language', event.currentTarget.value)}>
            <option value="all">{t.allLanguages}</option><option value="en">English</option><option value="fr">Français</option>
          </select>
          <label className="feed-inline-check"><input type="checkbox" checked={filters.includeExcluded} onChange={event => setFilter('includeExcluded', event.currentTarget.checked)} />{t.include}</label>
          {feed.hiddenExclusionCount > 0 && <span className="muted">{t.hidden(feed.hiddenExclusionCount)}</span>}
        </div>
      </details>
    </div>
    {coverageSummary && <details className="feed-coverage">
      <summary><span className="feed-coverage-full">{coverageSummary}</span><span className="feed-coverage-short">{coverageShort}</span></summary>
      <ul aria-label="Coverage">
        {feed.coverage.map(item => <li key={item.source} data-state={item.state}>
          <span>{sourceLabels[language][item.source]}</span><span>{coverageLabels[language][item.state]}</span>
        </li>)}
      </ul>
    </details>}
    {!feed.hasCriteria ? <p className="workspace-surface-empty">{t.noCriteria}</p>
      : visible.length === 0 ? <p className="workspace-surface-empty">{filters.type !== 'all' || filters.flag !== 'all' || filters.language !== 'all' ? t.filtersOnly : t.empty}</p>
        : groups.map(group => <section className="feed-group" key={group.id} aria-labelledby={`feed-group-${group.id}`}>
          <div className="feed-group-head">
            <h3 id={`feed-group-${group.id}`}>{group.title}</h3>
            <span>{group.rows.length}</span>
          </div>
          <ul>{group.rows.map(record => <FeedRow key={`${group.id}-${record.recordKey}`} record={record} criteria={criteria}
            language={language} selected={readerKey === record.recordKey} flagsEnabled={flagsEnabled}
            onOpen={element => openReader(record, element)} />)}</ul>
        </section>)}
    <PolicyReaderSheet open={Boolean(reader)} record={reader} onClose={closeReader} returnFocus={returnFocus} />
  </section>;
}

function FeedRow({ record, criteria, language, selected, flagsEnabled, onOpen }: {
  record: FeedRecord; criteria: Criteria; language: Language; selected: boolean; flagsEnabled: boolean;
  onOpen: (element: HTMLButtonElement) => void;
}) {
  const t = copy[language];
  const segments = metaSegments(record, language);
  const mobileSegments = mobileMetaSegments(record, language);
  const why = whyClause(record, criteria, language, segments);
  const state = rowState(record, language);
  const marker = record.meta.language?.toUpperCase();
  const flagged = record.flags.length > 0;
  return <li className="feed-row" data-selected={selected || undefined} data-flagged={flagged || undefined}>
    {flagged && <span className="feed-flag-dot" aria-hidden="true" />}
    <button type="button" className="feed-row-open" onClick={event => onOpen(event.currentTarget)}>
      <span className="feed-row-title">{record.title}</span>
      <span className="feed-row-meta">
        <span className="feed-meta-full">{metaParts(segments)}</span>
        <span className="feed-meta-short">{metaParts(mobileSegments)}</span>
      </span>
      {why && <span className="feed-row-why">{why}</span>}
    </button>
    <span className="feed-row-aside">
      {state && <span className="feed-row-state">{state}</span>}
      {marker && <span className="feed-row-lang">{marker}</span>}
      <RowFlags record={record} language={language} enabled={flagsEnabled} />
    </span>
  </li>;
}
