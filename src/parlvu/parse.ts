/**
 * ParlVu player page and list API parsing.
 *
 * Pure: no network, clock or storage. Shapes follow
 * docs/parlvu/01-source-mechanics.md [01] §(a), §(d), §(f), §(g) and the
 * E2/E7/E8 evidence. Stream URLs are data here (playlists included); nothing
 * in this module fetches them.
 */

export type ParlvuLanguage = 'en' | 'fr' | 'fl';
export type ParlvuStatus = 'live' | 'adjourned' | 'unknown';

/** One entry of the player page's `availableStreams` array, normalized. */
export interface ParlvuStream {
  language: ParlvuLanguage;
  kind: 'audio' | 'video';
  audioOnly: boolean;
  isLive: boolean;
  tag: string;
  url: string;
  /** Seconds of publisher pre-roll before the event clock starts. */
  preRollSeconds: number;
}

export interface ParlvuCeLanguage {
  language: string;
  displayNameEn: string;
  displayNameFr: string;
  audioTrackOnly: boolean;
}

/** Parsed E2/E8 player page. */
export interface ParlvuPlayer {
  contentEntityId: string;
  title: string;
  meetingStatus: number;
  mediaStartTime: string | null;
  mediaEndTime: string | null;
  venueId: string | null;
  availableStreams: ParlvuStream[];
  ceLanguages: ParlvuCeLanguage[];
  status: ParlvuStatus;
}

/** One event from the E7 `GetListViewData` JSON. */
export interface ParlvuListEvent {
  id: string;
  title: string;
  scheduledStart: string | null;
  actualStart: string | null;
  actualEnd: string | null;
  statusDesc: string | null;
  location: string | null;
  committeeId: string | null;
  categoryId: string | null;
  foreignKey: string | null;
}

const ENTITY_ID = /var\s+contentEntityId\s*=\s*['"]?(\d+)/;
const MEETING_STATUS = /var\s+meetingStatus\s*=\s*(-?\d+)/;
const MEDIA_START = /mediaStartTime\s*:\s*'([^']*)'/;
const MEDIA_END = /mediaEndTime\s*:\s*'([^']*)'/;
const VENUE_ID = /venueId\s*:\s*'([^']*)'/;
const STREAMS = /var\s+availableStreams\s*=\s*(\[[\s\S]*?\])\s*;/;
const CE_LANGUAGES = /settings\.ceLanguages\s*=\s*(\[[\s\S]*?\])\s*;/;
const SET_TITLE = /"set_title"\s*:\s*"((?:[^"\\]|\\.)*)"/;
const OG_TITLE = /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)["']/i;
const OG_TITLE_REVERSED = /<meta[^>]+content=["']([^"']*)["'][^>]*property=["']og:title["']/i;

function capture(html: string, pattern: RegExp): string | null {
  return pattern.exec(html)?.[1] ?? null;
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function jsonArray(raw: string | null): unknown[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function httpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeStreams(entries: unknown[]): ParlvuStream[] {
  const streams: ParlvuStream[] = [];
  for (const entry of entries) {
    const raw = objectValue(entry);
    if (!raw) continue;
    const language = raw.Lang;
    if (language !== 'en' && language !== 'fr' && language !== 'fl') continue;
    // The page embeds the JSON in HTML, so ampersands arrive as `&amp;`.
    const url = typeof raw.Url === 'string' ? raw.Url.replace(/&amp;/g, '&') : '';
    if (!httpsUrl(url)) continue;
    const audioOnly = raw.AudioOnly === true;
    streams.push({
      language,
      kind: audioOnly ? 'audio' : 'video',
      audioOnly,
      isLive: raw.IsLive === true,
      tag: typeof raw.Tag === 'string' ? raw.Tag : '',
      url,
      preRollSeconds: typeof raw.PreRoll === 'number' && Number.isFinite(raw.PreRoll) && raw.PreRoll > 0 ? raw.PreRoll : 0,
    });
  }
  return streams;
}

function normalizeCeLanguages(entries: unknown[]): ParlvuCeLanguage[] {
  const languages: ParlvuCeLanguage[] = [];
  for (const entry of entries) {
    const raw = objectValue(entry);
    if (!raw || typeof raw.Language !== 'string') continue;
    languages.push({
      language: raw.Language,
      displayNameEn: typeof raw.DisplayNameEn === 'string' ? raw.DisplayNameEn : '',
      displayNameFr: typeof raw.DisplayNameFr === 'string' ? raw.DisplayNameFr : '',
      audioTrackOnly: raw.AudioTrackOnly === true,
    });
  }
  return languages;
}

function parseTitle(html: string): string {
  const assigned = capture(html, SET_TITLE);
  if (assigned) {
    try {
      return JSON.parse(`"${assigned}"`) as string;
    } catch {
      // Fall through to the meta tag.
    }
  }
  return (capture(html, OG_TITLE) ?? capture(html, OG_TITLE_REVERSED) ?? '').trim();
}

/** `live` only with a live meeting status and at least one live stream. */
function playerStatus(meetingStatus: number, streams: ParlvuStream[]): ParlvuStatus {
  if (meetingStatus === 1 && streams.some((stream) => stream.isLive)) return 'live';
  if (meetingStatus === -1) return 'adjourned';
  return 'unknown';
}

/** Parses an E2/E8 player page; null when the page carries no entity id. */
export function parsePlayerPage(html: string): ParlvuPlayer | null {
  const contentEntityId = capture(html, ENTITY_ID);
  if (!contentEntityId) return null;
  const meetingStatus = Number(capture(html, MEETING_STATUS) ?? 0);
  const availableStreams = normalizeStreams(jsonArray(capture(html, STREAMS)));
  return {
    contentEntityId,
    title: parseTitle(html),
    meetingStatus,
    mediaStartTime: capture(html, MEDIA_START),
    mediaEndTime: capture(html, MEDIA_END),
    venueId: capture(html, VENUE_ID),
    availableStreams,
    ceLanguages: normalizeCeLanguages(jsonArray(capture(html, CE_LANGUAGES))),
    status: playerStatus(meetingStatus, availableStreams),
  };
}

function textValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function idText(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function listEvent(value: unknown): ParlvuListEvent | null {
  const row = objectValue(value);
  if (!row) return null;
  const id = idText(row.Id);
  if (!id) return null;
  return {
    id,
    title: textValue(row.Title) ?? '',
    scheduledStart: textValue(row.ScheduledStart),
    actualStart: textValue(row.ActualStart),
    actualEnd: textValue(row.ActualEnd),
    statusDesc: textValue(row.EntityStatusDesc),
    location: textValue(row.Location),
    committeeId: idText(row.CommitteeId),
    categoryId: idText(row.CategoryId),
    foreignKey: idText(row.ForeignKey),
  };
}

/** Parses the E7 list JSON; malformed input is an empty list, never a throw. */
export function parseListEvents(json: string): ParlvuListEvent[] {
  let payload: unknown;
  try {
    payload = JSON.parse(json) as unknown;
  } catch {
    return [];
  }
  const weeks = objectValue(payload)?.Weeks;
  if (!Array.isArray(weeks)) return [];
  const events: ParlvuListEvent[] = [];
  for (const week of weeks) {
    const rows = objectValue(week)?.ContentEntityDatas;
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const event = listEvent(row);
      if (event) events.push(event);
    }
  }
  return events;
}