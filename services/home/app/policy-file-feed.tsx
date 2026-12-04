import { useEffect, useState } from 'react';
import { useFetcher, useSearchParams } from 'react-router';
import { readFeedFilters, type FeedCoverage, type FeedRecord, type FeedSource, type FeedFlag } from '../../../src/web/policy-file-feed';
import type { ReaderRecord } from '../../../src/web/policy-reader';
import { PolicyReaderSheet } from './policy-reader-sheet';

type Language = 'en' | 'fr';
type FeedData = { rows: FeedRecord[]; coverage: FeedCoverage[]; hiddenExclusionCount: number; hasCriteria: boolean; checkedAt: null };
type FlagResult = { state: 'saved' | 'cleared' | 'invalid' | 'unavailable'; flag?: FeedFlag; recordKey?: string };

const sourceLabels: Record<FeedSource, string> = {
  committee: 'Committees', 'committee-report': 'Committee reports', hansard: 'Hansard', gazette: 'Gazette',
  evidence: 'Evidence', note: 'Notes', bill: 'Bills', consultation: 'Consultations', publication: 'Publications',
  funding: 'Funding', 'written-question': 'Written questions',
};
const coverageLabels = { covered: 'Covered', partial: 'Partial', 'not-covered': 'Not connected', unavailable: 'Unavailable' } as const;
const reasonLabels = { saved: 'Saved', term: 'Term', question: 'Question match', 'study-link': 'Study link', flagged: 'Flagged', excluded: 'Excluded' } as const;
const flagLabels: Record<FeedFlag, string> = { priority: 'Priority', review: 'Review', 'follow-up': 'Follow-up', irrelevant: 'Irrelevant' };

const copy = {
  en: {
    heading: 'Feed', scope: 'File scope', noCriteria: 'Add a question or watch term to build this feed.',
    partial: 'Some sources are not connected. Coverage is shown below.', empty: 'No matches in the covered sources.',
    filtersOnly: 'No matches for these filters.', hidden: (count: number) => `${count} excluded ${count === 1 ? 'record' : 'records'}`,
    include: 'Include excluded', allTypes: 'All types', allFlags: 'All flags', allLanguages: 'All languages', saved: 'Saved / tracked',
    flagged: 'Flagged', allMatches: 'All matches', why: 'Why matched', more: (count: number) => `+${count}`,
    flag: 'Flag', undo: 'Undo', savedMark: 'Saved', trackedMark: 'Tracked', close: 'Close',
  },
  fr: {
    heading: 'Fil', scope: 'Portée du dossier', noCriteria: 'Ajoutez une question ou un terme de veille pour construire ce fil.',
    partial: 'Certaines sources ne sont pas connectées. La couverture est indiquée ci-dessous.', empty: 'Aucun résultat dans les sources couvertes.',
    filtersOnly: 'Aucun résultat pour ces filtres.', hidden: (count: number) => `${count} ${count === 1 ? 'document exclu' : 'documents exclus'}`,
    include: 'Inclure les exclus', allTypes: 'Tous les types', allFlags: 'Tous les drapeaux', allLanguages: 'Toutes les langues', saved: 'Enregistré / suivi',
    flagged: 'Drapeaux', allMatches: 'Tous les résultats', why: 'Raison', more: (count: number) => `+${count}`,
    flag: 'Drapeau', undo: 'Annuler', savedMark: 'Enregistré', trackedMark: 'Suivi', close: 'Fermer',
  },
};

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
    <summary>{t.flag}</summary>
    <div className="feed-flag-menu">
      {Object.entries(flagLabels).map(([flag, label]) => <fetcher.Form method="post" key={flag}>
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

export function PolicyFileFeed({ feed, language, flagsEnabled, readerEnabled }: {
  feed: FeedData; language: Language; flagsEnabled: boolean; readerEnabled: boolean;
}) {
  const t = copy[language];
  const [params, setParams] = useSearchParams();
  const filters = readFeedFilters(params);
  const readerKey = params.get('reader');
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null);

  const visible = feed.rows.filter(record => {
    if (!filters.includeExcluded && record.excludedBy) return false;
    if (filters.type !== 'all' && record.source !== filters.type) return false;
    if (filters.language !== 'all' && record.meta.language !== filters.language) return false;
    if (filters.flag !== 'all' && !record.flags.includes(filters.flag)) return false;
    if (filters.saved === 'saved' && !record.saved) return false;
    if (filters.saved === 'tracked' && !record.tracked) return false;
    if (filters.flag !== 'irrelevant' && record.flags.includes('irrelevant')) return false;
    return true;
  });
  const flagged = visible.filter(record => record.flags.some(flag => flag !== 'irrelevant'));
  const readerRecord = readerKey ? visible.find(record => record.recordKey === readerKey) : undefined;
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
  const reader: ReaderRecord | null = readerRecord ? {
    recordKey: readerRecord.recordKey,
    caption: `${sourceLabels[readerRecord.source]} · ${readerRecord.kind}`,
    title: readerRecord.title,
    meta: [readerRecord.meta.type, [readerRecord.meta.committeeCode, readerRecord.meta.committee].filter(Boolean).join(' '),
      readerRecord.meta.meeting, readerRecord.meta.date, readerRecord.meta.language?.toUpperCase()].filter(Boolean).join(' · '),
    contentState: readerRecord.reader.contentState,
    body: readerRecord.excerpt ?? null,
    metadata: [{ label: 'Type', value: readerRecord.meta.type },
      ...(readerRecord.meta.committee ? [{ label: 'Committee', value: [readerRecord.meta.committeeCode, readerRecord.meta.committee].filter(Boolean).join(' ') }] : []),
      ...(readerRecord.meta.study ? [{ label: 'Study', value: readerRecord.meta.study }] : []),
      ...(readerRecord.meta.speaker ? [{ label: 'Witness', value: readerRecord.meta.speaker }] : []),
      ...(readerRecord.meta.date ? [{ label: 'Date', value: readerRecord.meta.date }] : []),
      ...(readerRecord.meta.deadline ? [{ label: 'Deadline', value: readerRecord.meta.deadline }] : [])],
    related: [], officialUrl: readerRecord.meta.officialUrl ?? null, primaryAction: null,
  } : null;

  return <section className="workspace-section policy-file-feed" aria-labelledby="policy-file-feed-title">
    <header className="policy-file-feed-head">
      <div><h2 id="policy-file-feed-title">{t.heading}</h2><p className="muted">{t.scope}</p></div>
      <span className="policy-file-feed-count">{visible.length}</span>
    </header>
    <div className="feed-filter-bar">
      <label className="sr-only" htmlFor="feed-type">{t.allTypes}</label>
      <select id="feed-type" value={filters.type} onChange={event => setFilter('type', event.currentTarget.value)}>
        <option value="all">{t.allTypes}</option>
        {Object.entries(sourceLabels).map(([source, label]) => <option value={source} key={source}>{label}</option>)}
      </select>
      <select aria-label={t.allFlags} value={filters.flag} onChange={event => setFilter('flag', event.currentTarget.value)}>
        <option value="all">{t.allFlags}</option>
        {Object.entries(flagLabels).map(([flag, label]) => <option value={flag} key={flag}>{label}</option>)}
      </select>
      <select aria-label={t.allLanguages} value={filters.language} onChange={event => setFilter('language', event.currentTarget.value)}>
        <option value="all">{t.allLanguages}</option><option value="en">English</option><option value="fr">Français</option>
      </select>
      <label className="feed-inline-check"><input type="checkbox" checked={filters.includeExcluded} onChange={event => setFilter('includeExcluded', event.currentTarget.checked)} />{t.include}</label>
      {feed.hiddenExclusionCount > 0 && <span className="muted">{t.hidden(feed.hiddenExclusionCount)}</span>}
    </div>
    {feed.coverage.some(item => item.state !== 'covered') && <p className="policy-file-feed-note">{t.partial}</p>}
    <ul className="feed-coverage" aria-label="Coverage">
      {feed.coverage.filter(item => item.state !== 'covered').map(item => <li key={item.source} data-state={item.state}>
        {sourceLabels[item.source]} · {coverageLabels[item.state]}
      </li>)}
    </ul>
    {!feed.hasCriteria ? <p className="workspace-surface-empty">{t.noCriteria}</p>
      : visible.length === 0 ? <p className="workspace-surface-empty">{filters.type !== 'all' || filters.flag !== 'all' || filters.language !== 'all' ? t.filtersOnly : t.empty}</p>
        : <>
          {flagged.length > 0 && <section className="feed-group" aria-labelledby="feed-flagged">
            <h3 id="feed-flagged">{t.flagged}</h3>
            <ul>{flagged.map(record => <FeedRow key={`flag-${record.recordKey}`} record={record} language={language} selected={readerKey === record.recordKey}
              flagsEnabled={flagsEnabled} onOpen={element => openReader(record, element)} />)}</ul>
          </section>}
          <section className="feed-group" aria-labelledby="feed-all">
            <h3 id="feed-all">{t.allMatches}</h3>
            <ul>{visible.map(record => <FeedRow key={record.recordKey} record={record} language={language} selected={readerKey === record.recordKey}
              flagsEnabled={flagsEnabled} onOpen={element => openReader(record, element)} />)}</ul>
          </section>
        </>}
    <PolicyReaderSheet open={Boolean(reader)} record={reader} onClose={closeReader} returnFocus={returnFocus} />
  </section>;
}

function FeedRow({ record, language, selected, flagsEnabled, onOpen }: {
  record: FeedRecord; language: Language; selected: boolean; flagsEnabled: boolean;
  onOpen: (element: HTMLButtonElement) => void;
}) {
  const t = copy[language];
  const reasons = record.matchReasons.filter(reason => reason !== 'saved' && reason !== 'flagged');
  const committee = [record.meta.committeeCode, record.meta.committee].filter(Boolean).join(' ');
  const when = record.meta.deadline ? `Deadline ${record.meta.deadline}` : record.meta.date;
  const meta = [record.meta.subtype ?? record.meta.type, committee, record.meta.meeting, when, record.meta.speaker,
    record.meta.language?.toUpperCase(), record.meta.study].filter(Boolean).join(' · ');
  return <li className="feed-row" data-selected={selected || undefined}>
    <span className="feed-flag-dot" data-empty={record.flags.length === 0 || undefined} aria-label={record.flags.length > 0 ? t.flagged : undefined} />
    <button type="button" className="feed-row-open" onClick={event => onOpen(event.currentTarget)}>
      <span className="feed-row-title">{record.title}</span>
      <span className="feed-row-meta">{meta}</span>
    </button>
    <span className="feed-row-state">{record.saved ? t.savedMark : record.tracked ? t.trackedMark : ''}</span>
    <span className="feed-row-why">{reasons.slice(0, 2).map(reason => <span key={reason}>{reasonLabels[reason]}</span>)}
      {reasons.length > 2 && <span>{t.more(reasons.length - 2)}</span>}</span>
    <RowFlags record={record} language={language} enabled={flagsEnabled} />
  </li>;
}
