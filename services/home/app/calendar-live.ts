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

/**
 * What the pill may say. A 'live' row whose page signal is over a minute old
 * (`live: false`) is never shown as live; it falls back to the unknown label,
 * with the stale marker beside it.
 */
export function displayStatus(session: Pick<LiveSession, 'status' | 'live'>): LiveStatus {
  return session.status === 'live' && !session.live ? 'unknown' : session.status;
}
