/**
 * D1 persistence and the read view for `parlvu_live_session` (migration 0014).
 *
 * The stream clock columns are deliberately untouched: the clock anchor is S3.
 * TODO(S3): write clock_anchor_ms, clock_anchor_wall_ms and clock_source.
 */
import type { ParlvuChannelKind, DiscoveredSession } from './discovery.server';
import type { ParlvuStatus, ParlvuStream } from './parse';

export const PARLVU_FRESH_MS = 60_000;

const UPSERT = `INSERT INTO parlvu_live_session (
    id, content_entity_id, event_date, title, category_id, venue, channel_kind, player_url,
    status, media_start_at, media_end_at, scheduled_start_at, actual_start_at, actual_end_at,
    streams_json, discovered_at, last_seen_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    title = excluded.title,
    category_id = excluded.category_id,
    venue = excluded.venue,
    channel_kind = excluded.channel_kind,
    player_url = excluded.player_url,
    status = excluded.status,
    media_start_at = excluded.media_start_at,
    media_end_at = excluded.media_end_at,
    scheduled_start_at = excluded.scheduled_start_at,
    actual_start_at = excluded.actual_start_at,
    actual_end_at = excluded.actual_end_at,
    streams_json = excluded.streams_json,
    last_seen_at = excluded.last_seen_at,
    updated_at = excluded.updated_at`;

function sessionId(session: DiscoveredSession): string {
  return `${session.contentEntityId}:${session.eventDate}`;
}

/** Upserts by `{content_entity_id}:{event_date}`; refreshes last_seen_at. */
export async function upsertParlvuSessions(db: D1Database, sessions: DiscoveredSession[], now: number): Promise<void> {
  if (!sessions.length) return;
  const statements = sessions.map((session) => db.prepare(UPSERT).bind(
    sessionId(session),
    session.contentEntityId,
    session.eventDate,
    session.title,
    session.categoryId,
    session.venue,
    session.channelKind,
    session.playerUrl,
    session.status,
    session.mediaStartAt,
    session.mediaEndAt,
    session.scheduledStartAt,
    session.actualStartAt,
    session.actualEndAt,
    JSON.stringify(session.streams),
    now,
    now,
    now,
  ));
  await db.batch(statements);
}

export type PublicParlvuStream = Omit<ParlvuStream, 'url'>;

export interface ParlvuLiveSessionView {
  id: string;
  contentEntityId: string;
  eventDate: string;
  title: string;
  venue: string | null;
  channelKind: ParlvuChannelKind;
  playerUrl: string;
  status: ParlvuStatus;
  live: boolean;
  stale: boolean;
  mediaStartAt: string | null;
  mediaEndAt: string | null;
  scheduledStartAt: string | null;
  actualStartAt: string | null;
  actualEndAt: string | null;
  lastSeenAt: number;
  streams: PublicParlvuStream[];
}

export interface ParlvuLiveResponse {
  fetchedAt: number;
  sessions: ParlvuLiveSessionView[];
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function statusValue(value: unknown): ParlvuStatus {
  return value === 'live' || value === 'adjourned' ? value : 'unknown';
}

function channelValue(value: unknown): ParlvuChannelKind {
  return value === 'chamber' || value === 'committee' || value === 'joint' ? value : 'other';
}

/** The validated track list without playlist URLs: those never leave capture. */
function publicStreams(value: unknown): PublicParlvuStream[] {
  if (typeof value !== 'string') return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(value) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const streams: PublicParlvuStream[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') continue;
    const raw = entry as Record<string, unknown>;
    const language = raw.language;
    if (language !== 'en' && language !== 'fr' && language !== 'fl') continue;
    streams.push({
      language,
      kind: raw.kind === 'audio' ? 'audio' : 'video',
      audioOnly: raw.audioOnly === true,
      isLive: raw.isLive === true,
      tag: typeof raw.tag === 'string' ? raw.tag : '',
    });
  }
  return streams;
}

function sessionView(row: Record<string, unknown>, now: number): ParlvuLiveSessionView {
  const status = statusValue(row.status);
  const lastSeenAt = Number(row.last_seen_at ?? 0);
  return {
    id: String(row.id ?? ''),
    contentEntityId: String(row.content_entity_id ?? ''),
    eventDate: String(row.event_date ?? ''),
    title: String(row.title ?? ''),
    venue: nullableString(row.venue),
    channelKind: channelValue(row.channel_kind),
    playerUrl: String(row.player_url ?? ''),
    status,
    live: status === 'live' && now - lastSeenAt <= PARLVU_FRESH_MS,
    stale: now - lastSeenAt > PARLVU_FRESH_MS,
    mediaStartAt: nullableString(row.media_start_at),
    mediaEndAt: nullableString(row.media_end_at),
    scheduledStartAt: nullableString(row.scheduled_start_at),
    actualStartAt: nullableString(row.actual_start_at),
    actualEndAt: nullableString(row.actual_end_at),
    lastSeenAt,
    streams: publicStreams(row.streams_json),
  };
}

/** Today's rows, newest page signal first. */
export async function readParlvuLiveSessions(db: D1Database, eventDate: string, now: number): Promise<ParlvuLiveResponse> {
  const rows = await db.prepare(`SELECT id, content_entity_id, event_date, title, venue, channel_kind,
      player_url, status, media_start_at, media_end_at, scheduled_start_at, actual_start_at,
      actual_end_at, last_seen_at, streams_json
    FROM parlvu_live_session WHERE event_date = ? ORDER BY last_seen_at DESC`)
    .bind(eventDate)
    .all<Record<string, unknown>>();
  return { fetchedAt: now, sessions: rows.results.map((row) => sessionView(row, now)) };
}