/**
 * Server-side reads for the public ParlVu caption surface.
 *
 * The capture service (services/parlvu-captions) owns the write side in its own
 * D1 database (`CAPTIONS_DB`, tables `caption_run` / `caption_segment`). This
 * module is a read-only consumer. It never writes, never proxies media, never
 * returns a playlist URL and never reads the capture team's private R2 objects.
 *
 * Degraded reads are explicit. A missing binding or unreadable table is
 * `degraded`, not "no transcript": the UI must be able to tell a storage
 * failure apart from a session that has genuinely not been captured.
 */
import {
  buildTranscriptView,
  buildWebVtt,
  captionLanguageToggle,
  isCaptionLanguage,
  isCaptionRunStatus,
  parseSessionId,
  selectCaptionTrack,
  PARLVU_CAPTION_FRESH_MS,
  type ParlvuCaptionLanguage,
  type ParlvuCaptionRunStatus,
  type ParlvuCaptionTrackInfo,
  type ParlvuCaptionTrackStatus,
  type ParlvuTranscriptView,
} from './captions';

export type CaptionReadState =
  | { state: 'not-available'; tracks: ParlvuCaptionTrackInfo[] }
  | { state: 'pending'; tracks: ParlvuCaptionTrackInfo[]; language: ParlvuCaptionLanguage; track: ParlvuCaptionTrackInfo }
  | { state: 'failed'; tracks: ParlvuCaptionTrackInfo[]; language: ParlvuCaptionLanguage; track: ParlvuCaptionTrackInfo }
  | { state: 'degraded'; tracks: ParlvuCaptionTrackInfo[]; reason: 'storage' | 'empty'; language: ParlvuCaptionLanguage | null }
  | {
      state: 'ready';
      tracks: ParlvuCaptionTrackInfo[];
      language: ParlvuCaptionLanguage;
      track: ParlvuCaptionTrackInfo;
      transcript: ParlvuTranscriptView;
      vtt: string;
      /** D1 caption_segment is authoritative, so the VTT is always generated. */
      vttSource: 'generated';
    };

export interface CaptionReadResult {
  read: CaptionReadState;
  /** Offered only when both official-language tracks exist. */
  toggle: ParlvuCaptionLanguage[];
}

/** One `caption_run` row, restricted to the columns this surface may read. */
export interface CaptionRunInfo {
  id: string;
  contentEntityId: string;
  eventDate: string;
  title: string;
  track: ParlvuCaptionLanguage;
  mode: 'backfill' | 'live';
  status: ParlvuCaptionRunStatus;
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

const RUN_COLUMNS = `id, content_entity_id, event_date, title, track, mode, status, player_url,
  media_start_at, pre_roll_ms, published_through_ms, audio_ms, speech_ms, segments,
  first_published_at, updated_at, ended_at`;

function numberOr(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function runFromRow(row: Record<string, unknown>): CaptionRunInfo | null {
  const track = row.track;
  const status = row.status;
  if (!isCaptionLanguage(track) || !isCaptionRunStatus(status)) return null;
  const id = nullableString(row.id);
  const contentEntityId = nullableString(row.content_entity_id);
  const eventDate = nullableString(row.event_date);
  const title = nullableString(row.title);
  const playerUrl = nullableString(row.player_url);
  const mediaStartAt = nullableString(row.media_start_at);
  if (!id || !contentEntityId || !eventDate || !title || !playerUrl || !mediaStartAt) return null;
  return {
    id,
    contentEntityId,
    eventDate,
    title,
    track,
    mode: row.mode === 'backfill' ? 'backfill' : 'live',
    status,
    playerUrl,
    mediaStartAt,
    preRollMs: numberOr(row.pre_roll_ms, 0),
    publishedThroughMs: nullableNumber(row.published_through_ms),
    audioMs: numberOr(row.audio_ms, 0),
    speechMs: numberOr(row.speech_ms, 0),
    segments: numberOr(row.segments, 0),
    firstPublishedAt: nullableNumber(row.first_published_at),
    updatedAt: numberOr(row.updated_at, 0),
    endedAt: nullableNumber(row.ended_at),
  };
}

/**
 * All runs for one event + date. `playlist_url`, `vtt_key`, `manifest_key` and
 * the ASR/accounting columns are deliberately not selected: they are capture
 * internals and must never reach a public response.
 */
export async function readCaptionRuns(
  db: D1Database,
  contentEntityId: string,
  eventDate: string,
): Promise<CaptionRunInfo[] | null> {
  try {
    const rows = await db.prepare(
      `SELECT ${RUN_COLUMNS} FROM caption_run
        WHERE content_entity_id = ? AND event_date = ? ORDER BY updated_at DESC`,
    ).bind(contentEntityId, eventDate).all<Record<string, unknown>>();
    const runs: CaptionRunInfo[] = [];
    for (const row of rows.results) {
      const run = runFromRow(row);
      if (run) runs.push(run);
    }
    return runs;
  } catch {
    return null;
  }
}

function trackInfo(run: CaptionRunInfo): ParlvuCaptionTrackInfo {
  const status: ParlvuCaptionTrackStatus = run.status === 'running' ? 'streaming' : run.status;
  return { language: run.track, status, updatedAt: run.updatedAt };
}

/** Requested track, then the UI language, then Floor > English > French. */
function chooseRun(
  runs: readonly CaptionRunInfo[],
  requested: unknown,
  uiLanguage: string,
): CaptionRunInfo | null {
  const requestedTrack = selectCaptionTrack(runs.map(trackInfo), requested, uiLanguage);
  if (!requestedTrack) return null;
  return runs.find((run) => run.track === requestedTrack.language) ?? null;
}

async function readSegments(
  db: D1Database,
  runId: string,
): Promise<Array<{ startMs: unknown; endMs: unknown; text: unknown }> | null> {
  try {
    const rows = await db.prepare(
      `SELECT start_ms, end_ms, text FROM caption_segment
        WHERE run_id = ? ORDER BY sequence`,
    ).bind(runId).all<{ start_ms: unknown; end_ms: unknown; text: unknown }>();
    return rows.results.map((row) => ({
      startMs: row.start_ms,
      endMs: row.end_ms,
      text: typeof row.text === 'string' ? row.text : '',
    }));
  } catch {
    return null;
  }
}

/**
 * Loads one session's transcript from the capture store. `requestedLanguage`
 * comes from `?track=` and is a transcript language, independent of the UI
 * language. The VTT is generated from the same rows, so the JSON and the cues
 * can never disagree.
 */
export async function loadParlvuCaptions(options: {
  db: D1Database | undefined;
  sessionId: string;
  requestedLanguage?: unknown;
  uiLanguage: string;
  now?: number;
}): Promise<CaptionReadResult> {
  const { db, sessionId, uiLanguage } = options;
  const now = options.now ?? Date.now();
  if (!db) return { read: { state: 'degraded', tracks: [], reason: 'storage', language: null }, toggle: [] };

  const identity = parseSessionId(sessionId);
  if (!identity) return { read: { state: 'not-available', tracks: [] }, toggle: [] };

  const runs = await readCaptionRuns(db, identity.contentEntityId, identity.eventDate);
  if (runs === null) return { read: { state: 'degraded', tracks: [], reason: 'storage', language: null }, toggle: [] };
  const tracks = runs.map(trackInfo);
  if (runs.length === 0) return { read: { state: 'not-available', tracks }, toggle: [] };

  const run = chooseRun(runs, options.requestedLanguage, uiLanguage);
  if (!run) return { read: { state: 'not-available', tracks }, toggle: captionLanguageToggle(tracks) };
  const track = trackInfo(run);
  const toggle = captionLanguageToggle(tracks);

  const segments = await readSegments(db, run.id);
  if (segments === null) {
    return { read: { state: 'degraded', tracks, reason: 'storage', language: run.track }, toggle };
  }
  if (segments.length === 0) {
    // The run recorded published segments but none are stored: the transcript
    // text was pruned by the retention window. It reads as unavailable, never
    // as an in-progress or empty transcript.
    if (run.segments > 0) {
      return { read: { state: 'degraded', tracks, reason: 'empty', language: run.track }, toggle };
    }
    if (run.status === 'failed') return { read: { state: 'failed', tracks, language: run.track, track }, toggle };
    if (run.status === 'pending' || run.status === 'running') {
      return { read: { state: 'pending', tracks, language: run.track, track }, toggle };
    }
    return { read: { state: 'degraded', tracks, reason: 'empty', language: run.track }, toggle };
  }

  const transcript = buildTranscriptView({
    sessionId,
    language: run.track,
    generatedAt: run.updatedAt || now,
    runStatus: run.status,
    transcribedMs: run.audioMs,
    publishedThroughMs: run.publishedThroughMs,
    segments,
  });
  if (!transcript) {
    return { read: { state: 'degraded', tracks, reason: 'empty', language: run.track }, toggle };
  }

  return {
    read: {
      state: 'ready',
      tracks,
      language: run.track,
      track,
      transcript,
      vtt: buildWebVtt(sessionId, run.track, transcript.segments),
      vttSource: 'generated',
    },
    toggle,
  };
}

/** A deterministic ETag over the capture progress that produced the body. */
export function captionEtag(read: CaptionReadState): string | null {
  if (read.state !== 'ready') return null;
  return `"parlvu-capture-v2-${read.language}-${read.track.updatedAt}-${read.transcript.coverage.publishedThroughMs}-${read.transcript.segments.length}"`;
}

/** The transcript endpoint body for every state; `segments` is empty when not ready. */
export function captionJsonBody(
  sessionId: string,
  result: CaptionReadResult,
  uiLanguage: 'en' | 'fr' = 'en',
): Record<string, unknown> {
  const { read, toggle } = result;
  if (read.state === 'ready') {
    return {
      ...read.transcript,
      vttUrl: `/${uiLanguage}/parlvu/${encodeURIComponent(sessionId)}/transcript.vtt?track=${read.language}`,
      languages: toggle.length > 0 ? toggle : [read.language],
    };
  }
  return {
    schemaVersion: 1,
    sessionId,
    status: read.state,
    available: false,
    ...(read.state === 'degraded' ? { reason: read.reason } : {}),
    ...(read.state === 'pending' || read.state === 'failed' ? { language: read.language, trackStatus: read.track.status } : {}),
    languages: toggle,
    segments: [],
  };
}

/** Session metadata resolved from the capture run when the live index has no row. */
export interface CaptionSessionView {
  id: string;
  contentEntityId: string;
  eventDate: string;
  title: string;
  track: ParlvuCaptionLanguage;
  runStatus: ParlvuCaptionRunStatus;
  playerUrl: string;
  mediaStartAt: string;
  transcribedMs: number;
  publishedThroughMs: number | null;
  updatedAt: number;
  endedAt: number | null;
  status: 'live' | 'adjourned' | 'unknown';
  live: boolean;
  stale: boolean;
  actualEndAt: string | null;
}

/**
 * A session can be read even when discovery has no live-index row. The capture
 * run carries the event id, title, player page, media start and coverage, so
 * the page is not limited to today's list.
 */
export async function readCaptionSession(
  db: D1Database | undefined,
  sessionId: string,
  now: number,
): Promise<CaptionSessionView | null> {
  if (!db) return null;
  const identity = parseSessionId(sessionId);
  if (!identity) return null;
  const runs = await readCaptionRuns(db, identity.contentEntityId, identity.eventDate);
  if (runs === null || runs.length === 0) return null;
  // Session metadata prefers the Floor run; the transcript request may still
  // select EN/FR independently.
  const run = chooseRun(runs, 'fl', 'fl');
  if (!run) return null;
  const fresh = now - run.updatedAt <= PARLVU_CAPTION_FRESH_MS;
  const status: CaptionSessionView['status'] = run.status === 'complete'
    ? 'adjourned'
    : run.status === 'running' ? 'live' : 'unknown';
  return {
    id: `${run.contentEntityId}:${run.eventDate}`,
    contentEntityId: run.contentEntityId,
    eventDate: run.eventDate,
    title: run.title,
    track: run.track,
    runStatus: run.status,
    playerUrl: run.playerUrl,
    mediaStartAt: run.mediaStartAt,
    transcribedMs: run.audioMs,
    publishedThroughMs: run.publishedThroughMs,
    updatedAt: run.updatedAt,
    endedAt: run.endedAt,
    status,
    live: status === 'live' && fresh,
    stale: !fresh,
    actualEndAt: run.endedAt === null ? null : new Date(run.endedAt).toISOString(),
  };
}
