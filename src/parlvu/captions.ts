/**
 * ParlVu captions - the client-safe half of the public read surface.
 *
 * The capture service (services/parlvu-captions, CAPTIONS_DB) owns the write
 * side: caption_run + caption_segment. This module only shapes what it wrote:
 * track metadata, segments on the official player timeline, a valid WebVTT
 * document, coverage and the small amount of UI state the panel needs.
 *
 * Nothing here fetches. It is imported by both the server modules and the
 * route components, so it must stay free of D1, R2 and Node APIs.
 */

export type ParlvuCaptionLanguage = 'en' | 'fr' | 'fl';
/** UI status: capture's `running` is shown as `streaming`. */
export type ParlvuCaptionTrackStatus = 'pending' | 'streaming' | 'complete' | 'failed';
/** The capture run's own status vocabulary. */
export type ParlvuCaptionRunStatus = 'pending' | 'running' | 'complete' | 'failed';

export const PARLVU_CAPTION_LANGUAGES: readonly ParlvuCaptionLanguage[] = ['en', 'fr', 'fl'];
export const PARLVU_CAPTION_SCHEMA_VERSION = 1;
/** Session ids look like `46229:2026-12-07` (content entity id + event date). */
export const PARLVU_SESSION_ID_PATTERN = /^[0-9]+:[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
/** A capture run is live only while a segment was published this recently. */
export const PARLVU_CAPTION_FRESH_MS = 120_000;

export interface ParlvuCaptionSegment {
  /** Milliseconds from the start of the official player timeline. */
  startMs: number;
  endMs: number;
  text: string;
}

/** The transcript keeps the most recent 500 lines; history expands in pages of 500. */
export const TRANSCRIPT_WINDOW_LINES = 500;

export interface BoundedSegments {
  /** The visible slice, contiguous and in order. */
  segments: ParlvuCaptionSegment[];
  /** Index of the first visible segment in the full list. */
  start: number;
  /** True when lines before the window exist and can be requested. */
  hasEarlier: boolean;
}

/**
 * The visible transcript window. It is the tail of `shown` lines, shifted back
 * just enough to keep the active line visible when the reader has paused on an
 * older line; a normal following position is always inside the tail. The
 * returned array is a fresh slice, so a caller never retains the full sitting.
 */
export function boundedSegments(
  segments: readonly ParlvuCaptionSegment[],
  limit = TRANSCRIPT_WINDOW_LINES,
  shown = limit,
  activeIndex = -1,
): BoundedSegments {
  const requested = Math.max(1, Math.floor(shown));
  const tailStart = Math.max(0, segments.length - requested);
  const start = activeIndex >= 0 && activeIndex < segments.length
    ? Math.min(activeIndex, tailStart)
    : tailStart;
  return { segments: segments.slice(start, start + requested), start, hasEarlier: start > 0 };
}

/** Where a bounded transcript page sits inside the whole sitting. */
export interface ParlvuTranscriptWindow {
  /** Cues before the first segment in this page. */
  start: number;
  /** Cues in the whole sitting. */
  total: number;
}

export interface ParlvuCaptionTrackInfo {
  language: ParlvuCaptionLanguage;
  status: ParlvuCaptionTrackStatus;
  updatedAt: number;
}

/** Coverage is complete within this fraction of the audio, never rounded up. */
export const PARLVU_COVERAGE_COMPLETE_RATIO = 0.995;

/**
 * Coverage is never rounded up. `transcribedMs` is how far the published
 * transcript actually reaches (the published-through edge, never the capture
 * run's audio total); `audioMs` is the audio that exists for the event. A run
 * that has not completed is always partial, even if its last segment is close
 * to the live edge.
 */
export interface ParlvuCaptionCoverage {
  transcribedMs: number;
  publishedThroughMs: number;
  audioMs: number;
  partial: boolean;
  complete: boolean;
  runStatus: ParlvuCaptionRunStatus;
}

export interface ParlvuTranscriptView {
  schemaVersion: typeof PARLVU_CAPTION_SCHEMA_VERSION;
  sessionId: string;
  language: ParlvuCaptionLanguage;
  status: 'ready';
  source: 'asr';
  /** Machine transcript, never the official record. */
  unofficial: true;
  generatedAt: number;
  coverage: ParlvuCaptionCoverage;
  segments: ParlvuCaptionSegment[];
}

const MAX_SEGMENT_CHARS = 4_000;

export function isCaptionLanguage(value: unknown): value is ParlvuCaptionLanguage {
  return value === 'en' || value === 'fr' || value === 'fl';
}

export function isCaptionTrackStatus(value: unknown): value is ParlvuCaptionTrackStatus {
  return value === 'pending' || value === 'streaming' || value === 'complete' || value === 'failed';
}

export function isCaptionRunStatus(value: unknown): value is ParlvuCaptionRunStatus {
  return value === 'pending' || value === 'running' || value === 'complete' || value === 'failed';
}

export function isValidSessionId(value: unknown): value is string {
  return typeof value === 'string' && PARLVU_SESSION_ID_PATTERN.test(value);
}

/** The public caption page for one session: `/en/parlvu/46229:2026-12-07`. */
export function parlvuPublicPagePath(sessionId: string, uiLanguage: 'en' | 'fr'): string {
  return `/${uiLanguage}/parlvu/${encodeURIComponent(sessionId)}`;
}

/** `46229:2026-12-07` -> the capture run's identity fields. */
export function parseSessionId(value: string): { contentEntityId: string; eventDate: string } | null {
  if (!isValidSessionId(value)) return null;
  const [contentEntityId, eventDate] = value.split(':');
  return { contentEntityId, eventDate };
}

function cleanText(value: string): string {
  // Cue text is one line, and a literal "-->" would end the cue header.
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, MAX_SEGMENT_CHARS);
}

function finiteMs(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  return rounded >= 0 ? rounded : null;
}

/**
 * Normalise segment input into cues that a WebVTT player can consume:
 * ordered by start, non-overlapping and strictly positive in length.
 *
 * Overlap is resolved by truncating the later cue's start to the previous
 * cue's end. That keeps every word once, in order, and never re-invents a
 * time that the capture pipeline did not produce. A cue that becomes empty is
 * dropped rather than padded with invented silence.
 */
export function normalizeCaptionSegments(input: readonly unknown[]): ParlvuCaptionSegment[] {
  const parsed: ParlvuCaptionSegment[] = [];
  for (const entry of input) {
    if (entry === null || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const startMs = finiteMs(row.startMs ?? row.start_ms);
    const endMs = finiteMs(row.endMs ?? row.end_ms);
    const text = typeof row.text === 'string' ? cleanText(row.text) : '';
    if (startMs === null || endMs === null || endMs <= startMs || text === '') continue;
    parsed.push({ startMs, endMs, text });
  }
  parsed.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const result: ParlvuCaptionSegment[] = [];
  let previousEnd = 0;
  for (const segment of parsed) {
    const startMs = Math.max(segment.startMs, previousEnd);
    if (segment.endMs <= startMs) continue;
    result.push({ startMs, endMs: segment.endMs, text: segment.text });
    previousEnd = segment.endMs;
  }
  return result;
}

export function formatVttTimestamp(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1_000);
  const millis = total % 1_000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

function escapeCueText(text: string): string {
  return text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;');
}

/** Canonical track listing order: English, French, Floor. */
export function captionTrackOrder(tracks: readonly ParlvuCaptionLanguage[]): ParlvuCaptionLanguage[] {
  return PARLVU_CAPTION_LANGUAGES.filter((language) => tracks.includes(language));
}

export interface WebVttTrackNote {
  /** The track the request named, when it named a known track. */
  requested?: ParlvuCaptionLanguage | null;
  /** Every track with a capture run for this session. */
  available?: readonly ParlvuCaptionLanguage[];
}

/**
 * Build a deterministic WebVTT document. The NOTE is deliberately plain: it
 * states the session, the track and that the transcript is unofficial, so a
 * cached copy never loses its caveat. When the requested track is not the one
 * served, a second NOTE says so and lists what is available: bytes are never
 * labelled as a track they did not come from.
 */
export function buildWebVtt(
  sessionId: string,
  language: ParlvuCaptionLanguage,
  segments: readonly ParlvuCaptionSegment[],
  trackNote: WebVttTrackNote = {},
): string {
  const cues = normalizeCaptionSegments(segments);
  const lines = [
    'WEBVTT',
    '',
    `NOTE ParlVu machine transcript - unofficial - session ${sessionId} - language ${language}`,
  ];
  const requested = trackNote.requested ?? null;
  if (requested !== null && requested !== language) {
    const available = captionTrackOrder(trackNote.available ?? []);
    const listed = (available.length > 0 ? available : [language]).join(', ');
    lines.push(`NOTE Requested track ${requested} is not available; serving ${language}. Available tracks: ${listed}.`);
  }
  lines.push('NOTE Hansard is the official record of proceedings.', '');
  for (const [index, cue] of cues.entries()) {
    lines.push(
      `${index + 1}`,
      `${formatVttTimestamp(cue.startMs)} --> ${formatVttTimestamp(cue.endMs)}`,
      escapeCueText(cue.text),
      '',
    );
  }
  return `${lines.join('\n')}\n`;
}

export interface VttCue {
  startMs: number;
  endMs: number;
  text: string;
}

export interface VttValidation {
  valid: boolean;
  cues: VttCue[];
  errors: string[];
}

const TIMING = /^(\d{2,}):([0-5]\d):([0-5]\d)\.(\d{3}) --> (\d{2,}):([0-5]\d):([0-5]\d)\.(\d{3})(?:\s.*)?$/u;

function timingMs(hours: string, minutes: string, seconds: string, millis: string): number {
  return Number(hours) * 3_600_000 + Number(minutes) * 60_000 + Number(seconds) * 1_000 + Number(millis);
}

/**
 * Validates the two properties the player depends on: every cue ends after it
 * starts, and cues are ordered with no overlap. It also refuses a document
 * without the WEBVTT signature. Cue text after the timing line is collected.
 */
export function validateWebVtt(value: string): VttValidation {
  const text = value.replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n');
  const errors: string[] = [];
  const cues: VttCue[] = [];
  if (!/^WEBVTT(?:[ \t].*)?$/u.test(text.split('\n', 1)[0] ?? '')) {
    return { valid: false, cues, errors: ['missing WEBVTT signature'] };
  }
  const blocks = text.split(/\n{2,}/u).slice(1);
  for (const block of blocks) {
    const lines = block.split('\n').filter((line) => line !== '');
    if (lines.length === 0) continue;
    if (/^(NOTE|STYLE|REGION)(?:\s|$)/u.test(lines[0])) continue;
    const timingIndex = lines.findIndex((line) => line.includes('-->'));
    if (timingIndex === -1) {
      errors.push('cue without a timing line');
      continue;
    }
    const match = TIMING.exec(lines[timingIndex]);
    if (!match) {
      errors.push(`invalid timing: ${lines[timingIndex]}`);
      continue;
    }
    const startMs = timingMs(match[1], match[2], match[3], match[4]);
    const endMs = timingMs(match[5], match[6], match[7], match[8]);
    if (endMs <= startMs) {
      errors.push(`cue does not end after it starts: ${lines[timingIndex]}`);
      continue;
    }
    const previous = cues.at(-1);
    if (previous && startMs < previous.endMs) {
      errors.push(`cue overlaps the previous cue: ${lines[timingIndex]}`);
      continue;
    }
    const cueText = lines.slice(timingIndex + 1).join('\n').trim();
    cues.push({ startMs, endMs, text: cueText });
  }
  if (cues.length === 0) errors.push('no cues');
  return { valid: errors.length === 0, cues, errors };
}

/** Builds the public transcript view from the capture run + its segments. */
export function buildTranscriptView(args: {
  sessionId: string;
  language: ParlvuCaptionLanguage;
  generatedAt: number;
  runStatus: ParlvuCaptionRunStatus;
  /** The capture run's audio total: the audio that exists for the event. */
  audioMs: number;
  publishedThroughMs: number | null;
  segments: readonly unknown[];
}): ParlvuTranscriptView | null {
  const segments = normalizeCaptionSegments(args.segments);
  if (segments.length === 0) return null;
  const lastEnd = segments[segments.length - 1].endMs;
  const audioMs = Math.max(0, Math.round(args.audioMs));
  // The published-through edge is how far the transcript reaches: the capture's
  // marker, never before the last cue that is actually shown.
  const publishedThroughMs = Math.max(0, Math.round(args.publishedThroughMs ?? lastEnd), lastEnd);
  const transcribedMs = publishedThroughMs;
  const complete = args.runStatus === 'complete'
    && audioMs > 0
    && transcribedMs >= audioMs * PARLVU_COVERAGE_COMPLETE_RATIO;
  return {
    schemaVersion: PARLVU_CAPTION_SCHEMA_VERSION,
    sessionId: args.sessionId,
    language: args.language,
    status: 'ready',
    source: 'asr',
    unofficial: true,
    generatedAt: args.generatedAt,
    coverage: {
      transcribedMs,
      publishedThroughMs,
      audioMs,
      partial: !complete,
      complete,
      runStatus: args.runStatus,
    },
    segments,
  };
}

export function captionTranscriptJson(transcript: ParlvuTranscriptView): string {
  return `${JSON.stringify(transcript)}\n`;
}

/** Requested track, then the UI language, then a stable preference order. */
export function selectCaptionTrack(
  tracks: readonly ParlvuCaptionTrackInfo[],
  requested: unknown,
  uiLanguage: string,
): ParlvuCaptionTrackInfo | null {
  if (tracks.length === 0) return null;
  const requestedTrack = isCaptionLanguage(requested) ? tracks.find((track) => track.language === requested) : undefined;
  if (requestedTrack) return requestedTrack;
  if (uiLanguage === 'fr' || uiLanguage === 'en') {
    const uiTrack = tracks.find((track) => track.language === uiLanguage);
    if (uiTrack) return uiTrack;
  }
  for (const language of ['en', 'fr', 'fl'] as const) {
    const track = tracks.find((entry) => entry.language === language);
    if (track) return track;
  }
  return tracks[0] ?? null;
}

/** The language toggle is offered only when both official-language tracks exist. */
export function captionLanguageToggle(tracks: readonly ParlvuCaptionTrackInfo[]): ParlvuCaptionLanguage[] {
  const en = tracks.some((track) => track.language === 'en');
  const fr = tracks.some((track) => track.language === 'fr');
  return en && fr ? ['en', 'fr'] : [];
}

export function isCaptionTrackReady(track: ParlvuCaptionTrackInfo): boolean {
  return track.status === 'complete';
}

/** Which active segment contains the player position; -1 before the first. */
export function activeSegmentIndex(segments: readonly ParlvuCaptionSegment[], positionMs: number): number {
  if (segments.length === 0) return -1;
  let low = 0;
  let high = segments.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const segment = segments[middle];
    if (positionMs < segment.startMs) high = middle - 1;
    else if (positionMs >= segment.endMs) low = middle + 1;
    else {
      found = middle;
      break;
    }
  }
  return found;
}

/**
 * Follow mode is a small state machine so the "manual scroll pauses following"
 * rule is testable without a DOM. Only an explicit resume or the end of a
 * user gesture brings it back; ordinary auto-scroll ticks never do.
 */
export type FollowState = 'following' | 'paused';
export type FollowEvent = 'user-scroll' | 'pause' | 'resume';

export function followReducer(state: FollowState, event: FollowEvent): FollowState {
  if (event === 'user-scroll' || event === 'pause') return 'paused';
  if (event === 'resume') return 'following';
  return state;
}

/** The index to scroll to, or null when the reader has taken over. */
export function scrollTarget(state: FollowState, activeIndex: number): number | null {
  return state === 'following' && activeIndex >= 0 ? activeIndex : null;
}

/** Clock label for a segment: 0:00, 12:34, 1:02:03. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1_000));
  const hours = Math.floor(total / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const seconds = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Converts the player's Toronto wall-clock text (`2026-12-07T11:00:56`, no
 * offset) to epoch milliseconds. Used only to place a live session on the
 * transcript timeline; it returns null rather than guessing an invalid date.
 */
export function torontoWallClockMs(value: string | null): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/u.exec(value ?? '');
  if (!match) return null;
  const wall = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]),
    Number(match[4]), Number(match[5]), Number(match[6]));
  if (!Number.isFinite(wall)) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(wall));
  const part = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((entry) => entry.type === type)?.value ?? '0');
  const observed = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'));
  return wall - (observed - wall);
}

/** Parses a `startMs` offset from a player link fragment (`#t=754` or `#t=754s`). */
export function playerOffsetMs(hash: string): number | null {
  const match = /^#t=(\d+(?:\.\d+)?)s?$/u.exec(hash);
  if (!match) return null;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1_000) : null;
}
