import { ExternalLink } from 'lucide-react';
import { useEffect, useReducer, useRef, useState } from 'react';
import {
  activeSegmentIndex,
  formatClock,
  followReducer,
  scrollTarget,
  type ParlvuCaptionLanguage,
  type ParlvuCaptionSegment,
} from '../../../src/parlvu/captions';
import type { CaptionReadState } from '../../../src/parlvu/captions.server';
import { liveCopy, liveState, displayStatus, type LiveStatus } from './calendar-live';

/**
 * The transcript panel shared by the workspace live route and the public
 * ParlVu surface. It renders data only: playback, seeking and restreaming stay
 * with the official ParlVu player.
 */

export interface TranscriptOfficialRecord {
  chamber: 'house' | 'senate';
  sittingId: string;
  sittingDate: string;
  language: 'en' | 'fr';
  citationUrl: string;
}

export interface TranscriptSession {
  status: LiveStatus;
  live: boolean;
  stale: boolean;
  actualEndAt: string | null;
  hansard: TranscriptOfficialRecord | null;
}

export const transcriptCopy = {
  en: {
    heading: 'Transcript',
    unofficial: 'Machine transcript - unofficial',
    officialNote: 'ParlVu audio transcribed automatically. This is not the official record; Hansard is.',
    follow: 'Following live',
    paused: 'Following paused',
    pause: 'Pause following',
    resume: 'Resume following',
    followHint: 'Scrolling the transcript pauses following. Use Resume following to catch up.',
    language: 'Transcript language',
    languageName: { en: 'English', fr: 'French', fl: 'Floor' },
    segmentLink: 'Open in the official ParlVu player at',
    coverage: {
      complete: 'Transcript covers the captured audio through',
      partial: 'Partial transcript - transcribed through',
      minutes: 'minutes transcribed',
      status: { pending: 'capture pending', running: 'capture running', complete: 'capture complete', failed: 'capture failed' },
    },
    notAvailable: {
      title: 'Transcript not available yet',
      body: 'No transcript has been published for this session. That does not mean there were no proceedings - open the official ParlVu player for the record of what was said.',
    },
    pending: {
      title: 'The transcript is being prepared',
      body: 'A transcript track exists and is still being written. Segments appear here as they arrive.',
    },
    failed: {
      title: 'The transcript could not be produced',
      body: 'Transcription stopped for this session. The official ParlVu player remains the record for playback.',
    },
    degraded: {
      title: 'The transcript is temporarily unavailable',
      body: 'The transcript could not be read right now. This is a storage problem, not a statement that there were no proceedings.',
    },
    official: {
      label: 'Official record',
      published: 'Hansard published',
      open: 'Open the official Hansard record',
      strip: 'Hansard is the official record of this sitting. The machine transcript below is secondary and unofficial.',
      unavailable: 'Hansard has published this sitting, but the citation link is unavailable.',
    },
  },
  fr: {
    heading: 'Transcription',
    unofficial: 'Transcription automatique - non officielle',
    officialNote: 'Audio de ParlVu transcrit automatiquement. Ce n\u2019est pas le compte rendu officiel; le hansard l\u2019est.',
    follow: 'Suivi en direct',
    paused: 'Suivi en pause',
    pause: 'Mettre le suivi en pause',
    resume: 'Reprendre le suivi',
    followHint: 'Faire défiler la transcription met le suivi en pause. Utilisez Reprendre le suivi pour rattraper.',
    language: 'Langue de la transcription',
    languageName: { en: 'Anglais', fr: 'Français', fl: 'Parquet' },
    segmentLink: 'Ouvrir dans le lecteur ParlVu officiel à',
    coverage: {
      complete: 'La transcription couvre l\u2019audio capté jusqu\u2019à',
      partial: 'Transcription partielle - transcrite jusqu\u2019à',
      minutes: 'minutes transcrites',
      status: { pending: 'capture en attente', running: 'capture en cours', complete: 'capture terminée', failed: 'capture échouée' },
    },
    notAvailable: {
      title: 'Transcription pas encore disponible',
      body: 'Aucune transcription n\u2019a été publiée pour cette séance. Cela ne signifie pas qu\u2019il n\u2019y a pas eu de délibérations - ouvrez le lecteur ParlVu officiel pour le compte rendu de ce qui a été dit.',
    },
    pending: {
      title: 'La transcription est en préparation',
      body: 'Une piste de transcription existe et est en cours d\u2019écriture. Les segments apparaîtront ici au fur et à mesure.',
    },
    failed: {
      title: 'La transcription n\u2019a pas pu être produite',
      body: 'La transcription s\u2019est arrêtée pour cette séance. Le lecteur ParlVu officiel demeure le compte rendu pour la lecture.',
    },
    degraded: {
      title: 'La transcription est temporairement indisponible',
      body: 'La transcription n\u2019a pas pu être lue pour le moment. Il s\u2019agit d\u2019un problème de stockage, et non d\u2019une absence de délibérations.',
    },
    official: {
      label: 'Compte rendu officiel',
      published: 'Hansard publié le',
      open: 'Ouvrir le compte rendu officiel du hansard',
      strip: 'Le hansard est le compte rendu officiel de cette séance. La transcription automatique ci-dessous est secondaire et non officielle.',
      unavailable: 'Le hansard a publié cette séance, mais le lien de citation est indisponible.',
    },
  },
} as const;

type UiLanguage = keyof typeof transcriptCopy;

export interface TranscriptPanelProps {
  read: CaptionReadState;
  toggle?: ParlvuCaptionLanguage[];
  activeTrack: ParlvuCaptionLanguage | null;
  playerUrl: string | null;
  session: TranscriptSession;
  /** Epoch ms of the player timeline origin, when the session exposes one. */
  timelineStartMs: number | null;
  /** Server render time; the client keeps its own clock after hydration. */
  nowMs: number;
  uiLanguage: UiLanguage;
}

function SegmentList({ segments, playerUrl, language, following, timelineStartMs, nowMs, onUserScroll }: {
  segments: readonly ParlvuCaptionSegment[];
  playerUrl: string | null;
  language: UiLanguage;
  following: boolean;
  timelineStartMs: number | null;
  nowMs: number;
  onUserScroll: () => void;
}) {
  const t = transcriptCopy[language];
  const scrollRef = useRef<HTMLDivElement>(null);
  const autoScrolling = useRef(0);
  const [positionMs, setPositionMs] = useState(() => timelineStartMs === null ? 0 : Math.max(0, nowMs - timelineStartMs));
  const active = activeSegmentIndex(segments, positionMs);
  const target = scrollTarget(following ? 'following' : 'paused', active);

  useEffect(() => {
    if (target === null) return;
    const container = scrollRef.current;
    const list = container?.querySelector('ol');
    const item = list?.children.item(target);
    if (!container || !(item instanceof HTMLElement)) return;
    autoScrolling.current = Date.now();
    container.scrollTo({ top: item.offsetTop - 8, behavior: 'auto' });
  }, [target]);

  useEffect(() => {
    if (!following || timelineStartMs === null) return;
    setPositionMs(Math.max(0, Date.now() - timelineStartMs));
    const timer = window.setInterval(() => {
      setPositionMs(Math.max(0, Date.now() - timelineStartMs));
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [following, timelineStartMs]);

  return <div ref={scrollRef} className="parlvu-transcript-scroll"
    tabIndex={0}
    onWheel={onUserScroll}
    onTouchMove={onUserScroll}
    onKeyDown={(event) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) onUserScroll();
    }}
    onScroll={() => {
      if (Date.now() - autoScrolling.current > 150) onUserScroll();
    }}>
  <ol className="parlvu-transcript-list" aria-label={t.heading}>
    {segments.map((segment, index) => {
      const label = formatClock(segment.startMs);
      const href = playerUrl === null ? null : `${playerUrl}#t=${Math.floor(segment.startMs / 1_000)}`;
      return <li key={`${segment.startMs}-${index}`} className="parlvu-segment" aria-current={index === active ? 'true' : undefined}>
        <a className="parlvu-segment-time" href={href ?? undefined} target={href ? '_blank' : undefined}
          rel={href ? 'noopener noreferrer' : undefined} aria-disabled={href ? undefined : 'true'}
          aria-label={`${t.segmentLink} ${label}`}>
          <time dateTime={`PT${Math.floor(segment.startMs / 1_000)}S`}>{label}</time>
          {href && <ExternalLink aria-hidden="true" size={12} />}
        </a>
        <p>{segment.text}</p>
      </li>;
    })}
  </ol>
  </div>;
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return <div className="parlvu-transcript-empty" role="status">
    <p className="parlvu-transcript-empty-title">{title}</p>
    <p>{body}</p>
  </div>;
}

export function TranscriptPanel({ read, toggle = [], activeTrack, playerUrl, session, timelineStartMs, nowMs, uiLanguage }: TranscriptPanelProps) {
  const t = transcriptCopy[uiLanguage];
  const [follow, dispatch] = useReducer(followReducer, session.live ? 'following' : 'paused');
  const canToggle = toggle.length > 1;
  const state = liveState(session);

  const stateBlock = (() => {
    if (read.state === 'ready') return null;
    if (read.state === 'pending') return <EmptyState title={t.pending.title} body={t.pending.body} />;
    if (read.state === 'failed') return <EmptyState title={t.failed.title} body={t.failed.body} />;
    if (read.state === 'degraded') return <EmptyState title={t.degraded.title} body={t.degraded.body} />;
    return <EmptyState title={t.notAvailable.title} body={t.notAvailable.body} />;
  })();

  const official = session.hansard
    ? <section className="parlvu-official" aria-label={t.official.label}>
        <p className="parlvu-official-strip">
          <strong>{t.official.label}</strong> - {t.official.published}{' '}
          <time dateTime={session.hansard.sittingDate}>{session.hansard.sittingDate}</time>
        </p>
        {session.hansard.citationUrl
          ? <a href={session.hansard.citationUrl} target="_blank" rel="noopener noreferrer">
              {t.official.open}<ExternalLink aria-hidden="true" size={13} />
            </a>
          : <p>{t.official.unavailable}</p>}
        <p className="parlvu-official-note">{t.official.strip}</p>
      </section>
    : null;

  return <section className="parlvu-transcript" aria-labelledby="parlvu-transcript-title">
    <header className="parlvu-transcript-header">
      <div>
        <h2 id="parlvu-transcript-title">{t.heading}</h2>
        <p className="parlvu-transcript-caveat">{t.unofficial}</p>
      </div>
      {canToggle && <div className="parlvu-language-toggle" role="group" aria-label={t.language}>
        {toggle.map((track) => <a key={track} href={`?track=${track}`}
          className="parlvu-language-option" aria-current={activeTrack === track ? 'true' : undefined}
          data-active={activeTrack === track ? 'true' : undefined}
          aria-label={`${t.language}: ${t.languageName[track]}`}>
          {t.languageName[track]}
        </a>)}
      </div>}
    </header>
    <p className="parlvu-transcript-note">{t.officialNote}</p>
    {official}
    {stateBlock}
    {read.state === 'ready' && <>
      <p className="parlvu-coverage" data-partial={read.transcript.coverage.partial || undefined}>
        {read.transcript.coverage.complete ? t.coverage.complete : t.coverage.partial}{' '}
        <time dateTime={`PT${Math.floor(read.transcript.coverage.publishedThroughMs / 1_000)}S`}>
          {formatClock(read.transcript.coverage.publishedThroughMs)}
        </time>
        {' · '}{Math.round(read.transcript.coverage.transcribedMs / 60_000)} {t.coverage.minutes}
        {!read.transcript.coverage.complete && ` · ${t.coverage.status[read.transcript.coverage.runStatus]}`}
      </p>
      <div className="parlvu-follow-bar">
        <span className="parlvu-follow-state" data-paused={follow === 'paused' || undefined}>
          {follow === 'following' ? t.follow : t.paused}
        </span>
        <button type="button" className="parlvu-follow-button"
          onClick={() => dispatch(follow === 'following' ? 'pause' : 'resume')}>
          {follow === 'following' ? t.pause : t.resume}
        </button>
      </div>
      <p className="parlvu-follow-hint">{t.followHint}</p>
      <SegmentList segments={read.transcript.segments} playerUrl={playerUrl} language={uiLanguage}
        following={follow === 'following'} timelineStartMs={timelineStartMs} nowMs={nowMs}
        onUserScroll={() => dispatch('user-scroll')} />
    </>}
    {state === 'hansard-published' && !session.hansard && <p className="parlvu-transcript-note">{t.official.unavailable}</p>}
    <p className="parlvu-transcript-source">
      {displayStatus(session) === 'live' ? liveCopy[uiLanguage].state.live : liveCopy[uiLanguage].source}
    </p>
  </section>;
}
