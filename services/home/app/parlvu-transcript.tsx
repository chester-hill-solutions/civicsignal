import { ExternalLink } from 'lucide-react';
import { useEffect, useId, useReducer, useRef, useState, type KeyboardEvent } from 'react';
import {
  activeSegmentIndex,
  boundedSegments,
  formatClock,
  followReducer,
  normalizeCaptionSegments,
  scrollTarget,
  TRANSCRIPT_WINDOW_LINES,
  type BoundedSegments,
  type ParlvuCaptionLanguage,
  type ParlvuCaptionSegment,
  type ParlvuTranscriptWindow,
} from '../../../src/parlvu/captions';
import type { CaptionReadView } from '../../../src/parlvu/captions.server';
import { liveCopy, liveState, displayStatus, type LiveStatus } from './calendar-live';

// The window helpers live in the client-safe captions module so the server
// route can bound loader data with the same implementation the panel renders.
export { TRANSCRIPT_WINDOW_LINES, boundedSegments };
export type { BoundedSegments };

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
    announce: 'Announce new lines',
    announceOn: 'New lines will be announced',
    announceOff: 'New lines are not announced',
    segmentLink: 'Open in the official ParlVu player at',
    showEarlier: 'Show earlier lines',
    showEarlierLoading: 'Loading earlier lines…',
    showEarlierError: 'Earlier lines could not be loaded. Try again.',
    skipTranscript: 'Skip transcript',
    transcriptEnd: 'End of transcript',
    fullTranscript: 'Full transcript',
    requestedUnavailable: (requested: string, served: string, available: string) =>
      `Requested ${requested} is not available. Showing ${served}. Available: ${available}.`,
    coverage: {
      complete: 'Transcript covers the captured audio through',
      partial: 'Partial transcript - transcribed through',
      minutes: 'minutes transcribed',
      status: { pending: 'capture pending', running: 'capture running', complete: 'capture complete', failed: 'capture failed' },
    },
    lag: (seconds: number) => `Transcript lagging ~${seconds} seconds`,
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
    announce: 'Annoncer les nouvelles lignes',
    announceOn: 'Les nouvelles lignes seront annoncées',
    announceOff: 'Les nouvelles lignes ne sont pas annoncées',
    segmentLink: 'Ouvrir dans le lecteur ParlVu officiel à',
    showEarlier: 'Afficher les lignes précédentes',
    showEarlierLoading: 'Chargement des lignes précédentes…',
    showEarlierError: 'Les lignes précédentes n’ont pas pu être chargées. Réessayez.',
    skipTranscript: 'Passer la transcription',
    transcriptEnd: 'Fin de la transcription',
    fullTranscript: 'Transcription complète',
    requestedUnavailable: (requested: string, served: string, available: string) =>
      `${requested} n’est pas disponible. Affichage de ${served}. Disponible : ${available}.`,
    coverage: {
      complete: 'La transcription couvre l\u2019audio capté jusqu\u2019à',
      partial: 'Transcription partielle - transcrite jusqu\u2019à',
      minutes: 'minutes transcrites',
      status: { pending: 'capture en attente', running: 'capture en cours', complete: 'capture terminée', failed: 'capture échouée' },
    },
    lag: (seconds: number) => `Transcription en retard d\u2019environ ${seconds} secondes`,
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

/** Lag is shown from 10 s (docs/parlvu/04 section 5, state 4); below that it is noise. */
export const TRANSCRIPT_LAG_THRESHOLD_SECONDS = 10;

/**
 * Seconds behind the live edge, or null when there is nothing trustworthy to
 * show. lastSegmentEndMs is the last published segment end (or the coverage
 * edge). A stale or non-live session never reports lag, and a future edge
 * clamps to zero rather than going negative.
 */
export function transcriptLagSeconds(args: {
  nowMs: number;
  lastSegmentEndMs: number | null;
  stale: boolean;
  live: boolean;
}): number | null {
  if (!args.live || args.stale) return null;
  if (args.lastSegmentEndMs === null || !Number.isFinite(args.lastSegmentEndMs) || !Number.isFinite(args.nowMs)) return null;
  const seconds = Math.max(0, Math.round((args.nowMs - args.lastSegmentEndMs) / 1_000));
  return seconds >= TRANSCRIPT_LAG_THRESHOLD_SECONDS ? seconds : null;
}

/**
 * Announcement preference, per browser session. sessionStorage is deliberate:
 * this is a view setting, not an account preference, and it never changes the
 * transcript content. Only an exact 'on' enables it, so a malformed value is
 * treated as off.
 */
export const TRANSCRIPT_ANNOUNCE_STORAGE_KEY = 'civicsignal.parlvu.announce-new-lines';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function readAnnouncePreference(storage: StorageLike | null): boolean {
  if (storage === null) return false;
  try {
    return storage.getItem(TRANSCRIPT_ANNOUNCE_STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

export function writeAnnouncePreference(storage: StorageLike | null, announce: boolean): void {
  if (storage === null) return;
  try {
    storage.setItem(TRANSCRIPT_ANNOUNCE_STORAGE_KEY, announce ? 'on' : 'off');
  } catch {
    // Storage can be blocked or full; the toggle still applies to this view.
  }
}

/**
 * Lag for the panel. The last published segment end is the honest source;
 * coverage is the edge when no segment has been published yet. Non-ready
 * reads have no timeline to be behind.
 */
export function transcriptLagFor(read: CaptionReadView, session: TranscriptSession, nowMs: number, timelineStartMs: number | null): number | null {
  if (read.state !== 'ready' || timelineStartMs === null) return null;
  const segments = read.transcript.segments;
  const lastSegmentEndMs = segments.length > 0
    ? segments[segments.length - 1].endMs
    : read.transcript.coverage.publishedThroughMs;
  // Segments are on the official player timeline; nowMs is wall clock, so the
  // comparison needs the player's timeline origin.
  return transcriptLagSeconds({
    nowMs: Math.max(0, nowMs - timelineStartMs),
    lastSegmentEndMs,
    stale: session.stale,
    live: session.live,
  });
}

/** role="log" is aria-live="off" unless the reader asked for announcements. */
export function announcementLive(announce: boolean): 'off' | 'polite' {
  return announce ? 'polite' : 'off';
}

/**
 * BCP 47 language for a segment line. English and French text are labelled;
 * the Floor track is original speech whose language is undetermined, so no
 * lang is emitted (und would be valid, but omitting it lets the document
 * language apply without asserting a language we do not know).
 */
export function segmentLang(track: ParlvuCaptionLanguage): 'en' | 'fr' | undefined {
  if (track === 'en') return 'en';
  if (track === 'fr') return 'fr';
  return undefined;
}

/**
 * The next roving tab stop for a transcript line link: arrows move one line,
 * Home/End jump to the edges, any other key keeps the current line. Roving
 * tabindex is why 500 rendered lines are one tab stop, not 500.
 */
export function rovingNext(current: number, key: string, count: number): number | null {
  if (count <= 0) return null;
  const last = count - 1;
  const from = Math.max(0, Math.min(current, last));
  if (key === 'ArrowDown') return Math.min(from + 1, last);
  if (key === 'ArrowUp') return Math.max(from - 1, 0);
  if (key === 'Home') return 0;
  if (key === 'End') return last;
  return null;
}

/** The VTT/JSON endpoints for a session page, or null when there is no id. */
export function transcriptDataUrls(
  sessionId: string | null,
  uiLanguage: UiLanguage,
  track: ParlvuCaptionLanguage,
): { vtt: string; json: string } | null {
  if (sessionId === null) return null;
  const base = `/${uiLanguage}/parlvu/${encodeURIComponent(sessionId)}/transcript`;
  return { vtt: `${base}.vtt?track=${track}`, json: `${base}.json?track=${track}` };
}

export interface TranscriptPanelProps {
  read: CaptionReadView;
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

/**
 * Fetches lines older than the server-rendered page and merges them into one
 * ordered list. A full response repeats the loaded tail; normalisation drops
 * the repeats because a duplicate cue truncates to zero length.
 */
export async function fetchEarlierSegments(url: string, current: readonly ParlvuCaptionSegment[]): Promise<ParlvuCaptionSegment[] | null> {
  try {
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    const body = await response.json() as { segments?: unknown };
    const fetched = normalizeCaptionSegments(Array.isArray(body.segments) ? body.segments : []);
    if (fetched.length === 0) return null;
    return normalizeCaptionSegments([...fetched, ...current]);
  } catch {
    return null;
  }
}

function SegmentList({ segments, playerUrl, language, trackLanguage, announce, following, timelineStartMs, nowMs, onUserScroll, sessionId, transcriptWindow }: {
  segments: readonly ParlvuCaptionSegment[];
  playerUrl: string | null;
  language: UiLanguage;
  trackLanguage: ParlvuCaptionLanguage;
  announce: boolean;
  following: boolean;
  timelineStartMs: number | null;
  nowMs: number;
  onUserScroll: () => void;
  sessionId: string | null;
  /** Where the server-rendered page sits in the whole sitting. */
  transcriptWindow: ParlvuTranscriptWindow | null;
}) {
  const t = transcriptCopy[language];
  const scrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const autoScrolling = useRef(0);
  const endId = useId();
  const [positionMs, setPositionMs] = useState(() => timelineStartMs === null ? 0 : Math.max(0, nowMs - timelineStartMs));
  const [shown, setShown] = useState(TRANSCRIPT_WINDOW_LINES);
  const [loaded, setLoaded] = useState<ParlvuCaptionSegment[] | null>(null);
  const [earlierState, setEarlierState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [roving, setRoving] = useState(0);
  // Following reads the fresh loader window; browsing history reads the full
  // list fetched on demand. Clicking "show earlier" pauses following.
  const source = following ? segments : loaded ?? segments;
  const earlier = (following || loaded !== null) ? 0 : transcriptWindow?.start ?? 0;
  const active = activeSegmentIndex(source, positionMs);
  const target = scrollTarget(following ? 'following' : 'paused', active);
  const windowed = boundedSegments(source, TRANSCRIPT_WINDOW_LINES, shown, active);
  const canShowEarlier = windowed.hasEarlier || earlier > 0;
  const rovingPosition = windowed.segments.length === 0 ? 0 : Math.min(roving, windowed.segments.length - 1);

  useEffect(() => {
    if (target === null) return;
    const container = scrollRef.current;
    const list = container?.querySelector('ol');
    // The list renders only the window, so the full-list index maps to an offset.
    const item = list?.children.item(target - windowed.start);
    if (!container || !(item instanceof HTMLElement)) return;
    autoScrolling.current = Date.now();
    container.scrollTo({ top: item.offsetTop - 8, behavior: 'auto' });
  }, [target, windowed.start]);

  useEffect(() => {
    if (!following || timelineStartMs === null) return;
    setPositionMs(Math.max(0, Date.now() - timelineStartMs));
    const timer = window.setInterval(() => {
      setPositionMs(Math.max(0, Date.now() - timelineStartMs));
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [following, timelineStartMs]);

  async function showEarlier() {
    onUserScroll();
    if (windowed.hasEarlier) {
      setShown((value) => value + TRANSCRIPT_WINDOW_LINES);
      return;
    }
    const urls = transcriptDataUrls(sessionId, language, trackLanguage);
    if (urls === null || earlierState === 'loading') return;
    setEarlierState('loading');
    const merged = await fetchEarlierSegments(urls.json, source);
    if (merged === null) {
      setEarlierState('error');
      return;
    }
    setLoaded(merged);
    setShown((value) => value + TRANSCRIPT_WINDOW_LINES);
    setEarlierState('idle');
  }

  function moveFocus(index: number) {
    const count = windowed.segments.length;
    if (count === 0) return;
    const next = Math.max(0, Math.min(index, count - 1));
    setRoving(next);
    listRef.current?.querySelectorAll<HTMLAnchorElement>('a.parlvu-segment-time')[next]?.focus();
  }

  function onLineKeyDown(event: KeyboardEvent<HTMLAnchorElement>, index: number) {
    const next = rovingNext(index, event.key, windowed.segments.length);
    if (next === null) return;
    event.preventDefault();
    moveFocus(next);
  }

  return <div className="parlvu-transcript-window">
    {canShowEarlier && <button type="button" className="parlvu-earlier-button" onClick={showEarlier}
      disabled={earlierState === 'loading'}>
      {earlierState === 'loading' ? t.showEarlierLoading : t.showEarlier}
    </button>}
    {earlierState === 'error' && <p className="parlvu-earlier-error" role="status">{t.showEarlierError}</p>}
    <a className="parlvu-skip" href={`#${endId}`}>{t.skipTranscript}</a>
    <div ref={scrollRef} className="parlvu-transcript-scroll"
      tabIndex={0}
      onWheel={onUserScroll}
      onTouchMove={onUserScroll}
      onKeyDown={(event) => {
        if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) onUserScroll();
      }}
      onScroll={() => {
        if (Date.now() - autoScrolling.current > 150) onUserScroll();
      }}>
      <ol ref={listRef} className="parlvu-transcript-list" aria-label={t.heading} role="log" aria-live={announcementLive(announce)}>
        {windowed.segments.map((segment, index) => {
          const position = windowed.start + index;
          const label = formatClock(segment.startMs);
          const href = playerUrl === null ? null : `${playerUrl}#t=${Math.floor(segment.startMs / 1_000)}`;
          return <li key={`${segment.startMs}-${position}`} className="parlvu-segment" lang={segmentLang(trackLanguage)} aria-current={position === active ? 'true' : undefined}>
            <a className="parlvu-segment-time" href={href ?? undefined} target={href ? '_blank' : undefined}
              rel={href ? 'noopener noreferrer' : undefined} aria-disabled={href ? undefined : 'true'}
              aria-label={`${t.segmentLink} ${label}`}
              tabIndex={index === rovingPosition ? 0 : -1}
              onFocus={() => setRoving(index)}
              onKeyDown={(event) => onLineKeyDown(event, index)}>
              <time dateTime={`PT${Math.floor(segment.startMs / 1_000)}S`}>{label}</time>
              {href && <ExternalLink aria-hidden="true" size={12} />}
            </a>
            <p>{segment.text}</p>
          </li>;
        })}
      </ol>
    </div>
    <p id={endId} tabIndex={-1} className="parlvu-transcript-end">{t.transcriptEnd}</p>
  </div>;
}

type ReadyCaptionRead = Extract<CaptionReadView, { state: 'ready' }>;

/** Track honesty and the full-data links for a ready read. */
function TranscriptAside({ read, language }: { read: CaptionReadView; language: UiLanguage }) {
  const t = transcriptCopy[language];
  if (read.state !== 'ready') return null;
  const urls = transcriptDataUrls(read.transcript.sessionId, language, read.language);
  return <>
    <TrackNotice read={read} language={language} />
    {urls && <p className="parlvu-downloads">
      {t.fullTranscript}: <a href={urls.vtt}>WebVTT</a> · <a href={urls.json}>JSON</a>
    </p>}
  </>;
}

/** Says which track is served when the request named one that is absent. */
function TrackNotice({ read, language }: { read: ReadyCaptionRead; language: UiLanguage }) {
  const t = transcriptCopy[language];
  if (read.requested === null || read.requested === read.language) return null;
  const available = read.available.length > 0 ? read.available : [read.language];
  return <p className="parlvu-track-notice" role="status">
    {t.requestedUnavailable(
      t.languageName[read.requested],
      t.languageName[read.language],
      available.map((track) => t.languageName[track]).join(', '),
    )}
  </p>;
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
  const [announce, setAnnounce] = useState(false);
  const [clockMs, setClockMs] = useState(nowMs);
  const canToggle = toggle.length > 1;
  const state = liveState(session);

  useEffect(() => {
    try {
      setAnnounce(readAnnouncePreference(window.sessionStorage));
    } catch {
      // Storage is blocked in this context; announcements stay off.
    }
  }, []);

  useEffect(() => {
    setClockMs(Date.now());
    if (!session.live || session.stale) return;
    // The lag figure is approximate: a 5 s tick keeps it current without a
    // per-second stream of role="status" updates.
    const timer = window.setInterval(() => setClockMs(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, [session.live, session.stale]);

  function toggleAnnounce() {
    const next = !announce;
    setAnnounce(next);
    try {
      writeAnnouncePreference(window.sessionStorage, next);
    } catch {
      // Storage is blocked; the preference lasts for this view only.
    }
  }

  const lagSeconds = transcriptLagFor(read, session, clockMs, timelineStartMs);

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
      <div className="parlvu-announce-bar">
        <button type="button" className="parlvu-announce-button" aria-pressed={announce} onClick={toggleAnnounce}>
          {t.announce}
        </button>
        <span className="parlvu-announce-state" role="status" data-active={announce || undefined}>
          {announce ? t.announceOn : t.announceOff}
        </span>
      </div>
      {lagSeconds !== null && <p className="parlvu-lag" role="status">{t.lag(lagSeconds)}</p>}
      <TranscriptAside read={read} language={uiLanguage} />
      <SegmentList segments={read.transcript.segments} playerUrl={playerUrl} language={uiLanguage}
        trackLanguage={read.transcript.language} announce={announce}
        following={follow === 'following'} timelineStartMs={timelineStartMs} nowMs={nowMs}
        onUserScroll={() => dispatch('user-scroll')}
        sessionId={read.transcript.sessionId} transcriptWindow={read.window} />
    </>}
    {state === 'hansard-published' && !session.hansard && <p className="parlvu-transcript-note">{t.official.unavailable}</p>}
    <p className="parlvu-transcript-source">
      {displayStatus(session) === 'live' ? liveCopy[uiLanguage].state.live : liveCopy[uiLanguage].source}
    </p>
  </section>;
}
