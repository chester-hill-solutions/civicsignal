import { useId } from 'react';
import { setSearchParamsWithUpdates } from '@chester-hill-solutions/search-params';
import { ExternalLink } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { feedSourceKeys } from '../../../src/web/policy-file-feed';
import {
  activeWorkspaceFeedFilterCount,
  defaultWorkspaceFeedFilters,
  filterWorkspaceFeedRows,
  readWorkspaceFeedFilters,
  workspaceFeedConnectedSources,
  workspaceFeedFilterFlags,
  workspaceFeedFilterUpdates,
  workspaceFeedSourceStates,
  type WorkspaceFeedFile,
  type WorkspaceFeedFilters,
  type WorkspaceFeedResult,
  type WorkspaceFeedRow,
} from '../../../src/web/workspace-feed';
import { Button, buttonVariants } from '../components/ui/button';
import { Empty, EmptyDescription, EmptyContent, EmptyHeader, EmptyTitle } from '../components/ui/empty';
import { inputVariants } from '../components/ui/input';
import { NativeSelect } from '../components/ui/native-select';
import { FeedAttributionNotice } from './feed-attribution';
import { localeHref, type AppLanguage } from './language-path';
import { formatDate } from './policy-file-feed-copy';
import {
  workspaceFeedCopy,
  workspaceFeedDeadline,
  workspaceFeedFileStateKey,
  workspaceFeedMetaDetails,
  workspaceFeedSourceCoverageState,
  type WorkspaceFeedCopy,
} from './workspace-feed-copy';
import { policyFileHref, workspaceFilesHref, workspaceFeedHref } from './workspace-copy';

function fileHref(workspaceId: string, fileId: string, language: AppLanguage) {
  return localeHref(policyFileHref(workspaceId, fileId), language);
}

function itemHref(workspaceId: string, row: WorkspaceFeedRow, language: AppLanguage) {
  const params = new URLSearchParams();
  if (language === 'fr') params.set('lang', 'fr');
  params.set('reader', row.recordKey);
  if (row.officialUrl) params.set('official', row.officialUrl);
  return `${policyFileHref(workspaceId, row.fileId)}?${params.toString()}`;
}

function sourceLanguage(row: WorkspaceFeedRow): 'en' | 'fr' | null {
  return row.meta.language === 'en' || row.meta.language === 'fr' ? row.meta.language : null;
}

function FileCoverage({ file, workspaceId, language, t }: {
  file: WorkspaceFeedFile; workspaceId: string; language: AppLanguage; t: WorkspaceFeedCopy;
}) {
  const state = workspaceFeedFileStateKey(file);
  const monitored = file.state === 'available' ? file.observation?.monitoredLanguages ?? [] : [];
  const missingLanguages = file.state === 'available' && file.hasCriteria
    ? (['en', 'fr'] as const).filter(item => !monitored.includes(item))
    : [];
  return <li className="workspace-editorial-row">
    <div className="min-w-0">
      <h3 className="workspace-editorial-title">
        <Link to={fileHref(workspaceId, file.id, language)}>{file.title}</Link>
      </h3>
      <p className="workspace-editorial-meta">
        <span className="workspace-feed-state" data-state={state}>{t.fileStates[state]}</span>
        {file.state === 'unavailable' && <> · {t.fileUnavailable}</>}
        {file.state === 'available' && !file.hasCriteria && <> · {t.fileNoCriteria}</>}
      </p>
      {file.state === 'available' && <>
        {file.coverage.length === 0
          ? <p className="workspace-editorial-meta">{t.coverageEmpty}</p>
          : file.coverage.every(item => item.state === 'covered')
            ? <p className="workspace-editorial-meta">{t.coverageNoGaps}</p>
            : <ul className="workspace-feed-coverage-sources" role="list">
              {file.coverage.filter(item => item.state !== 'covered').map(item =>
                <li key={item.source} className="workspace-editorial-meta">
                  <span>{t.sourceLabels[item.source]}</span>{' · '}
                  <span className="workspace-feed-state" data-state={item.state}>{t.sourceStates[item.state]}</span>
                  {item.note && <span> — {item.note}</span>}
                </li>)}
            </ul>}
        {missingLanguages.length > 0 && <p className="workspace-editorial-meta">
          {missingLanguages.map(item => t.missingLanguage(item)).join(' · ')}
        </p>}
        {monitored.length > 0 && <p className="workspace-editorial-meta">
          {t.monitoredLanguages(monitored.map(item => t.languages[item]).join(', '))}
        </p>}
        {file.rowCount === 0 && <p className="workspace-editorial-meta">{t.fileNoRows}</p>}
        {(file.hiddenExclusionCount > 0 || file.dismissedCount > 0) && <p className="workspace-editorial-meta">
          {[
            file.hiddenExclusionCount > 0 ? t.hiddenExclusions(file.hiddenExclusionCount) : null,
            file.dismissedCount > 0 ? t.dismissedRecords(file.dismissedCount) : null,
          ].filter(Boolean).join(' · ')}
        </p>}
      </>}
    </div>
  </li>;
}

function FeedRowMetadata({ row, language, t }: {
  row: WorkspaceFeedRow; language: AppLanguage; t: WorkspaceFeedCopy;
}) {
  const dateValue = row.meta.dateISO ?? row.meta.date;
  const dateLabel = dateValue ? formatDate(row.meta.dateISO ?? dateValue, language) : null;
  const deadline = workspaceFeedDeadline(row.meta, language);
  const details = workspaceFeedMetaDetails(row.meta, language);
  const hasMeta = details.length > 0 || dateLabel !== null || deadline !== null || row.saved || row.tracked;
  if (!hasMeta) return null;
  return <p className="workspace-editorial-meta">
    {details.length > 0 && <span>{details.join(' · ')}</span>}
    {dateLabel && <>{details.length > 0 ? ' · ' : ''}{t.sourceDate}:{' '}
      <time dateTime={row.meta.dateISO ?? dateValue}>{dateLabel}</time></>}
    {deadline && <> · {deadline}</>}
    {row.saved && <> · {t.saved}</>}
    {row.tracked && <> · {t.tracked}</>}
  </p>;
}

function FeedRowItem({ row, file, workspaceId, language, t }: {
  row: WorkspaceFeedRow; file: WorkspaceFeedFile | undefined; workspaceId: string; language: AppLanguage; t: WorkspaceFeedCopy;
}) {
  const sourceState = workspaceFeedSourceCoverageState(file, row.source);
  const languageKey = sourceLanguage(row);
  const sourceStateLabel = sourceState === 'covered' ? null : t.sourceStates[sourceState];
  return <li className="workspace-editorial-row workspace-feed-row">
    <div className="min-w-0">
      <h4 className="workspace-editorial-title">
        <Link to={itemHref(workspaceId, row, language)} lang={languageKey ?? undefined}
          aria-label={`${row.title} · ${t.openInFile}`}>{row.title}</Link>
      </h4>
      <p className="workspace-editorial-meta">
        <span>{t.sourceLabels[row.source]}</span>
        {' · '}{t.languageLabel}:{' '}
        <span lang={languageKey ?? undefined}>{languageKey ? t.languages[languageKey] : t.languages.unknown}</span>
        {sourceStateLabel && <> · <span className="workspace-feed-state" data-state={sourceState}>{sourceStateLabel}</span></>}
      </p>
      <FeedRowMetadata row={row} language={language} t={t} />
      {row.flags.length > 0 && <p className="workspace-editorial-meta workspace-feed-row-flags">
        {row.flags.map(flag => <span key={flag} className="workspace-feed-flag" data-flag={flag}>{t.flags[flag]}</span>)}
      </p>}
      <p className="workspace-editorial-meta">
        {row.officialUrl
          ? <a href={row.officialUrl} target="_blank" rel="noopener noreferrer" lang={languageKey ?? undefined}
              aria-label={`${t.officialSource}: ${row.title}`}>{t.officialSource}
            <ExternalLink aria-hidden="true" size={13} /></a>
          : <span>{t.noOfficialSource}</span>}
      </p>
      {row.meta.attribution && <FeedAttributionNotice attribution={row.meta.attribution}
        label={t.attribution} sourceLanguage={languageKey ?? undefined} />}
    </div>
  </li>;
}

export function WorkspaceFeedView({ workspaceId, data, language, loading = false }: {
  workspaceId: string; data: WorkspaceFeedResult; language: AppLanguage; loading?: boolean;
}) {
  const t = workspaceFeedCopy[language];
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = readWorkspaceFeedFilters(searchParams, { fileIds: data.files.map(file => file.id) });
  const fileFilterId = useId();
  const sourceFilterId = useId();
  const languageFilterId = useId();
  const flagFilterId = useId();
  const savedFilterId = useId();
  const fromFilterId = useId();
  const toFilterId = useId();
  const filtered = filterWorkspaceFeedRows(data.rows, filters);
  const activeFilters = activeWorkspaceFeedFilterCount(filters);
  const filesById = new Map(data.files.map(file => [file.id, file]));
  const sourceStates = workspaceFeedSourceStates(data.files);
  const connectedSources = new Set(workspaceFeedConnectedSources(data.files, data.rows));
  const connectedSourceList = feedSourceKeys.filter(source => connectedSources.has(source));
  const unavailableSourceList = feedSourceKeys.filter(source => !connectedSources.has(source));
  const unavailableFiles = data.files.filter(file => file.state === 'unavailable');
  const limitedFiles = data.files.filter(file => file.state === 'unavailable' || (
    file.state === 'available' && (
      file.observation?.outcome === 'partial' || file.observation?.outcome === 'failed'
      || file.coverage.some(item => item.state !== 'covered')
    )));
  const allUnavailable = data.files.length > 0 && unavailableFiles.length === data.files.length;
  const countSourceStates = (state: 'partial' | 'not-covered' | 'unavailable') =>
    data.files.reduce((total, file) => total + file.coverage.filter(item => item.state === state).length, 0);
  const partialSources = countSourceStates('partial');
  const notCoveredSources = countSourceStates('not-covered');
  const unavailableSources = countSourceStates('unavailable');
  const fileIdsWithRows = new Set(filtered.map(row => row.fileId));
  const orderedFiles = data.files.filter(file => fileIdsWithRows.has(file.id));
  const applyFilters = (next: WorkspaceFeedFilters) => {
    setSearchParamsWithUpdates(setSearchParams, workspaceFeedFilterUpdates(next), { replace: true });
  };
  function updateFilter<K extends keyof WorkspaceFeedFilters>(key: K, value: WorkspaceFeedFilters[K]) {
    applyFilters({ ...filters, [key]: value });
  }
  const clearFilters = () => applyFilters(defaultWorkspaceFeedFilters);
  const feedPath = localeHref(workspaceFeedHref(workspaceId), language);

  return <section className="workspace-surface workspace-feed" aria-labelledby="workspace-feed-title" aria-busy={loading || undefined}>
    <header className="workspace-surface-header"><div>
      <h1 id="workspace-feed-title">{t.title}</h1>
      <p className="workspace-surface-description">{t.description}</p>
    </div></header>
    {loading && <p className="workspace-feed-loading" role="status" aria-live="polite">{t.loading}</p>}
    <p className="workspace-editorial-meta workspace-feed-boundary">{t.boundary}</p>
    {data.filesTruncated && <p className="workspace-notice" role="status">{t.filesBound(data.files.length, data.fileCount)}</p>}

    {data.files.length === 0
      ? <Empty>
        <EmptyHeader>
          <EmptyTitle>{t.noMonitoredTitle}</EmptyTitle>
          <EmptyDescription>{t.noMonitored}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Link to={localeHref(workspaceFilesHref(workspaceId), language)}>{t.openFiles}</Link>
        </EmptyContent>
      </Empty>
      : allUnavailable
        ? <div className="workspace-notice workspace-feed-error" role="alert">
          <h2>{t.errorTitle}</h2>
          <p>{t.errorAll}</p>
          <a href={feedPath} data-slot="button" className={buttonVariants({ variant: 'outline', size: 'touch', className: 'whitespace-normal' })}>
            {t.retry}
          </a>
        </div>
        : <>
          <section className="workspace-surface-section" aria-labelledby="workspace-feed-coverage-title">
            <h2 id="workspace-feed-coverage-title">{t.coverageTitle}</h2>
            <p className="workspace-watch-summary">
              {t.coverageSummary(data.files.length, partialSources, notCoveredSources, unavailableSources, unavailableFiles.length)}
            </p>
            <p className="workspace-editorial-meta">{t.coverageBoundary}</p>
            {limitedFiles.length > 0 && <div className="workspace-notice" role="status">
              <p>{t.partialNotice(data.rows.length, limitedFiles.length)}</p>
            </div>}
            <ul className="workspace-editorial-list" role="list">
              {data.files.map(file => <FileCoverage key={file.id} file={file} workspaceId={workspaceId}
                language={language} t={t} />)}
            </ul>
          </section>

          <section className="workspace-surface-section" aria-labelledby="workspace-feed-records-title">
            <h2 id="workspace-feed-records-title">{t.recordsTitle}</h2>
            <div role="search" aria-label={t.filterTitle} className="workspace-feed-filters">
              <div className="workspace-feed-filter">
                <label htmlFor={fileFilterId}>{t.filterFile}</label>
                <NativeSelect id={fileFilterId} value={filters.fileId} size="touch"
                  onChange={event => updateFilter('fileId', event.currentTarget.value)}>
                  <option value="all">{t.allFiles}</option>
                  {data.files.map(file => <option key={file.id} value={file.id}>{file.title}</option>)}
                </NativeSelect>
              </div>
              <div className="workspace-feed-filter">
                <label htmlFor={sourceFilterId}>{t.filterSource}</label>
                <NativeSelect id={sourceFilterId} value={filters.source} size="touch"
                  onChange={event => updateFilter('source', event.currentTarget.value as WorkspaceFeedFilters['source'])}>
                  <option value="all">{t.allSources}</option>
                  {connectedSourceList.map(source => <option key={source} value={source}>{t.sourceLabels[source]}</option>)}
                  {unavailableSourceList.length > 0 && <optgroup label={t.unconnectedSources}>
                    {unavailableSourceList.map(source => <option key={source} value={source} disabled>
                      {t.sourceLabels[source]} · {t.sourceStates[sourceStates.get(source) ?? 'unavailable']}
                    </option>)}
                  </optgroup>}
                </NativeSelect>
              </div>
              <div className="workspace-feed-filter">
                <label htmlFor={languageFilterId}>{t.filterLanguage}</label>
                <NativeSelect id={languageFilterId} value={filters.language} size="touch"
                  onChange={event => updateFilter('language', event.currentTarget.value as WorkspaceFeedFilters['language'])}>
                  <option value="all">{t.allLanguages}</option>
                  <option value="en">{t.languages.en}</option>
                  <option value="fr">{t.languages.fr}</option>
                </NativeSelect>
              </div>
              <div className="workspace-feed-filter">
                <label htmlFor={flagFilterId}>{t.filterFlag}</label>
                <NativeSelect id={flagFilterId} value={filters.flag} size="touch"
                  onChange={event => updateFilter('flag', event.currentTarget.value as WorkspaceFeedFilters['flag'])}>
                  <option value="all">{t.allFlags}</option>
                  {workspaceFeedFilterFlags.map(flag => <option key={flag} value={flag}>{t.flags[flag]}</option>)}
                </NativeSelect>
              </div>
              <div className="workspace-feed-filter">
                <label htmlFor={savedFilterId}>{t.filterSaved}</label>
                <NativeSelect id={savedFilterId} value={filters.saved} size="touch"
                  onChange={event => updateFilter('saved', event.currentTarget.value as WorkspaceFeedFilters['saved'])}>
                  <option value="all">{t.allSaved}</option>
                  <option value="saved">{t.savedOption}</option>
                  <option value="tracked">{t.trackedOption}</option>
                </NativeSelect>
              </div>
              <div className="workspace-feed-filter">
                <label htmlFor={fromFilterId}>{t.fromDate}</label>
                <input id={fromFilterId} type="date" className={inputVariants({ size: 'touch' })} value={filters.from}
                  onChange={event => updateFilter('from', event.currentTarget.value)} />
              </div>
              <div className="workspace-feed-filter">
                <label htmlFor={toFilterId}>{t.toDate}</label>
                <input id={toFilterId} type="date" className={inputVariants({ size: 'touch' })} value={filters.to}
                  onChange={event => updateFilter('to', event.currentTarget.value)} />
              </div>
              <Button type="button" variant="outline" size="touch" isDisabled={activeFilters === 0} onPress={clearFilters}>
                {t.clearFilters}
              </Button>
            </div>
            <p className="workspace-editorial-meta" role="status" aria-live="polite">
              {t.resultCount(filtered.length, data.rows.length)}
              {activeFilters > 0 && <> · {t.filtersApplied(activeFilters)}</>}
            </p>
            {data.rowsTruncated && <p className="workspace-editorial-meta">{t.rowsBound(data.rows.length, data.totalRowCount)}</p>}
            {filtered.length === 0
              ? <Empty>
                <EmptyHeader>
                  <EmptyTitle>{activeFilters > 0 ? t.emptyFilteredTitle : t.emptyTitle}</EmptyTitle>
                  <EmptyDescription>{activeFilters > 0 ? t.emptyFiltered : t.empty}</EmptyDescription>
                </EmptyHeader>
                {activeFilters > 0 && <EmptyContent>
                  <Button type="button" variant="outline" size="touch" onPress={clearFilters}>{t.clearFilters}</Button>
                </EmptyContent>}
              </Empty>
              : <div className="workspace-feed-groups">
                {orderedFiles.map(file => {
                  const rows = filtered.filter(row => row.fileId === file.id);
                  const state = workspaceFeedFileStateKey(file);
                  return <section className="workspace-feed-group" key={file.id} aria-labelledby={`workspace-feed-file-${file.id}`}>
                    <header className="workspace-feed-group-header">
                      <h3 id={`workspace-feed-file-${file.id}`}>
                        <Link to={fileHref(workspaceId, file.id, language)}>{file.title}</Link>
                      </h3>
                      <p className="workspace-editorial-meta">
                        <span className="workspace-feed-state" data-state={state}>{t.fileStates[state]}</span>
                        {' · '}{t.groupCount(rows.length, file.rowCount)}
                      </p>
                      {file.truncated && <p className="workspace-editorial-meta">{t.fileRowsBound}</p>}
                    </header>
                    <ul className="workspace-editorial-list workspace-feed-list" role="list">
                      {rows.map(row => <FeedRowItem key={`${row.fileId}:${row.recordKey}`} row={row}
                        file={filesById.get(row.fileId)} workspaceId={workspaceId} language={language} t={t} />)}
                    </ul>
                  </section>;
                })}
              </div>}
          </section>
        </>}
  </section>;
}
