import { Suspense, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { Await, Link, useFetcher, useRevalidator } from 'react-router';
import {
  briefCitationCopy, briefCitationDisplay, briefKeyText,
  type BriefCitationResolution,
} from '../../../src/web/brief-citation';
import {
  briefDocumentFingerprint, briefDocumentText, type BriefBlock, type BriefDocument, type BriefInline,
} from '../../../src/web/brief-document';
import { briefProposalModes, type BriefProposalMode } from '../../../src/web/brief-prompts';
import type { BriefProposalRecord } from '../../../src/web/policy-briefs.server';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { NativeSelect } from '../components/ui/native-select';
import { StatusBadge } from '../components/ui/status-badge';
import { Textarea } from '../components/ui/textarea';
import type { BriefEditorData, BriefEditorRail } from './brief-editor-loader.server';
import { briefEditorCopy, formatBriefEditorTime, type BriefEditorCopy } from './brief-editor-copy';
import {
  briefCitationNumbers, briefEditorDocumentForSave, briefEditorReducer, briefFinalBlockers, briefProposalAccess,
  briefProposalRemainingIds, briefProposalSelection, briefProposalStale, canAcceptAllProposal,
  canSaveBrief, canSaveBriefFinal,
  citationFromCheck, citationFromSource, initialBriefEditorState, unverifiedCount,
  type BriefEditorAnnouncement, type BriefEditorEvent, type BriefEditorProposalState,
  type BriefEditorState, type BriefEditorTextTarget,
} from './brief-editor-state';
import type { DenialState } from './gates';
import { localeHref } from './language-path';
import { useAppLanguage } from './root';
import { savedBriefsHref } from './workspace-paths';

/**
 * What the editor's actions return; the route maps repository errors onto
 * it. `intent` keeps the three fetchers apart, so a proposal response can
 * never be mistaken for a save.
 */
export type BriefEditorActionResult =
  | { intent: 'save'; state: 'saved'; operationId: string; version: number }
  | { intent: 'save'; state: 'conflict' | 'final-blocked' | 'invalid' | 'forbidden' | 'unavailable'; operationId?: string }
  | { intent: 'proposal-generate'; state: 'proposed'; operationId: string; proposal: BriefProposalRecord }
  | { intent: 'proposal-generate'; state: 'unavailable'; operationId: string; mode: 'rewrite' }
  | { intent: 'proposal-generate' | 'proposal-decide'; state: 'denied'; denial: 'quota' | 'locked'; operationId?: string }
  | { intent: 'proposal-generate'; state: 'conflict' | 'invalid' | 'forbidden' | 'unavailable'; operationId?: string }
  | { intent: 'proposal-decide'; state: 'decided'; operationId: string; proposalId: string;
      decision: 'accept' | 'reject'; status: 'accepted' | 'rejected'; blockIds: string[];
      document?: BriefDocument }
  | { intent: 'proposal-decide'; state: 'conflict' | 'invalid' | 'forbidden' | 'unavailable'; operationId?: string };

type CitationRun = Extract<BriefInline, { type: 'citation' }>;
type Dispatch = (event: BriefEditorEvent) => void;

/**
 * The house narrow breakpoint: app.css already treats < 22rem (352px) as the
 * 320px layout, so the toolbar collapses at the width the shell does.
 */
const narrowToolbarQuery = '(width < 22rem)';

function subscribeNarrowToolbar(onChange: () => void): () => void {
  const media = window.matchMedia(narrowToolbarQuery);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

/** True only after hydration on a narrow viewport; the server renders the wide toolbar. */
function useNarrowToolbar(): boolean {
  return useSyncExternalStore(subscribeNarrowToolbar,
    () => window.matchMedia(narrowToolbarQuery).matches, () => false);
}

function announcementText(t: BriefEditorCopy, announcement: BriefEditorAnnouncement | null): string {
  if (!announcement) return '';
  switch (announcement.kind) {
    case 'saved-draft': return t.announcements.savedDraft(announcement.version);
    case 'saved-final': return t.announcements.savedFinal(announcement.version);
    case 'final-blocked': return t.announcements.finalBlocked;
    case 'conflict': return t.announcements.conflict;
    case 'save-failed': return t.announcements.saveFailed;
    case 'copied': return t.announcements.copied;
    case 'reloaded': return t.announcements.reloaded(announcement.version);
    case 'proposal-ready': return t.announcements.proposalReady(t.proposalModes[announcement.mode]);
    case 'proposal-failed': return t.announcements.proposalFailed;
    case 'proposal-accepted': return t.announcements.proposalAccepted(announcement.count);
    case 'proposal-rejected': return t.announcements.proposalRejected;
    case 'proposal-dismissed': return t.announcements.proposalDismissed;
  }
}

/**
 * The brief editor surface.
 *
 * Editing is explicit-save only: nothing here saves on blur, on a timer, on
 * unload or on navigation. The one unload behaviour is a warning that text is
 * unsaved. The proposal panel dispatches into the `aiRunning` branch of the
 * state machine and applies accepted blocks to editor state only.
 */
export function BriefEditor({ workspaceId, fileId, data, result }: {
  workspaceId: string;
  fileId: string;
  data: BriefEditorData & { briefAiAllowed: boolean; briefAiDenial: DenialState | null };
  result?: BriefEditorActionResult;
}) {
  const language = useAppLanguage();
  const t = briefEditorCopy[language];
  const { access, brief, deferred } = data;
  const readOnly = !access.canWrite || brief.status === 'final';
  const proposalAccess = briefProposalAccess(data.briefAiAllowed, data.briefAiDenial);
  const [state, dispatch] = useReducer(briefEditorReducer, undefined,
    () => initialBriefEditorState({ currentVersion: brief.currentVersion, status: brief.status,
      updatedAt: brief.updatedAt, document: brief.version.document, proposalAccess }));
  const saveFetcher = useFetcher<BriefEditorActionResult>();
  const revalidator = useRevalidator();
  const [target, setTarget] = useState<BriefEditorTextTarget | null>(null);
  const [notice, setNotice] = useState<'empty' | 'invalid' | null>(null);
  const [copyFallback, setCopyFallback] = useState(false);
  const [newBlockType, setNewBlockType] = useState<BriefBlock['type']>('paragraph');
  const conflictRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLElement>(null);
  const reloadRequested = useRef(false);
  // Escape hides the banner for this conflict only: the conflict object is the
  // identity, so the next conflict (a new object) shows it again.
  const [dismissedConflict, setDismissedConflict] = useState<BriefEditorState['conflict']>(null);
  const conflictDismissed = state.conflict !== null && dismissedConflict === state.conflict;
  const numbers = useMemo(() => briefCitationNumbers(state.document, state.citationResolution),
    [state.document, state.citationResolution]);
  const marks = unverifiedCount(state.document);

  // The save result is applied only when its operation id matches the save in
  // flight, so a replayed or stale response can never overwrite newer text.
  useEffect(() => {
    const response = saveFetcher.data ?? result;
    if (!response || response.intent !== 'save' || !response.operationId) return;
    if (response.state === 'saved') {
      dispatch({ type: 'save-succeeded', operationId: response.operationId, version: response.version, savedAt: Date.now() });
    } else if (response.state === 'final-blocked') {
      dispatch({ type: 'save-blocked', operationId: response.operationId });
    } else if (response.state === 'conflict') {
      dispatch({ type: 'save-conflicted', operationId: response.operationId, remoteVersion: null });
    } else {
      dispatch({ type: 'save-failed', operationId: response.operationId });
    }
  }, [saveFetcher.data, result]);

  useEffect(() => {
    if (state.status === 'conflict' && !conflictDismissed) conflictRef.current?.focus();
  }, [state.status, conflictDismissed]);

  // The citation resolution is a streamed read: when it settles it feeds editor
  // state, so chip statuses, reference numbers and the final-save guard all
  // agree with the reference list. A failed read leaves the guard to the
  // server's save-time resolution and its refusal.
  useEffect(() => {
    let live = true;
    deferred.citations.then(resolution => { if (live) dispatch({ type: 'citations-resolved', resolution }); }).catch(() => {});
    return () => { live = false; };
  }, [deferred.citations]);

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
    if (readOnly || saveFetcher.state !== 'idle' || state.pending) return;
    const prepared = briefEditorDocumentForSave(state.document);
    if (!prepared.ok) { setNotice(prepared.reason); return; }
    if (saveStatus === 'final' && briefFinalBlockers(prepared.document, state.citationResolution).length > 0) return;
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
      saveFetcher.submit({ intent: 'save', expectedVersion: String(state.baseVersion), expectedFingerprint: fingerprint,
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

  // Escape hides the banner, never the text: the document and the conflict
  // state stay untouched, so nothing typed is discarded.
  function dismissConflict() {
    setDismissedConflict(state.conflict);
    requestAnimationFrame(() => {
      const field = document.querySelector<HTMLElement>('[data-block-id] input, [data-block-id] textarea');
      (field ?? surfaceRef.current)?.focus();
    });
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
  const failureLine = failureLineFor(t, saveFetcher.data);

  return <section ref={surfaceRef} tabIndex={-1} className="workspace-surface" aria-labelledby="brief-editor-title">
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

    {readOnly && <div className="workspace-notice">
      <p>{brief.status === 'final' ? t.readOnlyFinal : t.readOnly}</p>
    </div>}

    {state.status === 'conflict' && !conflictDismissed && <ConflictBanner t={t} bannerRef={conflictRef} remoteVersion={remoteVersion}
      copyFallback={copyFallback} documentText={briefDocumentText(state.document)} reloading={revalidator.state !== 'idle'}
      onCopy={copyMyText} onReload={reloadSaved} onDismiss={dismissConflict} />}

    {/* The editor's one polite live region: save, AI and final-guard state all
        announce here, so one change is announced once. */}
    <p className="policy-brief-save-feedback" role="status" aria-live="polite">
      {liveAnnouncement(t, state, readOnly)}
    </p>
    <div className="flex flex-wrap items-center gap-2">
      <p className="muted">{statusLine}</p>
      {state.status === 'conflict' && conflictDismissed && <Button type="button" size="touch" variant="outline"
        onPress={() => setDismissedConflict(null)}>{t.showConflict}</Button>}
    </div>
    {failureLine && <p className="muted">{failureLine}</p>}

    <div className="grid min-w-0 gap-6 lg:grid-cols-3">
      <div className="grid min-w-0 gap-6 lg:col-span-2">
        {!readOnly && <SaveControls t={t} state={state} hint={saveHint} onSave={save} />}
        {readOnly && <FinalGuardSummary t={t} state={state} />}
        <BlockList t={t} language={language} briefLanguage={brief.language} document={state.document}
          readOnly={readOnly} numbers={numbers} resolution={state.citationResolution} dispatch={dispatch} addBlock={addBlock}
          newBlockType={newBlockType} onNewBlockType={setNewBlockType} onTarget={setTarget} />
      </div>
      <div className="grid min-w-0 content-start gap-4">
        {!readOnly && <ProposalPanel t={t} state={state} dispatch={dispatch}
          targetBlockId={target?.blockId ?? null} rail={deferred.rail} />}
        <EditorRail t={t} language={language} deferred={deferred} editable={!readOnly}
          onCiteSource={citeSource} onCiteCheck={citeCheck}
          onAddNote={note => dispatch({ type: 'note-added', id: crypto.randomUUID(), noteId: note.id,
            author: note.author, text: note.body })} />
      </div>
    </div>
  </section>;
}

/** The final guard's reasons in the existing live region, so they are announced, not just shown. */
function finalBlockerText(t: BriefEditorCopy, state: BriefEditorState): string {
  const blockers = briefFinalBlockers(state.document, state.citationResolution);
  if (blockers.length === 0) return '';
  return `${t.finalBlockTitle} ${blockers.map(blocker => t.finalBlockers[blocker]).join(' ')}`;
}

/**
 * What the one live region says. A save or AI announcement wins; while the AI
 * is running the pending phase speaks; otherwise the final guard's reasons are
 * read. The priorities are exclusive (`||`), so one event is one announcement.
 */
function liveAnnouncement(t: BriefEditorCopy, state: BriefEditorState, readOnly: boolean): string {
  return announcementText(t, state.announcement)
    || (state.proposal.phase === 'pending' ? t.aiRunning : '')
    || (readOnly ? '' : finalBlockerText(t, state));
}

/**
 * The final guard's reasons for a reader: the same list SaveControls shows a
 * writer, without the save buttons. It stays visible read-only so a viewer can
 * see why a document is not finalizable, next to the reference list that
 * resolves the citations.
 */
function FinalGuardSummary({ t, state }: { t: BriefEditorCopy; state: BriefEditorState }) {
  const blockers = briefFinalBlockers(state.document, state.citationResolution);
  if (blockers.length === 0) return null;
  return <div className="workspace-notice">
    <p>{t.finalBlockTitle}</p>
    <ul className="grid list-disc gap-1 ps-5">
      {blockers.map(blocker => <li key={blocker}>{t.finalBlockers[blocker]}</li>)}
    </ul>
    <p className="muted">{t.finalBlocked}</p>
  </div>;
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
  if (response?.intent !== 'save') return '';
  if (response.state === 'forbidden') return t.forbidden;
  if (response.state === 'unavailable') return t.unavailable;
  if (response.state === 'invalid') return t.invalid;
  return '';
}

function proposalFailureText(t: BriefEditorCopy, proposal: BriefEditorProposalState): string {
  switch (proposal.failure) {
    // The gate copy above the panel already explains these two.
    case 'quota':
    case 'locked': return '';
    case 'conflict': return t.proposalStale;
    case 'unavailable': return proposal.mode === 'rewrite' ? t.proposalRewriteUnavailable : t.proposalFailed;
    default: return t.proposalFailed;
  }
}

/**
 * The proposal surface. It owns its two request fetchers but never a save:
 * accepting blocks dispatches into the editor reducer, and rejecting records
 * one decision POST with an operation id that a retry replays.
 */
function ProposalPanel({ t, state, dispatch, targetBlockId, rail: railPromise }: {
  t: BriefEditorCopy;
  state: BriefEditorState;
  dispatch: Dispatch;
  targetBlockId: string | null;
  rail: Promise<BriefEditorRail>;
}) {
  const proposalFetcher = useFetcher<BriefEditorActionResult>();
  const decisionFetcher = useFetcher<BriefEditorActionResult>();
  const [rail, setRail] = useState<BriefEditorRail | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const modeButtons = useRef(new Map<BriefProposalMode, HTMLButtonElement>());
  const lastMode = useRef<BriefProposalMode | null>(null);
  const decisionRequest = useRef<{ key: string; operationId: string } | null>(null);
  const active = state.proposal.phase !== 'idle';
  const stale = briefProposalStale(state);
  const selection = briefProposalSelection(rail);

  // The rail is a streamed read: the panel consumes the same promise without
  // awaiting it in the first paint. An unresolved or failed rail is an empty
  // selection, and the proposal then works from the document's citations.
  useEffect(() => {
    let live = true;
    railPromise.then(value => { if (live) setRail(value); }).catch(() => { if (live) setRail(null); });
    return () => { live = false; };
  }, [railPromise]);

  // A generation response is applied to the review it belongs to, never to a
  // newer request: the operation id is the replay identity.
  useEffect(() => {
    const result = proposalFetcher.data;
    if (result?.intent !== 'proposal-generate') return;
    if (result.state === 'proposed') {
      const { proposal } = result;
      dispatch({ type: 'proposal-received', proposal: { id: proposal.id, mode: proposal.mode,
        operationId: proposal.operationId, inputVersion: proposal.inputVersion,
        generationMode: proposal.generationMode, output: proposal.output } });
    } else if (result.state === 'unavailable') {
      dispatch({ type: 'proposal-failed', reason: 'unavailable', operationId: result.operationId });
    } else if (result.state === 'denied') {
      dispatch({ type: 'proposal-failed', reason: result.denial, operationId: result.operationId });
    } else {
      dispatch({ type: 'proposal-failed', reason: result.state === 'conflict' ? 'conflict' : 'unavailable',
        operationId: result.operationId });
    }
  }, [proposalFetcher.data, dispatch]);

  // The single decision POST: replaying the same block set reuses its operation id.
  useEffect(() => {
    const result = decisionFetcher.data;
    if (result?.intent !== 'proposal-decide') return;
    if (result.state === 'decided') {
      decisionRequest.current = null;
      dispatch({ type: 'proposal-block-rejected', blockIds: result.blockIds, recorded: true });
    } else if (result.state === 'denied') {
      dispatch({ type: 'proposal-failed', reason: result.denial });
    } else {
      dispatch({ type: 'proposal-failed', reason: result.state === 'conflict' ? 'conflict' : 'unavailable' });
    }
  }, [decisionFetcher.data, dispatch]);

  // Focus enters the panel when it opens and returns to the mode that opened it.
  useEffect(() => {
    if (active) { panelRef.current?.focus(); return; }
    const mode = lastMode.current;
    if (mode) modeButtons.current.get(mode)?.focus();
  }, [active]);

  function start(mode: BriefProposalMode) {
    if (state.proposalAccess !== 'allowed' || state.pending !== null || proposalFetcher.state !== 'idle') return;
    if (mode === 'rewrite' && !targetBlockId) return;
    lastMode.current = mode;
    const operationId = crypto.randomUUID();
    dispatch({ type: 'proposal-started', mode, operationId });
    proposalFetcher.submit({ intent: 'proposal-generate', operationId, mode,
      blockIds: JSON.stringify(mode === 'rewrite' && targetBlockId ? [targetBlockId] : []),
      sourceKeys: JSON.stringify(selection.sourceKeys),
      noteIds: JSON.stringify(selection.noteIds),
      checkKeys: JSON.stringify(selection.checkKeys) }, { method: 'post' });
  }

  // Accepting is editor state only - no fetch, no save. Focus follows the
  // first accepted block when it exists in the document.
  function accept(blockIds: string[]) {
    dispatch({ type: 'proposal-block-accepted', blockIds });
    requestAnimationFrame(() => {
      for (const id of blockIds) {
        const element = document.querySelector<HTMLElement>(`[data-block-id="${id}"] input, [data-block-id="${id}"] textarea`);
        if (element) { element.focus(); return; }
      }
      panelRef.current?.focus();
    });
  }

  function reject(blockIds: string[]) {
    const proposal = state.proposal.proposal;
    if (!proposal || stale || decisionFetcher.state !== 'idle') return;
    const key = [...blockIds].sort().join('|');
    if (decisionRequest.current?.key !== key) decisionRequest.current = { key, operationId: crypto.randomUUID() };
    decisionFetcher.submit({ intent: 'proposal-decide', proposalId: proposal.id,
      operationId: decisionRequest.current.operationId, decision: 'reject',
      blockIds: JSON.stringify([...blockIds].sort()) }, { method: 'post' });
  }

  function dismiss() {
    dispatch({ type: 'proposal-dismissed' });
  }

  return <section ref={panelRef} tabIndex={-1} aria-labelledby="brief-proposal-title"
    onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); dismiss(); } }}
    className={active
      ? 'workspace-section fixed inset-0 z-50 overflow-auto bg-background p-4 lg:static lg:z-auto lg:overflow-visible lg:bg-transparent lg:p-0'
      : 'workspace-section'}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id="brief-proposal-title">{t.proposalTitle}</h3>
      {active && <Button type="button" size="touch" variant="ghost" aria-label={t.proposalClose} onPress={dismiss}>×</Button>}
    </div>
    {state.proposalAccess !== 'allowed' && <p className="muted">
      {state.proposalAccess === 'quota' ? t.proposalBudget : t.proposalLocked}
    </p>}
    {state.proposalAccess === 'allowed' && (state.proposal.phase === 'idle' || state.proposal.phase === 'failed')
      && <>
        <p className="muted">{selection.sourceKeys.length + selection.noteIds.length + selection.checkKeys.length === 0
          ? t.proposalSelectionEmpty
          : t.proposalSelectionSummary(selection.sourceKeys.length, selection.noteIds.length, selection.checkKeys.length)}</p>
        <ProposalModes t={t} state={state} modeButtons={modeButtons} targetBlockId={targetBlockId} onStart={start} />
      </>}
    {state.proposal.phase === 'pending' && <p className="muted">{t.aiRunning}</p>}
    {state.proposal.phase === 'review' && state.proposal.proposal && <ProposalReview t={t} state={state}
      stale={stale} decisionPending={decisionFetcher.state !== 'idle'} onAccept={accept} onReject={reject}
      onRegenerate={() => { const mode = state.proposal.proposal?.mode; if (mode) start(mode); }} onDismiss={dismiss} />}
    {state.proposal.phase === 'failed' && <p className="muted">{proposalFailureText(t, state.proposal)}</p>}
  </section>;
}

function ProposalModes({ t, state, modeButtons, targetBlockId, onStart }: {
  t: BriefEditorCopy;
  state: BriefEditorState;
  modeButtons: { current: Map<BriefProposalMode, HTMLButtonElement> };
  targetBlockId: string | null;
  onStart: (mode: BriefProposalMode) => void;
}) {
  return <>
    <p className="muted">{t.proposalHint}</p>
    <div className="flex flex-wrap gap-2" role="group" aria-label={t.proposalTitle}>
      {briefProposalModes.map(mode => <Button key={mode} type="button" size="touch" variant="outline"
        ref={element => { if (element) modeButtons.current.set(mode, element); else modeButtons.current.delete(mode); }}
        isDisabled={state.pending !== null || (mode === 'rewrite' && !targetBlockId)}
        title={mode === 'rewrite' && !targetBlockId ? t.proposalRewriteHint : undefined}
        onPress={() => onStart(mode)}>{t.proposalModes[mode]}</Button>)}
    </div>
    {!targetBlockId && <p className="muted">{t.proposalRewriteHint}</p>}
  </>;
}

function ProposalBlockPreview({ block, t }: { block: BriefBlock; t: BriefEditorCopy }) {
  return <div className="grid gap-1">
    <span className="muted">{t.blockTypes[block.type]}</span>
    {block.content.map((run, index) => {
      if (run.type === 'text') return <span key={`text-${index}`}>{run.text}</span>;
      if (run.type === 'unverified') return <span key={run.id} className="muted">[{t.proposalUnverifiedMark}] {run.text}</span>;
      return <span key={run.id} className="muted">[{run.snapshot.citation}]</span>;
    })}
  </div>;
}

function ProposalPart({ t, position, accepted, rejected, canAccept, canReject, onAccept, onReject, children }: {
  t: BriefEditorCopy;
  position: number;
  accepted: boolean;
  rejected: boolean;
  canAccept: boolean;
  canReject: boolean;
  onAccept: () => void;
  onReject: () => void;
  children: ReactNode;
}) {
  return <li className="grid gap-2 rounded-md border border-border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="muted">{t.proposalPartLabel(position)}</span>
      {accepted ? <span>{t.proposalAcceptedMark}</span>
        : rejected ? <span className="muted">{t.proposalRejectedMark}</span>
          : <div className="flex flex-wrap gap-2">
            {canAccept && <Button type="button" size="touch" variant="outline"
              aria-label={`${t.proposalAccept} · ${t.proposalPartLabel(position)}`} onPress={onAccept}>{t.proposalAccept}</Button>}
            {canReject && <Button type="button" size="touch" variant="outline"
              aria-label={`${t.proposalReject} · ${t.proposalPartLabel(position)}`} onPress={onReject}>{t.proposalReject}</Button>}
          </div>}
    </div>
    {children}
  </li>;
}

function ProposalParts({ t, state, stale, onAccept, onReject }: {
  t: BriefEditorCopy;
  state: BriefEditorState;
  stale: boolean;
  onAccept: (blockIds: string[]) => void;
  onReject: (blockIds: string[]) => void;
}) {
  const proposal = state.proposal.proposal;
  if (!proposal) return null;
  const accepted = new Set(state.proposal.acceptedIds);
  const rejected = new Set(state.proposal.rejectedIds);
  const decided = state.proposal.decided;
  const output = proposal.output;
  if (output.mode === 'sections') {
    return <ol className="grid gap-2">
      {output.headings.map((heading, index) => <ProposalPart key={heading.id} t={t} position={index + 1}
        accepted={accepted.has(heading.id)} rejected={rejected.has(heading.id)}
        canAccept={!stale && !decided} canReject={!stale && !decided}
        onAccept={() => onAccept([heading.id])} onReject={() => onReject([heading.id])}>
        <p>{heading.text}</p>
      </ProposalPart>)}
    </ol>;
  }
  if (output.mode === 'citations') {
    return <ol className="grid gap-2">
      {output.candidates.map((candidate, index) => {
        const block = state.document.blocks.find(item => item.id === candidate.blockId);
        const position = block ? state.document.blocks.indexOf(block) + 1 : 0;
        return <ProposalPart key={candidate.id} t={t} position={index + 1}
          accepted={accepted.has(candidate.id)} rejected={rejected.has(candidate.id)}
          canAccept={!stale && !decided} canReject={!stale && !decided}
          onAccept={() => onAccept([candidate.id])} onReject={() => onReject([candidate.id])}>
          {block && position > 0 && <p className="muted">{t.blockLabel(position, t.blockTypes[block.type])}</p>}
          <p>{candidate.snapshot.citation}</p>
        </ProposalPart>;
      })}
    </ol>;
  }
  // A rewrite replaces its range, so single-block accept is not offered;
  // the footer's accept-all is the only accept for it.
  return <ol className="grid gap-2">
    {output.blocks.map((block, index) => <ProposalPart key={block.id} t={t} position={index + 1}
      accepted={accepted.has(block.id)} rejected={rejected.has(block.id)}
      canAccept={!stale && !decided && output.mode !== 'rewrite'} canReject={!stale && !decided}
      onAccept={() => onAccept([block.id])} onReject={() => onReject([block.id])}>
      <ProposalBlockPreview block={block} t={t} />
    </ProposalPart>)}
  </ol>;
}

function ProposalReview({ t, state, stale, decisionPending, onAccept, onReject, onRegenerate, onDismiss }: {
  t: BriefEditorCopy;
  state: BriefEditorState;
  stale: boolean;
  decisionPending: boolean;
  onAccept: (blockIds: string[]) => void;
  onReject: (blockIds: string[]) => void;
  onRegenerate: () => void;
  onDismiss: () => void;
}) {
  const review = state.proposal;
  const proposal = review.proposal;
  if (!proposal) return null;
  const acceptAll = canAcceptAllProposal(state);
  const rejectedCount = review.rejectedIds.length;
  const rejectIds = rejectedCount > 0 ? review.rejectedIds : briefProposalRemainingIds(state);
  return <>
    <h4>{t.proposalReady}</h4>
    <p className="muted">{t.proposalModeLabel(t.proposalModes[proposal.mode])}</p>
    {proposal.generationMode === 'deterministic' && <p className="muted">
      {proposal.output.mode === 'citations' ? t.proposalCandidatesNote : t.proposalFallback}
    </p>}
    {stale && <div className="workspace-notice">
      <p>{t.proposalStale}</p>
      <div className="policy-file-actions">
        <Button type="button" size="touch" variant="outline" onPress={onRegenerate}>{t.proposalRegenerate}</Button>
        <Button type="button" size="touch" variant="ghost" onPress={onDismiss}>{t.proposalClose}</Button>
      </div>
    </div>}
    {review.failure && <p className="muted" role="alert">{proposalFailureText(t, review)}</p>}
    {proposal.output.mode === 'rewrite' && <p className="muted">
      {t.proposalCitationsKept(proposal.output.citationsKept, proposal.output.citationsTotal)}
    </p>}
    <ProposalParts t={t} state={state} stale={stale} onAccept={onAccept} onReject={onReject} />
    <div className="policy-file-actions">
      <Button type="button" size="touch" variant="outline" isDisabled={!acceptAll}
        onPress={() => onAccept(briefProposalRemainingIds(state))}>{t.proposalAcceptAll}</Button>
      <Button type="button" size="touch" variant="outline" pending={decisionPending}
        isDisabled={stale || review.decided || rejectIds.length === 0} onPress={() => onReject(rejectIds)}>
        {rejectedCount > 0 ? t.proposalRejectSelected(rejectedCount) : t.proposalRejectProposal}
      </Button>
      <Button type="button" size="touch" variant="ghost" onPress={onDismiss}>{t.proposalClose}</Button>
    </div>
    {!acceptAll && !stale && <p className="muted">{t.proposalAcceptAllBlocked}</p>}
  </>;
}

function ConflictBanner({ t, bannerRef, remoteVersion, copyFallback, documentText, reloading, onCopy, onReload, onDismiss }: {
  t: BriefEditorCopy;
  bannerRef: RefObject<HTMLDivElement | null>;
  remoteVersion: number | null;
  copyFallback: boolean;
  documentText: string;
  reloading: boolean;
  onCopy: () => Promise<void>;
  onReload: () => void;
  onDismiss: () => void;
}) {
  // A focusable region, not an alert: the editor's one polite live region
  // already announces the conflict, and focus here reads the banner once.
  return <div ref={bannerRef} tabIndex={-1} role="region" aria-labelledby="brief-conflict-title"
    className="workspace-notice policy-brief-conflict"
    onKeyDown={event => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onDismiss();
    }}>
    <p id="brief-conflict-title">{t.conflict}</p>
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
  // D12: the final control is disabled while a citation is broken or a marker
  // is unverified, and the reasons are listed (and announced) beside it.
  const blockers = briefFinalBlockers(state.document, state.citationResolution);
  return <div className="grid gap-2">
    <div className="policy-file-actions">
      <Button type="button" size="touch" pending={state.pending?.saveStatus === 'draft'}
        isDisabled={!canSaveBrief(state)} onPress={() => void onSave('draft')}>{t.saveDraft}</Button>
      <Button type="button" size="touch" variant="secondary" pending={state.pending?.saveStatus === 'final'}
        aria-describedby={blockers.length > 0 ? 'brief-final-blockers' : undefined}
        isDisabled={!canSaveBriefFinal(state)} onPress={() => void onSave('final')}>{t.saveFinal}</Button>
      {hint && <span className="muted">{hint}</span>}
    </div>
    {blockers.length > 0 && <div id="brief-final-blockers" className="workspace-notice">
      <p>{t.finalBlockTitle}</p>
      <ul className="grid list-disc gap-1 ps-5">
        {blockers.map(blocker => <li key={blocker}>{t.finalBlockers[blocker]}</li>)}
      </ul>
      <p className="muted">{t.finalBlocked}</p>
    </div>}
  </div>;
}

function BlockList({ t, language, briefLanguage, document, readOnly, numbers, resolution, dispatch, addBlock,
  newBlockType, onNewBlockType, onTarget }: {
  t: BriefEditorCopy;
  language: 'en' | 'fr';
  briefLanguage: 'en' | 'fr';
  document: BriefDocument;
  readOnly: boolean;
  numbers: ReadonlyMap<string, number>;
  resolution: BriefCitationResolution | null;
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
        {document.blocks.map(block => <ReadBlock key={block.id} block={block} language={language}
          numbers={numbers} resolution={resolution} />)}
      </div>
      : <ol className="grid gap-3">
        {document.blocks.map((block, index) => <li key={block.id} data-block-id={block.id}
          onKeyDown={event => {
            if (!event.altKey) return;
            if (event.key === 'ArrowUp') { event.preventDefault(); dispatch({ type: 'block-moved', blockId: block.id, direction: 'up' }); }
            if (event.key === 'ArrowDown') { event.preventDefault(); dispatch({ type: 'block-moved', blockId: block.id, direction: 'down' }); }
          }}>
          <BlockEditor block={block} position={index + 1} total={document.blocks.length}
            language={language} briefLanguage={briefLanguage} t={t} numbers={numbers} resolution={resolution}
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

/**
 * The narrow-screen overflow for a block's secondary controls. It is a native
 * disclosure, not a custom menu: the summary is the 44px menu button, Tab
 * reaches every control inside, and Escape closes it and returns focus.
 */
function ToolbarOverflow({ label, labelAt, children }: { label: string; labelAt: string; children: ReactNode }) {
  return <details className="policy-brief-overflow" onKeyDown={event => {
    if (event.key !== 'Escape' || !event.currentTarget.open) return;
    event.stopPropagation();
    event.currentTarget.open = false;
    event.currentTarget.querySelector('summary')?.focus();
  }}>
    <summary aria-label={labelAt}
      className="inline-flex min-h-11 cursor-pointer items-center rounded-md border border-border bg-card px-3 text-sm font-medium">
      {label}
    </summary>
    <div className="policy-brief-overflow-menu">{children}</div>
  </details>;
}

function BlockEditor({ block, position, total, language, briefLanguage, t, numbers, resolution, onText, onTarget,
  onEnter, onRemove, onMove, onTypeChange, onRemoveCitation }: {
  block: BriefBlock;
  position: number;
  total: number;
  language: 'en' | 'fr';
  briefLanguage: 'en' | 'fr';
  t: BriefEditorCopy;
  numbers: ReadonlyMap<string, number>;
  resolution: BriefCitationResolution | null;
  onText: (runIndex: number, text: string) => void;
  onTarget: (target: BriefEditorTextTarget) => void;
  onEnter: () => void;
  onRemove: () => void;
  onMove: (direction: 'up' | 'down') => void;
  onTypeChange: (type: BriefBlock['type'], level?: 1 | 2 | 3) => void;
  onRemoveCitation: (citationId: string) => void;
}) {
  const narrow = useNarrowToolbar();
  // The same element in both layouts: inline when it fits, inside the overflow
  // menu at 320 (design 6.5/6.6). No action is rendered twice.
  const secondaryControls = <>
    <NativeSelect aria-label={t.blockTypeLabelAt(position)} value={block.type} size="touch" className="max-w-40"
      onChange={event => onTypeChange(event.currentTarget.value as BriefBlock['type'])}>
      <option value="paragraph">{t.blockTypes.paragraph}</option>
      <option value="heading">{t.blockTypes.heading}</option>
      <option value="bullet">{t.blockTypes.bullet}</option>
      <option value="note">{t.blockTypes.note}</option>
    </NativeSelect>
    {block.type === 'heading' && <NativeSelect aria-label={t.headingLevelAt(position)} value={String(block.level)} size="touch" className="max-w-40"
      onChange={event => onTypeChange('heading', Number(event.currentTarget.value) as 1 | 2 | 3)}>
      <option value="1">{t.headingLevels[1]}</option>
      <option value="2">{t.headingLevels[2]}</option>
      <option value="3">{t.headingLevels[3]}</option>
    </NativeSelect>}
  </>;
  return <div className="grid gap-2 rounded-md border border-border p-3">
    <div className="flex flex-wrap items-center gap-2">
      <span className="muted">{t.blockLabel(position, t.blockTypes[block.type])}</span>
      <Button type="button" size="icon-touch" variant="ghost" aria-label={t.moveBlockUp(position)}
        isDisabled={position === 1} onPress={() => onMove('up')}>↑</Button>
      <Button type="button" size="icon-touch" variant="ghost" aria-label={t.moveBlockDown(position)}
        isDisabled={position === total} onPress={() => onMove('down')}>↓</Button>
      <Button type="button" size="icon-touch" variant="ghost" aria-label={t.removeBlock(position)}
        onPress={onRemove}>×</Button>
      {narrow
        ? <ToolbarOverflow label={t.moreActions} labelAt={t.moreActionsAt(position)}>{secondaryControls}</ToolbarOverflow>
        : secondaryControls}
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
            resolution={resolution} language={language} editable onRemove={() => onRemoveCitation(run.id)} />;
        }
        return <div key={run.id} className="grid gap-1 rounded-md border border-dashed border-border p-2"
          lang={briefLanguage} data-unverified-run>
          <span className="muted">{t.unverified}</span>
          <span className="min-w-0 break-words">{run.text}</span>
        </div>;
      })}
    </div>
  </div>;
}

function CitationChip({ run, number, resolution, language, editable, onRemove }: {
  run: CitationRun;
  number: number | undefined;
  resolution: BriefCitationResolution | null;
  language: 'en' | 'fr';
  editable: boolean;
  onRemove?: () => void;
}) {
  const t = briefEditorCopy[language];
  const reference = resolution?.byKey.get(briefKeyText(run.sourceKey)) ?? null;
  const status = reference?.status ?? null;
  // Before the resolution arrives the chip shows the attach-time snapshot
  // rather than claim a status the browser cannot verify; the reference list
  // resolves against live records server-side.
  const display = reference?.display ?? briefCitationDisplay({ snapshot: run.snapshot, live: run.snapshot });
  return <details data-citation-status={status ?? 'pending'}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !event.currentTarget.open) return;
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }}
    className={'min-w-0 rounded-md border bg-card ' + (status === 'broken' ? 'border-dashed border-border' : 'border-border')}>
    <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-2 px-3 py-2">
      {number !== undefined && <span>[{number}]</span>}
      <span lang={display.language} className="min-w-0 break-words">{display.citation}</span>
      {status && <span className="muted">· {t.citationStatus[status]}</span>}
    </summary>
    <div className="grid gap-2 border-t border-border p-3">
      <a href={display.sourceUrl} target="_blank" rel="noopener noreferrer" lang={display.language}
        className="inline-flex min-h-11 items-center break-all underline underline-offset-4">{t.openOfficial}</a>
      {status === 'drift' && <p className="muted">{t.snapshotLabel(display.snapshot.citation)}</p>}
      {status === 'broken' && <p className="muted">{t.brokenDetail}</p>}
      {display.caveat && <p className="muted">{briefCitationCopy[language][display.caveat]}</p>}
      {editable && onRemove && <Button type="button" size="touch" variant="outline" onPress={onRemove}>{t.removeCitation}</Button>}
    </div>
  </details>;
}

function ReadError({ message, retry }: { message: string; retry: string }) {
  const revalidator = useRevalidator();
  const busy = revalidator.state !== 'idle';
  return <div className="workspace-notice" role="alert">
    <p>{message}</p>
    <Button type="button" size="touch" variant="outline" pending={busy}
      onPress={() => revalidator.revalidate()}>{retry}</Button>
  </div>;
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
    <Suspense fallback={<p className="muted">{t.railLoading}</p>}>
      <Await resolve={deferred.rail} errorElement={<ReadError message={t.railUnavailable} retry={t.retry} />}>
        {rail => <SourceRail rail={rail} language={language} t={t} editable={editable}
          onCiteSource={onCiteSource} onCiteCheck={onCiteCheck} onAddNote={onAddNote} />}
      </Await>
    </Suspense>

    <Suspense fallback={<p className="muted">{t.referencesLoading}</p>}>
      <Await resolve={deferred.citations} errorElement={<ReadError message={t.referencesUnavailable} retry={t.retry} />}>
        {resolution => <ReferenceList resolution={resolution} language={language} t={t} />}
      </Await>
    </Suspense>

    <Suspense fallback={<p className="muted">{t.versionsLoading}</p>}>
      <Await resolve={deferred.versions} errorElement={<ReadError message={t.versionsUnavailable} retry={t.retry} />}>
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
      : <ol role="list" aria-labelledby="brief-references-title" className="grid min-w-0 list-none gap-2">
        {resolution.references.map(reference => {
          const display = reference.display;
          return <li key={reference.key} className="min-w-0" data-reference-status={reference.status}>
            <div className="flex min-w-0 flex-wrap items-baseline gap-2">
              <span>[{reference.number}]</span>
              {display
                ? <a href={display.sourceUrl} target="_blank" rel="noopener noreferrer" lang={display.language}
                  className="inline-flex min-h-11 min-w-0 items-center break-words underline underline-offset-4">{display.citation}</a>
                : <span className="muted">{t.brokenChip}</span>}
              <span className="muted">{t.citationStatus[reference.status]}</span>
            </div>
            {reference.status === 'drift' && <p className="muted">{t.drift}</p>}
            {reference.status === 'drift' && display && <p className="muted">{t.snapshotLabel(display.snapshot.citation)}</p>}
            {reference.status === 'broken' && <p className="muted">{t.brokenDetail}</p>}
            {display?.caveat && <p className="muted">{briefCitationCopy[language][display.caveat]}</p>}
          </li>;
        })}
      </ol>}
  </section>;
}

function ReadBlock({ block, language, numbers, resolution }: {
  block: BriefBlock;
  language: 'en' | 'fr';
  numbers: ReadonlyMap<string, number>;
  resolution: BriefCitationResolution | null;
}) {
  const t = briefEditorCopy[language];
  const runs = block.content.map((run, index) => {
    if (run.type === 'text') return <span key={`text-${index}`}>{run.text}</span>;
    if (run.type === 'citation') {
      return <CitationChip key={run.id} run={run} number={numbers.get(briefKeyText(run.sourceKey))}
        resolution={resolution} language={language} editable={false} />;
    }
    return <span key={run.id} className="muted inline-block rounded border border-dashed border-border px-1">
      {t.unverified} {run.text}</span>;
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
