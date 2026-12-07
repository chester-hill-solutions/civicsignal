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
import { workspaceApiRequest, type WorkspaceApiEnv } from './workspace-api.server';

export type LiveStatus = 'live' | 'adjourned' | 'unknown';

export interface LiveSession {
  id: string;
  title: string;
  venue: string | null;
  scheduledStartAt: string | null;
  actualStartAt: string | null;
  actualEndAt: string | null;
  status: LiveStatus;
  /** The API's freshness flag: a stale live signal is not presented as live. */
  live: boolean;
  stale: boolean;
  playerUrl: string;
}

export type CalendarLive = { state: 'unavailable' } | { state: 'ready'; sessions: LiveSession[] };

/** Bilingual copy for the live layer; the route owns layout, this owns words. */
export const liveCopy = {
  en: {
    title: "Today's live proceedings",
    source: 'From the ParlVu live feed. This is not the published House schedule above.',
    unavailable: 'Live information is unavailable right now. The published schedule above is unaffected.',
    empty: 'No live proceedings are listed today.',
    venue: 'Location',
    venueUnknown: 'Location not listed',
    scheduledStart: 'Scheduled start',
    actualStart: 'Actual start',
    actualEnd: 'Actual end',
    notListed: 'Not listed',
    watch: 'Watch on ParlVu',
    openEvent: 'Open the official ParlVu event page',
    stale: 'Last update is over a minute old',
    status: { live: 'Live', adjourned: 'Adjourned', unknown: 'Status unknown' },
  },
  fr: {
    title: 'Séances en direct aujourd’hui',
    source: 'Provenant du fil en direct de ParlVu. Ce n’est pas le calendrier publié de la Chambre ci-dessus.',
    unavailable: 'Les renseignements en direct sont indisponibles pour le moment. Le calendrier publié ci-dessus n’est pas touché.',
    empty: 'Aucune séance en direct n’est indiquée aujourd’hui.',
    venue: 'Endroit',
    venueUnknown: 'Endroit non indiqué',
    scheduledStart: 'Début prévu',
    actualStart: 'Début réel',
    actualEnd: 'Fin réelle',
    notListed: 'Non indiqué',
    watch: 'Regarder sur ParlVu',
    openEvent: 'Ouvrir la page officielle de l’événement ParlVu',
    stale: 'La dernière mise à jour date de plus d’une minute',
    status: { live: 'En direct', adjourned: 'Ajournée', unknown: 'Statut inconnu' },
  },
} as const;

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
 * What the pill may say. A 'live' row whose page signal is over a minute old
 * (`live: false`) is never shown as live; it falls back to the unknown label,
 * with the stale marker beside it.
 */
export function displayStatus(session: Pick<LiveSession, 'status' | 'live'>): LiveStatus {
  return session.status === 'live' && !session.live ? 'unknown' : session.status;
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
  const request = workspaceApiRequest(env, workspaceId);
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
