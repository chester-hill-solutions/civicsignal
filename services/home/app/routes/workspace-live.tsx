import { useContext } from 'react';
import { ExternalLink } from 'lucide-react';
import { data, isRouteErrorResponse, Link, redirect, useLocation, UNSAFE_DataRouterNavigationContext, type ShouldRevalidateFunctionArgs } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { createPolicyClips, type ClipExcerptInput } from '../../../../src/web/policy-clips.server';
import { createPolicyFiles, PolicyFileError } from '../../../../src/web/policy-files.server';
import { createSavedPolicyBriefs } from '../../../../src/web/policy-saved-briefs.server';
import { WorkspaceAccessError } from '../../../../src/web/workspace-access.server';
import { isValidSessionId, type ParlvuCaptionLanguage } from '../../../../src/parlvu/captions';
import type { CaptionReadView } from '../../../../src/parlvu/captions.server';
import { isoDate, torontoDate } from '../../../../src/parlvu/discovery.server';
import { officialPlayerUrl } from '../../../../src/parlvu/official-url';
import { readParlvuLiveSessions } from '../../../../src/parlvu/store.server';
import { readWorkspaceCalendar } from '../../../../src/web/workspace-calendar';
import { nextSittingDate } from '../workspace-copy';
import { loadParlvuPublic, type ParlvuPublicData, type ParlvuPublicSession } from './parlvu-public.server';
import { appEnv, type AppEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { denialStatus } from '../gates';
import { featureDenial, featureMiddleware, featureState, resolvedWorkspace, workspaceGate } from '../middleware.server';
import { optionalProcurementStore } from '../procurement-env.server';
import { ParlvuMarkPanel } from '../parlvu-marks-panel';
import {
  NOTE_MAX,
  clipClockSource,
  excerptTrack,
  selectMarkExcerpts,
  type CiteClipBriefResponse,
  type ClipClockSource,
  type PolicyFileOptions,
  type SaveClipResponse,
} from '../parlvu-marks';
import { TranscriptPanel, type TranscriptSession } from '../parlvu-transcript';
import { liveCopy, liveState } from '../calendar-live';
import { loadSittingAnswer } from '../parlvu-answer.server';
import type { SittingAnswer } from '../parlvu-answer';
import { SittingAnswerPanel } from '../workspace-sitting-answer';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyBriefHref } from '../workspace-paths';
import { readWorkspaceForm } from '../workspace.server';
import type { Route } from './+types/workspace-live';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.parlvu')];

export const copy = {
  en: {
    title: 'Live proceedings',
    loading: 'Loading live proceedings…', unavailableTitle: 'Live proceedings unavailable',
    loadError: 'Live proceedings could not load. The published schedule is unchanged. Try again.',
    deniedTitle: 'Workspace unavailable', denied: 'This workspace or live view is not available to your account.',
    backToWorkspaces: 'Your workspaces', retry: 'Retry',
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
    loading: 'Chargement de la séance en direct…', unavailableTitle: 'Séance en direct indisponible',
    loadError: 'La séance en direct n’a pas pu être chargée. Le calendrier publié est inchangé. Réessayez.',
    deniedTitle: 'Espace de travail inaccessible', denied: 'Cet espace de travail ou cette vue en direct n’est pas accessible avec votre compte.',
    backToWorkspaces: 'Vos espaces de travail', retry: 'Réessayer',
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

function navigationIsLoading(navigation: { state?: string } | undefined): boolean {
  return navigation?.state === 'loading' || navigation?.state === 'submitting';
}

interface LiveShellData {
  denied: ReturnType<typeof featureDenial>;
  workspaceId: string;
  workspaceName: string | null;
  playerUrl: string | null;
  session: ParlvuPublicSession | null;
  read: CaptionReadView;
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
  /** True when the role may save policy content; viewers get no save controls. */
  canWrite: boolean;
  /** True when the policy-file and brief gates allow the cite-to-brief action. */
  canCiteToBrief: boolean;
  /** Bounded policy files for the save selector, streamed after first paint. Null for viewers. */
  files: Promise<PolicyFileOptions> | null;
}

/** How many policy files the save selector offers; the full list lives on Files. */
const POLICY_FILE_OPTIONS_LIMIT = 100;

function emptyRead(): { read: CaptionReadView; toggle: ParlvuCaptionLanguage[] } {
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
  const loaded = await loadSittingAnswer(env, { date });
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
  // The session and its transcript are critical; the file selector list is
  // secondary, so it streams like the Overview panels do.
  const files = gate.canWritePolicy
    ? createPolicyFiles(gate.database)
        .list({ userId: gate.userId, workspaceId }, resolvedWorkspace(gate))
        .then(result => ({ state: 'ok' as const, files: result.files.slice(0, POLICY_FILE_OPTIONS_LIMIT) }))
        // A secondary read failure is shown in the selector, not thrown at the page.
        .catch(() => ({ state: 'unavailable' as const }))
    : null;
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
    canWrite: gate.canWritePolicy,
    canCiteToBrief: gate.canWritePolicy
      && gate.features['workspace.parlvu'].allowed
      && gate.features['workspace.policy_files'].allowed
      && gate.features['workspace.policy_view'].allowed
      && gate.features['workspace.file_feed'].allowed
      && gate.features['workspace.brief'].allowed,
    files,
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
      canWrite: false, canCiteToBrief: false, files: null,
    } satisfies LiveShellData, { headers: gate.headers });
  }
  return data(await liveShellData(env, gate, params.workspaceId, url), { headers: gate.headers });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function textField(form: FormData, name: string): string | null {
  const value = form.get(name);
  return typeof value === 'string' ? value : null;
}

function intField(form: FormData, name: string, fallback?: number): number | null {
  const value = textField(form, name);
  if (value === null || value === '') return fallback ?? null;
  if (!/^\d+$/u.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/** The saved file's title for the confirmation; the save already succeeded if this read fails. */
async function savedFileTitle(gate: ReturnType<typeof workspaceGate>, fileId: string): Promise<string> {
  try {
    const { files } = await createPolicyFiles(gate.database).list(
      { userId: gate.userId, workspaceId: gate.workspaceId }, resolvedWorkspace(gate));
    return files.find(file => file.id === fileId)?.title ?? '';
  } catch {
    return '';
  }
}

const invalidSave = (headers: Headers, status = 400) =>
  data<SaveClipResponse>({ state: 'invalid' }, { status, headers });

const citeBriefGateKeys = ['workspace.parlvu', 'workspace.policy_files', 'workspace.policy_view',
  'workspace.file_feed', 'workspace.brief'] as const;

/**
 * Cite a saved clip into the target policy file and redirect to the brief with
 * exactly that saved source selected. Every write still goes through the same
 * server citation and saved-source resolution as the policy-file route.
 */
async function citeClipToBrief({ context, gate, form, url }: {
  context: Route.ActionArgs['context']; gate: ReturnType<typeof workspaceGate>;
  form: FormData; url: URL;
}) {
  const { headers, database } = gate;
  const clipId = textField(form, 'clipId');
  const fileId = textField(form, 'fileId');
  const language = form.get('language');
  if (clipId === null || clipId.length === 0 || fileId === null || fileId.length === 0
    || fileId.length > 512 || (language !== 'en' && language !== 'fr')) {
    return data<CiteClipBriefResponse>({ state: 'saveInvalid' }, { status: 400, headers });
  }
  for (const key of citeBriefGateKeys) {
    const decision = featureState(context, key);
    if (!decision.allowed) {
      return data<CiteClipBriefResponse>({ state: 'saveUnavailable' },
        { status: denialStatus(decision.denial), headers });
    }
  }
  const actor = { userId: gate.userId, workspaceId: gate.workspaceId, fileId };
  try {
    const { sourceKey } = await createPolicyFiles(database).citeClipForBrief(actor, clipId, language);
    const canonical = await createSavedPolicyBriefs(database).resolveAddToBrief(actor, sourceKey);
    const destination = new URL(localeHref(policyBriefHref(gate.workspaceId, fileId),
      languageFromParams(url.searchParams)), url);
    destination.searchParams.set('add', canonical);
    return redirect(`${destination.pathname}${destination.search}`, { status: 303, headers });
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof PolicyFileError) {
      return data<CiteClipBriefResponse>({ state: 'saveInvalid' }, { status: 400, headers });
    }
    if (error instanceof WorkspaceAccessError) {
      return error.status === 403
        ? data<CiteClipBriefResponse>({ state: 'saveForbidden' }, { status: 403, headers })
        : data<CiteClipBriefResponse>({ state: 'saveInvalid' }, { status: 400, headers });
    }
    return data<CiteClipBriefResponse>({ state: 'saveUnavailable' }, { status: 503, headers });
  }
}
const failedSave = (headers: Headers, status: number) =>
  data<SaveClipResponse>({ state: 'failed' }, { status, headers });
const uncertainSave = (headers: Headers) =>
  data<SaveClipResponse>({ state: 'uncertain' }, { status: 503, headers });
const permissionSave = (headers: Headers) =>
  data<SaveClipResponse>({ state: 'permission' }, { status: 403, headers });

type SaveFields = {
  fileId: string;
  operationId: string;
  inMs: number;
  outMs: number;
  note: string;
  asrOffsetMs: number;
  clockSource: ClipClockSource;
  sessionId: string;
  playerUrl: string;
};

/** The submitted draft, strictly parsed; null means the client sent something invalid. */
function parseSaveFields(form: FormData): SaveFields | null {
  const fileId = textField(form, 'fileId');
  const operationId = textField(form, 'operationId');
  const inMs = intField(form, 'inMs');
  const outMs = intField(form, 'outMs');
  const note = textField(form, 'note') ?? '';
  const asrOffsetMs = intField(form, 'asrOffsetMs', 0);
  const clockSource = clipClockSource(form.get('clockSource'));
  const sessionId = textField(form, 'sessionId');
  const playerUrl = officialPlayerUrl(textField(form, 'playerUrl'));
  if (fileId === null || operationId === null || !UUID.test(operationId)
    || inMs === null || outMs === null || outMs <= inMs || note.length > NOTE_MAX
    || asrOffsetMs === null || clockSource === null || sessionId === null
    || !isValidSessionId(sessionId) || playerUrl === null) return null;
  return { fileId, operationId, inMs, outMs, note, asrOffsetMs, clockSource, sessionId, playerUrl };
}

type ClipContext =
  | { state: 'ok'; session: ParlvuPublicSession; excerpts: ClipExcerptInput[]; transcriptAvailable: boolean }
  | { state: 'unknown-session' }
  | { state: 'unavailable' };

/** Re-read the session's transcript and copy only the segments overlapping the mark. */
async function readClipContext(env: AppEnv, fields: SaveFields, url: URL): Promise<ClipContext> {
  let surface: ParlvuPublicData;
  try {
    surface = await loadParlvuPublic(env, {
      sessionId: fields.sessionId, uiLanguage: languageFromParams(url.searchParams),
    }, {
      // A mark can sit anywhere in the sitting, so excerpt lookup needs every cue.
      transcriptLimit: null,
    });
  } catch {
    return { state: 'unavailable' };
  }
  if (surface.session === null) return { state: 'unknown-session' };
  const read = surface.read;
  const excerpts = read.state === 'ready'
    ? selectMarkExcerpts(read.transcript.segments, fields.inMs, fields.outMs).map(segment => ({
        ...excerptTrack(read.language),
        startMs: segment.startMs,
        endMs: segment.endMs,
        text: segment.text,
      }))
    : [];
  return {
    state: 'ok',
    session: surface.session,
    excerpts,
    transcriptAvailable: read.state === 'ready' && excerpts.length > 0,
  };
}

async function saveClip(gate: ReturnType<typeof workspaceGate>, fields: SaveFields, context: Extract<ClipContext, { state: 'ok' }>) {
  const { headers, database } = gate;
  try {
    const result = await createPolicyClips(database).saveClip(
      { userId: gate.userId, workspaceId: gate.workspaceId, fileId: fields.fileId },
      {
        operationId: fields.operationId,
        sessionKey: fields.sessionId,
        channel: context.session.title,
        officialUrl: fields.playerUrl,
        inMs: fields.inMs,
        outMs: fields.outMs,
        clockSource: fields.clockSource,
        asrOffsetMs: fields.asrOffsetMs,
        note: fields.note,
        transcriptAvailable: context.transcriptAvailable,
        officialRecordUrl: context.session.hansard?.citationUrl ?? undefined,
        excerpts: context.excerpts,
        // TODO(S4/S5): asrModel, asrVersion and confidenceFlag once the caption read exposes them.
      },
    );
    return data<SaveClipResponse>({
      state: result.result === 'saved' ? 'saved' : 'duplicate',
      fileId: fields.fileId,
      fileTitle: await savedFileTitle(gate, fields.fileId),
      clipId: result.clipId,
    }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) {
      if (error.code === 'invalid') return invalidSave(headers);
      return failedSave(headers, error.status);
    }
    if (error instanceof WorkspaceAccessError) {
      if (error.status === 403) return permissionSave(headers);
      return failedSave(headers, error.status);
    }
    // The write may have landed: the client shows the uncertain state and never retries on its own.
    return uncertainSave(headers);
  }
}

/**
 * Save a marked moment as a clip (S6). The client sends the draft's times and
 * operation id; the server re-reads the transcript for the session and never
 * trusts client text for the excerpt. The operation id makes a retry idempotent
 * and an overlapping save a duplicate. Viewers are refused here even if they
 * post the form by hand.
 */
export async function action({ context, request, url }: Route.ActionArgs) {
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const gate = workspaceGate(context);
  const { headers } = gate;
  if (!gate.canWritePolicy) return permissionSave(headers);
  const env = context.get(appEnv);
  if (env.PARLVU_PREVIEW !== 'on') throw new Response(null, { status: 404, headers });
  let form: FormData;
  try {
    form = await readWorkspaceForm(request);
  } catch (error) {
    return invalidSave(headers, error instanceof RequestInputError ? error.status : 400);
  }
  if (form.get('intent') === 'cite-clip-to-brief') return citeClipToBrief({ context, gate, form, url });
  if (form.get('intent') !== 'save-clip') return invalidSave(headers);
  const fields = parseSaveFields(form);
  if (fields === null) return invalidSave(headers);
  const read = await readClipContext(env, fields, url);
  if (read.state === 'unknown-session') return invalidSave(headers);
  if (read.state === 'unavailable') return failedSave(headers, 503);
  return saveClip(gate, fields, read);
}

export function shouldRevalidate({ formData, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  // A saved clip changes nothing this loader reads; keep the clock and draft in place.
  if (formData?.get('intent') === 'save-clip') return false;
  return defaultShouldRevalidate;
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
function LiveMarkMoment({ workspaceId, session, timelineStartMs, nowMs, language, canWrite, canCiteToBrief, files, playerUrl }: {
  workspaceId: string;
  session: ParlvuPublicSession | null;
  timelineStartMs: number | null;
  nowMs: number;
  language: Language;
  canWrite: boolean;
  canCiteToBrief: boolean;
  files: Promise<PolicyFileOptions> | null;
  playerUrl: string | null;
}) {
  return <ParlvuMarkPanel workspaceId={workspaceId} sessionId={session?.id ?? null}
    timelineStartMs={timelineStartMs} mediaStartAt={session?.mediaStartAt ?? null}
    nowMs={nowMs} uiLanguage={language} canWrite={canWrite} canCiteToBrief={canCiteToBrief}
    files={files} playerUrl={playerUrl} />;
}

export default function WorkspaceLive({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  const navigation = useContext(UNSAFE_DataRouterNavigationContext)?.navigation;
  const loading = navigationIsLoading(navigation);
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
  return <section className="workspace-surface" aria-labelledby="parlvu-live-title" aria-busy={loading || undefined}>
    <header className="workspace-surface-header"><div>
      <h1 id="parlvu-live-title">{t.title}</h1>
      <p className="workspace-surface-description">{t.description}</p>
    </div></header>
    {loading && <p className="workspace-live-loading" role="status">{t.loading}</p>}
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
      timelineStartMs={loaderData.timelineStartMs} nowMs={loaderData.nowMs} language={language}
      canWrite={loaderData.canWrite} canCiteToBrief={loaderData.canCiteToBrief}
      files={loaderData.files} playerUrl={loaderData.playerUrl} />
    <section className="workspace-section" aria-labelledby="parlvu-transcript-section-title">
      <h2 id="parlvu-transcript-section-title">{t.transcript}</h2>
      {session === null && <p className="muted">{t.noSession}</p>}
      <TranscriptPanel read={loaderData.read} toggle={loaderData.toggle} activeTrack={loaderData.activeTrack}
        playerUrl={loaderData.playerUrl} session={transcriptSession}
        timelineStartMs={loaderData.timelineStartMs} nowMs={loaderData.nowMs} uiLanguage={language} />
    </section>
  </section>;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const language = useAppLanguage();
  const location = useLocation();
  const t = copy[language];
  const denied = isRouteErrorResponse(error) && [403, 404].includes(error.status);
  if (denied) {
    return <section className="workspace-surface workspace-surface-error" role="alert" aria-labelledby="live-error-title">
      <h1 id="live-error-title">{t.deniedTitle}</h1>
      <p>{t.denied}</p>
      <Link to={localeHref('/workspaces', language)}>{t.backToWorkspaces}</Link>
    </section>;
  }
  return <section className="workspace-surface workspace-surface-error" role="alert" aria-labelledby="live-error-title">
    <h1 id="live-error-title">{t.unavailableTitle}</h1>
    <p>{t.loadError}</p>
    <a href={location.pathname + location.search}>{t.retry}</a>
  </section>;
}
