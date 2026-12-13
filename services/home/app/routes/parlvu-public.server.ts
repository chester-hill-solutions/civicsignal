/**
 * The one public ParlVu caption surface: a session transcript page and its two
 * plain-data representations.
 *
 * Served by the Home worker on the single public origin. The capture service's
 * D1 store (`CAPTIONS_DB`: caption_run / caption_segment) is the single source
 * of truth. No media bytes, no playlist or stream URL and no second public host.
 */
import { officialEventPageUrl, officialPlayerUrl } from '../../../../src/parlvu/official-url';
import {
  captionEtag,
  captionJsonBody,
  captionReadView,
  loadParlvuCaptions,
  readCaptionSession,
  type CaptionReadState,
  type CaptionReadView,
  type CaptionSessionView,
} from '../../../../src/parlvu/captions.server';
import { isValidSessionId, torontoWallClockMs, type ParlvuCaptionLanguage } from '../../../../src/parlvu/captions';
import { readParlvuSessionById, type ParlvuLiveSessionView } from '../../../../src/parlvu/store.server';
import type { AppEnv } from '../env.server';
import { optionalProcurementStore } from '../procurement-env.server';

export type ParlvuPublicKind = 'page' | 'vtt' | 'json';

export interface ParlvuPublicMatch {
  uiLanguage: 'en' | 'fr';
  sessionId: string;
  kind: ParlvuPublicKind;
}

export interface ParlvuPublicSession {
  id: string;
  title: string;
  eventDate: string;
  venue: string | null;
  channelKind: ParlvuLiveSessionView['channelKind'];
  status: ParlvuLiveSessionView['status'];
  live: boolean;
  stale: boolean;
  actualEndAt: string | null;
  mediaStartAt: string | null;
  playerUrl: string | null;
  /** Present only when capture has a run for this session. */
  runStatus: CaptionSessionView['runStatus'] | null;
  transcribedMs: number;
  publishedThroughMs: number | null;
  hansard: {
    chamber: 'house' | 'senate';
    sittingId: string;
    sittingDate: string;
    language: 'en' | 'fr';
    citationUrl: string;
  } | null;
}

export interface ParlvuPublicData {
  match: ParlvuPublicMatch;
  session: ParlvuPublicSession | null;
  /** Page-safe read: bounded transcript window, no VTT body. */
  read: CaptionReadView;
  toggle: ParlvuCaptionLanguage[];
  activeTrack: ParlvuCaptionLanguage | null;
  timelineStartMs: number | null;
  nowMs: number;
}

/**
 * Matches the public route family. The session id contains a colon and is kept
 * as one path segment; anything nested beyond the two data files is refused.
 */
export function matchParlvuPublicPath(pathname: string): ParlvuPublicMatch | null {
  const match = /^\/(en|fr)\/parlvu\/([^/]+)(?:\/(transcript\.(vtt|json)))?\/?$/.exec(pathname);
  if (!match) return null;
  let sessionId: string;
  try {
    sessionId = decodeURIComponent(match[2]);
  } catch {
    return null;
  }
  if (!isValidSessionId(sessionId)) return null;
  const kind: ParlvuPublicKind = match[3] === undefined ? 'page' : match[4] === 'vtt' ? 'vtt' : 'json';
  return { uiLanguage: match[1] === 'fr' ? 'fr' : 'en', sessionId, kind };
}

export function parlvuPublicPagePath(sessionId: string, uiLanguage: 'en' | 'fr'): string {
  return `/${uiLanguage}/parlvu/${encodeURIComponent(sessionId)}`;
}

async function readLiveSession(env: AppEnv, sessionId: string, now: number): Promise<ParlvuLiveSessionView | null> {
  const db = optionalProcurementStore(env);
  if (!db) return null;
  try {
    return await readParlvuSessionById(db, sessionId, now);
  } catch {
    return null;
  }
}

/**
 * The live index supplies venue, channel and Hansard supersession. The capture
 * run supplies the player page, media start and coverage. A session with a run
 * renders even when it is not in today's live list.
 */
function mergeSession(
  sessionId: string,
  live: ParlvuLiveSessionView | null,
  caption: CaptionSessionView | null,
): ParlvuPublicSession | null {
  if (!live && !caption) return null;
  if (live) {
    return {
      id: live.id,
      title: live.title,
      eventDate: live.eventDate,
      venue: live.venue,
      channelKind: live.channelKind,
      status: live.status,
      live: live.live,
      stale: live.stale,
      actualEndAt: live.actualEndAt,
      mediaStartAt: live.mediaStartAt ?? caption?.mediaStartAt ?? null,
      playerUrl: officialPlayerUrl(live.playerUrl)
        ?? (caption === null ? null : officialEventPageUrl(caption.playerUrl, {
          eventId: caption.contentEntityId,
          eventDate: caption.eventDate,
        })),
      runStatus: caption?.runStatus ?? null,
      transcribedMs: caption?.transcribedMs ?? 0,
      publishedThroughMs: caption?.publishedThroughMs ?? null,
      hansard: live.hansard === null ? null : {
        chamber: live.hansard.chamber,
        sittingId: live.hansard.sittingId,
        sittingDate: live.hansard.sittingDate,
        language: live.hansard.language,
        citationUrl: live.hansard.citationUrl,
      },
    };
  }
  if (!caption) return null;
  return {
    id: sessionId,
    title: caption.title,
    eventDate: caption.eventDate,
    venue: null,
    channelKind: caption.title.startsWith('HoC Sitting') ? 'chamber' : 'other',
    status: caption.status,
    live: caption.live,
    stale: caption.stale,
    actualEndAt: caption.actualEndAt,
    mediaStartAt: caption.mediaStartAt,
    playerUrl: officialEventPageUrl(caption.playerUrl, {
      eventId: caption.contentEntityId,
      eventDate: caption.eventDate,
    }),
    runStatus: caption.runStatus,
    transcribedMs: caption.transcribedMs,
    publishedThroughMs: caption.publishedThroughMs,
    hansard: null,
  };
}

/** One read used by both the HTML page and the data endpoints. */
export async function loadParlvuPublic(
  env: AppEnv,
  match: Pick<ParlvuPublicMatch, 'sessionId' | 'uiLanguage'>,
  options: { requestedLanguage?: unknown; now?: number; transcriptLimit?: number | null } = {},
): Promise<ParlvuPublicData> {
  const now = options.now ?? Date.now();
  const [live, caption, captions] = await Promise.all([
    readLiveSession(env, match.sessionId, now),
    readCaptionSession(env.CAPTIONS_DB, match.sessionId, now),
    loadParlvuCaptions({
      db: env.CAPTIONS_DB,
      sessionId: match.sessionId,
      requestedLanguage: options.requestedLanguage,
      uiLanguage: match.uiLanguage,
      now,
    }),
  ]);
  const session = mergeSession(match.sessionId, live, caption);
  const activeTrack = captions.read.state === 'ready'
    ? captions.read.language
    : 'language' in captions.read ? captions.read.language : null;
  return {
    match: { ...match, kind: 'page' },
    session,
    read: captionReadView(captions.read, {
      requested: captions.requested,
      available: captions.available,
      limit: options.transcriptLimit,
    }),
    toggle: captions.toggle,
    activeTrack,
    timelineStartMs: torontoWallClockMs(session?.mediaStartAt ?? null),
    nowMs: now,
  };
}

function statusFor(read: CaptionReadState): number {
  if (read.state === 'ready') return 200;
  if (read.state === 'degraded' || read.state === 'failed') return 503;
  return 404;
}

function captionHeaders(read: CaptionReadState): Headers {
  const headers = new Headers({
    'X-CivicSignal-Captions': read.state,
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  const etag = captionEtag(read);
  if (etag === null) headers.set('Cache-Control', 'no-store');
  else {
    headers.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    headers.set('ETag', etag);
  }
  return headers;
}

/**
 * The VTT and JSON endpoints, handled before React Router renders so a document
 * request cannot be answered with HTML by mistake (the same reason the record
 * JSON is handled in app-worker.ts).
 */
export async function parlvuDataResponse(
  env: AppEnv,
  match: ParlvuPublicMatch,
  request: Request,
): Promise<Response> {
  const requestedLanguage = new URL(request.url).searchParams.get('track') ?? undefined;
  // The data endpoints need only the capture read: no live index, no session
  // merge, and the VTT stays here instead of entering any loader payload.
  const captions = await loadParlvuCaptions({
    db: env.CAPTIONS_DB,
    sessionId: match.sessionId,
    requestedLanguage,
    uiLanguage: match.uiLanguage,
  });
  const status = statusFor(captions.read);
  const headers = captionHeaders(captions.read);
  const head = request.method === 'HEAD';

  if (match.kind === 'vtt') {
    headers.set('Content-Type', 'text/vtt; charset=utf-8');
    if (captions.read.state === 'ready') {
      return new Response(head ? null : captions.read.vtt, { status: 200, headers });
    }
    const trackLine = captions.requested === null
      ? ''
      : ` Requested track: ${captions.requested}. Available tracks: ${captions.available.join(', ') || 'none'}.`;
    const message = captions.read.state === 'pending'
      ? `Transcript not available yet.${trackLine}`
      : captions.read.state === 'degraded' || captions.read.state === 'failed'
        ? `Transcript temporarily unavailable.${trackLine}`
        : `Transcript not available.${trackLine}`;
    headers.set('Content-Type', 'text/plain; charset=utf-8');
    return new Response(head ? null : message, { status, headers });
  }

  headers.set('Content-Type', 'application/json; charset=utf-8');
  const body = `${JSON.stringify(captionJsonBody(match.sessionId, captions, match.uiLanguage))}\n`;
  return new Response(head ? null : body, { status, headers });
}
