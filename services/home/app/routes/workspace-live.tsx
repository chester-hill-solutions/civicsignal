import { ExternalLink } from 'lucide-react';
import { data } from 'react-router';
import { isValidSessionId, type ParlvuCaptionLanguage } from '../../../../src/parlvu/captions';
import type { CaptionReadState } from '../../../../src/parlvu/captions.server';
import { isoDate, torontoDate } from '../../../../src/parlvu/discovery.server';
import { officialPlayerUrl } from '../../../../src/parlvu/official-url';
import { readParlvuLiveSessions } from '../../../../src/parlvu/store.server';
import { readWorkspaceCalendar } from '../../../../src/web/workspace-calendar';
import { nextSittingDate } from '../workspace-copy';
import { loadParlvuPublic, type ParlvuPublicSession } from './parlvu-public.server';
import { appEnv, type AppEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, workspaceGate } from '../middleware.server';
import { optionalProcurementStore } from '../procurement-env.server';
import { ParlvuMarkPanel } from '../parlvu-marks-panel';
import { TranscriptPanel, type TranscriptSession } from '../parlvu-transcript';
import { liveCopy, liveState } from '../calendar-live';
import { loadSittingAnswer } from '../parlvu-answer.server';
import type { SittingAnswer } from '../parlvu-answer';
import { SittingAnswerPanel } from '../workspace-sitting-answer';
import { languageFromParams, useAppLanguage } from '../root';
import type { Route } from './+types/workspace-live';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.parlvu')];

export const copy = {
  en: {
    title: 'Live proceedings',
    description: 'Follow a live House of Commons sitting or committee meeting. Playback opens in the official ParlVu player; the transcript is machine-generated and unofficial.',
    player: 'Official playback',
    openPlayer: 'Open the official ParlVu player',
    noPlayer: 'No validated ParlVu player link is available yet.',
    identity: 'Session details',
    session: 'Session',
    channel: 'Channel',
    date: 'Date',
    status: 'Status',
    notDiscovered: 'Not discovered yet',
    offline: 'Offline',
    offlineBody: 'No sitting is live right now.',
    nextSitting: (date: string) => `Next sitting: ${date}.`,
    nextSittingUnknown: 'The next sitting date is not available.',
    discoveryNote: 'The session, channel and date appear here once a live session is discovered. An empty live list does not mean the House is not sitting.',
    transcript: 'Session transcript',
    noSession: 'No live session is indexed right now. The transcript panel still reports its own state instead of claiming there were no proceedings.',
    channels: { chamber: 'House of Commons', committee: 'Committee', joint: 'Joint committee', other: 'Proceedings' },
  },
  fr: {
    title: 'Séance en direct',
    description: 'Suivez une séance de la Chambre des communes ou une réunion de comité en direct. La lecture s’ouvre dans le lecteur ParlVu officiel; la transcription est automatique et non officielle.',
    player: 'Lecture officielle',
    openPlayer: 'Ouvrir le lecteur ParlVu officiel',
    noPlayer: 'Aucun lien validé vers le lecteur ParlVu n’est disponible pour le moment.',
    identity: 'Détails de la séance',
    session: 'Séance',
    channel: 'Canal',
    date: 'Date',
    status: 'Statut',
    notDiscovered: 'Pas encore détecté',
    offline: 'Hors ligne',
    offlineBody: 'Aucune séance n’est en direct pour le moment.',
    nextSitting: (date: string) => `Prochaine séance : ${date}.`,
    nextSittingUnknown: 'La date de la prochaine séance n’est pas disponible.',
    discoveryNote: 'La séance, le canal et la date apparaîtront ici dès qu’une séance en direct sera détectée. Une liste vide ne signifie pas que la Chambre ne siège pas.',
    transcript: 'Transcription de la séance',
    noSession: 'Aucune séance en direct n’est indexée pour le moment. Le panneau de transcription indique son propre état au lieu d’affirmer qu’il n’y a pas eu de délibérations.',
    channels: { chamber: 'Chambre des communes', committee: 'Comité', joint: 'Comité mixte', other: 'Délibérations' },
  },
};

type Language = keyof typeof copy;

interface LiveShellData {
  denied: ReturnType<typeof featureDenial>;
  workspaceId: string;
  workspaceName: string | null;
  playerUrl: string | null;
  session: ParlvuPublicSession | null;
  read: CaptionReadState;
  toggle: ParlvuCaptionLanguage[];
  activeTrack: ParlvuCaptionLanguage | null;
  timelineStartMs: number | null;
  nowMs: number;
  answer: SittingAnswer | null;
  answerEtag: string | null;
  answerUnavailable: boolean;
  answerDate: string;
  /** The next published House sitting date, or null when the calendar has none. */
  nextSitting: string | null;
}

function emptyRead(): { read: CaptionReadState; toggle: ParlvuCaptionLanguage[] } {
  return { read: { state: 'not-available', tracks: [] }, toggle: [] };
}

/**
 * The requested session id, or today's first live-index row. A caption-only
 * session is resolved directly by `loadParlvuPublic` from CAPTIONS_DB, so this
 * function only needs the id, not a live-index row.
 */
async function resolveSessionId(
  db: D1Database | null,
  requested: string | null,
  now: number,
): Promise<string | null> {
  if (requested !== null) return requested;
  if (!db) return null;
  try {
    const today = await readParlvuLiveSessions(db, isoDate(torontoDate(now)), now);
    return today.sessions[0]?.id ?? null;
  } catch {
    return null;
  }
}

async function loadAnswer(env: AppEnv, workspaceId: string, date: string) {
  const loaded = await loadSittingAnswer(env, workspaceId, { date });
  return {
    answer: loaded.status === 'ok' ? loaded.answer : null,
    answerEtag: loaded.status === 'ok' ? loaded.etag : null,
    answerUnavailable: loaded.status === 'unavailable',
  };
}

/** The optional player/session overrides, validated before any read. */
function parseLiveRequest(url: URL, headers: Headers): { requestedPlayer: string | null; requestedSession: string | null } {
  const player = url.searchParams.get('player');
  const requestedPlayer = player === null ? null : officialPlayerUrl(player);
  if (player !== null && requestedPlayer === null) throw new Response(null, { status: 400, headers });
  const requestedSession = url.searchParams.get('session');
  if (requestedSession !== null && !isValidSessionId(requestedSession)) {
    throw new Response(null, { status: 400, headers });
  }
  return { requestedPlayer, requestedSession };
}

async function liveShellData(
  env: AppEnv,
  gate: ReturnType<typeof workspaceGate>,
  workspaceId: string,
  url: URL,
): Promise<LiveShellData> {
  const { requestedPlayer, requestedSession } = parseLiveRequest(url, gate.headers);
  const answerDate = url.searchParams.get('date') ?? 'today';
  const { answer, answerEtag, answerUnavailable } = await loadAnswer(env, workspaceId, answerDate);
  const now = Date.now();
  const nextSitting = nextSittingDate(week => readWorkspaceCalendar({ week, now: new Date(now) }));
  const sessionId = await resolveSessionId(optionalProcurementStore(env), requestedSession, now);
  const surface = sessionId === null
    ? null
    : await loadParlvuPublic(env, { sessionId, uiLanguage: languageFromParams(url.searchParams) }, {
        requestedLanguage: url.searchParams.get('track'),
        now,
      });
  const fallback = emptyRead();
  return {
    denied: null,
    workspaceId,
    workspaceName: gate.workspaceName,
    playerUrl: requestedPlayer ?? surface?.session?.playerUrl ?? null,
    session: surface?.session ?? null,
    read: surface?.read ?? fallback.read,
    toggle: surface?.toggle ?? fallback.toggle,
    activeTrack: surface?.activeTrack ?? null,
    timelineStartMs: surface?.timelineStartMs ?? null,
    nowMs: now,
    answer, answerEtag, answerUnavailable, answerDate, nextSitting,
  };
}

export async function loader({ context, url, params }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const env = context.get(appEnv);
  if (env.PARLVU_PREVIEW !== 'on') throw new Response(null, { status: 404, headers: gate.headers });
  const answerDate = url.searchParams.get('date') ?? 'today';
  const denied = featureDenial(context, 'workspace.parlvu');
  if (denied) {
    return data({
      denied, workspaceId: params.workspaceId, workspaceName: gate.workspaceName, playerUrl: null,
      session: null, ...emptyRead(), activeTrack: null, timelineStartMs: null, nowMs: Date.now(),
      answer: null, answerEtag: null, answerUnavailable: false, answerDate, nextSitting: null,
    } satisfies LiveShellData, { headers: gate.headers });
  }
  return data(await liveShellData(env, gate, params.workspaceId, url), { headers: gate.headers });
}

export function headers({ loaderHeaders }: Route.HeadersArgs) {
  return loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${copy[languageFromParams(new URLSearchParams(location.search))].title} · CivicSignal` }];
}

function stripState(session: ParlvuPublicSession | null, language: Language): string {
  if (session === null) return liveCopy[language].empty;
  const state = liveState(session);
  if (state === 'live') return liveCopy[language].state.live;
  if (state === 'ended-awaiting-hansard') return liveCopy[language].state.ended;
  if (state === 'hansard-published') return liveCopy[language].state.published;
  return liveCopy[language].state.unknown;
}

/** Keeps the session-to-mark prop mapping out of the page component's complexity budget. */
function LiveMarkMoment({ workspaceId, session, timelineStartMs, nowMs, language }: {
  workspaceId: string;
  session: ParlvuPublicSession | null;
  timelineStartMs: number | null;
  nowMs: number;
  language: Language;
}) {
  return <ParlvuMarkPanel workspaceId={workspaceId} sessionId={session?.id ?? null}
    timelineStartMs={timelineStartMs} mediaStartAt={session?.mediaStartAt ?? null}
    nowMs={nowMs} uiLanguage={language} />;
}

export default function WorkspaceLive({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={t.title} language={language} />;
  const session = loaderData.session;
  const transcriptSession: TranscriptSession = session === null
    ? { status: 'unknown', live: false, stale: true, actualEndAt: null, hansard: null }
    : {
        status: session.status, live: session.live, stale: session.stale,
        actualEndAt: session.actualEndAt, hansard: session.hansard,
      };
  const date = session === null ? null : new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeZone: 'America/Toronto',
  }).format(new Date(`${session.eventDate}T12:00:00Z`));
  // No realtime transport exists on this surface yet, so a stale or absent
  // signal is Offline, not a fabricated Reconnecting state.
  const isLive = session !== null && liveState(session) === 'live';
  const nextSitting = loaderData.nextSitting === null ? null : new Intl.DateTimeFormat(
    language === 'fr' ? 'fr-CA' : 'en-CA', { dateStyle: 'long', timeZone: 'America/Toronto' },
  ).format(new Date(`${loaderData.nextSitting}T12:00:00Z`));
  const identityRows = [
    { key: 'session', label: t.session, value: session?.title ?? t.notDiscovered },
    { key: 'channel', label: t.channel, value: session === null ? t.notDiscovered : t.channels[session.channelKind] },
    { key: 'date', label: t.date, value: date ?? t.notDiscovered },
    { key: 'status', label: t.status, value: stripState(session, language) },
  ] as const;
  return <section className="workspace-surface" aria-labelledby="parlvu-live-title">
    <header className="workspace-surface-header"><div>
      <h1 id="parlvu-live-title">{t.title}</h1>
      <p className="workspace-surface-description">{t.description}</p>
    </div></header>
    {!isLive && <section className="workspace-live-offline" aria-labelledby="parlvu-offline-title">
      <h2 id="parlvu-offline-title">{t.offline}</h2>
      <p>{t.offlineBody}</p>
      <p className="workspace-live-next-sitting">{nextSitting ? t.nextSitting(nextSitting) : t.nextSittingUnknown}</p>
    </section>}
    <SittingAnswerPanel initial={loaderData.answer} initialEtag={loaderData.answerEtag}
      workspaceId={loaderData.workspaceId} date={loaderData.answerDate}
      language={language} unavailable={loaderData.answerUnavailable} />
    <section className="workspace-section" aria-labelledby="parlvu-player-title">
      <h2 id="parlvu-player-title">{t.player}</h2>
      {loaderData.playerUrl
        ? <a href={loaderData.playerUrl} target="_blank" rel="noopener noreferrer">{t.openPlayer}<ExternalLink aria-hidden="true" size={13} /></a>
        : <p>{t.noPlayer}</p>}
    </section>
    <section className="workspace-section" aria-labelledby="parlvu-identity-title">
      <h2 id="parlvu-identity-title">{t.identity}</h2>
      <dl>
        {identityRows.map(row => <div key={row.key}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}
      </dl>
      {session === null && <p className="muted">{t.discoveryNote}</p>}
    </section>
    <LiveMarkMoment workspaceId={loaderData.workspaceId} session={session}
      timelineStartMs={loaderData.timelineStartMs} nowMs={loaderData.nowMs} language={language} />
    <section className="workspace-section" aria-labelledby="parlvu-transcript-section-title">
      <h2 id="parlvu-transcript-section-title">{t.transcript}</h2>
      {session === null && <p className="muted">{t.noSession}</p>}
      <TranscriptPanel read={loaderData.read} toggle={loaderData.toggle} activeTrack={loaderData.activeTrack}
        playerUrl={loaderData.playerUrl} session={transcriptSession}
        timelineStartMs={loaderData.timelineStartMs} nowMs={loaderData.nowMs} uiLanguage={language} />
    </section>
  </section>;
}
