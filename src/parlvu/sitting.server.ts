/**
 * D1 reads behind the sitting answer.
 *
 * Transcripts are owned by the caption capture service
 * (services/parlvu-captions, its own CAPTIONS_DB). This module reads that
 * schema directly and never writes it, never runs ASR and never fetches media.
 * The contract is docs/parlvu/06-captions.md.
 *
 * Coverage and liveness come from caption_run + caption_segment. The live
 * session table only supplies sitting identity, adjournment and Hansard
 * supersession, so the answer cannot invent a sitting the publisher did not
 * list or claim a capture that did not write a segment.
 */
import {
  answerVersionKey, behindSeconds, computeCoverage, deriveAnswerState, parseSittingNumber, PARLVU_CAPTION_STALE_MS,
  primarySession, rankHansardExcerpts, rankHighlights, transcriptAnchor, playerWallMs,
  type AnswerSession, type AnswerState, type QuestionPeriodWindow, type SittingAnswer, type SittingHansard,
  type SittingSession, type TranscriptAnchor, type TranscriptSegment,
} from './answer';
import { discoverLiveSessions, type DiscoveryDeps } from './discovery.server';
import {
  PARLVU_ATTRIBUTION, readParlvuLiveSessions, upsertParlvuSessions, type ParlvuLiveSessionView,
} from './store.server';
import { clockFromMs, isoDate, torontoDate, torontoWallToMs } from './time';
import { readTimestampedEntry, writeTimestampedEntry, type KVNamespaceLike } from '../spine/kv-cache';
import { z } from 'zod';
import type { Env } from '../types';

/** The sitting route refreshes discovery for today no more than once per 30 s. */
export const PARLVU_SITTING_REFRESH_MS = 30_000;
/** A single sitting is bounded; 5,000 segments is more than a 6-hour sitting. */
export const PARLVU_SEGMENT_READ_LIMIT = 5_000;
/** Hansard excerpts per sitting are bounded; the answer keeps eight. */
export const PARLVU_HANSARD_READ_LIMIT = 250;

type CaptionTrack = 'fl' | 'en' | 'fr';

/** One row of the capture service's caption_run table. */
export interface CaptionRun {
  id: string;
  contentEntityId: string;
  eventDate: string;
  title: string;
  track: CaptionTrack;
  mode: 'backfill' | 'live';
  status: 'pending' | 'running' | 'complete' | 'failed';
  playerUrl: string;
  mediaStartAt: string;
  preRollMs: number;
  publishedThroughMs: number | null;
  audioMs: number;
  speechMs: number;
  segments: number;
  firstPublishedAt: number | null;
  updatedAt: number;
  endedAt: number | null;
}

export interface CaptionRead {
  run: CaptionRun;
  segments: TranscriptSegment[];
}

function trackValue(value: unknown): CaptionTrack | null {
  return value === 'fl' || value === 'en' || value === 'fr' ? value : null;
}

function languageValue(value: unknown): 'en' | 'fr' | 'und' {
  return value === 'en' || value === 'fr' ? value : 'und';
}

/**
 * The capture service stores ASR quality as avg_logprob and no_speech_prob.
 * This is presentation only; it never changes the passage text.
 */
function confidenceValue(avgLogprob: number | null, noSpeechProb: number | null): TranscriptSegment['confidence'] {
  if (noSpeechProb !== null && noSpeechProb >= 0.6) return 'low';
  if (avgLogprob === null) return 'unknown';
  if (avgLogprob <= -1) return 'low';
  if (avgLogprob <= -0.5) return 'medium';
  return 'high';
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

const RUN_ROW = z.object({
  id: z.string(),
  content_entity_id: z.string(),
  event_date: z.string(),
  title: z.string(),
  track: z.enum(['fl', 'en', 'fr']),
  mode: z.enum(['live', 'backfill']),
  status: z.enum(['pending', 'running', 'complete', 'failed']),
  player_url: z.string(),
  media_start_at: z.string(),
  pre_roll_ms: z.coerce.number().nullish(),
  published_through_ms: z.coerce.number().nullish(),
  audio_ms: z.coerce.number().nullish(),
  speech_ms: z.coerce.number().nullish(),
  segments: z.coerce.number().nullish(),
  first_published_at: z.coerce.number().nullish(),
  updated_at: z.coerce.number().nullish(),
  ended_at: z.coerce.number().nullish(),
});

function runFromRow(row: Record<string, unknown>): CaptionRun | null {
  const parsed = RUN_ROW.safeParse(row);
  if (!parsed.success) return null;
  const value = parsed.data;
  return {
    id: value.id,
    contentEntityId: value.content_entity_id,
    eventDate: value.event_date,
    title: value.title,
    track: value.track,
    mode: value.mode,
    status: value.status,
    playerUrl: value.player_url,
    mediaStartAt: value.media_start_at,
    preRollMs: value.pre_roll_ms ?? 0,
    publishedThroughMs: value.published_through_ms ?? null,
    audioMs: value.audio_ms ?? 0,
    speechMs: value.speech_ms ?? 0,
    segments: value.segments ?? 0,
    firstPublishedAt: value.first_published_at ?? null,
    updatedAt: value.updated_at ?? 0,
    endedAt: value.ended_at ?? null,
  };
}

const RUN_COLUMNS = `id, content_entity_id, event_date, title, track, mode, status, player_url, media_start_at,
  pre_roll_ms, published_through_ms, audio_ms, speech_ms, segments, first_published_at, updated_at, ended_at`;

function chooseCaptionTrack(runs: CaptionRun[], requested: CaptionTrack | null | undefined): CaptionTrack | null {
  if (requested && runs.some((run) => run.track === requested)) return requested;
  if (runs.some((run) => run.track === 'fl')) return 'fl';
  if (runs.some((run) => run.track === 'en')) return 'en';
  if (runs.some((run) => run.track === 'fr')) return 'fr';
  return null;
}

function chooseCaptionRun(
  runs: CaptionRun[], track: CaptionTrack, eventIds: string[], preferredEventId: string | null | undefined,
): CaptionRun | null {
  const candidates = runs.filter((run) => run.track === track);
  const preferred = preferredEventId
    ? candidates.find((candidate) => candidate.contentEntityId === preferredEventId) : undefined;
  return preferred ?? candidates.find((candidate) => eventIds.includes(candidate.contentEntityId)) ?? candidates[0] ?? null;
}

export interface CaptionReadOptions {
  db: D1Database;
  date: string;
  eventIds: string[];
  allowChamberFallback: boolean;
  sessionId: string;
  requestedTrack?: CaptionTrack | null;
  preferredEventId?: string | null;
}

/**
 * Reads the chamber's caption run. The capture service keys a run by
 * event+date+track; the House answer prefers Floor, then English, then French,
 * and only falls back to a HoC title when the live session is itself the
 * chamber.
 */
export async function readCaptionRun(options: CaptionReadOptions): Promise<CaptionRead | null> {
  const { db, date, eventIds, allowChamberFallback, sessionId, requestedTrack, preferredEventId } = options;
  const matches: string[] = [];
  const bind: Array<string | number> = [date];
  if (eventIds.length) {
    matches.push(`content_entity_id IN (${eventIds.map(() => '?').join(', ')})`);
    bind.push(...eventIds);
  }
  if (allowChamberFallback) matches.push("title LIKE 'HoC Sitting No.%'");
  if (!matches.length) return null;

  const rows = await db.prepare(`SELECT ${RUN_COLUMNS} FROM caption_run
    WHERE event_date = ? AND (${matches.join(' OR ')})
    ORDER BY updated_at DESC`).bind(...bind).all<Record<string, unknown>>();
  const runs = rows.results.map(runFromRow).filter((run): run is CaptionRun => run !== null);
  if (!runs.length) return null;

  const track = chooseCaptionTrack(runs, requestedTrack);
  if (!track) return null;
  const run = chooseCaptionRun(runs, track, eventIds, preferredEventId);
  if (!run) return null;

  const segmentRows = await db.prepare(`SELECT sequence, start_ms, end_ms, language, text,
      avg_logprob, no_speech_prob, published_at
    FROM caption_segment WHERE run_id = ?
    ORDER BY start_ms, sequence LIMIT ?`).bind(run.id, PARLVU_SEGMENT_READ_LIMIT)
    .all<Record<string, unknown>>();
  const segments: TranscriptSegment[] = [];
  for (const row of segmentRows.results) {
    const startMs = Number(row.start_ms);
    const endMs = Number(row.end_ms);
    const text = typeof row.text === 'string' ? row.text : '';
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || !text.trim()) continue;
    segments.push({
      sessionId,
      track: run.track,
      language: languageValue(row.language),
      seq: Number(row.sequence ?? 0),
      startMs,
      endMs,
      text,
      confidence: confidenceValue(numberOrNull(row.avg_logprob), numberOrNull(row.no_speech_prob)),
      createdAt: Number(row.published_at ?? 0),
    });
  }
  return { run, segments };
}

/**
 * The player-clock/wall-clock bridge. A live run is anchored on the event's
 * media start. A backfill or a 1x replay is anchored on the first published
 * segment, because its media start is the original sitting, not the replay.
 */
export function captionAnchor(run: CaptionRun, segments: TranscriptSegment[]): TranscriptAnchor | null {
  const media = torontoWallToMs(run.mediaStartAt);
  if (run.mode === 'live' && media !== null) return { ms: 0, wallMs: media, source: 'page' };
  const first = segments[0];
  if (first) return { ms: first.startMs, wallMs: first.createdAt, source: 'segment' };
  return media === null ? null : { ms: 0, wallMs: media, source: 'page' };
}

export interface HansardRead {
  id: string;
  speaker: string | null;
  excerpt: string;
  sourceUrl: string;
}

/** Official excerpts for a superseded sitting; never generated text. */
export async function readHansardExcerpts(db: D1Database, date: string): Promise<HansardRead[]> {
  const rows = await db.prepare(`SELECT id, speaker, excerpt, source_url FROM hansard_speeches
    WHERE corpus_id = 'hansard-federal' AND sitting_date = ?
    ORDER BY id LIMIT ?`).bind(date, PARLVU_HANSARD_READ_LIMIT).all<Record<string, unknown>>();
  const excerpts: HansardRead[] = [];
  for (const row of rows.results) {
    const id = typeof row.id === 'string' ? row.id : '';
    const excerpt = typeof row.excerpt === 'string' ? row.excerpt : '';
    const sourceUrl = typeof row.source_url === 'string' ? row.source_url : '';
    if (!id || !excerpt.trim() || !sourceUrl) continue;
    excerpts.push({
      id,
      speaker: typeof row.speaker === 'string' && row.speaker.trim() ? row.speaker : null,
      excerpt,
      sourceUrl,
    });
  }
  return excerpts;
}

function answerSession(session: SittingSession | ParlvuLiveSessionView): AnswerSession {
  return {
    id: session.id,
    title: session.title,
    channelKind: session.channelKind,
    status: session.status,
    live: session.live,
    stale: session.stale,
    playerUrl: session.playerUrl,
    scheduledStartAt: session.scheduledStartAt,
    actualStartAt: session.actualStartAt,
    actualEndAt: session.actualEndAt,
    lastSeenAt: session.lastSeenAt,
    hansard: session.hansard,
  };
}

const EMPTY_COVERAGE = {
  track: null, transcribedMs: 0, transcribedSeconds: 0, transcribedMinutes: 0,
  audioMs: 0, audioSeconds: 0, audioMinutes: 0,
  percent: 0, complete: false, partial: false, transcribedToMs: null, transcribedToClock: null,
  audioClock: '00:00:00',
} as const;

function noticesFor(state: SittingAnswer['state']): { en: string; fr: string } {
  switch (state) {
    case 'live':
      return {
        en: 'Live ParlVu captions are still arriving. This is a partial transcript.',
        fr: 'Les sous-titres ParlVu arrivent en direct. Il s’agit d’une transcription partielle.',
      };
    case 'captions-stalled':
      return {
        en: 'Captions stopped updating. The last passage is shown; verify against the official player.',
        fr: 'Les sous-titres ont cessé de se mettre à jour. Vérifiez dans le lecteur officiel.',
      };
    case 'ended-awaiting-hansard':
      return {
        en: 'ParlVu is the only record so far. Hansard has not published this sitting yet.',
        fr: 'ParlVu est le seul compte rendu pour l’instant. Le hansard n’a pas encore publié cette séance.',
      };
    case 'hansard-published':
      return {
        en: 'Hansard has published the official record for this sitting.',
        fr: 'Le hansard a publié le compte rendu officiel de cette séance.',
      };
    case 'scheduled':
      return {
        en: 'A sitting is listed. Captions will appear when capture starts.',
        fr: 'Une séance est indiquée. Les sous-titres apparaîtront au début de la captation.',
      };
    case 'not-sitting':
      return {
        en: 'No sitting is listed yet. This page updates when ParlVu lists one.',
        fr: 'Aucune séance n’est encore indiquée. Cette page se mettra à jour dès que ParlVu l’indiquera.',
      };
    default:
      return {
        en: 'ParlVu could not be checked. No claim is made about this day.',
        fr: 'ParlVu n’a pas pu être vérifié. Aucune affirmation n’est faite sur cette journée.',
      };
  }
}

const CAPTIONS_UNAVAILABLE = {
  en: 'Caption storage is unavailable right now. No passages are shown.',
  fr: 'Le stockage des sous-titres est indisponible pour le moment. Aucun passage n’est affiché.',
};

export interface SittingBuildOptions {
  resolvedFrom: 'date' | 'today' | 'yesterday';
  now: number;
  discoveryFailed?: boolean;
  track?: CaptionTrack | null;
}

interface CaptionContext {
  run: CaptionRun | null;
  segments: TranscriptSegment[];
  captionsUnavailable: boolean;
}

interface AnswerContext {
  sessions: ParlvuLiveSessionView[];
  primary: SittingSession | null;
  captions: CaptionContext;
  /** A session identified from capture metadata because discovery had no row. */
  synthesized: SittingSession | null;
}

/**
 * Capture metadata is enough to identify the sitting when discovery has not
 * stored a live row yet (the sitting-181 replay is the current case). The
 * title, event id, date and player URL come from the capture run; nothing is
 * invented. A completed run reads as adjourned; a running or failed run stays
 * live so the state machine can report flowing captions or a stop.
 */
function sessionFromCaptionRun(run: CaptionRun): SittingSession {
  const live = run.status !== 'complete';
  return {
    id: `${run.contentEntityId}:${run.eventDate}`,
    title: run.title,
    channelKind: /^(HoC Sitting|Question Period for HoC Sitting)/iu.test(run.title) ? 'chamber' : 'committee',
    status: live ? 'live' : 'adjourned',
    live,
    stale: false,
    playerUrl: run.playerUrl,
    scheduledStartAt: run.mediaStartAt,
    actualStartAt: run.mediaStartAt,
    actualEndAt: null,
    mediaStartAt: run.mediaStartAt,
    lastSeenAt: run.updatedAt,
    clockAnchorMs: null,
    clockAnchorWallMs: null,
    hansard: null,
  };
}

async function loadAnswerContext(
  env: Env, date: string, discovered: ParlvuLiveSessionView[], hansard: SittingHansard | null,
  track: CaptionTrack | null | undefined,
): Promise<AnswerContext> {
  const primary = primarySession(discovered as unknown as SittingSession[]);
  const empty: CaptionContext = { run: null, segments: [], captionsUnavailable: false };
  if (hansard) return { sessions: discovered, primary, captions: empty, synthesized: null };
  if (!env.CAPTIONS_DB) {
    return { sessions: discovered, primary, synthesized: null,
      captions: primary ? { run: null, segments: [], captionsUnavailable: true } : empty };
  }
  const eventIds = [...new Set(discovered
    .filter((session) => session.channelKind === 'chamber')
    .map((session) => session.id.split(':')[0]))];
  if (primary) {
    const primaryEvent = primary.id.split(':')[0];
    if (!eventIds.includes(primaryEvent)) eventIds.push(primaryEvent);
  }
  try {
    const read = await readCaptionRun({
      db: env.CAPTIONS_DB, date, eventIds,
      allowChamberFallback: !primary || primary.channelKind === 'chamber',
      sessionId: primary?.id ?? 'capture', requestedTrack: track ?? null,
      preferredEventId: primary?.id.split(':')[0] ?? null,
    });
    if (!read) return { sessions: discovered, primary, captions: empty, synthesized: null };
    if (primary) {
      return { sessions: discovered, primary, synthesized: null,
        captions: { run: read.run, segments: read.segments, captionsUnavailable: false } };
    }
    const synthesized = sessionFromCaptionRun(read.run);
    const segments = read.segments.map((segment) => ({ ...segment, sessionId: synthesized.id }));
    return {
      sessions: discovered,
      primary: synthesized,
      synthesized,
      captions: { run: read.run, segments, captionsUnavailable: false },
    };
  } catch {
    return { sessions: discovered, primary, synthesized: null,
      captions: { run: null, segments: [], captionsUnavailable: true } };
  }
}

interface CoverageFor {
  primary: SittingSession;
  segments: TranscriptSegment[];
  run: CaptionRun | null;
  state: SittingAnswer['state'];
  liveEdgeMs: number | null;
  expected: number | null;
}

function coverageFor(input: CoverageFor) {
  const { primary, segments, run, state, liveEdgeMs, expected } = input;
  const liveAudioMs = state === 'live' || state === 'captions-stalled'
    ? (expected === null ? null : Math.max(0, expected)) : null;
  return computeCoverage({
    session: primary, segments, state, liveEdgeMs, expectedLiveMs: expected,
    // The transcript reaches the live edge (published through, or the newest
    // segment end), never the capture run's audio total.
    transcribedMs: liveEdgeMs,
    audioMs: liveAudioMs,
    audioEndKnown: primary.actualEndAt !== null || run?.status === 'complete',
  });
}

/**
 * The publisher lists Question Period as its own event. Its real start and end
 * relative to the sitting's media start are a better window than a fixed
 * 15-75 minute guess, especially on a 10:00 morning sitting.
 */
function questionPeriodFor(
  primary: SittingSession | null, sessions: ParlvuLiveSessionView[],
): QuestionPeriodWindow | null {
  if (!primary) return null;
  const qp = sessions.find((session) => session.channelKind === 'chamber' && /^Question Period/iu.test(session.title));
  if (!qp) return null;
  const media = torontoWallToMs(primary.mediaStartAt);
  const start = torontoWallToMs(qp.actualStartAt ?? qp.scheduledStartAt);
  if (media === null || start === null) return null;
  const end = torontoWallToMs(qp.actualEndAt) ?? start + 60 * 60_000;
  return { startMs: Math.max(0, start - media), endMs: Math.max(0, end - media) };
}

interface HighlightsInput {
  db: D1Database;
  date: string;
  hansard: SittingHansard | null;
  primary: SittingSession | null;
  segments: TranscriptSegment[];
  now: number;
  questionPeriod: QuestionPeriodWindow | null;
}

async function answerHighlights(input: HighlightsInput) {
  if (input.hansard) return rankHansardExcerpts(await readHansardExcerpts(input.db, input.date), 8);
  return input.primary && input.segments.length
    ? rankHighlights(input.segments, { session: input.primary, now: input.now, questionPeriod: input.questionPeriod }) : [];
}

function answerRecord(hansard: SittingHansard | null, primary: SittingSession | null) {
  const officialUrl = hansard?.citationUrl ?? primary?.playerUrl ?? null;
  return {
    authority: (hansard ? 'hansard' : 'parlvu') as 'hansard' | 'parlvu',
    officialUrl,
    citationUrl: hansard?.citationUrl ?? null,
    notice: hansard
      ? { en: 'Hansard is the official record for this sitting.', fr: 'Le hansard est le compte rendu officiel de cette séance.' }
      : { en: 'ParlVu is the only record so far.', fr: 'ParlVu est le seul compte rendu pour l’instant.' },
  };
}

interface SittingIdentity {
  sittingNumber: number | null;
  chamber: SittingAnswer['chamber'];
  title: string | null;
}

function sittingIdentity(primary: SittingSession | null): SittingIdentity {
  if (!primary) return { sittingNumber: null, chamber: 'other', title: null };
  return {
    sittingNumber: parseSittingNumber(primary.title),
    chamber: primary.channelKind === 'chamber' ? 'house' : primary.channelKind === 'committee' ? 'committee' : 'other',
    title: primary.title,
  };
}

function anchorFor(captions: CaptionContext, primary: SittingSession | null): TranscriptAnchor | null {
  if (captions.run) return captionAnchor(captions.run, captions.segments);
  return primary ? transcriptAnchor(primary, captions.segments) : null;
}

function liveEdgeFor(captions: CaptionContext): number | null {
  if (captions.run?.publishedThroughMs !== null && captions.run?.publishedThroughMs !== undefined) return captions.run.publishedThroughMs;
  return captions.segments.length ? captions.segments[captions.segments.length - 1].endMs : null;
}

function liveEdgeView(ms: number | null, anchor: TranscriptAnchor | null): SittingAnswer['liveEdge'] {
  return ms === null ? null : { ms, clock: clockFromMs(ms), at: anchor ? playerWallMs(anchor, ms) : null };
}

function captionsView(state: AnswerState, unavailable: boolean): SittingAnswer['captions'] {
  return {
    state: state.captionState,
    lastSegmentAt: state.lastSegmentAt,
    stoppedAt: state.stoppedAt,
    unavailable,
  };
}

/** Composes one answer from the live-session row and the capture service's rows. */
export async function buildSittingAnswer(env: Env, date: string, options: SittingBuildOptions): Promise<SittingAnswer> {
  const db = env.CIVIC_DB;
  if (!db) throw new Error('CIVIC_DB is unavailable.');
  const now = options.now;
  const live = await readParlvuLiveSessions(db, date, now);
  const hansard: SittingHansard | null = live.sessions.find((session) => session.hansard !== null)?.hansard ?? null;
  const context = await loadAnswerContext(env, date, live.sessions, hansard, options.track);
  const sessions = context.sessions;
  const captions = context.captions;
  const primaryView = context.primary;

  const today = isoDate(torontoDate(now));
  const stateSessions: SittingSession[] = context.synthesized
    ? [context.synthesized] : sessions as unknown as SittingSession[];
  const state = deriveAnswerState({
    sessions: stateSessions, hansard, segments: captions.segments, now,
    discoveryFailed: options.discoveryFailed, dateIsPast: date < today,
    captionStatus: captions.run?.status, captionsUnavailable: captions.captionsUnavailable,
  });
  const primary = state.primary;
  const anchor = anchorFor(captions, primary);
  const liveEdgeMs = liveEdgeFor(captions);
  const expected = anchor ? anchor.ms + (now - anchor.wallMs) : null;
  const lag = state.state === 'live' || state.state === 'captions-stalled'
    ? behindSeconds(anchor, liveEdgeMs, now) : null;
  const coverage = primary
    ? coverageFor({ primary, segments: captions.segments, run: captions.run, state: state.state, liveEdgeMs, expected })
    : EMPTY_COVERAGE;
  const highlights = await answerHighlights({
    db: env.HANSARD_DB ?? db, date, hansard, primary, segments: captions.segments, now,
    questionPeriod: questionPeriodFor(primary, sessions),
  });
  const identity = sittingIdentity(primary);

  return {
    date,
    resolvedFrom: options.resolvedFrom,
    checkedAt: now,
    state: state.state,
    sittingNumber: identity.sittingNumber,
    chamber: identity.chamber,
    title: identity.title,
    sessions: context.synthesized ? [answerSession(context.synthesized)] : sessions.map(answerSession),
    hansard,
    liveEdge: liveEdgeView(liveEdgeMs, anchor),
    behindSeconds: lag,
    captions: captionsView(state, captions.captionsUnavailable),
    coverage,
    highlights,
    record: answerRecord(hansard, primary),
    notices: captions.captionsUnavailable ? CAPTIONS_UNAVAILABLE : noticesFor(state.state),
    attribution: {
      parlvu: PARLVU_ATTRIBUTION.parlvu,
      hansard: PARLVU_ATTRIBUTION.hansard,
      notice: PARLVU_ATTRIBUTION.notice,
    },
  };
}

/**
 * The cheap version key for ETag/long-poll. Session rows, then caption-run
 * progress and segment aggregates. No transcript text is returned.
 */
export async function sittingVersion(db: D1Database, captionsDb: D1Database | undefined, date: string, now: number): Promise<string[]> {
  const sessions = await db.prepare(`SELECT id, status, last_seen_at, actual_end_at, superseded_at
    FROM parlvu_live_session WHERE event_date = ? ORDER BY id`).bind(date)
    .all<Record<string, unknown>>();
  const parts: string[] = [
    date,
    ...sessions.results.map((session) => [
      String(session.id ?? ''),
      String(session.status ?? ''),
      Number(session.last_seen_at ?? 0),
      String(session.actual_end_at ?? ''),
      Number(session.superseded_at ?? 0),
    ].join(':')),
  ];
  if (!captionsDb) {
    parts.push('captions-unavailable');
    return parts;
  }
  try {
    const runs = await captionsDb.prepare(`SELECT id, status, published_through_ms, audio_ms, segments, first_published_at
      FROM caption_run WHERE event_date = ? ORDER BY id`).bind(date)
      .all<Record<string, unknown>>();
    const totals = await captionsDb.prepare(`SELECT count(*) AS total,
        coalesce(max(s.published_at), 0) AS last_published,
        coalesce(max(s.end_ms), 0) AS live_edge,
        coalesce(sum(length(s.text)), 0) AS text_length
      FROM caption_segment s JOIN caption_run r ON r.id = s.run_id
      WHERE r.event_date = ?`).bind(date).all<Record<string, unknown>>();
    const row = totals.results[0] ?? {};
    parts.push(...runs.results.map((run) => [
      String(run.id ?? ''), String(run.status ?? ''), Number(run.published_through_ms ?? 0),
      Number(run.audio_ms ?? 0), Number(run.segments ?? 0), Number(run.first_published_at ?? 0),
    ].join(':')));
    parts.push(String(row.total ?? 0), String(row.last_published ?? 0), String(row.live_edge ?? 0), String(row.text_length ?? 0));
  } catch {
    parts.push('captions-unavailable');
  }
  return parts;
}

export { answerVersionKey };

export interface RefreshOptions {
  deps?: DiscoveryDeps;
}

export type RefreshResult = 'refreshed' | 'skipped' | 'failed';

/**
 * Today's read-through discovery. It is gated to one attempt per 30 s in KV,
 * reuses the discovery cache, and never turns a failed refresh into a 500: the
 * caller keeps whatever rows are already stored.
 */
export async function refreshSittingSessions(env: Env, date: string, now: number, options: RefreshOptions): Promise<RefreshResult> {
  const db = env.CIVIC_DB;
  if (!db) return 'skipped';
  const cache = env.CIVIC_CACHE as KVNamespaceLike | undefined;
  const gateKey = `parlvu:v1:sitting-refresh:${date}`;
  const cached = await readTimestampedEntry<{ timestamp: number }>(cache, gateKey, PARLVU_SITTING_REFRESH_MS, 'ParlVu sitting refresh');
  if (cached) return 'skipped';

  const latest = await db.prepare(`SELECT count(*) AS total, coalesce(max(last_seen_at), 0) AS last_seen
    FROM parlvu_live_session WHERE event_date = ?`).bind(date)
    .all<Record<string, unknown>>();
  const row = latest.results[0] ?? {};
  const total = Number(row.total ?? 0);
  const lastSeen = Number(row.last_seen ?? 0);
  if (total > 0 && now - lastSeen <= PARLVU_SITTING_REFRESH_MS) return 'skipped';

  await writeTimestampedEntry(cache, gateKey, { timestamp: now }, 30, 'ParlVu sitting refresh');
  try {
    const { fetchedAt, sessions } = await discoverLiveSessions(options.deps, cache, date);
    await upsertParlvuSessions(db, sessions, fetchedAt);
    return 'refreshed';
  } catch (error) {
    // The response reports the failed check; no upstream body is logged.
    return 'failed';
  }
}
