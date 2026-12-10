/**
 * D1 persistence and the read view for `parlvu_live_session` (migrations 0014,
 * 0015 and 0016).
 *
 * Hansard supersession, retention and media redaction live here so the route
 * stays a thin composition and each rule is testable against real SQL. See
 * docs/parlvu/05-live-operations.md for the measured lag behind the numbers.
 */
import { hansardSpeechIdentity } from '../corpora/hansard';
import { deleteParlvuArchive, manifestKeys, type ParlvuArchiveBucket } from './archive.server';
import type { ParlvuChannelKind, DiscoveredSession } from './discovery.server';
import type { ParlvuStatus, ParlvuStream } from './parse';

export const PARLVU_FRESH_MS = 60_000;

/**
 * 21 days after event_date, and only once Hansard has superseded the row.
 * The Hansard refresh is weekly, so the measured bridge is seven days for the
 * next run, seven more for a degraded or publisher-missing run, and a
 * one-week buffer for the workflow and a post-publication read.
 */
export const PARLVU_RETENTION_DAYS = 21;

/**
 * Media and playlist URLs are scoped to the sitting. D1 keeps them for a week
 * so a capture can be inspected while it is current, then redacts them even
 * when the row itself is retained awaiting Hansard.
 */
export const PARLVU_MEDIA_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const UPSERT = `INSERT INTO parlvu_live_session (
    id, content_entity_id, event_date, title, category_id, venue, channel_kind, player_url,
    status, media_start_at, media_end_at, scheduled_start_at, actual_start_at, actual_end_at,
    streams_json, archive_manifest_json, discovered_at, last_seen_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
    archive_manifest_json = COALESCE(excluded.archive_manifest_json, archive_manifest_json),
    last_seen_at = excluded.last_seen_at,
    updated_at = excluded.updated_at`;

/** A discovered session plus the archive manifest written with it, if any. */
export type ParlvuSessionWrite = DiscoveredSession & { archiveManifest?: unknown };

function sessionId(session: DiscoveredSession): string {
  return `${session.contentEntityId}:${session.eventDate}`;
}

/** Upserts by `{content_entity_id}:{event_date}`; refreshes last_seen_at. */
export async function upsertParlvuSessions(db: D1Database, sessions: ParlvuSessionWrite[], now: number): Promise<void> {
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
    session.archiveManifest === undefined ? null : JSON.stringify(session.archiveManifest),
    now,
    now,
    now,
  ));
  await db.batch(statements);
}

export type PublicParlvuStream = Omit<ParlvuStream, 'url' | 'preRollSeconds'>;

/** The Hansard edition that now owns a superseded sitting. */
export interface ParlvuHansardEdition {
  chamber: 'house' | 'senate';
  sittingId: string;
  sittingDate: string;
  language: 'en' | 'fr';
  citationUrl: string;
}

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
  /** Stream-clock anchor written by capture; null until S3. */
  clockAnchorMs: number | null;
  clockAnchorWallMs: number | null;
  scheduledStartAt: string | null;
  actualStartAt: string | null;
  actualEndAt: string | null;
  lastSeenAt: number;
  streams: PublicParlvuStream[];
  /** Hansard has published the official record for this sitting. */
  superseded: boolean;
  /** The edition identity and citation; null until superseded. */
  hansard: ParlvuHansardEdition | null;
}

/** An official source the live response points at, never a redistributed copy. */
export interface ParlvuAttributionLink {
  label: string;
  url: string;
}

/**
 * Attribution carried by every public response: ParlVu supplied the live
 * metadata, Hansard is the official record once published. The notice states
 * the bridge in both languages so a client cannot present the live feed as the
 * record of what was said.
 */
export interface ParlvuAttribution {
  parlvu: ParlvuAttributionLink;
  hansard: ParlvuAttributionLink;
  notice: { en: string; fr: string };
}

export const PARLVU_ATTRIBUTION: ParlvuAttribution = {
  parlvu: {
    label: 'ParlVu (Parliament of Canada)',
    url: 'https://parlvu.parl.gc.ca/',
  },
  hansard: {
    label: 'Debates (Hansard) - official record',
    url: 'https://www.ourcommons.ca/en/parliamentary-business/debates',
  },
  notice: {
    en: 'Live meeting metadata from ParlVu. ParlVu is the only record until Hansard publishes the official debate.',
    fr: 'Métadonnées des séances en direct de ParlVu. ParlVu est le seul compte rendu jusqu’à la publication du hansard officiel.',
  },
};

export interface ParlvuLiveResponse {
  fetchedAt: number;
  attribution: ParlvuAttribution;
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

function hansardEdition(row: Record<string, unknown>): ParlvuHansardEdition | null {
  if (row.superseded_at === null || row.superseded_at === undefined) return null;
  const chamber = row.hansard_chamber === 'house' || row.hansard_chamber === 'senate' ? row.hansard_chamber : null;
  const sittingId = nullableString(row.hansard_sitting_id);
  const citationUrl = nullableString(row.hansard_citation_url);
  const language = row.hansard_language === 'en' || row.hansard_language === 'fr' ? row.hansard_language : null;
  if (!chamber || !sittingId || !citationUrl || !language) return null;
  return { chamber, sittingId, sittingDate: String(row.event_date ?? ''), language, citationUrl };
}

function sessionView(row: Record<string, unknown>, now: number): ParlvuLiveSessionView {
  const status = statusValue(row.status);
  const lastSeenAt = Number(row.last_seen_at ?? 0);
  const hansard = hansardEdition(row);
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
    clockAnchorMs: row.clock_anchor_ms === null || row.clock_anchor_ms === undefined ? null : Number(row.clock_anchor_ms),
    clockAnchorWallMs: row.clock_anchor_wall_ms === null || row.clock_anchor_wall_ms === undefined ? null : Number(row.clock_anchor_wall_ms),
    scheduledStartAt: nullableString(row.scheduled_start_at),
    actualStartAt: nullableString(row.actual_start_at),
    actualEndAt: nullableString(row.actual_end_at),
    lastSeenAt,
    streams: publicStreams(row.streams_json),
    superseded: hansard !== null,
    hansard,
  };
}

const SESSION_COLUMNS = `id, content_entity_id, event_date, title, venue, channel_kind,
  player_url, status, media_start_at, media_end_at, clock_anchor_ms, clock_anchor_wall_ms,
  scheduled_start_at, actual_start_at, actual_end_at, last_seen_at, streams_json,
  hansard_chamber, hansard_sitting_id, hansard_language, hansard_citation_url, superseded_at`;

/** Today's rows, newest page signal first. */
export async function readParlvuLiveSessions(db: D1Database, eventDate: string, now: number): Promise<ParlvuLiveResponse> {
  const rows = await db.prepare(`SELECT ${SESSION_COLUMNS}
    FROM parlvu_live_session WHERE event_date = ? ORDER BY last_seen_at DESC`)
    .bind(eventDate)
    .all<Record<string, unknown>>();
  return { fetchedAt: now, attribution: PARLVU_ATTRIBUTION, sessions: rows.results.map((row) => sessionView(row, now)) };
}

/**
 * One session by its storage id (`content_entity_id:event_date`), for the
 * public caption surface. Returns null when the row is absent, so a caption
 * that outlived a pruned live row is still readable as its own record.
 */
export async function readParlvuSessionById(
  db: D1Database,
  id: string,
  now: number,
): Promise<ParlvuLiveSessionView | null> {
  const row = await db.prepare(`SELECT ${SESSION_COLUMNS} FROM parlvu_live_session WHERE id = ?`)
    .bind(id).first<Record<string, unknown>>();
  return row === null ? null : sessionView(row, now);
}

function editionCitation(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

/**
 * Reads the first Hansard row per sitting date. Only chamber sittings are
 * looked up: ParlVu discovery is the House player, and committee evidence is
 * published outside the debates corpus.
 */
async function hansardEditionsByDate(hansardDb: D1Database, dates: string[]): Promise<Map<string, ParlvuHansardEdition>> {
  const editions = new Map<string, ParlvuHansardEdition>();
  for (let offset = 0; offset < dates.length; offset += 50) {
    const chunk = dates.slice(offset, offset + 50);
    const rows = await hansardDb.prepare(`SELECT id, sitting_date, source_url FROM hansard_speeches
      WHERE corpus_id = 'hansard-federal' AND sitting_date IN (${chunk.map(() => '?').join(', ')})
      ORDER BY sitting_date, id`).bind(...chunk).all<{ id: string; sitting_date: string; source_url: string }>();
    for (const row of rows.results) {
      if (editions.has(row.sitting_date)) continue;
      const identity = hansardSpeechIdentity(row.id);
      const citationUrl = editionCitation(row.source_url);
      if (!identity || identity.chamber !== 'house' || !citationUrl) continue;
      editions.set(row.sitting_date, {
        chamber: 'house', sittingId: identity.sittingId, sittingDate: row.sitting_date,
        language: identity.language, citationUrl,
      });
    }
  }
  return editions;
}

/**
 * Marks every chamber session whose sitting date now has a Hansard edition.
 * Safe to repeat: the update only touches rows that are not superseded yet.
 */
export async function markParlvuSupersessions(db: D1Database, hansardDb: D1Database, now: number): Promise<number> {
  const rows = await db.prepare(`SELECT id, event_date FROM parlvu_live_session
    WHERE superseded_at IS NULL AND channel_kind = 'chamber'`).all<{ id: string; event_date: string }>();
  if (!rows.results.length) return 0;
  const editions = await hansardEditionsByDate(hansardDb, [...new Set(rows.results.map((row) => row.event_date))]);
  const statements = rows.results.flatMap((row) => {
    const edition = editions.get(row.event_date);
    if (!edition) return [];
    return [db.prepare(`UPDATE parlvu_live_session SET
        hansard_chamber = ?, hansard_sitting_id = ?, hansard_language = ?, hansard_citation_url = ?,
        superseded_at = ?, updated_at = ?
      WHERE id = ? AND superseded_at IS NULL`).bind(
      edition.chamber, edition.sittingId, edition.language, edition.citationUrl, now, now, row.id)];
  });
  if (statements.length) await db.batch(statements);
  return statements.length;
}

export interface ParlvuPruneResult {
  deleted: number;
  /** Archive objects removed because no remaining row references them. */
  archiveKeys: string[];
}

/**
 * Deletes rows older than `cutoffDate` (YYYY-MM-DD) that Hansard has already
 * superseded. `event_date < cutoffDate`, so a row exactly at the boundary is
 * kept for one more day. An unsuperseded row is never deleted: it is the only
 * record of that sitting until Hansard publishes.
 */
export async function pruneParlvuSessions(db: D1Database, cutoffDate: string,
  bucket?: ParlvuArchiveBucket): Promise<ParlvuPruneResult> {
  const rows = await db.prepare(`SELECT id, archive_manifest_json FROM parlvu_live_session
    WHERE event_date < ? AND superseded_at IS NOT NULL`).bind(cutoffDate)
    .all<{ id: string; archive_manifest_json: string | null }>();
  if (!rows.results.length) return { deleted: 0, archiveKeys: [] };
  const candidates = new Set<string>();
  for (const row of rows.results) for (const key of manifestKeys(row.archive_manifest_json)) candidates.add(key);
  await db.batch(rows.results.map((row) => db.prepare('DELETE FROM parlvu_live_session WHERE id = ?').bind(row.id)));
  const remaining = await db.prepare('SELECT archive_manifest_json FROM parlvu_live_session WHERE archive_manifest_json IS NOT NULL')
    .all<{ archive_manifest_json: string | null }>();
  const referenced = new Set<string>();
  for (const row of remaining.results) for (const key of manifestKeys(row.archive_manifest_json)) referenced.add(key);
  const archiveKeys = [...candidates].filter((key) => !referenced.has(key));
  if (bucket) await deleteParlvuArchive(bucket, archiveKeys);
  return { deleted: rows.results.length, archiveKeys };
}

/**
 * Removes media and playlist URLs from `streams_json` once the page signal is
 * older than the media TTL. Track metadata stays, so the public view and the
 * record of what was available do not change.
 */
export async function redactParlvuMedia(db: D1Database, now: number, ttlMs = PARLVU_MEDIA_TTL_MS): Promise<number> {
  const rows = await db.prepare(`SELECT id, streams_json FROM parlvu_live_session
    WHERE streams_json IS NOT NULL AND last_seen_at <= ?`).bind(now - ttlMs)
    .all<{ id: string; streams_json: string }>();
  const statements: D1PreparedStatement[] = [];
  for (const row of rows.results) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.streams_json) as unknown;
    } catch {
      continue;
    }
    if (!Array.isArray(parsed)) continue;
    let changed = false;
    const redacted = parsed.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
      const record = entry as Record<string, unknown>;
      if (typeof record.url !== 'string' || record.url === '') return entry;
      changed = true;
      const { url: _url, ...rest } = record;
      return rest;
    });
    if (!changed) continue;
    statements.push(db.prepare('UPDATE parlvu_live_session SET streams_json = ?, updated_at = ? WHERE id = ?')
      .bind(JSON.stringify(redacted), now, row.id));
  }
  if (statements.length) await db.batch(statements);
  return statements.length;
}
