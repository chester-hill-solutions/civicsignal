import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { setSearchParamsWithUpdates } from '@chester-hill-solutions/search-params';
import { ExternalLink } from 'lucide-react';
import { Link, useFetcher, useLocation, useSearchParams, type FetcherWithComponents } from 'react-router';
import { feedFlagKeys, feedSourceKeys, type FeedCoverage, type FeedFlag, type FeedRecord } from '../../../src/web/policy-file-feed';
import { readerCitation, readerRecordKey, safeHttpsSourceUrl, type ReaderRecord } from '../../../src/web/policy-reader';
import {
  activeWorkspaceFeedFilterCount,
  defaultWorkspaceFeedFilters,
  filterWorkspaceFeedRows,
  readWorkspaceFeedFilters,
  workspaceFeedConnectedSources,
  workspaceFeedFilterFlags,
  workspaceFeedFilterUpdates,
  workspaceFeedSourceCell,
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
import { coverageMatrixAllClear, coverageMatrixCells, formatDate } from './policy-file-feed-copy';
import { buildReader, CoverageMatrix, editableFeedEvidenceActions } from './policy-file-feed';
import {
  PolicyFileEvidenceActions,
  PolicyReaderSheet,
  readerCitationLabels,
  type EditableFeedEvidenceActions,
} from './policy-reader-sheet';
import {
  workspaceFeedCopy,
  workspaceFeedDeadline,
  workspaceFeedFileStateKey,
  workspaceFeedMetaDetails,
  workspaceFeedWhyText,
  type WorkspaceFeedCopy,
} from './workspace-feed-copy';
import { policyFileHref, workspaceFilesHref, workspaceFeedHref } from './workspace-copy';

type FlagIntent = 'flag' | 'unflag';
type DismissReason = 'off-topic' | 'term-ambiguity' | 'wrong-subject';
type FlagResponse = { state?: string; flag?: FeedFlag; recordKey?: string };
type DismissResponse = { state?: string; recordKey?: string; term?: string; reason?: string };
type UndismissResponse = { state?: string };
type FlagRequest = { intent: FlagIntent; flag: FeedFlag; recordKey: string; fileId: string };
type DismissRequest = { reason: DismissReason; recordKey: string; fileId: string; title: string };

type FeedFlagControls = {
  actionPath: string;
  flag: FetcherWithComponents<FlagResponse>;
  dismiss: FetcherWithComponents<DismissResponse>;
  flagPending: { recordKey: string; flag: FeedFlag } | null;
  dismissPendingRecordKey: string | null;
  onFlagSubmit: (request: FlagRequest) => void;
  onDismissSubmit: (request: DismissRequest) => void;
};

const FeedFlagControlsContext = createContext<FeedFlagControls | null>(null);
const dismissReasons: DismissReason[] = ['off-topic', 'term-ambiguity', 'wrong-subject'];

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

/** Synthetic feed record from server-resolved row fields only; never invents proof or text. */
function feedRecordForRow(row: WorkspaceFeedRow): FeedRecord {
  const { attribution, ...meta } = row.meta;
  return {
    recordKey: row.recordKey,
    source: row.source,
    kind: row.kind,
    title: row.title,
    meta: {
      ...meta,
      officialUrl: row.officialUrl ?? undefined,
      ...(attribution ? { body: attribution } : {}),
    },
    matchReasons: row.matchReasons,
    hiddenExclusionCount: 0,
    flags: row.flags,
    saved: row.saved,
    tracked: row.tracked,
    excerpt: row.readerExcerpt,
    reader: {
      path: `?reader=${encodeURIComponent(row.recordKey)}`,
      contentState: row.readerContentState ?? 'metadata-only',
    },
    evidenceProof: row.evidenceProof,
    sourceKey: row.sourceKey,
    gazetteEvent: row.gazetteEvent,
    bill: row.bill,
    consultation: row.consultation,
  };
}

function withFileId(actions: EditableFeedEvidenceActions | undefined, fileId: string) {
  return actions ? { ...actions, fileId } : undefined;
}

function CopyCitationButton({ record, language, t }: {
  record: ReaderRecord; language: AppLanguage; t: WorkspaceFeedCopy;
}) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  return <span className="workspace-feed-copy">
    <button type="button" className="workspace-feed-button" onClick={async () => {
      try {
        await navigator.clipboard.writeText(readerCitation(record, readerCitationLabels(language)));
        setStatus('copied');
      } catch { setStatus('failed'); }
    }}>{t.copyCitation}</button>
    {status !== 'idle' && <span className="workspace-feed-copy-status" role={status === 'failed' ? 'alert' : 'status'}>
      {status === 'copied' ? t.copied : t.copyFailed}
    </span>}
  </span>;
}

function FeedFlagDismissBoundary({ actionPath, language, children }: {
  actionPath: string; language: AppLanguage; children: ReactNode;
}) {
  const t = workspaceFeedCopy[language];
  const flag = useFetcher<FlagResponse>();
  const dismiss = useFetcher<DismissResponse>();
  const undismiss = useFetcher<UndismissResponse>();
  const [flagRequest, setFlagRequest] = useState<FlagRequest | null>(null);
  const [flagFeedback, setFlagFeedback] = useState<{
    intent: FlagIntent; flag: FeedFlag; recordKey: string; fileId: string; status: 'saved' | 'cleared' | 'error';
  } | null>(null);
  const [dismissRequest, setDismissRequest] = useState<DismissRequest | null>(null);
  const [dismissed, setDismissed] = useState<{
    fileId: string; recordKey: string; term: string; title: string;
  } | null>(null);
  const [dismissError, setDismissError] = useState(false);
  const [undoStatus, setUndoStatus] = useState<'idle' | 'undone' | 'error'>('idle');
  const processedFlagData = useRef<FlagResponse | undefined>(undefined);
  const processedDismissData = useRef<DismissResponse | undefined>(undefined);
  const processedUndismissData = useRef<UndismissResponse | undefined>(undefined);

  useEffect(() => {
    const data = flag.data;
    if (!data || !flagRequest || flag.state !== 'idle' || processedFlagData.current === data) return;
    processedFlagData.current = data;
    if (flagRequest.intent === 'flag' && data.state === 'saved') {
      setFlagFeedback({ ...flagRequest, status: 'saved' });
    } else if (flagRequest.intent === 'unflag' && (data.state === 'cleared' || data.state === 'saved')) {
      setFlagFeedback({ ...flagRequest, status: 'cleared' });
    } else {
      setFlagFeedback({ ...flagRequest, status: 'error' });
    }
  }, [flag.data, flag.state, flagRequest]);

  useEffect(() => {
    const data = dismiss.data;
    if (!data || !dismissRequest || dismiss.state !== 'idle' || processedDismissData.current === data) return;
    processedDismissData.current = data;
    if (data.state === 'saved' && data.term && data.recordKey) {
      setDismissed({ fileId: dismissRequest.fileId, recordKey: data.recordKey, term: data.term, title: dismissRequest.title });
      setDismissError(false);
      setUndoStatus('idle');
    } else {
      setDismissError(true);
    }
  }, [dismiss.data, dismiss.state, dismissRequest]);

  useEffect(() => {
    const data = undismiss.data;
    if (!data || undismiss.state !== 'idle' || processedUndismissData.current === data) return;
    processedUndismissData.current = data;
    if (data.state === 'saved' || data.state === 'cleared' || data.state === 'removed') {
      setDismissed(null);
      setDismissError(false);
      setUndoStatus('undone');
    } else if (data.state) {
      setUndoStatus('error');
    }
  }, [undismiss.data, undismiss.state]);

  const flagPending = flag.state !== 'idle' && flagRequest
    ? { recordKey: flagRequest.recordKey, flag: flagRequest.flag } : null;
  const dismissPendingRecordKey = dismiss.state !== 'idle' && dismissRequest ? dismissRequest.recordKey : null;
  const value: FeedFlagControls = {
    actionPath,
    flag,
    dismiss,
    flagPending,
    dismissPendingRecordKey,
    onFlagSubmit: request => { setFlagFeedback(null); setFlagRequest(request); },
    onDismissSubmit: request => { setDismissError(false); setDismissRequest(request); },
  };
  const undoIrrelevant = flagFeedback?.status === 'saved' && flagFeedback.intent === 'flag' && flagFeedback.flag === 'irrelevant';
  return <FeedFlagControlsContext.Provider value={value}>
    {(flagFeedback || dismissed || dismissError || undoStatus !== 'idle') && <div className="workspace-feed-action-status">
      {flagFeedback?.status === 'error' && <p role="alert" className="workspace-feed-undo-status">{t.flagError}</p>}
      {flagFeedback && flagFeedback.status !== 'error' && <p role="status" className="workspace-feed-undo-status">
        <span>{flagFeedback.status === 'saved' ? t.flagSaved(t.flags[flagFeedback.flag]) : t.flagCleared(t.flags[flagFeedback.flag])}</span>
        {undoIrrelevant && <button type="button" className="workspace-feed-undo-button" onClick={() => {
          const request: FlagRequest = { intent: 'unflag', flag: flagFeedback.flag, recordKey: flagFeedback.recordKey, fileId: flagFeedback.fileId };
          setFlagFeedback(null);
          setFlagRequest(request);
          void flag.submit({ intent: 'unflag', fileId: request.fileId, recordKey: request.recordKey, flag: request.flag }, { method: 'post', action: actionPath });
        }}>{t.undo}</button>}
      </p>}
      {dismissed && <p role="status" className="workspace-feed-undo-status">
        <span>{t.dismissedNotice(dismissed.title)}</span>
        <button type="button" className="workspace-feed-undo-button" disabled={undismiss.state !== 'idle'} onClick={() => {
          void undismiss.submit({ intent: 'undismiss', fileId: dismissed.fileId, recordKey: dismissed.recordKey, term: dismissed.term },
            { method: 'post', action: actionPath });
        }}>{t.undo}</button>
      </p>}
      {dismissError && <p role="alert" className="workspace-feed-undo-status">{t.dismissError}</p>}
      {undoStatus === 'undone' && <p role="status" className="workspace-feed-undo-status">{t.undoneNotice}</p>}
      {undoStatus === 'error' && <p role="alert" className="workspace-feed-undo-status">{t.undismissError}</p>}
    </div>}
    {children}
  </FeedFlagControlsContext.Provider>;
}

function unavailableFileCoverage(): FeedCoverage[] {
  return feedSourceKeys.map(source => ({
    source, state: 'unavailable' as const,
    languages: {
      en: { state: 'unavailable' as const, reason: 'storage-unavailable' as const },
      fr: { state: 'unavailable' as const, reason: 'storage-unavailable' as const },
    },
  }));
}

function fileCoverageStatus(file: WorkspaceFeedFile, t: WorkspaceFeedCopy): string | null {
  if (file.state !== 'available') return null;
  if (file.coverage.length === 0) return t.coverageEmpty;
  return coverageMatrixAllClear(file.coverage) ? t.coverageNoGaps : t.coverageIncomplete;
}

function FileCoverage({ file, workspaceId, language, t }: {
  file: WorkspaceFeedFile; workspaceId: string; language: AppLanguage; t: WorkspaceFeedCopy;
}) {
  const state = workspaceFeedFileStateKey(file);
  const monitored = file.state === 'available' ? file.observation?.monitoredLanguages ?? [] : [];
  const missingLanguages = file.state === 'available' && file.hasCriteria
    ? (['en', 'fr'] as const).filter(item => !monitored.includes(item))
    : [];
  const matrixCoverage = file.state === 'unavailable' ? unavailableFileCoverage() : file.coverage;
  const coverageStatus = fileCoverageStatus(file, t);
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
        {coverageStatus && <p className="workspace-editorial-meta">{coverageStatus}</p>}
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
      <CoverageMatrix coverage={matrixCoverage} language={language}
        caption={`${t.coverageMatrix.caption}${language === 'fr' ? ' : ' : ': '}${file.title}`} />
    </div>
  </li>;
}

function FeedRowMetadata({ row, language, t }: {
  row: WorkspaceFeedRow; language: AppLanguage; t: WorkspaceFeedCopy;
}) {
  const colon = language === 'fr' ? ' : ' : ': ';
  const dateValue = row.meta.dateISO ?? row.meta.date;
  const dateLabel = dateValue ? formatDate(row.meta.dateISO ?? dateValue, language) : null;
  const deadline = workspaceFeedDeadline(row.meta, language);
  const details = workspaceFeedMetaDetails(row.meta, language);
  const hasMeta = details.length > 0 || dateLabel !== null || deadline !== null || row.saved || row.tracked;
  if (!hasMeta) return null;
  return <p className="workspace-editorial-meta">
    {details.length > 0 && <span>{details.join(' · ')}</span>}
    {dateLabel && <>{details.length > 0 ? ' · ' : ''}{t.sourceDate}{colon}
      <time dateTime={row.meta.dateISO ?? dateValue}>{dateLabel}</time></>}
    {deadline && <> · {deadline}</>}
    {row.saved && <> · {t.saved}</>}
    {row.tracked && <> · {t.tracked}</>}
  </p>;
}

function FeedRowItem({ row, file, workspaceId, language, t, actionPath, canWrite, canBrief, readerEnabled, onOpenReader }: {
  row: WorkspaceFeedRow; file: WorkspaceFeedFile | undefined; workspaceId: string; language: AppLanguage; t: WorkspaceFeedCopy;
  actionPath: string; canWrite: boolean; canBrief: boolean; readerEnabled: boolean;
  onOpenReader: (row: WorkspaceFeedRow, element: HTMLButtonElement) => void;
}) {
  const dismissId = useId();
  const controls = useContext(FeedFlagControlsContext);
  const [dismissReason, setDismissReason] = useState<DismissReason>('off-topic');
  const colon = language === 'fr' ? ' : ' : ': ';
  const languageKey = sourceLanguage(row);
  const matrixCell = languageKey && file?.state === 'available'
    ? workspaceFeedSourceCell(file, row.source, languageKey)
    : { state: 'unknown' as const };
  const sourceStateLabel = matrixCell.state === 'checked' ? null : t.coverageMatrix.states[matrixCell.state];
  const record = feedRecordForRow(row);
  const whyText = workspaceFeedWhyText(row.matchReasons, language);
  const rowActions = withFileId(editableFeedEvidenceActions(record, canWrite, actionPath, canBrief), row.fileId);
  const citationRecord = buildReader(record, language, file?.coverage, file?.checkedAt ?? null);
  const flagPending = controls?.flagPending?.recordKey === row.recordKey ? controls.flagPending.flag : null;
  const dismissPending = controls?.dismissPendingRecordKey === row.recordKey;
  return <li className="workspace-editorial-row workspace-feed-row">
    <div className="min-w-0">
      <h4 className="workspace-editorial-title">
        {readerEnabled
          ? <button type="button" className="workspace-feed-row-open" lang={languageKey ?? undefined}
              aria-haspopup="dialog" aria-label={`${row.title} · ${t.openReader}`}
              onClick={event => onOpenReader(row, event.currentTarget)}>{row.title}</button>
          : <Link to={itemHref(workspaceId, row, language)} lang={languageKey ?? undefined}
              aria-label={`${row.title} · ${t.openInFile}`}>{row.title}</Link>}
      </h4>
      <p className="workspace-editorial-meta workspace-feed-row-file">
        {t.policyFile}{colon}<Link to={fileHref(workspaceId, row.fileId, language)}>{row.fileTitle}</Link>
      </p>
      <p className="workspace-editorial-meta">
        <span>{t.sourceFamily}{colon}{t.sourceLabels[row.source]}</span>
        {' · '}{t.languageLabel}{colon}
        <span lang={languageKey ?? undefined}>{languageKey ? t.languages[languageKey] : t.languages.unknown}</span>
        {sourceStateLabel && <> · <span className="workspace-feed-state" data-state={matrixCell.state}>{sourceStateLabel}</span></>}
      </p>
      <FeedRowMetadata row={row} language={language} t={t} />
      {row.flags.length > 0 && <p className="workspace-editorial-meta workspace-feed-row-flags">
        {row.flags.map(flag => <span key={flag} className="workspace-feed-flag" data-flag={flag}>{t.flags[flag]}</span>)}
      </p>}
      {whyText && <p className="workspace-editorial-meta workspace-feed-row-why">
        <span className="workspace-feed-row-why-label">{t.whyLabel}{colon}</span>{whyText}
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
      <div className="workspace-feed-row-actions">
        {rowActions && <PolicyFileEvidenceActions actions={rowActions} language={language} />}
        <CopyCitationButton record={citationRecord} language={language} t={t} />
        {controls && <details className="workspace-feed-flag-details">
          <summary aria-label={`${t.flagActions}: ${row.title}`}>{t.filterFlag}</summary>
          <div className="workspace-feed-flag-menu">
            {feedFlagKeys.map(flag => {
              const active = row.flags.includes(flag);
              const pending = flagPending === flag;
              const intent: FlagIntent = active ? 'unflag' : 'flag';
              return <controls.flag.Form method="post" action={controls.actionPath} key={flag}
                onSubmit={() => controls.onFlagSubmit({ intent, flag, recordKey: row.recordKey, fileId: row.fileId })}>
                <input type="hidden" name="intent" value={intent} />
                <input type="hidden" name="fileId" value={row.fileId} />
                <input type="hidden" name="recordKey" value={row.recordKey} />
                <input type="hidden" name="flag" value={flag} />
                <button type="submit" className="workspace-feed-flag-option" aria-pressed={active}
                  aria-busy={pending || undefined} disabled={pending || Boolean(flagPending)}
                  aria-label={`${t.flags[flag]}: ${row.title}`}>{pending ? t.saving : t.flags[flag]}</button>
              </controls.flag.Form>;
            })}
            {row.dismissible !== false && <controls.dismiss.Form method="post" action={controls.actionPath} className="workspace-feed-dismiss-form"
              onSubmit={() => controls.onDismissSubmit({ reason: dismissReason, recordKey: row.recordKey, fileId: row.fileId, title: row.title })}>
              <input type="hidden" name="intent" value="dismiss" />
              <input type="hidden" name="fileId" value={row.fileId} />
              <input type="hidden" name="recordKey" value={row.recordKey} />
              <label htmlFor={`workspace-feed-dismiss-${dismissId}`}>{t.dismissReason}</label>
              <select id={`workspace-feed-dismiss-${dismissId}`} name="reason" className="workspace-feed-dismiss-reason"
                value={dismissReason} disabled={dismissPending || undefined}
                onChange={event => setDismissReason(event.currentTarget.value as DismissReason)}>
                {dismissReasons.map(reason => <option key={reason} value={reason}>{t.dismissReasons[reason]}</option>)}
              </select>
              {languageKey && <input type="hidden" name="language" value={languageKey} />}
              <button type="submit" className="workspace-feed-button" disabled={dismissPending || undefined}
                aria-busy={dismissPending || undefined}>{dismissPending ? t.saving : t.dismiss}</button>
            </controls.dismiss.Form>}
          </div>
        </details>}
      </div>
      {!rowActions && <p className="workspace-editorial-meta workspace-feed-readonly">{t.readOnlyRecord}</p>}
    </div>
  </li>;
}

export function WorkspaceFeedView({ workspaceId, data, language, loading = false, flagsEnabled = false,
  readerEnabled = false, canWrite = false, canBrief = false }: {
  workspaceId: string; data: WorkspaceFeedResult; language: AppLanguage; loading?: boolean;
  flagsEnabled?: boolean; readerEnabled?: boolean; canWrite?: boolean; canBrief?: boolean;
}) {
  const t = workspaceFeedCopy[language];
  const { pathname, search } = useLocation();
  const actionPath = `${pathname}${search}`;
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
      || !coverageMatrixAllClear(file.coverage)
    )));
  const allUnavailable = data.files.length > 0 && unavailableFiles.length === data.files.length;
  const matrixCells = data.files.flatMap(file => coverageMatrixCells(file.state === 'unavailable' ? unavailableFileCoverage() : file.coverage));
  const checkedCells = matrixCells.filter(cell => cell.state === 'checked').length;
  const partialCells = matrixCells.filter(cell => cell.state === 'partial').length;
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

  const [localReaderKey, setLocalReaderKey] = useState<string | null>(null);
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null);
  const urlReaderKey = readerEnabled ? readerRecordKey(searchParams) : null;
  const activeReaderKey = localReaderKey ?? urlReaderKey;
  const requestedOfficialUrl = safeHttpsSourceUrl(searchParams.get('official'));
  const activeReaderRow = readerEnabled && activeReaderKey
    ? data.rows.find(row => row.recordKey === activeReaderKey) : undefined;
  const activeReaderRecord = activeReaderRow ? feedRecordForRow(activeReaderRow) : null;
  const activeReaderFile = activeReaderRow ? filesById.get(activeReaderRow.fileId) : undefined;
  const reader = activeReaderRecord && activeReaderRow?.readerContentState
    ? buildReader(activeReaderRecord, language, activeReaderFile?.coverage, activeReaderFile?.checkedAt ?? null)
    : null;
  const readerUnavailable = Boolean(readerEnabled && activeReaderKey && !reader);
  const readerOfficialUrl = activeReaderRow?.officialUrl ?? requestedOfficialUrl;
  const readerEditableActions = reader && activeReaderRecord && activeReaderRow && canWrite
    ? withFileId(editableFeedEvidenceActions(activeReaderRecord, canWrite, actionPath, canBrief), activeReaderRow.fileId)
    : undefined;
  const openRowReader = (row: WorkspaceFeedRow, element: HTMLButtonElement) => {
    if (!readerEnabled) return;
    setReturnFocus(element);
    setLocalReaderKey(row.recordKey);
  };
  const closeReader = () => {
    setLocalReaderKey(null);
    if (searchParams.has('reader') || searchParams.has('official')) {
      const next = new URLSearchParams(searchParams);
      next.delete('reader');
      next.delete('official');
      setSearchParams(next, { replace: true });
    }
  };

  const content = <>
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
              {t.coverageSummary(data.files.length, checkedCells, matrixCells.length, partialCells, unavailableFiles.length)}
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
                        file={filesById.get(row.fileId)} workspaceId={workspaceId} language={language} t={t}
                        actionPath={actionPath} canWrite={canWrite} canBrief={canBrief} readerEnabled={readerEnabled}
                        onOpenReader={openRowReader} />)}
                    </ul>
                  </section>;
                })}
              </div>}
          </section>
        </>}
  </>;

  return <section className="workspace-surface workspace-feed" aria-labelledby="workspace-feed-title" aria-busy={loading || undefined}>
    <header className="workspace-surface-header"><div>
      <h1 id="workspace-feed-title">{t.title}</h1>
      <p className="workspace-surface-description">{t.description}</p>
    </div></header>
    {loading && <p className="workspace-feed-loading" role="status" aria-live="polite">{t.loading}</p>}
    <p className="workspace-editorial-meta workspace-feed-boundary">{t.boundary}</p>
    {data.filesTruncated && <p className="workspace-notice" role="status">{t.filesBound(data.files.length, data.fileCount)}</p>}
    {flagsEnabled && canWrite
      ? <FeedFlagDismissBoundary actionPath={actionPath} language={language}>{content}</FeedFlagDismissBoundary>
      : content}
    {readerEnabled && <PolicyReaderSheet open={Boolean(reader) || readerUnavailable} record={reader} onClose={closeReader}
      returnFocus={returnFocus} language={language}
      unavailable={readerUnavailable ? { officialUrl: readerOfficialUrl } : undefined}
      editableFeedActions={readerEditableActions} />}
  </section>;
}
