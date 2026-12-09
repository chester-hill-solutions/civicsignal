/**
 * Server-side reads for ParlVu captions.
 *
 * Storage contract: docs/parlvu/06-captions.md. The capture/transcription team
 * writes track rows and segments to D1 and the transcript/VTT objects to R2.
 * This module never writes, never proxies media and never touches a playlist.
 *
 * Degraded reads are explicit. A missing table, a D1 error or an unreadable R2
 * object is `degraded`, not "no transcript": the UI must be able to tell a
 * storage failure apart from a session that has not been transcribed.
 */
import {
  buildWebVtt,
  captionLanguageToggle,
  captionTranscriptKey,
  captionVttKey,
  isCaptionLanguage,
  isCaptionSource,
  isCaptionTrackStatus,
  normalizeCaptionSegments,
  parseTranscriptDocument,
  selectCaptionTrack,
  transcriptFromSegments,
  validateWebVtt,
  type ParlvuCaptionLanguage,
  type ParlvuCaptionSegment,
  type ParlvuCaptionSource,
  type ParlvuCaptionTrackInfo,
  type ParlvuCaptionTrackStatus,
  type ParlvuTranscriptView,
} from './captions';

/** The slice of R2 this reader needs. */
export interface ParlvuCaptionBucket {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
}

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
      vttSource: 'stored' | 'generated';
    };

export interface CaptionReadResult {
  read: CaptionReadState;
  /** Offered only when both official-language tracks exist. */
  toggle: ParlvuCaptionLanguage[];
}

interface TrackRow {
  language: unknown;
  status: unknown;
  source: unknown;
  updated_at: unknown;
}

function trackInfo(row: TrackRow): ParlvuCaptionTrackInfo | null {
  if (!isCaptionLanguage(row.language) || !isCaptionTrackStatus(row.status) || !isCaptionSource(row.source)) return null;
  const updatedAt = Number(row.updated_at);
  return {
    language: row.language,
    status: row.status,
    source: row.source,
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
  };
}

/**
 * Reads the caption index. Returns null when the table cannot be read at all
 * (missing migration or storage failure); an empty array is a real "nothing
 * written yet" answer.
 */
export async function readCaptionTracks(
  db: D1Database,
  sessionId: string,
): Promise<ParlvuCaptionTrackInfo[] | null> {
  try {
    const rows = await db.prepare(
      `SELECT language, status, source, updated_at FROM parlvu_caption_track
        WHERE session_id = ? ORDER BY language`,
    ).bind(sessionId).all<TrackRow>();
    const tracks: ParlvuCaptionTrackInfo[] = [];
    for (const row of rows.results) {
      const info = trackInfo(row);
      if (info) tracks.push(info);
    }
    return tracks;
  } catch {
    return null;
  }
}

interface SegmentRow {
  start_ms: unknown;
  end_ms: unknown;
  text: unknown;
}

async function readCaptionSegments(
  db: D1Database,
  sessionId: string,
  language: ParlvuCaptionLanguage,
): Promise<ParlvuCaptionSegment[] | null> {
  try {
    const rows = await db.prepare(
      `SELECT start_ms, end_ms, text FROM parlvu_caption_segment
        WHERE session_id = ? AND language = ? ORDER BY start_ms, seq`,
    ).bind(sessionId, language).all<SegmentRow>();
    return normalizeCaptionSegments(rows.results.map((row) => ({
      startMs: row.start_ms,
      endMs: row.end_ms,
      text: row.text,
    })));
  } catch {
    return null;
  }
}

async function readObject(bucket: ParlvuCaptionBucket | undefined, key: string): Promise<string | null> {
  if (!bucket) return null;
  try {
    const object = await bucket.get(key);
    return object ? await object.text() : null;
  } catch {
    return null;
  }
}

function trackMeta(
  db: D1Database,
  sessionId: string,
  language: ParlvuCaptionLanguage,
): Promise<{ vttKey: string | null; transcriptKey: string | null } | null> {
  return db.prepare(
    `SELECT vtt_key, transcript_key FROM parlvu_caption_track WHERE session_id = ? AND language = ?`,
  ).bind(sessionId, language).first<Record<string, unknown>>().then((row) => row === null ? null : {
    vttKey: typeof row.vtt_key === 'string' && row.vtt_key !== '' ? row.vtt_key : null,
    transcriptKey: typeof row.transcript_key === 'string' && row.transcript_key !== '' ? row.transcript_key : null,
  }).catch(() => null);
}

/**
 * Loads one session's captions. `requestedLanguage` comes from `?track=` and
 * is a *transcript* language, independent of the UI language.
 */
export async function loadParlvuCaptions(options: {
  db: D1Database;
  bucket?: ParlvuCaptionBucket;
  sessionId: string;
  requestedLanguage?: unknown;
  uiLanguage: string;
  now?: number;
}): Promise<CaptionReadResult> {
  const { db, bucket, sessionId, uiLanguage } = options;
  const now = options.now ?? Date.now();
  const tracks = await readCaptionTracks(db, sessionId);
  if (tracks === null) return { read: { state: 'degraded', tracks: [], reason: 'storage', language: null }, toggle: [] };
  if (tracks.length === 0) return { read: { state: 'not-available', tracks }, toggle: [] };

  const track = selectCaptionTrack(tracks, options.requestedLanguage, uiLanguage);
  if (!track) return { read: { state: 'not-available', tracks }, toggle: captionLanguageToggle(tracks) };
  const toggle = captionLanguageToggle(tracks);
  if (track.status === 'pending' || track.status === 'streaming') {
    return { read: { state: 'pending', tracks, language: track.language, track }, toggle };
  }
  if (track.status === 'failed') {
    return { read: { state: 'failed', tracks, language: track.language, track }, toggle };
  }

  const keys = await trackMeta(db, sessionId, track.language);
  const transcriptKey = keys?.transcriptKey ?? captionTranscriptKey(sessionId, track.language);
  const vttKey = keys?.vttKey ?? captionVttKey(sessionId, track.language);

  let transcript: ParlvuTranscriptView | null = null;
  const storedTranscript = await readObject(bucket, transcriptKey);
  if (storedTranscript !== null) {
    try {
      transcript = parseTranscriptDocument(JSON.parse(storedTranscript) as unknown, sessionId, track.language);
    } catch {
      transcript = null;
    }
  }
  if (!transcript) {
    const segments = await readCaptionSegments(db, sessionId, track.language);
    if (segments === null) {
      return { read: { state: 'degraded', tracks, reason: 'storage', language: track.language }, toggle };
    }
    transcript = transcriptFromSegments(sessionId, track.language, track.source, track.updatedAt, segments);
  }
  if (!transcript) {
    return { read: { state: 'degraded', tracks, reason: 'empty', language: track.language }, toggle };
  }

  let vtt = '';
  let vttSource: 'stored' | 'generated' = 'generated';
  const storedVtt = await readObject(bucket, vttKey);
  if (storedVtt !== null) {
    const validation = validateWebVtt(storedVtt);
    if (validation.valid) {
      vtt = storedVtt;
      vttSource = 'stored';
    }
  }
  if (vtt === '') vtt = buildWebVtt(sessionId, track.language, transcript.segments);

  return {
    read: { state: 'ready', tracks, language: track.language, track, transcript, vtt, vttSource },
    toggle,
  };
}

/** A deterministic ETag for a cached caption object. */
export function captionEtag(read: CaptionReadState): string | null {
  if (read.state !== 'ready') return null;
  return `"parlvu-v1-${read.language}-${read.track.updatedAt}-${read.transcript.generatedAt}"`;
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
