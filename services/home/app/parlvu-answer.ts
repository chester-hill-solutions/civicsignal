/**
 * Client-safe shape and interaction helpers for the sitting answer.
 *
 * The types come from the shared pure module; this file adds the browser-only
 * decisions (follow/pause, new-item marks) so they can be tested without a
 * rendering harness.
 */
import type { SittingAnswer } from '../../../src/parlvu/answer';

export { newHighlightIds } from '../../../src/parlvu/answer';
export type {
  AnswerNotice, AnswerSession, CaptionState, SittingAnswer, SittingCoverage,
  SittingHansard, SittingHighlight, SittingLiveEdge, SittingState,
} from '../../../src/parlvu/answer';

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** The wire guard for the Home proxy. A malformed answer is unavailable, not empty. */
export function isSittingAnswer(value: unknown): value is SittingAnswer {
  const row = record(value);
  if (!row) return false;
  return typeof row.date === 'string'
    && (row.resolvedFrom === 'date' || row.resolvedFrom === 'today' || row.resolvedFrom === 'yesterday')
    && typeof row.checkedAt === 'number'
    && typeof row.state === 'string'
    && Array.isArray(row.sessions)
    && Array.isArray(row.highlights)
    && record(row.coverage) !== null
    && record(row.captions) !== null
    && record(row.record) !== null
    && record(row.notices) !== null;
}

/**
 * Follow stays on only while the reader is still near the bottom. Scrolling up
 * pauses it; it never resumes by itself, so the list cannot fight the reader.
 */
export function followAfterScroll(input: {
  following: boolean;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}): boolean {
  if (!input.following) return false;
  return input.scrollHeight - input.scrollTop - input.clientHeight <= 48;
}

/** Auto-scroll only when following, visible, and motion is allowed. */
export function shouldAutoScroll(input: {
  following: boolean;
  reducedMotion: boolean;
  documentHidden: boolean;
}): boolean {
  return input.following && !input.reducedMotion && !input.documentHidden;
}

const TORONTO_TIME = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** HH:MM in Ottawa time for a real instant. */
export function torontoTime(ms: number | null | undefined): string {
  return typeof ms === 'number' && Number.isFinite(ms) ? TORONTO_TIME.format(new Date(ms)) : '—';
}

/** HH:MM as written in a ParlVu wall-clock string. */
export function wallClock(value: string | null | undefined): string {
  const match = /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})/u.exec(value ?? '');
  return match ? match[1] : '—';
}

/** Whole minutes, never rounded up; 59 s is not a minute of transcript. */
export function minutes(seconds: number): number {
  return Math.max(0, Math.floor(seconds / 60));
}
