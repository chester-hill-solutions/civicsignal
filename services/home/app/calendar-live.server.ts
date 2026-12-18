/**
 * The "live today" layer of the workspace calendar.
 *
 * It reads the merged ParlVu live endpoint through the workspace API binding
 * and never talks to ParlVu directly, so the rights gate stays in the API
 * worker. The published House schedule is a separate layer: nothing here can
 * change it, and an unavailable live feed says so instead of guessing.
 */
import { readJsonBody } from '../../../src/http';
import { officialPlayerUrl } from '../../../src/parlvu/official-url';
import { workspaceApiRequestResolved, type WorkspaceApiEnv } from './workspace-api.server';
import type { CalendarLive, LiveSession, LiveStatus } from './calendar-live';

export {
  displayStatus,
  liveCopy,
  type CalendarLive,
  type LiveSession,
  type LiveStatus,
} from './calendar-live';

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
  if (!id || !title || !playerUrl || !state) return null;
  if (venue === undefined || scheduledStartAt === undefined || actualStartAt === undefined || actualEndAt === undefined) return null;
  return { id, title, venue, scheduledStartAt, actualStartAt, actualEndAt, status: state,
    live: row.live === true, stale: row.stale === true, playerUrl };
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
export async function loadCalendarLive(env: WorkspaceApiEnv, workspaceId: string): Promise<CalendarLive> {
  const request = await workspaceApiRequestResolved(env, workspaceId);
  if (!request) return { state: 'unavailable' };
  try {
    const response = await request('/api/parlvu/live');
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      return { state: 'unavailable' };
    }
    return mapLiveResponse(await readJsonBody(response, 256 * 1024));
  } catch {
    return { state: 'unavailable' };
  }
}
