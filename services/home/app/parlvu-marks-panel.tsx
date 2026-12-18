import { Suspense, useEffect, useRef, useState, type RefObject } from 'react';
import { Await, Link, useFetcher, type FetcherWithComponents } from 'react-router';
import { Button } from '../components/ui/button';
import { NativeSelect } from '../components/ui/native-select';
import { Textarea } from '../components/ui/textarea';
import { policyFileHref } from './workspace-paths';
import {
  ASR_OFFSET_MS,
  NOTE_MAX,
  canNudge,
  canSaveMark,
  clearMarkDraft,
  formatStreamClock,
  markCopy,
  markSaveFields,
  markSessionKey,
  markShortcut,
  markStorageKey,
  nudgeEdge,
  readMarkDraft,
  reduceMarkSave,
  resolveClockAnchor,
  saveEventFor,
  streamNowMs,
  toggleMark,
  writeMarkDraft,
  type CiteClipBriefResponse,
  type ClockAnchor,
  type MarkCopy,
  type MarkDraft,
  type MarkEdge,
  type MarkSaveCopy,
  type MarkSaveState,
  type PolicyFileOptions,
  type SaveClipResponse,
} from './parlvu-marks';

/**
 * The stream clock, unsaved moment marks and the S6 save controls on the
 * workspace live surface. Marks are a client draft in sessionStorage; saving
 * posts the draft to this route's action, which re-reads the transcript and
 * re-validates every field. Viewers get the permission state instead of the
 * save controls (the action still refuses them with a 403).
 */
export interface ParlvuMarkPanelProps {
  workspaceId: string;
  sessionId: string | null;
  /** Epoch ms of the player timeline origin, when the session exposes one. */
  timelineStartMs: number | null;
  /** The player page's media start, as written by ParlVu. */
  mediaStartAt: string | null;
  /** Server render time; the client keeps its own clock after hydration. */
  nowMs: number;
  uiLanguage: 'en' | 'fr';
  /** True when the role may write policy content. */
  canWrite: boolean;
  /** The validated official player URL, or null when none is available. */
  playerUrl: string | null;
  /** The bounded policy-file list, streamed; null for viewers. */
  files: Promise<PolicyFileOptions> | null;
  /** True when the policy-file and brief feature gates allow citing into a brief. */
  canCiteToBrief?: boolean;
}

interface Nudge {
  deltaMs: number;
  text: string;
  label: string;
}

function nudgesFor(edge: MarkEdge, t: MarkCopy): Nudge[] {
  if (edge === 'in') {
    return [
      { deltaMs: -5_000, text: t.minus5, label: t.nudge.inBack5 },
      { deltaMs: -1_000, text: t.minus1, label: t.nudge.inBack1 },
      { deltaMs: 1_000, text: t.plus1, label: t.nudge.inForward1 },
      { deltaMs: 5_000, text: t.plus5, label: t.nudge.inForward5 },
    ];
  }
  return [
    { deltaMs: -5_000, text: t.minus5, label: t.nudge.outBack5 },
    { deltaMs: -1_000, text: t.minus1, label: t.nudge.outBack1 },
    { deltaMs: 1_000, text: t.plus1, label: t.nudge.outForward1 },
    { deltaMs: 5_000, text: t.plus5, label: t.nudge.outForward5 },
  ];
}

function newOperationId(): string {
  return crypto.randomUUID();
}

const IDLE: MarkSaveState = { status: 'idle' };

/** The one save status region; it takes focus after every settled result. */
function SaveStatus({ save, workspaceId, t, statusRef }: {
  save: MarkSaveState;
  workspaceId: string;
  t: MarkSaveCopy;
  statusRef: RefObject<HTMLDivElement | null>;
}) {
  return <div ref={statusRef} tabIndex={-1}
    role={save.status === 'idle' ? undefined : 'status'}
    aria-live={save.status === 'idle' ? undefined : 'polite'}
    className="parlvu-mark-save-status" data-state={save.status}>
    {save.status === 'saved' && <p>{t.saved(save.fileTitle || t.fileFallback)}</p>}
    {save.status === 'duplicate' && <p>
      {t.duplicate}{' '}
      <Link className="parlvu-mark-save-clip"
        to={`${policyFileHref(workspaceId, save.fileId)}#clip-${save.clipId}`}>
        {t.openClip}
      </Link>
    </p>}
    {save.status === 'failed' && <p>{t.failed}</p>}
    {save.status === 'uncertain' && <p>{t.uncertain}</p>}
    {save.status === 'permission' && <p>{t.permission}</p>}
  </div>;
}

/** The file selector and save button, rendered only when the read is available. */
function SaveControls({ fetcher, fields, files, retry, t }: {
  fetcher: FetcherWithComponents<SaveClipResponse>;
  fields: Record<string, string> | null;
  files: Promise<PolicyFileOptions>;
  retry: boolean;
  t: MarkSaveCopy;
}) {
  const pending = fetcher.state !== 'idle';
  return <Suspense fallback={<span className="parlvu-mark-save-loading" role="status">{t.loadingFiles}</span>}>
    <Await resolve={files}>
      {(options: PolicyFileOptions) => options.state === 'unavailable'
        ? <span className="parlvu-mark-save-error">{t.filesUnavailable}</span>
        : <>
            {options.files.length === 0
              ? <span className="parlvu-mark-save-empty">{t.noFiles}</span>
              : <label className="parlvu-mark-save-file">
                  <span>{t.file}</span>
                  <NativeSelect name="fileId" size="touch" aria-label={t.chooseFile} defaultValue={options.files[0]?.id}>
                    {options.files.map(option => <option key={option.id} value={option.id}>{option.title}</option>)}
                  </NativeSelect>
                </label>}
            <Button type="submit" size="touch" isDisabled={fields === null || pending || options.files.length === 0}>
              {pending ? t.saving : retry ? t.retry : t.save}
            </Button>
          </>}
    </Await>
  </Suspense>;
}

/** Post-save one-action path: cite this saved clip and open the brief with it selected. */
function CiteClipToBriefAction({ clipId, fileId, uiLanguage, t }: {
  clipId: string; fileId: string; uiLanguage: 'en' | 'fr'; t: MarkSaveCopy;
}) {
  const fetcher = useFetcher<CiteClipBriefResponse>();
  const busy = fetcher.state !== 'idle';
  const state = busy ? undefined : fetcher.data?.state;
  const message = state === 'saveInvalid' ? t.citeInvalid
    : state === 'saveForbidden' || state === 'permission' ? t.citeForbidden
      : state === 'saveUnavailable' ? t.citeUnavailable : '';
  const failed = state === 'saveInvalid' || state === 'saveForbidden'
    || state === 'saveUnavailable' || state === 'permission';
  return <fetcher.Form method="post" className="parlvu-mark-cite">
    <input type="hidden" name="intent" value="cite-clip-to-brief" />
    <input type="hidden" name="clipId" value={clipId} />
    <input type="hidden" name="fileId" value={fileId} />
    <input type="hidden" name="language" value={uiLanguage} />
    <Button type="submit" variant="outline" size="touch" aria-disabled={busy || undefined}>
      {busy ? t.citingAndBrief : t.citeAndBrief}
    </Button>
    {message && <p className="parlvu-mark-cite-status" role={failed ? 'alert' : 'status'}
      data-failed={failed || undefined}>{message}</p>}
  </fetcher.Form>;
}

function ClipSaveForm({ fetcher, fields, files, targetAvailable, save, workspaceId, uiLanguage, canCiteToBrief, t, statusRef, onSubmit }: {
  fetcher: FetcherWithComponents<SaveClipResponse>;
  fields: Record<string, string> | null;
  files: Promise<PolicyFileOptions> | null;
  targetAvailable: boolean;
  save: MarkSaveState;
  workspaceId: string;
  uiLanguage: 'en' | 'fr';
  canCiteToBrief: boolean;
  t: MarkSaveCopy;
  statusRef: RefObject<HTMLDivElement | null>;
  onSubmit: () => void;
}) {
  const retry = save.status === 'failed' || save.status === 'uncertain';
  const pending = fetcher.state !== 'idle';
  return <>
    <fetcher.Form method="post" className="parlvu-mark-save" aria-busy={pending || undefined} onSubmit={onSubmit}>
      <input type="hidden" name="intent" value="save-clip" />
      {fields !== null && Object.entries(fields).map(([name, value]) =>
        <input key={name} type="hidden" name={name} value={value} />)}
      {!targetAvailable && <p className="parlvu-mark-save-unavailable">{t.unavailable}</p>}
      {targetAvailable && files !== null
        && <SaveControls fetcher={fetcher} fields={fields} files={files} retry={retry} t={t} />}
      {targetAvailable && files === null && <Button type="submit" size="touch" isDisabled>
        {retry ? t.retry : t.save}
      </Button>}
      {!targetAvailable && <Button type="submit" size="touch" isDisabled>{pending ? t.saving : t.save}</Button>}
      <SaveStatus save={save} workspaceId={workspaceId} t={t} statusRef={statusRef} />
    </fetcher.Form>
    {(save.status === 'saved' || save.status === 'duplicate') && canCiteToBrief
      && <CiteClipToBriefAction key={`${save.fileId}:${save.clipId}`}
        clipId={save.clipId} fileId={save.fileId} uiLanguage={uiLanguage} t={t} />}
  </>;
}

export function ParlvuMarkPanel({
  workspaceId, sessionId, timelineStartMs, mediaStartAt, nowMs, uiLanguage, canWrite, playerUrl, files,
  canCiteToBrief = true,
}: ParlvuMarkPanelProps) {
  const t = markCopy[uiLanguage];
  const markRef = useRef<HTMLButtonElement>(null);
  const saveStatusRef = useRef<HTMLDivElement>(null);
  const [clientNowMs, setClientNowMs] = useState(nowMs);
  // Resolved once per mount: the anchor must not move while the clock ticks.
  const [anchor] = useState<ClockAnchor>(() =>
    resolveClockAnchor({ timelineStartMs, mediaStartAt, nowMs }));
  const sessionKey = markSessionKey(sessionId, nowMs);
  const storageKey = markStorageKey(workspaceId, sessionKey);
  const [draft, setDraft] = useState<MarkDraft | null>(null);
  const [save, setSave] = useState<MarkSaveState>(IDLE);
  const fetcher = useFetcher<SaveClipResponse>();
  const submitted = useRef(false);
  const handled = useRef<SaveClipResponse | null>(null);
  const previousKey = useRef(storageKey);

  useEffect(() => {
    setClientNowMs(Date.now());
    const timer = window.setInterval(() => setClientNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (previousKey.current !== storageKey) {
      clearMarkDraft(window.sessionStorage, previousKey.current);
      previousKey.current = storageKey;
    }
    setDraft(readMarkDraft(window.sessionStorage, storageKey));
  }, [storageKey]);

  // One action response is read once: a saved or duplicate clip clears the
  // draft (the server holds the record), while a failed or uncertain save
  // keeps it so an explicit retry reuses the same operation id.
  useEffect(() => {
    if (!submitted.current || fetcher.state !== 'idle') return;
    submitted.current = false;
    const response = fetcher.data;
    if (response === undefined || response === handled.current) {
      setSave(current => reduceMarkSave(current, { type: 'uncertain' }));
      return;
    }
    handled.current = response;
    setSave(current => reduceMarkSave(current, saveEventFor(response)));
    if (response.state === 'saved' || response.state === 'duplicate') {
      setDraft(null);
      clearMarkDraft(window.sessionStorage, storageKey);
    }
  }, [fetcher.state, fetcher.data, storageKey]);

  useEffect(() => {
    if (save.status === 'idle' || save.status === 'submitting') return;
    saveStatusRef.current?.focus();
  }, [save]);

  const update = (next: MarkDraft | null) => {
    setDraft(next);
    if (next === null) clearMarkDraft(window.sessionStorage, storageKey);
    else writeMarkDraft(window.sessionStorage, storageKey, next);
  };

  const streamMs = streamNowMs(anchor, clientNowMs);
  const canSave = canSaveMark(draft);
  const target = sessionId === null || playerUrl === null ? null : { sessionId, playerUrl };
  const fields = target === null ? null : markSaveFields(draft, target);

  const mark = () => {
    const next = toggleMark(draft, streamMs, {
      clockSource: anchor.source,
      asrOffsetMs: ASR_OFFSET_MS,
      operationId: draft?.operationId ?? newOperationId(),
    });
    if (next === draft) return;
    // A fresh mark starts a fresh save status; completing an edge does not.
    if (draft === null || draft.inMs === null) setSave(current => reduceMarkSave(current, { type: 'reset' }));
    update(next);
  };

  const cancel = () => {
    update(null);
    setSave(current => reduceMarkSave(current, { type: 'reset' }));
    markRef.current?.focus();
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const shortcut = markShortcut(event.key, event.target, event);
      if (shortcut === 'toggle') {
        event.preventDefault();
        mark();
      } else if (shortcut === 'cancel' && draft !== null) {
        event.preventDefault();
        cancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [draft, streamMs, storageKey]);

  const markLabel = draft === null || draft.inMs === null
    ? t.mark
    : draft.outMs === null ? t.markEnd : t.markDone;
  const edges: MarkEdge[] = ['in', 'out'];
  const offsetSeconds = Math.round((draft?.asrOffsetMs ?? ASR_OFFSET_MS) / 1_000);

  return <section className="workspace-section parlvu-mark" aria-labelledby="parlvu-mark-title">
    <h2 id="parlvu-mark-title">{t.heading}</h2>
    <div className="parlvu-mark-clock" role="group" aria-label={t.clock}>
      <time className="parlvu-mark-clock-value" dateTime={`PT${Math.floor(streamMs / 1_000)}S`}>
        {formatStreamClock(streamMs)}
      </time>
      <span className="parlvu-mark-provenance" data-source={anchor.source}>
        {t.provenance[anchor.source]}
        {anchor.source === 'asr' && <> · {t.offset} {offsetSeconds} s</>}
      </span>
      {anchor.source === 'wall' && <p className="parlvu-mark-approximate">{t.approximate}</p>}
    </div>
    <div className="parlvu-mark-actions">
      <Button ref={markRef} type="button" size="touch" aria-keyshortcuts="M" onPress={mark}>
        {markLabel}
      </Button>
    </div>
    <div className="parlvu-mark-edges">
      {edges.map((edge) => {
        const value = edge === 'in' ? draft?.inMs ?? null : draft?.outMs ?? null;
        const label = edge === 'in' ? t.start : t.end;
        return <div key={edge} className="parlvu-mark-edge" role="group" aria-label={label}>
          <p className="parlvu-mark-edge-value">
            <span className="parlvu-mark-edge-label">{label}</span>{' '}
            <time dateTime={value === null ? undefined : `PT${Math.floor(value / 1_000)}S`}>
              {value === null ? t.notSet : formatStreamClock(value)}
            </time>
          </p>
          <div className="parlvu-mark-nudges">
            {nudgesFor(edge, t).map((nudge) => <Button key={nudge.deltaMs} type="button" size="touch"
              variant="outline" aria-label={nudge.label}
              isDisabled={draft === null || !canNudge(draft, edge, nudge.deltaMs)}
              onPress={() => { if (draft !== null) update(nudgeEdge(draft, edge, nudge.deltaMs)); }}>
              {nudge.text}
            </Button>)}
          </div>
        </div>;
      })}
    </div>
    <label className="parlvu-mark-note">
      <span>{t.note}</span>
      <Textarea
        value={draft?.note ?? ''}
        onChange={(event) => { if (draft !== null) update({ ...draft, note: event.target.value.slice(0, NOTE_MAX) }); }}
        maxLength={NOTE_MAX}
        rows={3}
        disabled={draft === null}
        placeholder={t.notePlaceholder}
      />
    </label>
    {draft !== null && <p className="parlvu-mark-status" role="status" aria-live="polite" data-state={canSave ? 'ready' : 'incomplete'}>
      {canSave ? t.ready : t.incomplete}
    </p>}
    {canWrite
      ? <ClipSaveForm fetcher={fetcher} fields={fields} files={files} targetAvailable={target !== null}
          save={save} workspaceId={workspaceId} uiLanguage={uiLanguage} canCiteToBrief={canCiteToBrief}
          t={t.save} statusRef={saveStatusRef}
          onSubmit={() => {
            submitted.current = true;
            setSave(current => reduceMarkSave(current, { type: 'submit' }));
          }} />
      : <p className="parlvu-mark-permission">{t.save.permission}</p>}
    <p className="parlvu-mark-hint">{t.hint}</p>
  </section>;
}
