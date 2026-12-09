import { Suspense, useEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react';
import { Await, Link, useFetcher, useRevalidator } from 'react-router';
import {
  briefCitationCopy, briefCitationDisplay, briefKeyText, numberBriefCitations,
  type BriefCitationResolution,
} from '../../../src/web/brief-citation';
import {
  briefDocumentFingerprint, briefDocumentText, type BriefBlock, type BriefDocument, type BriefInline,
} from '../../../src/web/brief-document';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { NativeSelect } from '../components/ui/native-select';
import { StatusBadge } from '../components/ui/status-badge';
import { Textarea } from '../components/ui/textarea';
import type { BriefEditorData, BriefEditorRail } from './brief-editor-loader.server';
import { briefEditorCopy, formatBriefEditorTime, type BriefEditorCopy } from './brief-editor-copy';
import {
  briefEditorCitationKeys, briefEditorDocumentForSave, briefEditorReducer, canSaveBrief, canSaveBriefFinal,
  citationFromCheck, citationFromSource, initialBriefEditorState, unverifiedCount,
  type BriefEditorAnnouncement, type BriefEditorEvent, type BriefEditorState, type BriefEditorTextTarget,
} from './brief-editor-state';
import { localeHref } from './language-path';
import { useAppLanguage } from './root';
import { savedBriefsHref } from './workspace-copy';

/** What the editor's save action returns; the route maps repository errors onto it. */
export type BriefEditorActionResult =
  | { state: 'saved'; operationId: string; version: number }
  | { state: 'conflict' | 'invalid' | 'forbidden' | 'unavailable'; operationId?: string };

type CitationRun = Extract<BriefInline, { type: 'citation' }>;
type Dispatch = (event: BriefEditorEvent) => void;

function announcementText(t: BriefEditorCopy, announcement: BriefEditorAnnouncement | null): string {
  if (!announcement) return '';
  switch (announcement.kind) {
    case 'saved-draft': return t.announcements.savedDraft(announcement.version);
    case 'saved-final': return t.announcements.savedFinal(announcement.version);
    case 'conflict': return t.announcements.conflict;
    case 'save-failed': return t.announcements.saveFailed;
    case 'copied': return t.announcements.copied;
    case 'reloaded': return t.announcements.reloaded(announcement.version);
  }
}

function citationNumbers(document: BriefDocument) {
  return numberBriefCitations(briefEditorCitationKeys(document));
}

/**
 * The brief editor surface.
 *
 * Editing is explicit-save only: nothing here saves on blur, on a timer, on
 * unload or on navigation. The one unload behaviour is a warning that text is
 * unsaved. The S3 proposal panel plugs in at the `aiRunning` branch of the
 * state machine; no S2 control dispatches `ai-started`.
 */
export function BriefEditor({ workspaceId, fileId, data, result }: {
  workspaceId: string;
  fileId: string;
  data: BriefEditorData;
  result?: BriefEditorActionResult;
}) {
  const language = useAppLanguage();
  const t = briefEditorCopy[language];
  const { access, brief, deferred } = data;
  const readOnly = !access.canWrite || brief.status === 'final';
  const [state, dispatch] = useReducer(briefEditorReducer, undefined,
    () => initialBriefEditorState({ currentVersion: brief.currentVersion, status: brief.status,
      updatedAt: brief.updatedAt, document: brief.version.document }));
  const fetcher = useFetcher<BriefEditorActionResult>();
  const revalidator = useRevalidator();
  const [target, setTarget] = useState<BriefEditorTextTarget | null>(null);
  const [notice, setNotice] = useState<'empty' | 'invalid' | null>(null);
  const [copyFallback, setCopyFallback] = useState(false);
  const [newBlockType, setNewBlockType] = useState<BriefBlock['type']>('paragraph');
  const conflictRef = useRef<HTMLDivElement>(null);
  const reloadRequested = useRef(false);
  const numbers = useMemo(() => citationNumbers(state.document), [state.document]);
  const marks = unverifiedCount(state.document);

  // The save result is applied only when its operation id matches the save in
  // flight, so a replayed or stale response can never overwrite newer text.
  useEffect(() => {
    const response = fetcher.data ?? result;
    if (!response?.operationId) return;
    if (response.state === 'saved') {
      dispatch({ type: 'save-succeeded', operationId: response.operationId, version: response.version, savedAt: Date.now() });
    } else if (response.state === 'conflict') {
      dispatch({ type: 'save-conflicted', operationId: response.operationId, remoteVersion: null });
    } else {
      dispatch({ type: 'save-failed', operationId: response.operationId });
    }
  }, [fetcher.data, result]);

  useEffect(() => {
    if (state.status === 'conflict') conflictRef.current?.focus();
  }, [state.status]);

  // A conflict reload fetches the winning head, then replaces the local
  // document only because the author asked for it.
  useEffect(() => {
    if (!reloadRequested.current) return;
    reloadRequested.current = false;
    dispatch({ type: 'reloaded', document: brief.version.document, version: brief.currentVersion,
      status: brief.status, savedAt: brief.updatedAt });
  }, [brief]);

  // Warn, never save, when unsaved text would be lost to an unload.
  useEffect(() => {
    if (!state.dirty) return;
    function warn(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [state.dirty]);

  async function save(saveStatus: 'draft' | 'final') {
    if (readOnly || fetcher.state !== 'idle' || state.pending) return;
    const prepared = briefEditorDocumentForSave(state.document);
    if (!prepared.ok) { setNotice(prepared.reason); return; }
    if (saveStatus === 'final' && unverifiedCount(prepared.document) > 0) return;
    setNotice(null);
    const operationId = crypto.randomUUID();
    let fingerprint: string;
    try {
      fingerprint = await briefDocumentFingerprint(prepared.document, { title: brief.title, language: brief.language });
    } catch {
      setNotice('invalid');
      return;
    }
    const documentJson = JSON.stringify(prepared.document);
    dispatch({ type: 'save-started', operationId, version: state.baseVersion, saveStatus, documentJson });
    try {
      fetcher.submit({ intent: 'save', expectedVersion: String(state.baseVersion), expectedFingerprint: fingerprint,
        operationId, status: saveStatus, document: documentJson }, { method: 'post' });
    } catch {
      dispatch({ type: 'save-failed', operationId });
    }
  }

  // Cmd/Ctrl+S is a shortcut for the visible Save draft button, nothing more.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void saveRef.current('draft');
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  async function copyMyText() {
    try {
      await navigator.clipboard.writeText(briefDocumentText(state.document));
      setCopyFallback(false);
      dispatch({ type: 'conflict-copied' });
    } catch {
      setCopyFallback(true);
    }
  }

  function reloadSaved() {
    reloadRequested.current = true;
    setCopyFallback(false);
    revalidator.revalidate();
  }

  function addBlock(input: { id: string; blockType: BriefBlock['type']; level?: 1 | 2 | 3; afterBlockId?: string }) {
    dispatch({ type: 'block-added', ...input });
    // Focus stays in the author's flow: the new block takes focus after render.
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`[data-block-id="${input.id}"] input, [data-block-id="${input.id}"] textarea`)?.focus();
    });
  }

  function citeSource(source: BriefEditorRail['evidence'][number] | BriefEditorRail['gazette'][number]) {
    const observedAt = 'gazette' in source ? source.gazette.observedAt : source.observedAt;
    const citation = citationFromSource({ ...source, observedAt }, crypto.randomUUID());
    if (citation) dispatch({ type: 'citation-inserted', citation, target: target ?? undefined });
  }

  function citeCheck(check: BriefEditorRail['checks'][number]) {
    const citation = citationFromCheck(check, crypto.randomUUID());
    if (citation) dispatch({ type: 'citation-inserted', citation, target: target ?? undefined });
  }

  const saveHint = saveHintFor(t, state, notice, marks);
  const statusLine = statusLineFor(t, state, language);
  const remoteVersion = brief.currentVersion > state.baseVersion ? brief.currentVersion : null;
  const failureLine = failureLineFor(t, fetcher.data);

  return <section className="workspace-surface" aria-labelledby="brief-editor-title">
    <header className="workspace-surface-header">
      <div className="min-w-0">
        <h2 id="brief-editor-title" className="policy-file-page-title">{t.title}</h2>
        <p className="workspace-surface-description">{t.description}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={brief.status}>{t.statuses[brief.status]}</StatusBadge>
        <StatusBadge tone="muted">{t.languages[brief.language]}</StatusBadge>
        <Link className="inline-flex min-h-11 items-center underline underline-offset-4"
          to={localeHref(savedBriefsHref(workspaceId, fileId), language)}>{t.backToList}</Link>
      </div>
    </header>

    <p className="muted">{brief.title} · {t.version(brief.currentVersion)} ·{' '}
      <time dateTime={new Date(brief.updatedAt).toISOString()}>{formatBriefEditorTime(brief.updatedAt, language)}</time>
    </p>
    <p className="muted">{t.briefLanguage}: {t.languages[brief.language]}</p>

    {readOnly && <div className="workspace-notice" role="status">
      <p>{brief.status === 'final' ? t.readOnlyFinal : t.readOnly}</p>
    </div>}

    {state.status === 'conflict' && <ConflictBanner t={t} bannerRef={conflictRef} remoteVersion={remoteVersion}
      copyFallback={copyFallback} documentText={briefDocumentText(state.document)} reloading={revalidator.state !== 'idle'}
      onCopy={copyMyText} onReload={reloadSaved} />}

    <p className="policy-brief-save-feedback" role="status" aria-live="polite">
      {announcementText(t, state.announcement)}
    </p>
    <p className="muted" aria-live="polite">{statusLine}</p>
    {failureLine && <p className="muted" role="alert">{failureLine}</p>}

    <div className="grid min-w-0 gap-6 lg:grid-cols-3">
      <div className="grid min-w-0 gap-6 lg:col-span-2">
        {!readOnly && <SaveControls t={t} state={state} hint={saveHint} onSave={save} />}
        <BlockList t={t} language={language} briefLanguage={brief.language} document={state.document}
          readOnly={readOnly} numbers={numbers} dispatch={dispatch} addBlock={addBlock}
          newBlockType={newBlockType} onNewBlockType={setNewBlockType} onTarget={setTarget} />
      </div>
      <EditorRail t={t} language={language} deferred={deferred} editable={!readOnly}
        onCiteSource={citeSource} onCiteCheck={citeCheck}
        onAddNote={note => dispatch({ type: 'note-added', id: crypto.randomUUID(), noteId: note.id,
          author: note.author, text: note.body })} />
    </div>
  </section>;
}

function saveHintFor(t: BriefEditorCopy, state: BriefEditorState, notice: 'empty' | 'invalid' | null, marks: number): string {
  if (notice === 'empty') return t.saveEmpty;
  if (notice === 'invalid') return t.saveInvalid;
  if (marks > 0) return t.unverifiedCount(marks);
  return !state.dirty && state.status === 'saved' ? t.saveDisabled : '';
}

function statusLineFor(t: BriefEditorCopy, state: BriefEditorState, language: 'en' | 'fr'): string {
  if (state.status === 'conflict') return t.conflict;
  if (state.status === 'drafting') return state.pending ? t.saving : t.drafting;
  if (state.status === 'aiRunning') return t.aiRunning;
  if (state.status === 'empty' || !state.lastSaved) return t.empty;
  const saved = state.lastSaved.status === 'final' ? t.savedFinal : t.savedDraft;
  return `${saved} ${formatBriefEditorTime(state.lastSaved.savedAt, language)}`;
}

function failureLineFor(t: BriefEditorCopy, response: BriefEditorActionResult | undefined): string {
  if (response?.state === 'forbidden') return t.forbidden;
  if (response?.state === 'unavailable') return t.unavailable;
  if (response?.state === 'invalid') return t.invalid;
  return '';
}

function ConflictBanner({ t, bannerRef, remoteVersion, copyFallback, documentText, reloading, onCopy, onReload }: {
  t: BriefEditorCopy;
  bannerRef: RefObject<HTMLDivElement | null>;
  remoteVersion: number | null;
  copyFallback: boolean;
  documentText: string;
  reloading: boolean;
  onCopy: () => Promise<void>;
  onReload: () => void;
}) {
  return <div ref={bannerRef} tabIndex={-1} role="alert" className="workspace-notice">
    <p>{t.conflict}</p>
    {remoteVersion !== null && <p>{t.conflictVersion(remoteVersion)}</p>}
    <div className="policy-file-actions">
      <Button type="button" size="touch" variant="outline" onPress={onCopy}>{t.copyMine}</Button>
      <Button type="button" size="touch" variant="outline" onPress={onReload} isDisabled={reloading}>{t.reloadSaved}</Button>
    </div>
    {copyFallback && <>
      <p className="muted">{t.copyFailed}</p>
      <label>{t.myText}<Textarea readOnly rows={8} value={documentText} /></label>
    </>}
  </div>;
}

function SaveControls({ t, state, hint, onSave }: {
  t: BriefEditorCopy;
  state: BriefEditorState;
  hint: string;
  onSave: (status: 'draft' | 'final') => Promise<void>;
}) {
  return <div className="policy-file-actions">
    <Button type="button" size="touch" pending={state.pending?.saveStatus === 'draft'}
      isDisabled={!canSaveBrief(state)} onPress={() => void onSave('draft')}>{t.saveDraft}</Button>
    <Button type="button" size="touch" variant="secondary" pending={state.pending?.saveStatus === 'final'}
      isDisabled={!canSaveBriefFinal(state)} onPress={() => void onSave('final')}>{t.saveFinal}</Button>
    {hint && <span className="muted">{hint}</span>}
  </div>;
}

function BlockList({ t, language, briefLanguage, document, readOnly, numbers, dispatch, addBlock,
  newBlockType, onNewBlockType, onTarget }: {
  t: BriefEditorCopy;
  language: 'en' | 'fr';
  briefLanguage: 'en' | 'fr';
  document: BriefDocument;
  readOnly: boolean;
  numbers: ReadonlyMap<string, number>;
  dispatch: Dispatch;
  addBlock: (input: { id: string; blockType: BriefBlock['type']; level?: 1 | 2 | 3; afterBlockId?: string }) => void;
  newBlockType: BriefBlock['type'];
  onNewBlockType: (type: BriefBlock['type']) => void;
  onTarget: (target: BriefEditorTextTarget) => void;
}) {
  return <section className="workspace-section" aria-labelledby="brief-blocks-title">
    <h3 id="brief-blocks-title">{t.blocks}</h3>
    {document.blocks.length === 0 && <p className="muted">{t.empty}</p>}
    {readOnly
      ? <div className="grid gap-3" lang={briefLanguage}>
        {document.blocks.map(block => <ReadBlock key={block.id} block={block} language={language} numbers={numbers} />)}
      </div>
      : <ol className="grid gap-3">
        {document.blocks.map((block, index) => <li key={block.id} data-block-id={block.id}
          onKeyDown={event => {
            if (!event.altKey) return;
            if (event.key === 'ArrowUp') { event.preventDefault(); dispatch({ type: 'block-moved', blockId: block.id, direction: 'up' }); }
            if (event.key === 'ArrowDown') { event.preventDefault(); dispatch({ type: 'block-moved', blockId: block.id, direction: 'down' }); }
          }}>
          <BlockEditor block={block} position={index + 1} total={document.blocks.length}
            language={language} briefLanguage={briefLanguage} t={t} numbers={numbers}
            onText={(runIndex, text) => dispatch({ type: 'text-changed', blockId: block.id, runIndex, text })}
            onTarget={onTarget}
            onEnter={() => addBlock({ id: crypto.randomUUID(), blockType: block.type,
              level: block.type === 'heading' ? block.level : undefined, afterBlockId: block.id })}
            onRemove={() => dispatch({ type: 'block-removed', blockId: block.id })}
            onMove={direction => dispatch({ type: 'block-moved', blockId: block.id, direction })}
            onTypeChange={(blockType, level) => dispatch({ type: 'block-type-changed', blockId: block.id, blockType, level })}
            onRemoveCitation={citationId => dispatch({ type: 'citation-removed', blockId: block.id, citationId })} />
        </li>)}
      </ol>}
    {!readOnly && <div className="policy-file-actions">
      <NativeSelect aria-label={t.blockTypeLabel} value={newBlockType} size="touch" className="max-w-48"
        onChange={event => onNewBlockType(event.currentTarget.value as BriefBlock['type'])}>
        <option value="paragraph">{t.blockTypes.paragraph}</option>
        <option value="heading">{t.blockTypes.heading}</option>
        <option value="bullet">{t.blockTypes.bullet}</option>
        <option value="note">{t.blockTypes.note}</option>
      </NativeSelect>
      <Button type="button" size="touch" variant="outline"
        onPress={() => addBlock({ id: crypto.randomUUID(), blockType: newBlockType })}>{t.addBlock}</Button>
    </div>}
  </section>;
}

function BlockEditor({ block, position, total, language, briefLanguage, t, numbers, onText, onTarget,
  onEnter, onRemove, onMove, onTypeChange, onRemoveCitation }: {
  block: BriefBlock;
  position: number;
  total: number;
  language: 'en' | 'fr';
  briefLanguage: 'en' | 'fr';
  t: BriefEditorCopy;
  numbers: ReadonlyMap<string, number>;
  onText: (runIndex: number, text: string) => void;
  onTarget: (target: BriefEditorTextTarget) => void;
  onEnter: () => void;
  onRemove: () => void;
  onMove: (direction: 'up' | 'down') => void;
  onTypeChange: (type: BriefBlock['type'], level?: 1 | 2 | 3) => void;
  onRemoveCitation: (citationId: string) => void;
}) {
  return <div className="grid gap-2 rounded-md border border-border p-3">
    <div className="flex flex-wrap items-center gap-2">
      <span className="muted">{t.blockLabel(position, t.blockTypes[block.type])}</span>
      <Button type="button" size="icon-touch" variant="ghost" aria-label={t.moveBlockUp(position)}
        isDisabled={position === 1} onPress={() => onMove('up')}>↑</Button>
      <Button type="button" size="icon-touch" variant="ghost" aria-label={t.moveBlockDown(position)}
        isDisabled={position === total} onPress={() => onMove('down')}>↓</Button>
      <Button type="button" size="icon-touch" variant="ghost" aria-label={t.removeBlock(position)}
        onPress={onRemove}>×</Button>
      <NativeSelect aria-label={t.blockTypeLabel} value={block.type} size="touch" className="max-w-40"
        onChange={event => onTypeChange(event.currentTarget.value as BriefBlock['type'])}>
        <option value="paragraph">{t.blockTypes.paragraph}</option>
        <option value="heading">{t.blockTypes.heading}</option>
        <option value="bullet">{t.blockTypes.bullet}</option>
        <option value="note">{t.blockTypes.note}</option>
      </NativeSelect>
      {block.type === 'heading' && <NativeSelect aria-label={t.headingLevel} value={String(block.level)} size="touch" className="max-w-40"
        onChange={event => onTypeChange('heading', Number(event.currentTarget.value) as 1 | 2 | 3)}>
        <option value="1">{t.headingLevels[1]}</option>
        <option value="2">{t.headingLevels[2]}</option>
        <option value="3">{t.headingLevels[3]}</option>
      </NativeSelect>}
    </div>
    <div className="grid gap-2">
      {block.content.map((run, runIndex) => {
        if (run.type === 'text') {
          return <Input key={`text-${runIndex}`} size="touch" lang={briefLanguage} value={run.text}
            placeholder={t.placeholders[block.type]} aria-label={t.textRunLabel(position, runIndex + 1)}
            onChange={event => onText(runIndex, event.currentTarget.value)}
            onFocus={event => onTarget({ blockId: block.id, runIndex, caret: event.currentTarget.value.length })}
            onSelect={event => onTarget({ blockId: block.id, runIndex, caret: event.currentTarget.selectionStart ?? 0 })}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); onEnter(); } }} />;
        }
        if (run.type === 'citation') {
          return <CitationChip key={run.id} run={run} number={numbers.get(briefKeyText(run.sourceKey))}
            language={language} editable onRemove={() => onRemoveCitation(run.id)} />;
        }
        return <p key={run.id} className="muted" lang={briefLanguage}>{t.unverified} {run.text}</p>;
      })}
    </div>
  </div>;
}

function CitationChip({ run, number, language, editable, onRemove }: {
  run: CitationRun;
  number: number | undefined;
  language: 'en' | 'fr';
  editable: boolean;
  onRemove?: () => void;
}) {
  const t = briefEditorCopy[language];
  // The chip shows the attach-time snapshot until S4 wires live chip status;
  // the streamed reference list already classifies against live records.
  const display = briefCitationDisplay({ snapshot: run.snapshot, live: run.snapshot });
  return <details className="rounded-md border border-border bg-card">
    <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-2 px-3 py-2">
      {number !== undefined && <span>[{number}]</span>}
      <span lang={display.language}>{display.citation}</span>
      {display.status !== 'ok' && <span className="muted">· {t.citationStatus[display.status]}</span>}
    </summary>
    <div className="grid gap-2 border-t border-border p-3">
      <a href={display.sourceUrl} target="_blank" rel="noopener noreferrer" lang={display.language}
        className="inline-flex min-h-11 items-center underline underline-offset-4">{t.openOfficial}</a>
      {display.caveat && <p className="muted">{briefCitationCopy[language][display.caveat]}</p>}
      {editable && onRemove && <Button type="button" size="touch" variant="outline" onPress={onRemove}>{t.removeCitation}</Button>}
    </div>
  </details>;
}

function EditorRail({ t, language, deferred, editable, onCiteSource, onCiteCheck, onAddNote }: {
  t: BriefEditorCopy;
  language: 'en' | 'fr';
  deferred: BriefEditorData['deferred'];
  editable: boolean;
  onCiteSource: (source: BriefEditorRail['evidence'][number] | BriefEditorRail['gazette'][number]) => void;
  onCiteCheck: (check: BriefEditorRail['checks'][number]) => void;
  onAddNote: (note: BriefEditorRail['notes'][number]) => void;
}) {
  return <aside className="grid min-w-0 content-start gap-4" aria-label={t.sources}>
    <Suspense fallback={<p className="muted" aria-live="polite">{t.railLoading}</p>}>
      <Await resolve={deferred.rail} errorElement={<p className="muted" role="alert">{t.railUnavailable}</p>}>
        {rail => <SourceRail rail={rail} language={language} t={t} editable={editable}
          onCiteSource={onCiteSource} onCiteCheck={onCiteCheck} onAddNote={onAddNote} />}
      </Await>
    </Suspense>

    <Suspense fallback={<p className="muted" aria-live="polite">{t.referencesLoading}</p>}>
      <Await resolve={deferred.citations} errorElement={<p className="muted" role="alert">{t.referencesUnavailable}</p>}>
        {resolution => <ReferenceList resolution={resolution} language={language} t={t} />}
      </Await>
    </Suspense>

    <Suspense fallback={<p className="muted" aria-live="polite">{t.versionsLoading}</p>}>
      <Await resolve={deferred.versions} errorElement={<p className="muted" role="alert">{t.versionsUnavailable}</p>}>
        {versions => <VersionHistory versions={versions} language={language} t={t} />}
      </Await>
    </Suspense>
  </aside>;
}

function VersionHistory({ versions, language, t }: {
  versions: Awaited<BriefEditorData['deferred']['versions']>;
  language: 'en' | 'fr';
  t: BriefEditorCopy;
}) {
  return <section className="workspace-section" aria-labelledby="brief-versions-title">
    <h3 id="brief-versions-title">{t.versions}</h3>
    <ol className="grid gap-1">
      {versions.map(version => <li key={version.version}>
        {t.versionEntry(version.version, version.author)} ·{' '}
        <time dateTime={new Date(version.createdAt).toISOString()}>{formatBriefEditorTime(version.createdAt, language)}</time>
      </li>)}
    </ol>
  </section>;
}

function SourceRail({ rail, language, t, editable, onCiteSource, onCiteCheck, onAddNote }: {
  rail: BriefEditorRail;
  language: 'en' | 'fr';
  t: BriefEditorCopy;
  editable: boolean;
  onCiteSource: (source: BriefEditorRail['evidence'][number] | BriefEditorRail['gazette'][number]) => void;
  onCiteCheck: (check: BriefEditorRail['checks'][number]) => void;
  onAddNote: (note: BriefEditorRail['notes'][number]) => void;
}) {
  const observedAt = (source: BriefEditorRail['evidence'][number] | BriefEditorRail['gazette'][number]) =>
    'gazette' in source ? source.gazette.observedAt : source.observedAt;
  return <section className="workspace-section" aria-labelledby="brief-sources-title">
    <h3 id="brief-sources-title">{t.sources}</h3>
    <fieldset className="workspace-section policy-brief-picks">
      <legend>{t.sourceGroups.evidence}</legend>
      {rail.evidence.length === 0 ? <p className="muted">{t.groupEmpty}</p> : <ul className="grid gap-2">
        {rail.evidence.map(source => <li key={`${source.sourceId}:${source.language}`} className="grid gap-1">
          <span lang={source.language}>{source.citation}</span>
          <small className="muted">{t.sourceLanguage(t.languages[source.language])}
            {observedAt(source) ? ` · ${t.observedAt(observedAt(source) ?? '')}` : ''}</small>
          {editable && <Button type="button" size="touch" variant="outline" onPress={() => onCiteSource(source)}>{t.cite}</Button>}
        </li>)}
      </ul>}
    </fieldset>
    <fieldset className="workspace-section policy-brief-picks">
      <legend>{t.sourceGroups.gazette}</legend>
      {rail.gazette.length === 0 ? <p className="muted">{t.groupEmpty}</p> : <ul className="grid gap-2">
        {rail.gazette.map(source => <li key={source.sourceId} className="grid gap-1">
          <span lang={source.language}>{source.citation}</span>
          <small className="muted">{t.gazetteMetadata(source.gazette.part, source.gazette.publicationDate)}</small>
          {editable && <Button type="button" size="touch" variant="outline" onPress={() => onCiteSource(source)}>{t.cite}</Button>}
        </li>)}
      </ul>}
    </fieldset>
    <fieldset className="workspace-section policy-brief-picks">
      <legend>{t.sourceGroups.checks}</legend>
      {rail.checks.length === 0 ? <p className="muted">{t.groupEmpty}</p> : <ul className="grid gap-2">
        {rail.checks.map(check => <li key={check.id} className="grid gap-1">
          <span lang={check.language}>{check.citation}</span>
          <small className="muted">{t.checkLatest(formatBriefEditorTime(Date.parse(check.lastCheck.checkedAt), language))}</small>
          {editable && <Button type="button" size="touch" variant="outline" onPress={() => onCiteCheck(check)}>{t.cite}</Button>}
        </li>)}
      </ul>}
    </fieldset>
    <fieldset className="workspace-section policy-brief-picks">
      <legend>{t.sourceGroups.notes}</legend>
      {rail.notes.length === 0 ? <p className="muted">{t.groupEmpty}</p> : <ul className="grid gap-2">
        {rail.notes.map(note => <li key={note.id} className="grid gap-1">
          {note.author && <span className="muted">{note.author}</span>}
          <span>{note.body}</span>
          {editable && <Button type="button" size="touch" variant="outline" onPress={() => onAddNote(note)}>{t.addNote}</Button>}
        </li>)}
      </ul>}
    </fieldset>
  </section>;
}

function ReferenceList({ resolution, language, t }: {
  resolution: BriefCitationResolution;
  language: 'en' | 'fr';
  t: BriefEditorCopy;
}) {
  return <section className="workspace-section" aria-labelledby="brief-references-title">
    <h3 id="brief-references-title">{t.references}</h3>
    {resolution.references.length === 0
      ? <p className="muted">{t.noReferences}</p>
      : <ol className="grid gap-2 ps-5 list-decimal">
        {resolution.references.map(reference => {
          const display = reference.display;
          return <li key={reference.key}>
            {display
              ? <a href={display.sourceUrl} target="_blank" rel="noopener noreferrer" lang={display.language}
                className="underline underline-offset-4">{display.citation}</a>
              : <span>{t.brokenChip}</span>}
            {reference.status === 'drift' && <p className="muted">{t.drift}</p>}
            {reference.status === 'broken' && <p className="muted">{t.brokenDetail}</p>}
            {display?.caveat && <p className="muted">{briefCitationCopy[language][display.caveat]}</p>}
          </li>;
        })}
      </ol>}
  </section>;
}

function ReadBlock({ block, language, numbers }: {
  block: BriefBlock;
  language: 'en' | 'fr';
  numbers: ReadonlyMap<string, number>;
}) {
  const t = briefEditorCopy[language];
  const runs = block.content.map((run, index) => {
    if (run.type === 'text') return <span key={`text-${index}`}>{run.text}</span>;
    if (run.type === 'citation') {
      return <CitationChip key={run.id} run={run} number={numbers.get(briefKeyText(run.sourceKey))}
        language={language} editable={false} />;
    }
    return <span key={run.id} className="muted">{t.unverified} {run.text}</span>;
  });
  if (block.type === 'heading') {
    const Heading = block.level === 1 ? 'h4' : block.level === 2 ? 'h5' : 'h6';
    return <Heading>{runs}</Heading>;
  }
  if (block.type === 'bullet') return <ul className="ps-5 list-disc"><li>{runs}</li></ul>;
  if (block.type === 'note') return <article className="grid gap-1">
    <p className="muted">{t.staffAnalysis}{block.author ? ` · ${block.author}` : ''}</p>
    <p>{runs}</p>
  </article>;
  return <p>{runs}</p>;
}
