/**
 * The "live today" layer of the workspace calendar.
 *
 * It reads the merged ParlVu live endpoint through the workspace API binding
 * and never talks to ParlVu directly, so the rights gate stays in the API
 * worker. The published House schedule is a separate layer: nothing here can
 * change it, and an unavailable live feed says so instead of guessing.
 *
 * Client-safe shapes, copy and state rules are in `calendar-live.ts`; this
 * module is only loaded on the server.
 */
import { hansardCitation } from '../../../src/corpora/hansard';
import { readJsonBody } from '../../../src/http';
import { officialPlayerUrl } from '../../../src/parlvu/official-url';
import {
  displayStatus, houseSittingOn, liveCopy, liveState,
  type CalendarLive, type LiveHansardEdition, type LiveSession, type LiveState, type LiveStatus,
} from './calendar-live';
import { workspaceApiRequestResolved, workspaceLiveRequest, type WorkspaceApiEnv } from './workspace-api.server';

export { displayStatus, houseSittingOn, liveCopy, liveState };
export type { CalendarLive, LiveHansardEdition, LiveSession, LiveState, LiveStatus };

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Null for an absent value, undefined for a present value of the wrong type. */
function optionalText(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  return typeof value === 'string' ? value : undefined;
}

function status(value: unknown): LiveStatus | null {
  return value === 'live' || value === 'adjourned' || value === 'unknown' ? value : null;
}

/** Null when absent; undefined when present but not a validated Hansard edition. */
function hansardEdition(value: unknown): LiveHansardEdition | null | undefined {
  if (value === null || value === undefined) return null;
  const row = record(value);
  if (!row) return undefined;
  const chamber = row.chamber === 'house' || row.chamber === 'senate' ? row.chamber : null;
  const sittingId = text(row.sittingId);
  const sittingDate = text(row.sittingDate);
  const language = row.language === 'en' || row.language === 'fr' ? row.language : null;
  const citation = typeof row.citationUrl === 'string' ? hansardCitation(row.citationUrl, chamber ?? 'house') : undefined;
  if (!chamber || !sittingId || !sittingDate || !language || !citation) return undefined;
  return { chamber, sittingId, sittingDate, language, citationUrl: citation.href };
}

/** One row; null when a field the UI relies on is missing or unsafe. */
function liveSession(value: unknown): LiveSession | null {
  const row = record(value);
  if (!row) return null;
  const id = text(row.id);
  const title = text(row.title);
  const playerUrl = officialPlayerUrl(typeof row.playerUrl === 'string' ? row.playerUrl : null);
  const state = status(row.status);
  const venue = optionalText(row.venue);
  const scheduledStartAt = optionalText(row.scheduledStartAt);
  const actualStartAt = optionalText(row.actualStartAt);
  const actualEndAt = optionalText(row.actualEndAt);
  const hansard = hansardEdition(row.hansard);
  const lastSeenAt = typeof row.lastSeenAt === 'number' && Number.isFinite(row.lastSeenAt) ? row.lastSeenAt : null;
  if (!id || !title || !playerUrl || !state || lastSeenAt === null) return null;
  if (venue === undefined || scheduledStartAt === undefined || actualStartAt === undefined || actualEndAt === undefined) return null;
  if (hansard === undefined) return null;
  // The API states both; a disagreement means the row cannot be trusted.
  if ((row.superseded === true) !== (hansard !== null)) return null;
  return { id, title, venue, scheduledStartAt, actualStartAt, actualEndAt, status: state,
    live: row.live === true, stale: row.stale === true, playerUrl, lastSeenAt, hansard };
}

/**
 * Maps a 200 body. Any other shape is 'unavailable', never an empty list: an
 * empty list is only honest when the API answered with an empty sessions array.
 */
export function mapLiveResponse(value: unknown): CalendarLive {
  const body = record(value);
  if (!body || !Array.isArray(body.sessions)) return { state: 'unavailable' };
  const sessions: LiveSession[] = [];
  for (const entry of body.sessions) {
    const session = liveSession(entry);
    if (!session) return { state: 'unavailable' };
    sessions.push(session);
  }
  return { state: 'ready', sessions };
}

/**
 * Reads the live feed. A missing binding, a 501 (preview off), any other
 * non-200, a timeout or a malformed body all become 'unavailable'; this never
 * throws into the calendar loader.
 */
export async function loadCalendarLive(env: WorkspaceApiEnv, workspaceId?: string): Promise<CalendarLive> {
  // Public publisher metadata is read through the configured feed credential
  // unless a caller explicitly asks for the workspace-scoped, runtime-gated path.
  const request = workspaceId
    ? await workspaceApiRequestResolved(env, workspaceId)
    : await workspaceLiveRequest(env);
  if (!request) {
    // The panel stays unavailable, but the operator gets the reason in the
    // Worker log instead of a silent 200 page. Never log the key.
    console.warn('calendar-live: no API credential is configured; the live layer is unavailable.');
    return { state: 'unavailable' };
  }
  try {
    const response = await request('/api/parlvu/live');
    if (response.status !== 200) {
      console.warn(`calendar-live: the API answered ${response.status}; the live layer is unavailable.`);
      await response.body?.cancel().catch(() => {});
      return { state: 'unavailable' };
    }
    return mapLiveResponse(await readJsonBody(response, 256 * 1024));
  } catch {
    return { state: 'unavailable' };
  }
}
