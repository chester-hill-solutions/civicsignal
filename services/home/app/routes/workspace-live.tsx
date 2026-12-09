import { ExternalLink, Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createSearchParams } from '@chester-hill-solutions/search-params';
import { data, Link } from 'react-router';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, workspaceGate } from '../middleware.server';
import { languageFromParams, useAppLanguage } from '../root';
import {
  followAfterScroll, isSittingAnswer, minutes, newHighlightIds, shouldAutoScroll, torontoTime,
  wallClock, type SittingAnswer, type SittingHighlight, type SittingState,
} from '../parlvu-answer';
import { loadSittingAnswer } from '../parlvu-answer.server';
import type { Route } from './+types/workspace-live';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.parlvu')];

export const copy = {
  en: {
    title: 'Live proceedings',
    description: 'Follow a House of Commons sitting and read a captioned answer to what happened. Playback opens in the official ParlVu player.',
    panelTitle: 'What happened in the House?',
    panelDescription: 'Extractive passages from ParlVu captions, each with its timestamp and session. Unofficial until Hansard publishes.',
    dayNav: 'Choose a day',
    today: 'Today',
    yesterday: 'Yesterday',
    unavailable: 'The sitting answer is unavailable right now. Try again shortly.',
    noTitle: 'Sitting',
    sittingNo: (number: number) => `Sitting No. ${number}`,
    noSittingNo: 'Sitting number not listed',
    chamber: { house: 'House of Commons', committee: 'Committee', other: 'Other' },
    sessionTimes: (start: string, end: string) => `${start} to ${end}`,
    openPlayer: 'Open the official ParlVu player',
    openHansard: 'Open the official Hansard record',
    noPlayer: 'No validated ParlVu player link is available yet.',
    stateLabel: {
      live: 'Live',
      stalled: 'Captions stopped',
      ended: 'Awaiting Hansard',
      published: 'Published in Hansard',
      scheduled: 'Sitting listed',
      'not-sitting': 'No sitting listed yet',
      unknown: 'Status unknown',
    },
    state: {
      live: 'Live - ParlVu captions',
      liveBehind: (seconds: number) => `Live - ParlVu captions, ${seconds}s behind`,
      stalled: (stopped: string, checked: string) => `Captions stopped updating at ${stopped} (last seen ${checked})`,
      stalledNoStart: (checked: string) => `Captions have not started (checked ${checked})`,
      ended: (checked: string) => `Ended - awaiting Hansard - ParlVu is the only record so far (checked ${checked})`,
      published: (date: string) => `Hansard published ${date} - official record`,
      scheduled: (time: string) => `Sitting listed for ${time}. Captions will appear when it starts.`,
      notSitting: 'No sitting listed yet. This page updates when ParlVu lists one.',
      unknown: (checked: string) => `ParlVu could not be checked (checked ${checked}). No claim is made about this day.`,
    },
    coverage: (transcribed: number, audio: number, clock: string) => `Transcript coverage: ${transcribed} of ${audio} minutes of audio transcribed (to ${clock}).`,
    noCaptions: 'No captions transcribed yet.',
    partial: 'Partial transcript - not the complete sitting.',
    complete: 'Transcript covers the sitting audio.',
    liveEdge: (clock: string, behind: number | null) => behind === null ? `Transcript at ${clock}.` : `Transcript at ${clock}, ${behind}s behind live.`,
    highlights: 'Ranked passages',
    noPassages: 'No passages have been transcribed for this day. No claim is made.',
    noPassagesYet: 'Captions have not produced a passage yet. This page updates as they arrive.',
    following: 'Following new passages',
    paused: (count: number) => count > 0 ? `Paused - ${count} new passage${count === 1 ? '' : 's'}` : 'Paused - new passages will not scroll the list',
    resume: 'Resume following',
    pause: 'Pause following',
    reconnecting: 'Reconnecting to the answer...',
    new: 'New',
    provisional: 'Still being written',
    unofficialShort: 'ParlVu captions - unofficial',
    hansardPassage: 'Official Hansard passage',
    lowConfidence: 'Low confidence',
    disclaimer: 'ParlVu captions may contain errors and are not the official record.',
    noSummary: 'The answer is only the verbatim passages below; no summary is generated.',
  },
  fr: {
    title: 'Séance en direct',
    description: 'Suivez une séance de la Chambre des communes et lisez une réponse sous-titrée à ce qui s’est passé. La lecture s’ouvre dans le lecteur ParlVu officiel.',
    panelTitle: 'Que s’est-il passé à la Chambre?',
    panelDescription: 'Passages extraits des sous-titres ParlVu, chacun avec son horodatage et sa séance. Non officiel jusqu’à la publication du hansard.',
    dayNav: 'Choisir une journée',
    today: 'Aujourd’hui',
    yesterday: 'Hier',
    unavailable: 'La réponse sur la séance est indisponible pour le moment. Réessayez bientôt.',
    noTitle: 'Séance',
    sittingNo: (number: number) => `Séance n° ${number}`,
    noSittingNo: 'Numéro de séance non indiqué',
    chamber: { house: 'Chambre des communes', committee: 'Comité', other: 'Autre' },
    sessionTimes: (start: string, end: string) => `${start} à ${end}`,
    openPlayer: 'Ouvrir le lecteur ParlVu officiel',
    openHansard: 'Ouvrir le compte rendu officiel du hansard',
    noPlayer: 'Aucun lien validé vers le lecteur ParlVu n’est disponible pour le moment.',
    stateLabel: {
      live: 'En direct',
      stalled: 'Sous-titres arrêtés',
      ended: 'En attente du hansard',
      published: 'Publié au hansard',
      scheduled: 'Séance indiquée',
      'not-sitting': 'Aucune séance indiquée',
      unknown: 'Statut inconnu',
    },
    state: {
      live: 'En direct - sous-titres ParlVu',
      liveBehind: (seconds: number) => `En direct - sous-titres ParlVu, ${seconds} s de retard`,
      stalled: (stopped: string, checked: string) => `Les sous-titres ont cessé à ${stopped} (dernier vu ${checked})`,
      stalledNoStart: (checked: string) => `Les sous-titres n’ont pas commencé (vérifié ${checked})`,
      ended: (checked: string) => `Terminée - en attente du hansard - ParlVu est le seul compte rendu pour l’instant (vérifié ${checked})`,
      published: (date: string) => `Hansard publié le ${date} - compte rendu officiel`,
      scheduled: (time: string) => `Séance indiquée à ${time}. Les sous-titres apparaîtront au début.`,
      notSitting: 'Aucune séance n’est encore indiquée. Cette page se mettra à jour dès que ParlVu l’indiquera.',
      unknown: (checked: string) => `ParlVu n’a pas pu être vérifié (vérifié ${checked}). Aucune affirmation n’est faite sur cette journée.`,
    },
    coverage: (transcribed: number, audio: number, clock: string) => `Couverture : ${transcribed} de ${audio} minutes d’audio transcrites (jusqu’à ${clock}).`,
    noCaptions: 'Aucun sous-titre transcrit pour le moment.',
    partial: 'Transcription partielle - la séance n’est pas complète.',
    complete: 'La transcription couvre l’audio de la séance.',
    liveEdge: (clock: string, behind: number | null) => behind === null ? `Transcription à ${clock}.` : `Transcription à ${clock}, ${behind} s de retard sur le direct.`,
    highlights: 'Passages classés',
    noPassages: 'Aucun passage n’a été transcrit pour cette journée. Aucune affirmation n’est faite.',
    noPassagesYet: 'Les sous-titres n’ont pas encore produit de passage. Cette page se met à jour à mesure.',
    following: 'Suivi des nouveaux passages',
    paused: (count: number) => count > 0 ? `En pause - ${count} nouveau${count === 1 ? '' : 'x'} passage${count === 1 ? '' : 's'}` : 'En pause - les nouveaux passages ne feront pas défiler la liste',
    resume: 'Reprendre le suivi',
    pause: 'Mettre le suivi en pause',
    reconnecting: 'Reconnexion à la réponse...',
    new: 'Nouveau',
    provisional: 'En cours d’écriture',
    unofficialShort: 'Sous-titres ParlVu - non officiel',
    hansardPassage: 'Passage officiel du hansard',
    lowConfidence: 'Faible confiance',
    disclaimer: 'Les sous-titres ParlVu peuvent contenir des erreurs et ne constituent pas le compte rendu officiel.',
    noSummary: 'La réponse se limite aux passages verbatim ci-dessous; aucun résumé n’est généré.',
  },
} as const;

type Language = keyof typeof copy;

function dayHref(workspaceId: string, language: Language, date: string): string {
  const query = createSearchParams({ lang: language === 'fr' ? 'fr' : null, date }).toString();
  return `/workspaces/${encodeURIComponent(workspaceId)}/live${query ? `?${query}` : ''}`;
}

export async function loader({ context, url, params }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const env = context.get(appEnv);
  if (env.PARLVU_PREVIEW !== 'on') throw new Response(null, { status: 404, headers: gate.headers });
  const denied = featureDenial(context, 'workspace.parlvu');
  const date = url.searchParams.get('date') ?? 'today';
  if (denied) {
    return data({
      denied, workspaceId: params.workspaceId, workspaceName: gate.workspaceName,
      date, initial: null, initialEtag: null, unavailable: false,
    }, { headers: gate.headers });
  }
  const loaded = await loadSittingAnswer(env, params.workspaceId, { date });
  const initial = loaded.status === 'ok' ? loaded.answer : null;
  return data({
    denied: null, workspaceId: params.workspaceId, workspaceName: gate.workspaceName,
    date, initial, initialEtag: loaded.status === 'ok' ? loaded.etag : null,
    unavailable: loaded.status === 'unavailable',
  }, { headers: gate.headers });
}

export function headers({ loaderHeaders }: Route.HeadersArgs) {
  return loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${copy[languageFromParams(new URLSearchParams(location.search))].title} · CivicSignal` }];
}

function stateText(answer: SittingAnswer, state: SittingState, lastChecked: number, behind: number | null, language: Language): string {
  const t = copy[language];
  const checked = torontoTime(lastChecked);
  switch (state) {
    case 'live':
      return behind === null ? t.state.live : t.state.liveBehind(behind);
    case 'captions-stalled':
      return answer.captions.lastSegmentAt === null
        ? t.state.stalledNoStart(checked)
        : t.state.stalled(torontoTime(answer.captions.lastSegmentAt), checked);
    case 'ended-awaiting-hansard':
      return t.state.ended(checked);
    case 'hansard-published':
      return t.state.published(answer.hansard?.sittingDate ?? answer.date);
    case 'scheduled': {
      const session = answer.sessions.find((entry) => entry.channelKind === 'chamber') ?? answer.sessions[0];
      return t.state.scheduled(wallClock(session?.actualStartAt ?? session?.scheduledStartAt));
    }
    case 'not-sitting':
      return t.state.notSitting;
    default:
      return t.state.unknown(checked);
  }
}

function stateLabel(state: SittingState, language: Language) {
  const labels = copy[language].stateLabel;
  switch (state) {
    case 'live': return labels.live;
    case 'captions-stalled': return labels.stalled;
    case 'ended-awaiting-hansard': return labels.ended;
    case 'hansard-published': return labels.published;
    case 'scheduled': return labels.scheduled;
    case 'not-sitting': return labels['not-sitting'];
    default: return labels.unknown;
  }
}

const delay = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

function Highlight({ highlight, language, isNew }: { highlight: SittingHighlight; language: Language; isNew: boolean }) {
  const t = copy[language];
  return <li className="workspace-sitting-passage" data-new={isNew || undefined} data-provisional={highlight.provisional || undefined}>
    <header className="workspace-sitting-passage-head">
      <span className="workspace-sitting-rank">#{highlight.rank}</span>
      {highlight.source === 'parlvu' && highlight.startClock && highlight.seekUrl
        ? <a className="workspace-sitting-time" href={highlight.seekUrl} target="_blank" rel="noopener noreferrer"
            aria-label={`${t.openPlayer}: ${highlight.startClock}`}>
            <time dateTime={`PT${Math.floor((highlight.startMs ?? 0) / 1000)}S`}>{highlight.startClock}</time>
            <ExternalLink aria-hidden="true" size={12} />
          </a>
        : highlight.speaker ? <span className="workspace-sitting-speaker">{highlight.speaker}</span> : null}
      {isNew && <span className="workspace-sitting-new">{t.new}</span>}
      {highlight.provisional && <span className="workspace-sitting-provisional">{t.provisional}</span>}
    </header>
    <blockquote className="workspace-sitting-text">{highlight.text}</blockquote>
    <footer className="workspace-sitting-passage-foot">
      {highlight.source === 'parlvu'
        ? <span>{t.unofficialShort}</span>
        : <a href={highlight.citationUrl ?? '#'} target="_blank" rel="noopener noreferrer">{t.hansardPassage}<ExternalLink aria-hidden="true" size={12} /></a>}
      {highlight.confidence === 'low' && <span>{t.lowConfidence}</span>}
    </footer>
  </li>;
}

function StatusStrip({ answer, state, lastChecked, behind, connection, language }: {
  answer: SittingAnswer; state: SittingState; lastChecked: number; behind: number | null;
  connection: 'polling' | 'reconnecting'; language: Language;
}) {
  const t = copy[language];
  return <div className="workspace-sitting-status" data-state={state}>
    <span className="workspace-sitting-badge" role="status" aria-live="polite">{stateLabel(state, language)}</span>
    <span>{stateText(answer, state, lastChecked, behind, language)}</span>
    {connection === 'reconnecting' && <span className="workspace-sitting-reconnect">{t.reconnecting}</span>}
  </div>;
}

function CoverageBlock({ coverage, liveEdge, behind, language }: {
  coverage: SittingAnswer['coverage']; liveEdge: SittingAnswer['liveEdge']; behind: number | null; language: Language;
}) {
  const t = copy[language];
  const transcribed = minutes(coverage.transcribedSeconds);
  const audio = Math.max(transcribed, minutes(coverage.audioSeconds));
  const line = coverage.transcribedMs === 0 ? t.noCaptions
    : t.coverage(transcribed, audio, coverage.transcribedToClock ?? '—');
  return <>
    <p className="workspace-sitting-coverage">{line}</p>
    <p className="workspace-sitting-partial" data-complete={coverage.complete || undefined}>
      {coverage.complete ? t.complete : t.partial}
    </p>
    {liveEdge && <p className="workspace-sitting-edge">{t.liveEdge(liveEdge.clock, behind)}</p>}
  </>;
}

function AnswerLinks({ primary, hansard, language }: {
  primary: SittingAnswer['sessions'][number] | null; hansard: SittingAnswer['hansard']; language: Language;
}) {
  const t = copy[language];
  return <div className="workspace-sitting-links">
    {primary && <a href={primary.playerUrl} target="_blank" rel="noopener noreferrer">{t.openPlayer}<ExternalLink aria-hidden="true" size={13} /></a>}
    {hansard && <a href={hansard.citationUrl} target="_blank" rel="noopener noreferrer">{t.openHansard}<ExternalLink aria-hidden="true" size={13} /></a>}
    {!primary && !hansard && <span>{t.noPlayer}</span>}
  </div>;
}

function FollowBar({ following, unseen, onPause, onResume, language }: {
  following: boolean; unseen: number; onPause: () => void; onResume: () => void; language: Language;
}) {
  const t = copy[language];
  return <div className="workspace-sitting-follow" data-following={following || undefined}>
    <span>{following ? t.following : t.paused(unseen)}</span>
    {following
      ? <button type="button" className="workspace-sitting-follow-button" onClick={onPause}><Pause aria-hidden="true" size={13} />{t.pause}</button>
      : <button type="button" className="workspace-sitting-follow-button" onClick={onResume}><Play aria-hidden="true" size={13} />{t.resume}</button>}
  </div>;
}

function HighlightList({ highlights, newIds, language, listRef, onScroll }: {
  highlights: SittingHighlight[]; newIds: ReadonlySet<string>; language: Language;
  listRef: React.RefObject<HTMLOListElement | null>; onScroll: () => void;
}) {
  const t = copy[language];
  if (highlights.length === 0) return null;
  return <ol ref={listRef} className="workspace-sitting-highlights" role="log" aria-live="off"
    aria-label={t.highlights} onScroll={onScroll}>
    {highlights.map((highlight) => <Highlight key={highlight.id} highlight={highlight} language={language} isNew={newIds.has(highlight.id)} />)}
  </ol>;
}

interface PollResult {
  kind: 'updated' | 'not-modified' | 'error';
  etag: string | null;
  answer?: SittingAnswer;
  checkedAt?: number;
}

/** One bounded read of the Home proxy. The loop below owns connection state. */
async function pollSitting(input: {
  date: string; workspaceId: string; etag: string | null; signal: AbortSignal;
}): Promise<PollResult> {
  const query = createSearchParams({ date: input.date, ...(input.date === 'today' ? { wait: 20 } : {}) }).toString();
  const response = await fetch(`/workspaces/${encodeURIComponent(input.workspaceId)}/live/answer?${query}`, {
    headers: input.etag ? { 'If-None-Match': input.etag } : {},
    cache: 'no-store',
    signal: input.signal,
  });
  const etag = response.headers.get('etag');
  const checked = Number(response.headers.get('x-civicsignal-checked-at'));
  const checkedAt = Number.isFinite(checked) && checked > 0 ? checked : undefined;
  if (response.status === 304) return { kind: 'not-modified', etag, checkedAt };
  if (!response.ok) return { kind: 'error', etag };
  const body: unknown = await response.json();
  return isSittingAnswer(body)
    ? { kind: 'updated', etag, answer: body, checkedAt: body.checkedAt }
    : { kind: 'error', etag };
}

function SittingAnswerPanel({ initial, initialEtag, workspaceId, date, language }: {
  initial: SittingAnswer; initialEtag: string | null; workspaceId: string; date: string; language: Language;
}) {
  const t = copy[language];
  const [answer, setAnswer] = useState(initial);
  const [lastChecked, setLastChecked] = useState(initial.checkedAt);
  const [following, setFollowing] = useState(true);
  const [unseen, setUnseen] = useState(0);
  const [newIds, setNewIds] = useState<ReadonlySet<string>>(new Set());
  const [connection, setConnection] = useState<'polling' | 'reconnecting'>('polling');
  const [mounted, setMounted] = useState(false);
  const [now, setNow] = useState(initial.checkedAt);
  const [scrollTick, setScrollTick] = useState(0);
  const listRef = useRef<HTMLOListElement>(null);
  const followRef = useRef(true);
  const programmatic = useRef(false);
  const previousIds = useRef(initial.highlights.map((highlight) => highlight.id));
  const firstUpdate = useRef(true);
  const newTimer = useRef<number | null>(null);

  useEffect(() => { setMounted(true); }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let controller: AbortController | null = null;
    let etag = initialEtag;
    const isToday = date === 'today';
    const loop = async () => {
      while (!cancelled) {
        if (document.visibilityState === 'hidden') {
          await delay(5000);
          continue;
        }
        controller = new AbortController();
        try {
          const result = await pollSitting({ date, workspaceId, etag, signal: controller.signal });
          if (cancelled) return;
          if (result.etag) etag = result.etag;
          if (result.kind === 'error') {
            setConnection('reconnecting');
            await delay(10_000);
            continue;
          }
          if (result.kind === 'not-modified') {
            if (result.checkedAt) setLastChecked(result.checkedAt);
            setConnection('polling');
            if (!isToday) await delay(30_000);
            continue;
          }
          const body = result.answer;
          if (!body) {
            setConnection('reconnecting');
            await delay(10_000);
            continue;
          }
          const appeared = newHighlightIds(previousIds.current, body.highlights);
          previousIds.current = body.highlights.map((highlight) => highlight.id);
          setAnswer(body);
          setLastChecked(body.checkedAt);
          if (appeared.length) {
            setNewIds(new Set(appeared));
            setScrollTick((tick) => tick + 1);
            if (!followRef.current) setUnseen((count) => count + appeared.length);
            if (newTimer.current !== null) window.clearTimeout(newTimer.current);
            newTimer.current = window.setTimeout(() => setNewIds(new Set()), 30_000);
          }
          setConnection('polling');
          if (!isToday) await delay(30_000);
        } catch (error) {
          if (cancelled || (error instanceof DOMException && error.name === 'AbortError')) return;
          setConnection('reconnecting');
          await delay(5000);
        }
      }
    };
    void loop();
    return () => {
      cancelled = true;
      controller?.abort();
      if (newTimer.current !== null) window.clearTimeout(newTimer.current);
    };
  }, [date, workspaceId, initialEtag]);

  useEffect(() => {
    if (firstUpdate.current) { firstUpdate.current = false; return; }
    if (!following || !listRef.current) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!shouldAutoScroll({ following, reducedMotion: reduced, documentHidden: document.visibilityState === 'hidden' })) return;
    const el = listRef.current;
    programmatic.current = true;
    window.requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      window.setTimeout(() => { programmatic.current = false; }, 500);
    });
  }, [scrollTick, following]);

  const handleScroll = () => {
    if (programmatic.current || !listRef.current) return;
    const el = listRef.current;
    const next = followAfterScroll({
      following: followRef.current, scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight,
    });
    if (next === followRef.current) return;
    followRef.current = next;
    setFollowing(next);
    if (next) setUnseen(0);
  };

  const pause = () => {
    followRef.current = false;
    setFollowing(false);
  };

  const resume = () => {
    followRef.current = true;
    setFollowing(true);
    setUnseen(0);
    const el = listRef.current;
    if (!el) return;
    programmatic.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    window.setTimeout(() => { programmatic.current = false; }, 500);
  };

  const stale = mounted && now - lastChecked > 120_000;
  const effectiveState: SittingState = stale && answer.state === 'live' ? 'captions-stalled' : answer.state;
  const behind = mounted && answer.liveEdge?.at !== null && answer.liveEdge?.at !== undefined && answer.state === 'live'
    ? Math.max(0, Math.floor((now - answer.liveEdge.at) / 1000))
    : answer.behindSeconds;
  const primary = answer.sessions.find((session) => session.channelKind === 'chamber') ?? answer.sessions[0] ?? null;

  return <section className="workspace-sitting-panel" aria-labelledby="sitting-answer-title">
    <header className="workspace-sitting-panel-head">
      <h2 id="sitting-answer-title">{t.panelTitle}</h2>
      <p>{t.panelDescription}</p>
    </header>
    <p className="workspace-sitting-identity">
      <strong>{answer.title ?? t.noTitle}</strong>
      {' · '}{answer.sittingNumber === null ? t.noSittingNo : t.sittingNo(answer.sittingNumber)}
      {' · '}{t.chamber[answer.chamber]}
      {primary && <>{' · '}{t.sessionTimes(wallClock(primary.actualStartAt ?? primary.scheduledStartAt), wallClock(primary.actualEndAt))}</>}
    </p>
    <StatusStrip answer={answer} state={effectiveState} lastChecked={lastChecked} behind={behind}
      connection={connection} language={language} />
    <CoverageBlock coverage={answer.coverage} liveEdge={answer.liveEdge} behind={behind} language={language} />
    <p className="workspace-sitting-notice">{answer.notices[language]}</p>
    <AnswerLinks primary={primary} hansard={answer.hansard} language={language} />
    <FollowBar following={following} unseen={unseen} onPause={pause} onResume={resume} language={language} />
    <h3 className="workspace-sitting-highlights-title">{t.highlights}</h3>
    {answer.highlights.length === 0
      ? <p className="workspace-sitting-empty">{answer.state === 'live' ? t.noPassagesYet : t.noPassages}</p>
      : <HighlightList highlights={answer.highlights} newIds={newIds} language={language} listRef={listRef} onScroll={handleScroll} />}
    <p className="workspace-sitting-disclaimer">{t.disclaimer} {t.noSummary}</p>
  </section>;

}

export default function WorkspaceLive({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={t.title} language={language} />;
  return <section className="workspace-surface" aria-labelledby="parlvu-live-title">
    <header className="workspace-surface-header">
      <div>
        <h1 id="parlvu-live-title">{t.title}</h1>
        <p className="workspace-surface-description">{t.description}</p>
      </div>
      <nav className="workspace-sitting-day-nav" aria-label={t.dayNav}>
        <Link to={dayHref(loaderData.workspaceId, language, 'today')} aria-current={loaderData.date === 'today' ? 'page' : undefined}>{t.today}</Link>
        <Link to={dayHref(loaderData.workspaceId, language, 'yesterday')} aria-current={loaderData.date === 'yesterday' ? 'page' : undefined}>{t.yesterday}</Link>
      </nav>
    </header>
    {loaderData.unavailable || !loaderData.initial
      ? <p className="workspace-sitting-unavailable">{t.unavailable}</p>
      : <SittingAnswerPanel initial={loaderData.initial} initialEtag={loaderData.initialEtag}
          workspaceId={loaderData.workspaceId} date={loaderData.date} language={language} />}
  </section>;
}
