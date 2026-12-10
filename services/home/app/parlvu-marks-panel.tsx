import { useEffect, useRef, useState } from 'react';
import { Button } from '../components/ui/button';
import { Textarea } from '../components/ui/textarea';
import {
  ASR_OFFSET_MS,
  NOTE_MAX,
  canNudge,
  canSaveMark,
  clearMarkDraft,
  formatStreamClock,
  markCopy,
  markSessionKey,
  markShortcut,
  markStorageKey,
  nudgeEdge,
  readMarkDraft,
  resolveClockAnchor,
  streamNowMs,
  toggleMark,
  writeMarkDraft,
  type ClockAnchor,
  type MarkCopy,
  type MarkDraft,
  type MarkEdge,
} from './parlvu-marks';

/**
 * The stream clock and unsaved moment marks on the workspace live surface.
 * Marks are a client draft in sessionStorage; saving them is the clip slice
 * (S6), so this panel deliberately has no save action.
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

export function ParlvuMarkPanel({
  workspaceId, sessionId, timelineStartMs, mediaStartAt, nowMs, uiLanguage,
}: ParlvuMarkPanelProps) {
  const t = markCopy[uiLanguage];
  const markRef = useRef<HTMLButtonElement>(null);
  const [clientNowMs, setClientNowMs] = useState(nowMs);
  // Resolved once per mount: the anchor must not move while the clock ticks.
  const [anchor] = useState<ClockAnchor>(() =>
    resolveClockAnchor({ timelineStartMs, mediaStartAt, nowMs }));
  const sessionKey = markSessionKey(sessionId, nowMs);
  const storageKey = markStorageKey(workspaceId, sessionKey);
  const [draft, setDraft] = useState<MarkDraft | null>(null);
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

  const update = (next: MarkDraft | null) => {
    setDraft(next);
    if (next === null) clearMarkDraft(window.sessionStorage, storageKey);
    else writeMarkDraft(window.sessionStorage, storageKey, next);
  };

  const streamMs = streamNowMs(anchor, clientNowMs);
  const canSave = canSaveMark(draft);

  const mark = () => {
    const next = toggleMark(draft, streamMs, {
      clockSource: anchor.source,
      asrOffsetMs: ASR_OFFSET_MS,
      operationId: draft?.operationId ?? newOperationId(),
    });
    if (next !== draft) update(next);
  };

  const cancel = () => {
    update(null);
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
    <p className="parlvu-mark-status" role="status" aria-live="polite" data-state={canSave ? 'ready' : 'incomplete'}>
      {draft === null ? '' : canSave ? t.ready : t.incomplete}
    </p>
    <p className="parlvu-mark-hint">{t.hint}</p>
  </section>;
}