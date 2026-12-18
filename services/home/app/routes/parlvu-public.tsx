import { ExternalLink } from 'lucide-react';
import { data } from 'react-router';
import { isValidSessionId, type ParlvuCaptionLanguage } from '../../../../src/parlvu/captions';
import { appEnv } from '../env.server';
import { displayStatus } from '../calendar-live';
import { TranscriptPanel, type TranscriptSession } from '../parlvu-transcript';
import { CivicSignalShell, useAppLanguage } from '../root';
import { sourceTitle } from '../session-title';
import { loadParlvuPublic, type ParlvuPublicData } from './parlvu-public.server';
import type { Route } from './+types/parlvu-public';

/**
 * The HTML half of the one public ParlVu caption surface. It renders the
 * official player link-out and the transcript; it never embeds playback and
 * never serves media.
 */

export const copy = {
  en: {
    title: 'ParlVu proceedings',
    description: 'Read the machine transcript of a House of Commons sitting or committee meeting. Playback and seeking belong to the official ParlVu player.',
    session: 'Session',
    channel: 'Channel',
    venue: 'Location',
    date: 'Date',
    player: 'Official playback',
    openPlayer: 'Open the official ParlVu player',
    noPlayer: 'No validated official player link is available for this session.',
    noSession: 'This session is not in the live index right now. Any transcript below is still shown; an absent index row is not a statement that there were no proceedings.',
    source: 'Session metadata from ParlVu. The transcript is generated from ParlVu audio.',
    statusLabel: 'Status',
    parlvuHome: 'Open ParlVu',
    unofficial: 'Machine transcripts are unofficial. Hansard is the official record.',
    channels: { chamber: 'House of Commons', committee: 'Committee', joint: 'Joint committee', other: 'Proceedings' },
    status: { live: 'Live', adjourned: 'Adjourned', unknown: 'Status unknown' },
  },
  fr: {
    title: 'Délibérations ParlVu',
    description: 'Lisez la transcription automatique d’une séance de la Chambre des communes ou d’une réunion de comité. La lecture et le déplacement appartiennent au lecteur ParlVu officiel.',
    session: 'Séance',
    channel: 'Canal',
    venue: 'Endroit',
    date: 'Date',
    player: 'Lecture officielle',
    openPlayer: 'Ouvrir le lecteur ParlVu officiel',
    noPlayer: 'Aucun lien officiel validé vers le lecteur n’est disponible pour cette séance.',
    noSession: 'Cette séance n’est pas dans l’index en direct pour le moment. Toute transcription ci-dessous demeure affichée; une ligne absente ne signifie pas qu’il n’y a pas eu de délibérations.',
    source: 'Métadonnées de séance provenant de ParlVu. La transcription est générée à partir de l’audio de ParlVu.',
    statusLabel: 'Statut',
    parlvuHome: 'Ouvrir ParlVu',
    unofficial: 'Les transcriptions automatiques ne sont pas officielles. Le hansard est le compte rendu officiel.',
    channels: { chamber: 'Chambre des communes', committee: 'Comité', joint: 'Comité mixte', other: 'Délibérations' },
    status: { live: 'En direct', adjourned: 'Ajournée', unknown: 'Statut inconnu' },
  },
} as const;

export async function loader({ context, params, request }: Route.LoaderArgs) {
  const sessionId = (() => {
    try {
      return decodeURIComponent(params.sessionId);
    } catch {
      return '';
    }
  })();
  if (!isValidSessionId(sessionId)) throw new Response(null, { status: 404 });
  const uiLanguage = params.lang === 'fr' ? 'fr' : 'en';
  const track = new URL(request.url).searchParams.get('track');
  const result = await loadParlvuPublic(context.get(appEnv), { sessionId, uiLanguage }, { requestedLanguage: track });
  return data(result);
}

export function headers() {
  return { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=60' };
}

export function meta({ params }: Route.MetaArgs) {
  const language = params.lang === 'fr' ? 'fr' : 'en';
  return [{ title: `${copy[language].title} · CivicSignal` }];
}

function sessionShape(value: ParlvuPublicData): TranscriptSession {
  if (!value.session) return { status: 'unknown', live: false, stale: true, actualEndAt: null, hansard: null };
  return {
    status: value.session.status,
    live: value.session.live,
    stale: value.session.stale,
    actualEndAt: value.session.actualEndAt,
    hansard: value.session.hansard,
  };
}

export default function ParlvuPublic({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  const session = loaderData.session;
  const track = loaderData.activeTrack as ParlvuCaptionLanguage | null;
  const date = session === null ? null : new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeZone: 'America/Toronto',
  }).format(new Date(`${session.eventDate}T12:00:00Z`));
  // The session title is English source data (the live index or the capture
  // run). A French page marks that switch; it never invents a translation.
  const title = sourceTitle(session?.title ?? null, language, t.title);
  return <CivicSignalShell>
    <div className="workspace-surface parlvu-public-surface">
      <header className="workspace-surface-header"><div>
        <h1>{title}</h1>
        <p className="workspace-surface-description">{t.description}</p>
      </div></header>
      <section className="workspace-section" aria-label={t.session}>
        <dl className="workspace-transcript-meta">
          <div><dt>{t.session}</dt><dd>{loaderData.match.sessionId}</dd></div>
          {date && <div><dt>{t.date}</dt><dd><time dateTime={session?.eventDate}>{date}</time></dd></div>}
          {session && <div><dt>{t.channel}</dt><dd>{t.channels[session.channelKind]}</dd></div>}
          {session?.venue && <div><dt>{t.venue}</dt><dd>{session.venue}</dd></div>}
          {session && <div><dt>{t.statusLabel}</dt><dd>{t.status[displayStatus(session)]}</dd></div>}
        </dl>
        {session?.playerUrl
          ? <a href={session.playerUrl} target="_blank" rel="noopener noreferrer">
              {t.openPlayer}<ExternalLink aria-hidden="true" size={13} />
            </a>
          : <p>{t.noPlayer}</p>}
        {session === null && <p>{t.noSession}</p>}
      </section>
      <TranscriptPanel read={loaderData.read} toggle={loaderData.toggle} activeTrack={track}
        playerUrl={session?.playerUrl ?? null} session={sessionShape(loaderData)}
        timelineStartMs={loaderData.timelineStartMs} nowMs={loaderData.nowMs} uiLanguage={language} />
      <footer className="workspace-section">
        <p className="workspace-surface-description">{t.unofficial}</p>
        <p className="workspace-surface-description">{t.source}</p>
        <p><a href="https://parlvu.parl.gc.ca/" target="_blank" rel="noopener noreferrer">{t.parlvuHome}<ExternalLink aria-hidden="true" size={13} /></a></p>
      </footer>
    </div>
  </CivicSignalShell>;
}
