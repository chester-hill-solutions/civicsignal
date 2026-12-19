/**
 * Client-safe shapes, copy and state rules for the calendar live layer.
 *
 * Kept out of `calendar-live.server.ts` so the route component can import them
 * without pulling a server-only module into the browser bundle.
 */

export type LiveStatus = 'live' | 'adjourned' | 'unknown';

/**
 * The four user-facing states. Hansard wins because it is the official record;
 * a stale page signal is never allowed to stay "live".
 */
export type LiveState = 'live' | 'ended-awaiting-hansard' | 'hansard-published' | 'unknown';

export interface LiveHansardEdition {
  chamber: 'house' | 'senate';
  sittingId: string;
  sittingDate: string;
  language: 'en' | 'fr';
  citationUrl: string;
}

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
  /** Epoch milliseconds of the last fresh page signal; used by the source strip. */
  lastSeenAt: number;
  /** The Hansard edition once published; null while ParlVu is the only record. */
  hansard: LiveHansardEdition | null;
}

export type CalendarLive = { state: 'unavailable' } | { state: 'ready'; sessions: LiveSession[] };

/** Bilingual copy for the live layer; the route owns layout, this owns words. */
export const liveCopy = {
  en: {
    title: "Today's live proceedings",
    source: 'ParlVu live feed, separate from the published schedule.',
    unavailable: 'Live information is unavailable right now. The published schedule above is unaffected.',
    empty: 'No live proceedings are listed today.',
    emptyScheduled: 'The House is scheduled to sit today, but no live proceedings are listed yet.',
    venue: 'Location',
    venueUnknown: 'Location not listed',
    scheduledStart: 'Scheduled start',
    actualStart: 'Actual start',
    actualEnd: 'Actual end',
    notListed: 'Not listed',
    watch: 'Watch on ParlVu',
    captions: 'Caption page',
    openEvent: 'Open the official ParlVu event page',
    stale: 'Last update is over a minute old',
    checked: 'checked',
    status: { live: 'Live', adjourned: 'Adjourned', unknown: 'Status unknown' },
    state: {
      live: 'Live - ParlVu feed',
      ended: 'Ended - awaiting Hansard - ParlVu is the only record so far',
      published: 'Hansard published',
      official: 'official record',
      unknown: 'ParlVu feed - status unknown',
      onlyRecord: 'ParlVu is the only record so far',
      feed: 'ParlVu feed',
    },
    stateLabel: {
      live: 'Live',
      'ended-awaiting-hansard': 'Ended · Awaiting Hansard',
      'hansard-published': 'Published in Hansard',
      unknown: 'Status unknown',
    },
    hansardOpen: 'Hansard record',
    timezone: 'Times and checks in Ottawa time (Eastern).',
    retry: 'Retry',
    retryLive: 'Retry live information',
  },
  fr: {
    title: 'Séances en direct aujourd’hui',
    source: 'Fil en direct de ParlVu, distinct du calendrier publié.',
    unavailable: 'Les renseignements en direct sont indisponibles pour le moment. Le calendrier publié ci-dessus n’est pas touché.',
    empty: 'Aucune séance en direct n’est indiquée aujourd’hui.',
    emptyScheduled: 'La Chambre siège aujourd’hui, mais aucune séance en direct n’est encore indiquée.',
    venue: 'Endroit',
    venueUnknown: 'Endroit non indiqué',
    scheduledStart: 'Début prévu',
    actualStart: 'Début réel',
    actualEnd: 'Fin réelle',
    notListed: 'Non indiqué',
    watch: 'Regarder sur ParlVu',
    captions: 'Page des sous-titres',
    openEvent: 'Ouvrir la page officielle de l’événement ParlVu',
    stale: 'La dernière mise à jour date de plus d’une minute',
    checked: 'vérifié',
    status: { live: 'En direct', adjourned: 'Ajournée', unknown: 'Statut inconnu' },
    state: {
      live: 'En direct - fil ParlVu',
      ended: 'Terminée - en attente du hansard - ParlVu est le seul compte rendu pour l’instant',
      published: 'Hansard publié le',
      official: 'compte rendu officiel',
      unknown: 'Fil ParlVu - statut inconnu',
      onlyRecord: 'ParlVu est le seul compte rendu pour l’instant',
      feed: 'Fil ParlVu',
    },
    stateLabel: {
      live: 'En direct',
      'ended-awaiting-hansard': 'Terminée · en attente du hansard',
      'hansard-published': 'Publié au hansard',
      unknown: 'Statut inconnu',
    },
    hansardOpen: 'Compte rendu du hansard',
    timezone: 'Heures et vérifications à l’heure d’Ottawa (Est).',
    retry: 'Réessayer',
    retryLive: 'Réessayer les renseignements en direct',
  },
} as const;

/**
 * What the pill may say. A 'live' row whose page signal is over a minute old
 * (`live: false`) is never shown as live; it falls back to the unknown label,
 * with the stale marker beside it. A Hansard-published row is never live.
 */
export function displayStatus(session: Pick<LiveSession, 'status' | 'live'> & { hansard?: LiveSession['hansard'] }): LiveStatus {
  if (session.hansard) return 'unknown';
  return session.status === 'live' && !session.live ? 'unknown' : session.status;
}

/** The four-state model behind the pill and the persistent source strip. */
export function liveState(session: Pick<LiveSession, 'status' | 'live' | 'stale' | 'actualEndAt' | 'hansard'>): LiveState {
  if (session.hansard) return 'hansard-published';
  if (session.status === 'live' && session.live && !session.stale) return 'live';
  if (session.status === 'adjourned' || session.actualEndAt) return 'ended-awaiting-hansard';
  return 'unknown';
}

/** True when the published House calendar shows a sitting on the date. */
export function houseSittingOn(days: ReadonlyArray<{ date: string; house: string }>, date: string): boolean {
  const day = days.find((entry) => entry.date === date);
  return day?.house === 'scheduled' || day?.house === 'tabling';
}
