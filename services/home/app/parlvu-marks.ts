/**
 * Stream clock and unsaved moment marks for the live surface (slice S3).
 *
 * A mark is a client draft only: it lives in sessionStorage under
 * `civicsignal.parlvu.mark.{workspaceId}.{sessionKey}` and is never sent to a
 * server in S3. The stream clock is anchored to the caption timeline when the
 * surface exposes one, else to the player page's media start time read as
 * Toronto wall clock, else to the wall clock and labelled approximate.
 *
 * All state transitions are pure so the UI and the tests share one definition.
 */
import { torontoWallClockMs } from '../../../src/parlvu/captions';

/** The clock the in/out edges were recorded against. */
export type MarkClockSource = 'asr' | 'page' | 'wall';

export type MarkEdge = 'in' | 'out';

/**
 * The shortest mark the controls allow. Nudges clamp to it and ending a mark
 * at (or before) its start moves the end to start + 1 s.
 */
export const MIN_MARK_MS = 1_000;

/** The note limit matches the clip note column (`CHECK (length <= 4000)`). */
export const NOTE_MAX = 4_000;

/**
 * Offset between the caption timeline and the stream clock.
 * TODO(S4/S5): the API does not expose an ASR offset yet, so a draft records
 * zero. Never invent one; read the session's real offset when it exists.
 */
export const ASR_OFFSET_MS = 0;

export interface MarkDraft {
  inMs: number | null;
  outMs: number | null;
  note: string;
  clockSource: MarkClockSource;
  asrOffsetMs: number;
  operationId: string;
}

export interface MarkInit {
  clockSource: MarkClockSource;
  asrOffsetMs: number;
  operationId: string;
}

/** The subset of the Web Storage API a draft needs. Tests inject a plain stub. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The shape a keyboard target has to expose; a DOM node satisfies it. */
export interface EditableTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
}

export interface ClockAnchor {
  /** Stream-clock position at the anchor, in milliseconds. */
  anchorStreamMs: number;
  /** Wall-clock time at the anchor, epoch milliseconds. */
  anchorWallMs: number;
  source: MarkClockSource;
}

export interface MarkShortcutModifiers {
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
}

export const MARK_STORAGE_PREFIX = 'civicsignal.parlvu.mark';

/**
 * Draft key: the exact format locked in docs/parlvu/04 section 4.5.
 * `sessionKey` is the live session id when one is known, otherwise
 * `today-{Toronto date}` (see `markSessionKey`).
 */
export function markStorageKey(workspaceId: string, sessionKey: string): string {
  return `${MARK_STORAGE_PREFIX}.${workspaceId}.${sessionKey}`;
}

/** The calendar date in the House's time zone (America/Toronto), YYYY-MM-DD. */
export function torontoDateKey(nowMs: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(nowMs));
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/**
 * The storage key segment for one surface. A discovered session uses its id
 * (stable across reloads). Before discovery the key is `today-YYYY-MM-DD` in
 * Toronto time, so a draft survives reloads and navigation during the same
 * sitting day and a new day starts a fresh draft. It is fixed for the page
 * load: a tab open across midnight keeps its key until the next load.
 */
export function markSessionKey(sessionId: string | null, nowMs: number): string {
  return sessionId ?? `today-${torontoDateKey(nowMs)}`;
}

/**
 * `mediaStartAt` as epoch milliseconds. The player writes a naive Toronto
 * wall-clock string, so that form is read as Toronto time; an ISO string with
 * an explicit offset is parsed as given. Invalid input returns null.
 */
export function mediaStartMs(value: string | null): number | null {
  if (value === null || value === '') return null;
  // A naive timestamp (optionally with a fraction) is Toronto wall time.
  const naive = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?$/u.exec(value);
  if (naive) return torontoWallClockMs(naive[1]);
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Pick the honest clock anchor for this page load:
 * - `timelineStartMs` (the caption-aligned player timeline) -> 'asr';
 * - a parsable `mediaStartAt` -> 'page' (stream 0 at the player start);
 * - otherwise -> 'wall', where the clock starts at 0 and is approximate.
 */
export function resolveClockAnchor(input: {
  timelineStartMs: number | null;
  mediaStartAt: string | null;
  nowMs: number;
}): ClockAnchor {
  const { timelineStartMs, mediaStartAt, nowMs } = input;
  if (timelineStartMs !== null && Number.isFinite(timelineStartMs)) {
    return { anchorStreamMs: Math.max(0, nowMs - timelineStartMs), anchorWallMs: nowMs, source: 'asr' };
  }
  const mediaStart = mediaStartMs(mediaStartAt);
  if (mediaStart !== null) {
    return { anchorStreamMs: 0, anchorWallMs: mediaStart, source: 'page' };
  }
  return { anchorStreamMs: 0, anchorWallMs: nowMs, source: 'wall' };
}

/** The stream clock at a wall-clock instant, never negative. */
export function streamNowMs(anchor: ClockAnchor, nowMs: number): number {
  return Math.max(0, anchor.anchorStreamMs + (nowMs - anchor.anchorWallMs));
}

/** HH:MM:SS with a two-digit hour, the format the mark controls display. */
export function formatStreamClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1_000));
  const hours = Math.floor(total / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const seconds = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * The M / Escape behaviour, guarded so shortcuts never fire while the user is
 * typing in an input, textarea, select or contenteditable element.
 */
export function isEditableTarget(target: unknown): boolean {
  if (typeof target !== 'object' || target === null) return false;
  const candidate = target as EditableTargetLike;
  if (candidate.isContentEditable === true) return true;
  const tag = typeof candidate.tagName === 'string' ? candidate.tagName.toLowerCase() : '';
  return tag === 'input' || tag === 'textarea' || tag === 'select';
}

export function markShortcut(
  key: string,
  target: unknown,
  modifiers: MarkShortcutModifiers = {},
): 'toggle' | 'cancel' | null {
  if (isEditableTarget(target)) return null;
  if (modifiers.metaKey || modifiers.ctrlKey || modifiers.altKey) return null;
  if (key === 'Escape') return 'cancel';
  if (key === 'm' || key === 'M') return 'toggle';
  return null;
}

/**
 * First press sets the start, the second sets the end, later presses are a
 * no-op for a complete mark. The operation id is generated once per mark and
 * kept across retries; a mark's clock provenance is recorded at its start.
 */
export function toggleMark(draft: MarkDraft | null, streamMs: number, init: MarkInit): MarkDraft {
  const at = Math.max(0, Math.round(streamMs));
  if (draft === null || draft.inMs === null) {
    return {
      inMs: at,
      outMs: null,
      note: draft?.note ?? '',
      clockSource: init.clockSource,
      asrOffsetMs: init.asrOffsetMs,
      operationId: draft?.operationId ?? init.operationId,
    };
  }
  if (draft.outMs === null) {
    return { ...draft, outMs: Math.max(at, draft.inMs + MIN_MARK_MS) };
  }
  return draft;
}

/**
 * Move one edge, keeping 0 <= in and out > in. A nudge that would cross the
 * other edge clamps to it (1000 ms apart); the UI disables such a button.
 */
export function nudgeEdge(draft: MarkDraft, edge: MarkEdge, deltaMs: number): MarkDraft {
  if (edge === 'in') {
    if (draft.inMs === null) return draft;
    let next = Math.max(0, draft.inMs + deltaMs);
    if (draft.outMs !== null) next = Math.min(next, Math.max(0, draft.outMs - MIN_MARK_MS));
    return { ...draft, inMs: next };
  }
  if (draft.outMs === null) return draft;
  let next = Math.max(0, draft.outMs + deltaMs);
  if (draft.inMs !== null) next = Math.max(next, draft.inMs + MIN_MARK_MS);
  return { ...draft, outMs: next };
}

/** True when the nudge changes the edge; false at a clamp or a missing edge. */
export function canNudge(draft: MarkDraft, edge: MarkEdge, deltaMs: number): boolean {
  const before = edge === 'in' ? draft.inMs : draft.outMs;
  const after = edge === 'in' ? nudgeEdge(draft, edge, deltaMs).inMs : nudgeEdge(draft, edge, deltaMs).outMs;
  return before !== null && after !== before;
}

/** A mark is saveable only with both edges present and out strictly after in. */
export function canSaveMark(draft: MarkDraft | null): boolean {
  return draft !== null && draft.inMs !== null && draft.outMs !== null && draft.outMs > draft.inMs;
}

const DRAFT_FIELDS = ['inMs', 'outMs', 'note', 'clockSource', 'asrOffsetMs', 'operationId'] as const;

export function serializeMarkDraft(draft: MarkDraft): string {
  return JSON.stringify({
    inMs: draft.inMs,
    outMs: draft.outMs,
    note: draft.note,
    clockSource: draft.clockSource,
    asrOffsetMs: draft.asrOffsetMs,
    operationId: draft.operationId,
  });
}

function isEdge(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 0);
}

/**
 * Strict parse of a stored draft. Anything malformed - bad JSON, missing or
 * unknown fields, wrong types, an oversized note - is ignored (null), never
 * thrown on.
 */
export function parseMarkDraft(raw: string | null): MarkDraft | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== DRAFT_FIELDS.length || !DRAFT_FIELDS.every((field) => keys.includes(field))) return null;
  const { inMs, outMs, note, clockSource, asrOffsetMs, operationId } = record;
  if (!isEdge(inMs) || !isEdge(outMs)) return null;
  if (typeof note !== 'string' || note.length > NOTE_MAX) return null;
  if (clockSource !== 'asr' && clockSource !== 'page' && clockSource !== 'wall') return null;
  if (typeof asrOffsetMs !== 'number' || !Number.isFinite(asrOffsetMs)) return null;
  if (typeof operationId !== 'string' || operationId.length === 0) return null;
  return { inMs, outMs, note, clockSource, asrOffsetMs, operationId };
}

/**
 * Read a draft. A malformed stored value is removed so the next write
 * replaces it; a storage failure is ignored.
 */
export function readMarkDraft(storage: StorageLike, key: string): MarkDraft | null {
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (raw === null) return null;
  const draft = parseMarkDraft(raw);
  if (draft === null) {
    try {
      storage.removeItem(key);
    } catch {
      // A storage that cannot be written to is still a storage that can be ignored.
    }
  }
  return draft;
}

export function writeMarkDraft(storage: StorageLike, key: string, draft: MarkDraft): boolean {
  try {
    storage.setItem(key, serializeMarkDraft(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearMarkDraft(storage: StorageLike, key: string): boolean {
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export interface MarkCopy {
  heading: string;
  clock: string;
  provenance: { asr: string; page: string; wall: string };
  approximate: string;
  offset: string;
  mark: string;
  markEnd: string;
  markDone: string;
  start: string;
  end: string;
  notSet: string;
  minus1: string;
  plus1: string;
  minus5: string;
  plus5: string;
  nudge: {
    inBack1: string;
    inBack5: string;
    inForward1: string;
    inForward5: string;
    outBack1: string;
    outBack5: string;
    outForward1: string;
    outForward5: string;
  };
  note: string;
  notePlaceholder: string;
  incomplete: string;
  ready: string;
  hint: string;
}

/** EN/FR copy; the two objects have identical keys (checked by the tests). */
export const markCopy: { en: MarkCopy; fr: MarkCopy } = {
  en: {
    heading: 'Mark a moment',
    clock: 'Stream clock',
    provenance: { asr: 'Caption timeline', page: 'Player start time', wall: 'Approximate wall clock' },
    approximate: 'No stream start time is available, so this clock is approximate.',
    offset: 'Caption offset',
    mark: 'Mark moment (M)',
    markEnd: 'End mark (M)',
    markDone: 'Mark set (M)',
    start: 'Start',
    end: 'End',
    notSet: 'Not set',
    minus1: '−1 s',
    plus1: '+1 s',
    minus5: '−5 s',
    plus5: '+5 s',
    nudge: {
      inBack1: 'Start: move back 1 second',
      inBack5: 'Start: move back 5 seconds',
      inForward1: 'Start: move forward 1 second',
      inForward5: 'Start: move forward 5 seconds',
      outBack1: 'End: move back 1 second',
      outBack5: 'End: move back 5 seconds',
      outForward1: 'End: move forward 1 second',
      outForward5: 'End: move forward 5 seconds',
    },
    note: 'Note',
    notePlaceholder: 'What happened at this moment?',
    incomplete: 'Mark incomplete. Set a start and an end.',
    ready: 'Mark ready.',
    hint: 'M starts or ends a mark outside text fields. Escape cancels.',
  },
  fr: {
    heading: 'Marquer un moment',
    clock: 'Horloge du direct',
    provenance: { asr: 'Chronologie des sous-titres', page: 'Heure de début du lecteur', wall: 'Horloge approximative' },
    approximate: 'Aucune heure de début du direct n’est disponible : l’horloge est approximative.',
    offset: 'Décalage des sous-titres',
    mark: 'Marquer le moment (M)',
    markEnd: 'Terminer la marque (M)',
    markDone: 'Marque établie (M)',
    start: 'Début',
    end: 'Fin',
    notSet: 'Non défini',
    minus1: '−1 s',
    plus1: '+1 s',
    minus5: '−5 s',
    plus5: '+5 s',
    nudge: {
      inBack1: 'Début : reculer de 1 seconde',
      inBack5: 'Début : reculer de 5 secondes',
      inForward1: 'Début : avancer de 1 seconde',
      inForward5: 'Début : avancer de 5 secondes',
      outBack1: 'Fin : reculer de 1 seconde',
      outBack5: 'Fin : reculer de 5 secondes',
      outForward1: 'Fin : avancer de 1 seconde',
      outForward5: 'Fin : avancer de 5 secondes',
    },
    note: 'Note',
    notePlaceholder: 'Que s’est-il passé à ce moment ?',
    incomplete: 'Marque incomplète. Indiquez un début et une fin.',
    ready: 'Marque prête.',
    hint: 'M commence ou termine une marque hors des champs de texte. Échap annule.',
  },
};