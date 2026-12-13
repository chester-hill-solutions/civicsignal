/**
 * Pure rules behind the "what happened in the House?" answer.
 *
 * Everything here is deterministic and independent of D1, fetch or the clock:
 * the route supplies a fixed `now` and the stored rows, and these functions
 * decide coverage, liveness, ranking and the ETag key. That is what makes the
 * honesty rules testable.
 *
 * The transcript contract is docs/parlvu/06-captions.md. A passage is always
 * verbatim: this module never writes prose. The only generated text in the
 * response is state and coverage copy, never a claim about what was said.
 */
import { PARLVU_COVERAGE_COMPLETE_RATIO } from './captions';
import type { ParlvuChannelKind } from './discovery.server';
import type { ParlvuStatus } from './parse';
import { clockFromMs, torontoWallToMs } from './time';

export type SittingState =
  | 'live'
  | 'captions-stalled'
  | 'ended-awaiting-hansard'
  | 'hansard-published'
  | 'scheduled'
  | 'not-sitting'
  | 'unknown';

export type CaptionState = 'flowing' | 'starting' | 'stopped' | 'ended' | 'none';

/** A capture that has written no segment for this long is not live. */
export const PARLVU_CAPTION_STALE_MS = 120_000;
/** A sitting that has not produced captions this soon after the start is starting, not stopped. */
export const PARLVU_CAPTION_START_GRACE_MS = 180_000;
/** The last segment may still be extended for this long after it was written. */
export const PARLVU_SEGMENT_WRITE_GRACE_MS = 20_000;
/** The answer is capped; the ranking decides which passages make it. */
export const PARLVU_HIGHLIGHT_LIMIT = 8;

export interface SittingHansard {
  chamber: 'house' | 'senate';
  sittingId: string;
  sittingDate: string;
  language: 'en' | 'fr';
  citationUrl: string;
}

/** The subset of a live-session row the answer needs. */
export interface SittingSession {
  id: string;
  title: string;
  channelKind: ParlvuChannelKind;
  status: ParlvuStatus;
  live: boolean;
  stale: boolean;
  playerUrl: string;
  scheduledStartAt: string | null;
  actualStartAt: string | null;
  actualEndAt: string | null;
  mediaStartAt: string | null;
  lastSeenAt: number;
  clockAnchorMs: number | null;
  clockAnchorWallMs: number | null;
  hansard: SittingHansard | null;
}

export interface TranscriptSegment {
  sessionId: string;
  track: 'fl' | 'en' | 'fr';
  language: 'en' | 'fr' | 'und';
  seq: number;
  startMs: number;
  endMs: number;
  text: string;
  confidence: 'high' | 'medium' | 'low' | 'unknown';
  createdAt: number;
}

export interface SittingHighlight {
  /** Stable identity: the same segment always has the same id. */
  id: string;
  /** 1 is the passage that best answers the question. */
  rank: number;
  sessionId: string;
  source: 'parlvu' | 'hansard';
  startMs: number | null;
  endMs: number | null;
  startClock: string | null;
  endClock: string | null;
  /** The capture row's text unedited. ASR output may contain errors; it is not a quotation. */
  text: string;
  speaker: string | null;
  /**
   * The text's provenance: 'asr' means machine-transcribed and may contain
   * errors; 'official' means the published Hansard record.
   */
  transcript?: 'asr' | 'official';
  /** The official route to this passage: a seek link or a Hansard citation. */
  citationUrl: string | null;
  /** The same citation as a player seek, when the source is a player timeline. */
  seekUrl: string | null;
  /**
   * True only for the newest segment while it is still inside the write
   * grace. A provisional passage may be extended, and the response says so.
   */
  provisional: boolean;
  confidence: 'high' | 'medium' | 'low' | 'unknown';
  score: number;
}

export interface SittingCoverage {
  track: 'fl' | 'en' | 'fr' | null;
  transcribedMs: number;
  transcribedSeconds: number;
  transcribedMinutes: number;
  audioMs: number;
  audioSeconds: number;
  audioMinutes: number;
  /** 0..1; the UI prints it as a partial transcript, never as complete. */
  percent: number;
  /** True only after the sitting ended and coverage is effectively whole. */
  complete: boolean;
  partial: boolean;
  /** Player clock of the latest transcribed word. */
  transcribedToMs: number | null;
  transcribedToClock: string | null;
  audioClock: string;
}

export interface SittingLiveEdge {
  ms: number;
  clock: string;
  /** Wall-clock instant the last transcribed word was captured, epoch ms. */
  at: number | null;
}

export interface AnswerStateInput {
  sessions: SittingSession[];
  hansard: SittingHansard | null;
  segments: TranscriptSegment[];
  now: number;
  discoveryFailed?: boolean;
  /** A past date with no captured row is unknown, not "the House did not sit". */
  dateIsPast?: boolean;
  /** The caption run's own status, when a run exists. */
  captionStatus?: 'pending' | 'running' | 'complete' | 'failed';
  /** True when the caption store is not bound or could not be read. */
  captionsUnavailable?: boolean;
}

export interface AnswerState {
  state: SittingState;
  captionState: CaptionState;
  /** Epoch ms of the last segment that reached the answer, or null. */
  lastSegmentAt: number | null;
  /** Epoch ms when capture visibly stopped, or null when it never started. */
  stoppedAt: number | null;
  primary: SittingSession | null;
}

export interface QuestionPeriodWindow {
  startMs: number;
  endMs: number;
}

const PROCEDURAL = [
  /^(order|order please|hear hear|carried|motion carried|yeas|nays)\b/u,
  /^(all those in favour|all those opposed)\b/u,
  /^(the house will now proceed|i recognize|i would ask|the honourable member|the member for)\b/u,
  /^(pursuant to standing order|the question is|is it the pleasure of the house)\b/u,
  /^(the clerk|the speaker|some honourable members)\b/u,
];

const SUBSTANTIVE = /\b(bill|motion|amendment|committee|minister|government|member|budget|report|recommend|believe|think|ask|answer|agree|oppose|support|concern|policy|program|service|funding|cost|job|health|housing|climate|economy|tax)\b/iu;

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function tokens(text: string): string[] {
  return normalizeText(text).split(' ').filter((token) => token.length > 2);
}

/** Deterministic near-duplicate check for ASR that emits the same words twice. */
export function nearDuplicate(left: string, right: string): boolean {
  const a = normalizeText(left);
  const b = normalizeText(right);
  if (!a || !b) return false;
  if (a === b) return true;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length >= 60 && longer.includes(shorter)) return true;
  const leftTokens = new Set(tokens(left));
  const rightTokens = new Set(tokens(right));
  if (leftTokens.size < 6 || rightTokens.size < 6) return false;
  let shared = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) shared++;
  const union = leftTokens.size + rightTokens.size - shared;
  return union > 0 && shared / union >= 0.92;
}

function proceduralOnly(text: string): boolean {
  const body = normalizeText(text);
  if (body.length >= 220) return false;
  return PROCEDURAL.some((pattern) => pattern.test(body));
}

/**
 * A ranking adjustment from the capture service's own ASR confidence. It is
 * not a filter: a low-confidence passage stays in the answer but ranks below a
 * comparable high-confidence one. Unknown means the capture did not report it.
 */
export function confidenceAdjustment(confidence: TranscriptSegment['confidence']): number {
  if (confidence === 'high') return 1;
  if (confidence === 'low') return -2;
  if (confidence === 'unknown') return -1;
  return 0;
}

/** The score is stable for a given text; ties break on time, then sequence. */
export function passageScore(text: string, inQuestionPeriod: boolean): number {
  let score = 0;
  if (inQuestionPeriod) score += 6;
  const length = text.trim().length;
  if (length >= 80) score += 2;
  if (length >= 220) score += 1;
  if (length > 1_500) score -= 1;
  if (text.includes('?')) score += 2;
  if (SUBSTANTIVE.test(text)) score += 1;
  if (proceduralOnly(text)) score -= 6;
  if (length < 40) score -= 2;
  return score;
}

/** Parses "HoC Sitting No. 181" without inventing a number. */
export function parseSittingNumber(title: string | null | undefined): number | null {
  const match = /(?:sitting|meeting)\s+no\.?\s*(\d+)/iu.exec(title ?? '');
  return match ? Number(match[1]) : null;
}

/** Resolves `today`, `yesterday`, or an ISO date. Null for anything else. */
export function resolveSittingDate(
  raw: string | null | undefined,
  now: number,
  todayIso: string,
): { date: string; resolvedFrom: 'date' | 'today' | 'yesterday' } | null {
  const value = (raw ?? 'today').trim().toLowerCase();
  if (value === 'today') return { date: todayIso, resolvedFrom: 'today' };
  if (value === 'yesterday') {
    const [year, month, day] = todayIso.split('-').map(Number);
    const previous = new Date(Date.UTC(year, month - 1, day - 1));
    return { date: previous.toISOString().slice(0, 10), resolvedFrom: 'yesterday' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
  return { date: value, resolvedFrom: 'date' };
}

/** The chamber sitting is the one the question is about; committees are fallback only. */
export function primarySession(sessions: SittingSession[]): SittingSession | null {
  return sessions.find((session) => session.channelKind === 'chamber' && /^HoC Sitting/iu.test(session.title))
    ?? sessions.find((session) => session.channelKind === 'chamber')
    ?? sessions[0] ?? null;
}

/** Player-time milliseconds of the sitting start (media start is player 0). */
export function sittingStartMs(session: SittingSession): number {
  const media = torontoWallToMs(session.mediaStartAt);
  const start = torontoWallToMs(session.actualStartAt) ?? torontoWallToMs(session.scheduledStartAt);
  if (media === null || start === null) return 0;
  return Math.max(0, start - media);
}

/** Question Period is 15-75 minutes after the sitting starts, both sitting patterns. */
export function questionPeriodWindow(session: SittingSession): QuestionPeriodWindow {
  const start = sittingStartMs(session);
  return { startMs: start + 15 * 60_000, endMs: start + 75 * 60_000 };
}

export interface TranscriptAnchor {
  ms: number;
  wallMs: number;
  source: 'anchor' | 'segment' | 'page';
}

/**
 * The bridge between the player clock and wall time. Capture writes the anchor
 * when it can; otherwise the first segment's own write time is the anchor, and
 * only then does the page's media start time stand in.
 */
export function transcriptAnchor(session: SittingSession, segments: TranscriptSegment[]): TranscriptAnchor | null {
  if (session.clockAnchorMs !== null && session.clockAnchorWallMs !== null) {
    return { ms: session.clockAnchorMs, wallMs: session.clockAnchorWallMs, source: 'anchor' };
  }
  const first = segments[0];
  if (first) return { ms: first.startMs, wallMs: first.createdAt, source: 'segment' };
  const page = torontoWallToMs(session.mediaStartAt ?? session.actualStartAt ?? session.scheduledStartAt);
  return page === null ? null : { ms: 0, wallMs: page, source: 'page' };
}

/** Wall-clock instant of a player position, given the anchor. */
export function playerWallMs(anchor: TranscriptAnchor, ms: number): number {
  return anchor.wallMs + (ms - anchor.ms);
}

/** How far the transcript is behind the live edge, in whole seconds. */
export function behindSeconds(anchor: TranscriptAnchor | null, liveEdgeMs: number | null, now: number): number | null {
  if (!anchor || liveEdgeMs === null) return null;
  const expected = anchor.ms + (now - anchor.wallMs);
  return Math.max(0, Math.floor((expected - liveEdgeMs) / 1000));
}

function lastCreatedAt(segments: TranscriptSegment[]): number | null {
  let latest: number | null = null;
  for (const segment of segments) latest = latest === null ? segment.createdAt : Math.max(latest, segment.createdAt);
  return latest;
}

function endedState(primary: SittingSession, last: number | null): AnswerState {
  return { state: 'ended-awaiting-hansard', captionState: 'ended', lastSegmentAt: last, stoppedAt: null, primary };
}

function stalledState(primary: SittingSession, last: number | null): AnswerState {
  return { state: 'captions-stalled', captionState: 'stopped', lastSegmentAt: last, stoppedAt: last, primary };
}

function liveOrStartingState(primary: SittingSession, last: number | null, now: number): AnswerState {
  if (last !== null) return stalledState(primary, last);
  const start = torontoWallToMs(primary.actualStartAt ?? primary.scheduledStartAt ?? primary.mediaStartAt);
  if (start === null || now - start > PARLVU_CAPTION_START_GRACE_MS) {
    return { state: 'captions-stalled', captionState: 'stopped', lastSegmentAt: null, stoppedAt: null, primary };
  }
  return { state: 'live', captionState: 'starting', lastSegmentAt: null, stoppedAt: null, primary };
}

function idleState(primary: SittingSession, last: number | null, now: number, dateIsPast: boolean | undefined): AnswerState {
  const scheduled = torontoWallToMs(primary.scheduledStartAt ?? primary.actualStartAt);
  if (scheduled !== null && now < scheduled) {
    return { state: 'scheduled', captionState: 'none', lastSegmentAt: last, stoppedAt: null, primary };
  }
  if (last !== null) return stalledState(primary, last);
  if (dateIsPast) return { state: 'unknown', captionState: 'none', lastSegmentAt: null, stoppedAt: null, primary };
  return { state: 'scheduled', captionState: 'none', lastSegmentAt: last, stoppedAt: null, primary };
}

/** Derives the public state; a stale capture is never allowed to stay "live". */
export function deriveAnswerState(input: AnswerStateInput): AnswerState {
  const primary = primarySession(input.sessions);
  const last = lastCreatedAt(input.segments);
  if (input.hansard) {
    return { state: 'hansard-published', captionState: 'ended', lastSegmentAt: last, stoppedAt: null, primary };
  }
  if (!primary) {
    return {
      state: input.discoveryFailed || input.dateIsPast ? 'unknown' : 'not-sitting',
      captionState: 'none', lastSegmentAt: null, stoppedAt: null, primary: null,
    };
  }
  if (input.captionsUnavailable) {
    return { state: 'unknown', captionState: 'none', lastSegmentAt: null, stoppedAt: null, primary };
  }
  if (primary.status === 'adjourned' || primary.actualEndAt !== null) return endedState(primary, last);
  const captureFresh = last !== null && input.now - last <= PARLVU_CAPTION_STALE_MS;
  if (captureFresh) {
    return { state: 'live', captionState: 'flowing', lastSegmentAt: last, stoppedAt: null, primary };
  }
  if (input.captionStatus === 'failed') return stalledState(primary, last);
  if (primary.status === 'live' && primary.live && !primary.stale) {
    return liveOrStartingState(primary, last, input.now);
  }
  if (primary.status === 'live' || (primary.live && primary.stale)) {
    return last === null
      ? { state: 'unknown', captionState: 'none', lastSegmentAt: null, stoppedAt: null, primary }
      : stalledState(primary, last);
  }
  return idleState(primary, last, input.now, input.dateIsPast);
}

export interface CoverageInput {
  session: SittingSession;
  segments: TranscriptSegment[];
  state: SittingState;
  liveEdgeMs: number | null;
  expectedLiveMs: number | null;
  /** The capture run's own audio total, when it reports one. */
  transcribedMs?: number | null;
  /** The sitting audio so far, when the caller has a better boundary. */
  audioMs?: number | null;
  /** False when the end of the sitting is unknown; the transcript is then never "complete". */
  audioEndKnown?: boolean;
}

function coverageAudioMs(input: CoverageInput): number {
  if (input.audioMs !== null && input.audioMs !== undefined) return Math.max(0, input.audioMs);
  const start = sittingStartMs(input.session);
  const ended = input.state === 'ended-awaiting-hansard' || input.state === 'hansard-published';
  if (!ended) return Math.max(0, (input.expectedLiveMs ?? input.liveEdgeMs ?? 0) - start);
  const endWall = torontoWallToMs(input.session.actualEndAt);
  const mediaWall = torontoWallToMs(input.session.mediaStartAt);
  const endPlayer = endWall !== null && mediaWall !== null ? Math.max(0, endWall - mediaWall) : (input.liveEdgeMs ?? 0);
  return Math.max(0, endPlayer - start);
}

function coverageTranscribedMs(input: CoverageInput): number {
  if (input.transcribedMs !== null && input.transcribedMs !== undefined) return Math.max(0, input.transcribedMs);
  return input.segments.reduce((total, segment) => total + Math.max(0, segment.endMs - segment.startMs), 0);
}

/** Minutes transcribed of minutes of audio, with partial stated explicitly. */
export function computeCoverage(input: CoverageInput): SittingCoverage {
  const audioMs = coverageAudioMs(input);
  const transcribedMs = coverageTranscribedMs(input);
  const percent = audioMs > 0 ? Math.min(1, transcribedMs / audioMs) : (transcribedMs > 0 ? 1 : 0);
  const ended = input.state === 'ended-awaiting-hansard' || input.state === 'hansard-published';
  const complete = ended && (input.audioEndKnown ?? true) && percent >= PARLVU_COVERAGE_COMPLETE_RATIO;
  return {
    track: input.segments[0]?.track ?? null,
    transcribedMs,
    transcribedSeconds: Math.floor(transcribedMs / 1000),
    transcribedMinutes: Math.floor(transcribedMs / 60_000),
    audioMs,
    audioSeconds: Math.floor(audioMs / 1000),
    audioMinutes: Math.floor(audioMs / 60_000),
    percent,
    complete,
    partial: !complete,
    transcribedToMs: input.liveEdgeMs,
    transcribedToClock: input.liveEdgeMs === null ? null : clockFromMs(input.liveEdgeMs),
    audioClock: clockFromMs(audioMs),
  };
}

/** The official player URL with an HTML media-fragment seek hint. */
export function seekUrl(playerUrl: string, ms: number): string {
  const url = new URL(playerUrl);
  url.hash = `t=${Math.max(0, Math.floor(ms / 1000))}`;
  return url.href;
}

export interface HighlightOptions {
  session: SittingSession;
  now: number;
  limit?: number;
  /**
   * The real Question Period window when the publisher lists it as its own
   * event. Without it, the 15-75 minute heuristic stands in.
   */
  questionPeriod?: QuestionPeriodWindow | null;
}

function segmentProvisional(segment: TranscriptSegment, maxSeq: number, now: number): boolean {
  return segment.seq === maxSeq && now - segment.createdAt <= PARLVU_SEGMENT_WRITE_GRACE_MS;
}

/**
 * Ranks the chamber's passages. Question Period first, then substance, with a
 * deterministic tie break; near-identical ASR output is collapsed. The list is
 * capped, and a passage's identity is the segment, so its text and timestamps
 * cannot change once the segment is closed.
 */
export function rankHighlights(segments: TranscriptSegment[], options: HighlightOptions): SittingHighlight[] {
  const { session, now } = options;
  const limit = options.limit ?? PARLVU_HIGHLIGHT_LIMIT;
  const qp = options.questionPeriod ?? questionPeriodWindow(session);
  const maxSeq = segments.reduce((max, segment) => Math.max(max, segment.seq), -1);
  const candidates = segments
    .filter((segment) => segment.text.trim().length >= 20 && segment.endMs > segment.startMs)
    .map((segment) => {
      const inQp = segment.startMs >= qp.startMs && segment.startMs < qp.endMs;
      const base = passageScore(segment.text, inQp);
      return { segment, base, score: base + confidenceAdjustment(segment.confidence) };
    })
    // Confidence adjusts order, never eligibility: a low-confidence passage
    // stays in the answer instead of disappearing.
    .filter((candidate) => candidate.base >= 1)
    .sort((left, right) => right.score - left.score
      || left.segment.startMs - right.segment.startMs
      || left.segment.seq - right.segment.seq);

  const selected: typeof candidates = [];
  for (const candidate of candidates) {
    if (selected.some((existing) => nearDuplicate(existing.segment.text, candidate.segment.text))) continue;
    selected.push(candidate);
    if (selected.length >= limit) break;
  }

  return selected.map(({ segment, score }, index) => ({
    id: `${segment.sessionId}:${segment.track}:${segment.seq}`,
    rank: index + 1,
    sessionId: segment.sessionId,
    source: 'parlvu',
    transcript: 'asr',
    startMs: segment.startMs,
    endMs: segment.endMs,
    startClock: clockFromMs(segment.startMs),
    endClock: clockFromMs(segment.endMs),
    text: segment.text,
    speaker: null,
    citationUrl: seekUrl(session.playerUrl, segment.startMs),
    seekUrl: seekUrl(session.playerUrl, segment.startMs),
    provisional: segmentProvisional(segment, maxSeq, now),
    confidence: segment.confidence,
    score,
  }));
}

export interface HansardExcerpt {
  id: string;
  speaker: string | null;
  excerpt: string;
  sourceUrl: string;
}

/** Once Hansard exists, passages are official text with an official citation. */
export function rankHansardExcerpts(rows: HansardExcerpt[], limit = PARLVU_HIGHLIGHT_LIMIT): SittingHighlight[] {
  const candidates = rows
    .filter((row) => row.excerpt.trim().length >= 40)
    .map((row) => ({ row, score: passageScore(row.excerpt, false) }))
    .filter((candidate) => candidate.score >= 1)
    .sort((left, right) => right.score - left.score || left.row.id.localeCompare(right.row.id));
  const selected: typeof candidates = [];
  for (const candidate of candidates) {
    if (selected.some((existing) => nearDuplicate(existing.row.excerpt, candidate.row.excerpt))) continue;
    selected.push(candidate);
    if (selected.length >= limit) break;
  }
  return selected.map(({ row, score }, index) => ({
    id: row.id,
    rank: index + 1,
    sessionId: 'hansard',
    source: 'hansard',
    transcript: 'official',
    startMs: null,
    endMs: null,
    startClock: null,
    endClock: null,
    text: row.excerpt,
    speaker: row.speaker,
    citationUrl: row.sourceUrl,
    seekUrl: null,
    provisional: false,
    confidence: 'high',
    score,
  }));
}

/** Stable content key for the response ETag. The clock is deliberately excluded. */
export function answerVersionKey(parts: Array<string | number | null | undefined>): string {
  return parts.map((part) => part ?? '').join('|');
}

/** A weak ETag over the version key. Weak is correct: the representation is identical. */
export async function etagFor(version: string): Promise<string> {
  const bytes = new TextEncoder().encode(version);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = [...new Uint8Array(digest).slice(0, 16)]
    .map((value) => value.toString(16).padStart(2, '0')).join('');
  return `W/"${hex}"`;
}

/** RFC 9110 weak comparison for If-None-Match. */
export function ifNoneMatchMatches(header: string | null, etag: string): boolean {
  if (!header) return false;
  const opaque = (value: string) => value.trim().replace(/^W\//u, '');
  return header.split(',').some((candidate) => candidate.trim() === '*' || opaque(candidate) === opaque(etag));
}

export interface AnswerSession {
  id: string;
  title: string;
  channelKind: ParlvuChannelKind;
  status: ParlvuStatus;
  live: boolean;
  stale: boolean;
  playerUrl: string;
  scheduledStartAt: string | null;
  actualStartAt: string | null;
  actualEndAt: string | null;
  lastSeenAt: number;
  hansard: SittingHansard | null;
}

export interface AnswerNotice {
  en: string;
  fr: string;
}

export interface SittingAnswer {
  date: string;
  resolvedFrom: 'date' | 'today' | 'yesterday';
  checkedAt: number;
  state: SittingState;
  sittingNumber: number | null;
  chamber: 'house' | 'committee' | 'other';
  title: string | null;
  sessions: AnswerSession[];
  hansard: SittingHansard | null;
  liveEdge: SittingLiveEdge | null;
  /** The snapshot's lag; the client can derive a live value from liveEdge.at. */
  behindSeconds: number | null;
  captions: {
    state: CaptionState;
    lastSegmentAt: number | null;
    stoppedAt: number | null;
    /** True when the caption store is missing or unreadable; no passages are shown. */
    unavailable: boolean;
  };
  coverage: SittingCoverage;
  /** Ranked passages; each says whether its text is ASR or official. Empty means no claim is made. */
  highlights: SittingHighlight[];
  record: {
    authority: 'parlvu' | 'hansard';
    officialUrl: string | null;
    citationUrl: string | null;
    notice: AnswerNotice;
  };
  notices: AnswerNotice;
  attribution: {
    parlvu: { label: string; url: string };
    hansard: { label: string; url: string };
    notice: AnswerNotice;
  };
}

/** Highlight ids that were not in the previous snapshot; used for "New" marks. */
export function newHighlightIds(previous: readonly string[], next: readonly { id: string }[]): string[] {
  const known = new Set(previous);
  return next.map((highlight) => highlight.id).filter((id) => !known.has(id));
}
