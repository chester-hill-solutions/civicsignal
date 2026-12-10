/**
 * ParlVu caption capture. One implementation, two triggers: a backfill loop
 * over a finished event and a live tail that runs while the sitting is on.
 *
 * Contract (docs/parlvu/06-captions.md):
 * - Idempotent: audio is content-addressed and the ASR claim table makes the
 *   same bytes transcribe once per model.
 * - Resumable: `last_sequence` + `last_source_end_ms` record progress; a
 *   restart never refetches a published sequence.
 * - Bounded: a backfill stops when the playlist is exhausted; a live tail stops
 *   after the sitting's window end or after it has been idle long enough.
 * - Append-only: D1 rows and the VTT file only ever grow.
 */
import { parsePlayerPage } from '../../src/parlvu/parse';
import {
  captionLanguage, cuesForSegment, normalizeCues, parseMediaPlaylist, planCapture,
  resolvePlaylistUri, variantPlaylistUri, vttFromCues, type CaptionLanguage, type CaptionTrack, type Cue,
  type MediaPlaylist, type PlannedSegment,
} from '../../src/parlvu/caption-geometry';
import { workersAiAsr, type AiBinding, type AsrProvider, type TranscriptionResult } from './provider';

export const CAPTIONS_PREFIX = 'parlvu-captions/v1';

/** ParlVu answers 500 to the bare Workers user agent; name the client. */
export const PARLVU_HEADERS = {
  'user-agent': 'Mozilla/5.0 (compatible; CivicSignal/0.1; workspace captions)',
  accept: 'text/html,application/vnd.apple.mpegurl,audio/*,*/*;q=0.8',
} as const;
export const CAPTION_GUARD_MS = 15_000;

export interface CaptureEnv {
  CAPTIONS_DB: D1Database;
  CAPTIONS: R2Bucket;
  AI: AiBinding;
  /** Live-session record read by the workspace surface; optional. */
  CIVIC_DB?: D1Database;
  PARLVU_CAPTIONS?: string;
  /** Daily ASR audio-minute cap, shared by every run. Defaults to 240. */
  CAPTIONS_DAILY_MINUTES?: string;
}

export interface CaptureDeps {
  fetch: typeof fetch;
  now: () => number;
  provider: AsrProvider;
  playerUrl?: (eventDate: string, eventId: string) => string;
}

export function captureDeps(env: CaptureEnv, overrides: Partial<CaptureDeps> = {}): CaptureDeps {
  return {
    fetch: globalThis.fetch.bind(globalThis),
    now: () => Date.now(),
    provider: workersAiAsr(env.AI),
    ...overrides,
  };
}

export type RunMode = 'backfill' | 'live';
export type RunStatus = 'pending' | 'running' | 'complete' | 'failed';

export interface CaptionRun {
  id: string;
  contentEntityId: string;
  eventDate: string;
  title: string;
  track: CaptionTrack;
  mode: RunMode;
  playerUrl: string;
  playlistUrl: string;
  mediaStartAt: string;
  preRollMs: number;
  model: string;
  status: RunStatus;
  lastSequence: number | null;
  lastSourceEndMs: number | null;
  audioMs: number;
  speechMs: number;
  segments: number;
  asrCalls: number;
  neurons: number;
  idlePolls: number;
  vttKey: string | null;
  manifestKey: string | null;
  firstPublishedAt: number | null;
  publishedThroughMs: number | null;
  updatedAt: number;
  endedAt: number | null;
  lastError: string | null;
  mediaEndAt: string | null;
  /** Consecutive segments whose ASR output was empty. */
  emptyTail: number;
  /** Publish time of the last non-empty segment. */
  lastTextAt: number | null;
  consecutiveFailures: number;
}

interface RunRow {
  id: string; content_entity_id: string; event_date: string; title: string; track: CaptionTrack; mode: RunMode;
  player_url: string; playlist_url: string; media_start_at: string; pre_roll_ms: number; model: string; status: RunStatus;
  last_sequence: number | null; last_source_end_ms: number | null; audio_ms: number; speech_ms: number; segments: number;
  asr_calls: number; neurons: number; idle_polls: number; vtt_key: string | null; manifest_key: string | null;
  first_published_at: number | null; published_through_ms: number | null; updated_at: number; ended_at: number | null;
  last_error: string | null; media_end_at: string | null; empty_tail: number; last_text_at: number | null;
  consecutive_failures: number;
}

const ISO_LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/;
const TORONTO = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Toronto', hour12: false,
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function torontoOffsetMs(at: number): number {
  const parts = TORONTO.formatToParts(new Date(at));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
  return wall - Math.floor(at / 1000) * 1000;
}

/** Toronto calendar date (YYYY-MM-DD), the key the daily ASR cap sums over. */
function torontoDate(at: number): string {
  const parts = TORONTO.formatToParts(new Date(at));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Matches the design default in docs/parlvu/04 section 8.2. */
export const DEFAULT_DAILY_MINUTES = 240;

export function dailyCapMs(env: CaptureEnv): number {
  const raw = env.CAPTIONS_DAILY_MINUTES?.trim();
  const minutes = raw ? Number(raw) : DEFAULT_DAILY_MINUTES;
  return (Number.isFinite(minutes) && minutes >= 0 ? minutes : DEFAULT_DAILY_MINUTES) * 60_000;
}

/** ParlVu gives a wall-clock timestamp in America/Toronto without an offset. */
export function torontoLocalEpoch(local: string): number {
  const match = ISO_LOCAL.exec(local);
  if (!match) throw new Error(`Unrecognized ParlVu time: ${local}`);
  const naive = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]),
    Number(match[4]), Number(match[5]), Number(match[6]));
  return naive - torontoOffsetMs(naive);
}

export function playerUrlFor(eventDate: string, eventId: string): string {
  return `https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2/${eventDate.replaceAll('-', '')}/-1/${eventId}`;
}

export function runIdFor(eventId: string, eventDate: string, track: CaptionTrack): string {
  return `${eventId}:${eventDate}:${track}`;
}

export function audioKey(sha256: string): string { return `${CAPTIONS_PREFIX}/audio/${sha256}.aac`; }

export function modelSlug(model: string): string { return model.replace(/^@/u, '').replace(/[/]/gu, '-'); }

export function transcriptKey(model: string, sha256: string): string {
  return `${CAPTIONS_PREFIX}/asr/${modelSlug(model)}/${sha256}.json`;
}

export function vttKeyFor(eventId: string, track: CaptionTrack): string {
  return `${CAPTIONS_PREFIX}/vtt/${eventId}/${track}.vtt`;
}

export function manifestKeyFor(eventId: string, track: CaptionTrack): string {
  return `${CAPTIONS_PREFIX}/manifest/${eventId}/${track}.json`;
}

function run(row: RunRow): CaptionRun {
  return {
    id: row.id, contentEntityId: row.content_entity_id, eventDate: row.event_date, title: row.title,
    track: row.track, mode: row.mode, playerUrl: row.player_url, playlistUrl: row.playlist_url,
    mediaStartAt: row.media_start_at, preRollMs: row.pre_roll_ms, model: row.model, status: row.status,
    lastSequence: row.last_sequence, lastSourceEndMs: row.last_source_end_ms, audioMs: row.audio_ms,
    speechMs: row.speech_ms, segments: row.segments, asrCalls: row.asr_calls, neurons: row.neurons,
    idlePolls: row.idle_polls, vttKey: row.vtt_key, manifestKey: row.manifest_key,
    firstPublishedAt: row.first_published_at, publishedThroughMs: row.published_through_ms,
    updatedAt: row.updated_at, endedAt: row.ended_at, lastError: row.last_error,
    mediaEndAt: row.media_end_at, emptyTail: row.empty_tail, lastTextAt: row.last_text_at,
    consecutiveFailures: row.consecutive_failures,
  };
}

export async function readRun(env: CaptureEnv, runId: string): Promise<CaptionRun | null> {
  const row = await env.CAPTIONS_DB.prepare('SELECT * FROM caption_run WHERE id = ?').bind(runId).first<RunRow>();
  return row ? run(row) : null;
}

export async function listRuns(env: CaptureEnv, eventDate: string): Promise<CaptionRun[]> {
  const rows = await env.CAPTIONS_DB.prepare('SELECT * FROM caption_run WHERE event_date = ? ORDER BY content_entity_id, track')
    .bind(eventDate).all<RunRow>();
  return rows.results.map(run);
}

export interface StartInput {
  contentEntityId: string;
  eventDate: string;
  track?: CaptionTrack;
  mode?: RunMode;
}

/** Resolves the player page, picks the audio-only track and records the run. */
export async function startRun(env: CaptureEnv, input: StartInput, deps: CaptureDeps): Promise<CaptionRun> {
  if (env.PARLVU_CAPTIONS !== 'on') throw new Error('ParlVu caption capture is disabled (PARLVU_CAPTIONS).');
  const track: CaptionTrack = input.track ?? 'fl';
  const playerUrl = (deps.playerUrl ?? playerUrlFor)(input.eventDate, input.contentEntityId);
  const response = await deps.fetch(playerUrl, { headers: PARLVU_HEADERS });
  if (!response.ok) throw new Error(`ParlVu player page answered ${response.status}.`);
  const page = parsePlayerPage(await response.text());
  if (!page) throw new Error('ParlVu player page carried no content entity id.');
  if (!page.mediaStartTime) throw new Error('ParlVu player page carried no media start time.');
  const stream = page.availableStreams.find((entry) => entry.audioOnly && entry.language === track);
  if (!stream) throw new Error(`ParlVu event ${input.contentEntityId} has no ${track} audio stream.`);
  const id = runIdFor(input.contentEntityId, input.eventDate, track);
  const now = deps.now();
  await env.CAPTIONS_DB.prepare(`INSERT INTO caption_run (
      id, content_entity_id, event_date, title, track, mode, player_url, playlist_url, media_start_at,
      pre_roll_ms, model, status, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title, player_url = excluded.player_url, updated_at = excluded.updated_at`)
    .bind(id, input.contentEntityId, input.eventDate, page.title, track, input.mode ?? 'backfill',
      playerUrl, stream.url, page.mediaStartTime, Math.round(stream.preRollSeconds * 1000), deps.provider.id, now)
    .run();
  const created = await readRun(env, id);
  if (!created) throw new Error('Caption run was not stored.');
  return created;
}

interface SegmentRow {
  sequence: number; start_ms: number; end_ms: number; text: string; language: CaptionLanguage;
  utterances_json: string | null;
}

export async function readSegments(env: CaptureEnv, runId: string): Promise<SegmentRow[]> {
  const rows = await env.CAPTIONS_DB.prepare(
    'SELECT sequence, start_ms, end_ms, text, language, utterances_json FROM caption_segment WHERE run_id = ? ORDER BY sequence')
    .bind(runId).all<SegmentRow>();
  return rows.results;
}

export interface Coverage {
  run: CaptionRun;
  publishedThroughMs: number;
  audioMs: number;
  speechMs: number;
  segments: number;
  firstPublishedAt: number | null;
}

export async function coverage(env: CaptureEnv, runId: string): Promise<Coverage | null> {
  const stored = await readRun(env, runId);
  if (!stored) return null;
  return {
    run: stored,
    publishedThroughMs: stored.publishedThroughMs ?? 0,
    audioMs: stored.audioMs,
    speechMs: stored.speechMs,
    segments: stored.segments,
    firstPublishedAt: stored.firstPublishedAt,
  };
}

export interface StepOptions {
  limit: number;
  live: boolean;
  /** Segments whose source end is this close to the live edge are not touched. */
  guardMs?: number;
  concurrency?: number;
  now?: number;
}

export interface StepResult {
  runId: string;
  published: number;
  skippedIncomplete: number;
  skippedClaimed: number;
  reused: number;
  failed: number;
  lastSequence: number | null;
  done: boolean;
  observedAt: number;
  latenciesMs: number[];
  error: string | null;
}

async function mapLimit<T, R>(items: T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

async function loadMediaPlaylist(deps: CaptureDeps, url: string): Promise<MediaPlaylist> {
  let current = url;
  for (let depth = 0; depth < 2; depth++) {
    const response = await deps.fetch(current, { headers: PARLVU_HEADERS });
    if (!response.ok) throw new Error(`Media playlist answered ${response.status}.`);
    const text = await response.text();
    const variant = variantPlaylistUri(text);
    if (!variant) return parseMediaPlaylist(text);
    current = resolvePlaylistUri(current, variant);
  }
  throw new Error('HLS playlist nesting is deeper than two levels.');
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function fetchAudio(fetchImpl: typeof fetch, url: string): Promise<Uint8Array> {
  let lastError = 'no attempt';
  for (let attempt = 1; attempt <= 3; attempt++) {
    const response = await fetchImpl(url, { headers: PARLVU_HEADERS });
    if (response.ok) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      // A 404, an empty body or an HTML error page is not audio. A partial AAC
      // segment is detectable by size: every observed 10 s segment is > 60 KB.
      if (bytes.byteLength < 1024) {
        lastError = `segment too small (${bytes.byteLength} bytes, ${response.headers.get('content-type') ?? 'no content type'})`;
      } else return bytes;
    } else {
      lastError = `HTTP ${response.status}`;
    }
    await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
  }
  throw new Error(`Audio fetch failed: ${lastError}`);
}

interface ClaimResult { owned: boolean; done: boolean }

async function claimAsr(env: CaptureEnv, sha: string, model: string, now: number, leaseMs = 120_000): Promise<ClaimResult> {
  const inserted = await env.CAPTIONS_DB.prepare(
    `INSERT INTO caption_asr_claim (audio_sha256, model, state, claimed_at) VALUES (?, ?, 'claimed', ?)
     ON CONFLICT(audio_sha256, model) DO NOTHING`).bind(sha, model, now).run();
  if ((inserted.meta?.changes ?? 0) > 0) return { owned: true, done: false };
  const existing = await env.CAPTIONS_DB.prepare(
    'SELECT state, claimed_at FROM caption_asr_claim WHERE audio_sha256 = ? AND model = ?')
    .bind(sha, model).first<{ state: 'claimed' | 'done'; claimed_at: number }>();
  if (!existing) return { owned: false, done: false };
  if (existing.state === 'done') return { owned: false, done: true };
  if (existing.claimed_at > now - leaseMs) return { owned: false, done: false };
  const takeover = await env.CAPTIONS_DB.prepare(
    `UPDATE caption_asr_claim SET claimed_at = ? WHERE audio_sha256 = ? AND model = ? AND state = 'claimed' AND claimed_at <= ?`)
    .bind(now, sha, model, now - leaseMs).run();
  return { owned: (takeover.meta?.changes ?? 0) > 0, done: false };
}

async function loadTranscript(env: CaptureEnv, model: string, sha: string): Promise<TranscriptionResult | null> {
  const object = await env.CAPTIONS.get(transcriptKey(model, sha));
  if (!object) return null;
  try {
    const stored = await object.json() as TranscriptionResult;
    return stored && typeof stored.text === 'string' ? stored : null;
  } catch {
    return null;
  }
}

function dominantLanguage(languages: CaptionLanguage[]): CaptionLanguage {
  if (languages.length === 0) return 'und';
  const counts = new Map<CaptionLanguage, number>();
  for (const language of languages) counts.set(language, (counts.get(language) ?? 0) + 1);
  const [best, count] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  // A bilingual sitting is not an English file with French in it.
  return count / languages.length >= 0.8 ? best : 'und';
}

async function publish(env: CaptureEnv, stored: CaptionRun, deps: CaptureDeps): Promise<void> {
  const segments = await readSegments(env, stored.id);
  const cues: Cue[] = segments.flatMap((segment) => {
    if (!segment.utterances_json) return [{ startMs: segment.start_ms, endMs: segment.end_ms, text: segment.text }];
    try {
      const utterances = JSON.parse(segment.utterances_json) as Array<{ startSec: number; endSec: number; text: string }>;
      const built = cuesForSegment({ startMs: segment.start_ms, endMs: segment.end_ms }, utterances);
      return built.length ? built : [{ startMs: segment.start_ms, endMs: segment.end_ms, text: segment.text }];
    } catch {
      return [{ startMs: segment.start_ms, endMs: segment.end_ms, text: segment.text }];
    }
  });
  const language = dominantLanguage(segments.map((segment) => segment.language));
  const vtt = vttFromCues(cues, {
    track: stored.track, language, title: stored.title,
    generatedAt: new Date(deps.now()).toISOString(),
  });
  const manifest = {
    runId: stored.id, contentEntityId: stored.contentEntityId, eventDate: stored.eventDate, title: stored.title,
    track: stored.track, mode: stored.mode, model: stored.model, status: stored.status,
    mediaStartAt: stored.mediaStartAt, preRollMs: stored.preRollMs,
    lastSequence: stored.lastSequence, publishedThroughMs: stored.publishedThroughMs,
    segments: segments.length, audioMs: stored.audioMs, speechMs: stored.speechMs,
    firstPublishedAt: stored.firstPublishedAt, updatedAt: stored.updatedAt,
    vttKey: stored.vttKey, language,
  };
  await Promise.all([
    env.CAPTIONS.put(stored.vttKey ?? vttKeyFor(stored.contentEntityId, stored.track), vtt, {
      httpMetadata: { contentType: 'text/vtt; charset=utf-8' },
    }),
    env.CAPTIONS.put(stored.manifestKey ?? manifestKeyFor(stored.contentEntityId, stored.track), JSON.stringify(manifest, null, 2), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
    }),
  ]);
}

interface SegmentOutcome {
  segment: PlannedSegment;
  sha: string;
  observedAt: number;
  transcript: TranscriptionResult | null;
  reused: boolean;
  error: string | null;
}

interface StepContext {
  env: CaptureEnv;
  runId: string;
  stored: CaptionRun;
  now: number;
  deps: CaptureDeps;
}

async function observeSegments(ctx: StepContext, playlist: MediaPlaylist, fromSequence: number) {
  const rows = playlist.segments.filter((segment) => segment.sequence > fromSequence);
  if (rows.length) {
    await ctx.env.CAPTIONS_DB.batch(rows.map((segment) => ctx.env.CAPTIONS_DB.prepare(
      'INSERT INTO caption_observed (run_id, sequence, observed_at) VALUES (?, ?, ?) ON CONFLICT(run_id, sequence) DO NOTHING')
      .bind(ctx.runId, segment.sequence, ctx.now)));
  }
  const stored = await ctx.env.CAPTIONS_DB.prepare(
    'SELECT sequence, observed_at FROM caption_observed WHERE run_id = ? AND sequence > ?')
    .bind(ctx.runId, fromSequence).all<{ sequence: number; observed_at: number }>();
  const map = new Map<number, number>();
  for (const row of stored.results) map.set(row.sequence, row.observed_at);
  return map;
}

interface Prepared {
  complete: PlannedSegment[];
  plannedRest: number;
  skippedIncomplete: number;
  start: { sequence: number | null; endMs: number | null };
  observedAt: Map<number, number>;
}

async function prepare(ctx: StepContext, options: StepOptions, playlist: MediaPlaylist): Promise<Prepared> {
  // A live DVR window can list the whole day. On the first live run, start at
  // the edge (one minute of look-back), never at the DVR's first sequence.
  const firstLive = options.live && ctx.stored.lastSequence === null && ctx.stored.lastSourceEndMs === null;
  const lookback = Math.ceil(60_000 / playlist.targetDurationMs);
  const lastListedSequence = playlist.segments[playlist.segments.length - 1].sequence;
  const fromSequence = firstLive
    ? Math.max(playlist.mediaSequence - 1, lastListedSequence - lookback)
    : ctx.stored.lastSequence ?? playlist.mediaSequence - 1;
  const observedAt = await observeSegments(ctx, playlist, fromSequence);
  const edge = options.live ? ctx.now - torontoLocalEpoch(ctx.stored.mediaStartAt) + ctx.stored.preRollMs : undefined;
  const plan = planCapture(playlist, {
    afterSequence: fromSequence,
    anchor: ctx.stored.lastSequence !== null && ctx.stored.lastSourceEndMs !== null
      ? { sequence: ctx.stored.lastSequence, endMs: ctx.stored.lastSourceEndMs } : null,
    preRollMs: ctx.stored.preRollMs,
    limit: options.limit,
    liveEdgeMs: edge,
  });
  const plannedRest = plan.segments.filter((segment) => !segment.preRollOnly);
  const preRoll = plan.segments.filter((segment) => segment.preRollOnly);
  const complete = edge === undefined ? plannedRest
    : plannedRest.filter((segment) => segment.sourceEndMs <= edge - (options.guardMs ?? CAPTION_GUARD_MS));
  let start: Prepared['start'] = { sequence: ctx.stored.lastSequence, endMs: ctx.stored.lastSourceEndMs };
  if (preRoll.length) {
    // Publisher pre-roll belongs to no event. Advance past it without paying
    // for transcription; those sequences are still recorded as seen.
    const last = preRoll[preRoll.length - 1];
    start = { sequence: last.sequence, endMs: last.sourceEndMs };
    await ctx.env.CAPTIONS_DB.prepare('UPDATE caption_run SET last_sequence = ?, last_source_end_ms = ?, updated_at = ? WHERE id = ?')
      .bind(last.sequence, last.sourceEndMs, ctx.now, ctx.runId).run();
  }
  return { complete, plannedRest: plannedRest.length, skippedIncomplete: plannedRest.length - complete.length, start, observedAt };
}

async function processSegment(ctx: StepContext, segment: PlannedSegment, observedAt: number): Promise<SegmentOutcome> {
  try {
    const bytes = await fetchAudio(ctx.deps.fetch, resolvePlaylistUri(ctx.stored.playlistUrl, segment.uri));
    const sha = await sha256Hex(bytes);
    const claim = await claimAsr(ctx.env, sha, ctx.stored.model, ctx.now);
    if (!claim.owned) {
      const existing = claim.done ? await loadTranscript(ctx.env, ctx.stored.model, sha) : null;
      if (!existing) return { segment, sha, observedAt, transcript: null, reused: false, error: 'claim' };
      await ctx.env.CAPTIONS.put(audioKey(sha), bytes, { httpMetadata: { contentType: 'audio/aac' } });
      return { segment, sha, observedAt, transcript: existing, reused: true, error: null };
    }
    await ctx.env.CAPTIONS.put(audioKey(sha), bytes, { httpMetadata: { contentType: 'audio/aac' } });
    const transcript = await ctx.deps.provider.transcribe(bytes);
    await ctx.env.CAPTIONS.put(transcriptKey(ctx.stored.model, sha), JSON.stringify(transcript), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
    });
    await ctx.env.CAPTIONS_DB.prepare(
      `UPDATE caption_asr_claim SET state = 'done' WHERE audio_sha256 = ? AND model = ?`).bind(sha, ctx.stored.model).run();
    return { segment, sha, observedAt, transcript, reused: false, error: null };
  } catch (error) {
    return { segment, sha: '', observedAt, transcript: null, reused: false,
      error: error instanceof Error ? error.message : 'segment failed' };
  }
}

export const EMPTY_TAIL_FOR_PAGE_CHECK = 5;
export const EMPTY_TAIL_TO_END = 6;
export const ADJOURN_GRACE_MS = 120_000;
export const MAX_CONSECUTIVE_FAILURES = 3;

interface PageState {
  status: 'live' | 'adjourned' | 'unknown';
  mediaEndAt: string | null;
}

async function readPageState(deps: CaptureDeps, playerUrl: string): Promise<PageState | null> {
  try {
    const response = await deps.fetch(playerUrl, { headers: PARLVU_HEADERS });
    if (!response.ok) return null;
    const page = parsePlayerPage(await response.text());
    return page ? { status: page.status, mediaEndAt: page.mediaEndTime } : null;
  } catch {
    return null;
  }
}

/** The page must say adjourned and the last real caption must be older than the grace. */
function adjournGracePassed(lastTextAt: number | null, now: number): boolean {
  return lastTextAt === null || now - lastTextAt >= ADJOURN_GRACE_MS;
}

async function finishRun(env: CaptureEnv, runId: string, now: number, mediaEndAt: string | null): Promise<void> {
  const stored = await readRun(env, runId);
  await env.CAPTIONS_DB.prepare(
    `UPDATE caption_run SET status = 'complete', ended_at = ?, media_end_at = COALESCE(?, media_end_at),
       last_error = NULL, updated_at = ? WHERE id = ?`)
    .bind(now, mediaEndAt, now, runId).run();
  if (stored) await recordSessionEnd(env, stored, now, mediaEndAt);
}

/** Mirrors the end of a sitting into `parlvu_live_session`, so the workspace
 * answer says "ended, awaiting Hansard" instead of having no record at all.
 * Best effort: capture must not fail because the surface store is absent. */
async function recordSessionEnd(env: CaptureEnv, stored: CaptionRun, now: number, mediaEndAt: string | null): Promise<void> {
  if (!env.CIVIC_DB) return;
  try {
    await env.CIVIC_DB.prepare(
      `INSERT INTO parlvu_live_session (
         id, content_entity_id, event_date, title, player_url, status, media_start_at, media_end_at,
         discovered_at, last_seen_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'adjourned', ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         status = 'adjourned', media_end_at = COALESCE(excluded.media_end_at, media_end_at),
         last_seen_at = excluded.last_seen_at, updated_at = excluded.updated_at`)
      .bind(`${stored.contentEntityId}:${stored.eventDate}`, stored.contentEntityId, stored.eventDate,
        stored.title, stored.playerUrl, stored.mediaStartAt, mediaEndAt, now, now, now)
      .run();
  } catch {
    // The caption record is authoritative for capture; this mirror is advisory.
  }
}

interface CommitTotals {
  published: number; reused: number; failed: number; calls: number; neurons: number;
  audioMs: number; speechMs: number; lastSequence: number | null; lastSourceEnd: number | null;
  latenciesMs: number[]; error: string | null; claimed: boolean;
  /** Trailing run of empty ASR outputs, carried from the stored run. */
  emptyTail: number;
  lastTextAt: number | null;
  /** End of the last non-empty caption, on the player clock. */
  lastTextEndMs: number | null;
}

async function commitSegments(
  ctx: StepContext, outcomes: SegmentOutcome[], start: { sequence: number | null; endMs: number | null },
): Promise<CommitTotals> {
  const totals: CommitTotals = {
    published: 0, reused: 0, failed: 0, calls: 0, neurons: 0, audioMs: 0, speechMs: 0,
    lastSequence: start.sequence, lastSourceEnd: start.endMs, latenciesMs: [], error: null, claimed: false,
    emptyTail: ctx.stored.emptyTail, lastTextAt: ctx.stored.lastTextAt, lastTextEndMs: null,
  };
  for (const outcome of outcomes) {
    if (outcome.error === 'claim') { totals.claimed = true; totals.error = 'segment claimed by another run'; break; }
    if (outcome.error || !outcome.transcript) {
      totals.failed++; totals.error = outcome.error ?? 'missing transcript'; break;
    }
    if (outcome.reused) totals.reused++; else { totals.calls++; totals.neurons += outcome.transcript.neurons ?? 0; }
    const language = captionLanguage(outcome.transcript.language, outcome.transcript.languageProbability);
    const cues = cuesForSegment({ startMs: outcome.segment.startMs, endMs: outcome.segment.endMs }, outcome.transcript.utterances);
    const text = normalizeCues(cues).map((cue) => cue.text).join(' ').trim() || outcome.transcript.text;
    totals.audioMs += outcome.segment.durationMs;
    totals.speechMs += Math.round((outcome.transcript.speechSec ?? outcome.transcript.durationSec ?? 0) * 1000);
    totals.lastSequence = outcome.segment.sequence;
    totals.lastSourceEnd = outcome.segment.sourceEndMs;
    if (!text) {
      // Silence is not a caption. Keep the ASR JSON in R2 for audit, advance the
      // sequence so a restart does not redo it, and leave published_through at
      // the last real caption.
      totals.emptyTail++;
      continue;
    }
    await ctx.env.CAPTIONS_DB.prepare(
      `INSERT INTO caption_segment (
         id, run_id, sequence, source_start_ms, source_end_ms, start_ms, end_ms, language, text,
         audio_sha256, model, avg_logprob, no_speech_prob, utterances_json, observed_at, published_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(run_id, sequence) DO NOTHING`)
      .bind(`${ctx.runId}:${outcome.segment.sequence}`, ctx.runId, outcome.segment.sequence,
        outcome.segment.sourceStartMs, outcome.segment.sourceEndMs, outcome.segment.startMs, outcome.segment.endMs,
        language, text, outcome.sha, ctx.stored.model, outcome.transcript.avgLogprob, outcome.transcript.noSpeechProb,
        JSON.stringify(outcome.transcript.utterances), outcome.observedAt, ctx.now)
      .run();
    totals.published++;
    totals.emptyTail = 0;
    totals.lastTextAt = ctx.now;
    totals.lastTextEndMs = outcome.segment.endMs;
    totals.latenciesMs.push(ctx.now - outcome.observedAt);
  }
  return totals;
}

interface ProgressOutcome {
  status: RunStatus;
  done: boolean;
  mediaEndAt: string | null;
  failures: number;
}

async function saveProgress(ctx: StepContext, totals: CommitTotals, outcome: ProgressOutcome): Promise<void> {
  const publishedThrough = totals.lastTextEndMs === null ? ctx.stored.publishedThroughMs
    : Math.max(ctx.stored.publishedThroughMs ?? 0, totals.lastTextEndMs);
  await ctx.env.CAPTIONS_DB.prepare(`UPDATE caption_run SET
      status = ?, last_sequence = ?, last_source_end_ms = ?, audio_ms = audio_ms + ?, speech_ms = speech_ms + ?,
      segments = segments + ?, asr_calls = asr_calls + ?, neurons = neurons + ?, idle_polls = ?,
      empty_tail = ?, last_text_at = ?, consecutive_failures = ?, media_end_at = COALESCE(?, media_end_at),
      vtt_key = ?, manifest_key = ?, first_published_at = COALESCE(first_published_at, ?),
      published_through_ms = ?, updated_at = ?, ended_at = ?, last_error = ?
    WHERE id = ?`)
    .bind(outcome.status, totals.lastSequence, totals.lastSourceEnd, totals.audioMs, totals.speechMs,
      totals.published, totals.calls, totals.neurons, totals.published > 0 ? 0 : ctx.stored.idlePolls + 1,
      totals.emptyTail, totals.lastTextAt, outcome.failures,
      outcome.mediaEndAt, ctx.stored.vttKey ?? vttKeyFor(ctx.stored.contentEntityId, ctx.stored.track),
      ctx.stored.manifestKey ?? manifestKeyFor(ctx.stored.contentEntityId, ctx.stored.track),
      totals.published > 0 ? ctx.now : null, publishedThrough, ctx.now,
      outcome.done ? ctx.now : null, totals.error, ctx.runId)
    .run();
}

async function ensureKeys(env: CaptureEnv, stored: CaptionRun): Promise<CaptionRun> {
  const vttKey = stored.vttKey ?? vttKeyFor(stored.contentEntityId, stored.track);
  const manifestKey = stored.manifestKey ?? manifestKeyFor(stored.contentEntityId, stored.track);
  await env.CAPTIONS_DB.prepare('UPDATE caption_run SET vtt_key = ?, manifest_key = ? WHERE id = ?')
    .bind(vttKey, manifestKey, stored.id).run();
  return { ...stored, vttKey, manifestKey };
}

/** Pre-playlist check: an adjourned page plus a silent tail ends the run even
 * when the publisher keeps serving segments or the playlist is gone. */
async function liveEndBeforePlaylist(ctx: StepContext, options: StepOptions): Promise<PageState | null> {
  if (!options.live) return null;
  const shouldAsk = ctx.stored.emptyTail >= EMPTY_TAIL_FOR_PAGE_CHECK || ctx.stored.idlePolls >= 6;
  if (!shouldAsk || !adjournGracePassed(ctx.stored.lastTextAt, ctx.now)) return null;
  const page = await readPageState(ctx.deps, ctx.stored.playerUrl);
  return page?.status === 'adjourned' ? page : null;
}

/** Post-commit decision: page adjourned, terminal failure, or a finished backfill. */
async function decideCompletion(
  ctx: StepContext, options: StepOptions, totals: CommitTotals, playlist: MediaPlaylist, plannedRest: number,
): Promise<ProgressOutcome> {
  const failures = totals.failed > 0 ? ctx.stored.consecutiveFailures + 1 : 0;
  const terminal = failures >= MAX_CONSECUTIVE_FAILURES;
  let adjourned: PageState | null = null;
  if (options.live && !terminal && totals.emptyTail >= EMPTY_TAIL_TO_END
    && adjournGracePassed(totals.lastTextAt, ctx.now)) {
    const page = await readPageState(ctx.deps, ctx.stored.playerUrl);
    if (page?.status === 'adjourned') adjourned = page;
  }
  const lastListed = playlist.segments[playlist.segments.length - 1].sequence;
  const exhausted = !options.live && totals.failed === 0 && totals.lastSequence !== null
    && totals.lastSequence >= lastListed && plannedRest >= 0;
  const done = terminal || Boolean(adjourned) || exhausted;
  return {
    status: terminal ? 'failed' : done ? 'complete' : 'running',
    done,
    mediaEndAt: adjourned?.mediaEndAt ?? null,
    failures,
  };
}

async function idleStep(
  ctx: StepContext, prepared: Prepared, options: StepOptions, result: StepResult,
): Promise<StepResult> {
  const idle = ctx.stored.idlePolls + 1;
  const page = options.live && idle % 6 === 0 ? await readPageState(ctx.deps, ctx.stored.playerUrl) : null;
  const done = Boolean(page?.status === 'adjourned' && adjournGracePassed(ctx.stored.lastTextAt, ctx.now));
  await ctx.env.CAPTIONS_DB.prepare(
    `UPDATE caption_run SET idle_polls = ?, status = ?, ended_at = ?, media_end_at = COALESCE(?, media_end_at),
       updated_at = ? WHERE id = ?`)
    .bind(idle, done ? 'complete' : 'running', done ? ctx.now : null, page?.mediaEndAt ?? null, ctx.now, ctx.runId).run();
  result.lastSequence = prepared.start.sequence;
  result.done = done;
  return result;
}

/** One bounded pass: fetch the playlist, transcribe new complete segments, publish. */
export async function captureStep(env: CaptureEnv, runId: string, options: StepOptions, deps: CaptureDeps): Promise<StepResult> {
  const stored = await readRun(env, runId);
  if (!stored) throw new Error(`Unknown caption run ${runId}.`);
  const now = options.now ?? deps.now();
  const result: StepResult = {
    runId, published: 0, skippedIncomplete: 0, skippedClaimed: 0, reused: 0, failed: 0,
    lastSequence: stored.lastSequence, done: stored.status === 'complete', observedAt: now, latenciesMs: [],
    error: null,
  };
  if (result.done) return result;

  // The kill switch is checked on every pass, not only at the entry points: a
  // Workflow already running when the flag flips must stop before its next ASR
  // call. The run stays `running` with a `last_error` so turning capture back on
  // resumes it (the cron replaces a run with no progress after 5 minutes).
  if (env.PARLVU_CAPTIONS !== 'on') {
    const error = 'ParlVu caption capture is disabled (PARLVU_CAPTIONS).';
    await env.CAPTIONS_DB.prepare('UPDATE caption_run SET last_error = ?, updated_at = ? WHERE id = ?')
      .bind(error, now, runId).run();
    result.error = error;
    result.done = true;
    return result;
  }

  // Cost safety, checked before any ASR call. One ASR path, one daily
  // audio-minute budget: CAPTIONS_MAX_LIVE already bounds concurrent live runs
  // per tick, so this is not a second concurrency mechanism. A run stopped here
  // is a bounded failure: terminal for the day, reset by an operator.
  const capMs = dailyCapMs(env);
  const used = await env.CAPTIONS_DB.prepare(
    'SELECT COALESCE(SUM(audio_ms), 0) AS used FROM caption_run WHERE event_date = ?')
    .bind(torontoDate(now)).first<{ used: number }>();
  if ((used?.used ?? 0) >= capMs) {
    const error = `Daily audio-minute cap reached (CAPTIONS_DAILY_MINUTES=${capMs / 60_000}).`;
    await env.CAPTIONS_DB.prepare(
      `UPDATE caption_run SET status = 'failed', ended_at = ?, last_error = ?, updated_at = ? WHERE id = ?`)
      .bind(now, error, now, runId).run();
    result.error = error;
    result.done = true;
    return result;
  }

  const ctx: StepContext = { env, runId, stored, now, deps };
  const end = await liveEndBeforePlaylist(ctx, options);
  if (end) {
    await finishRun(env, runId, now, end.mediaEndAt);
    result.done = true;
    return result;
  }

  const playlist = await loadMediaPlaylist(deps, stored.playlistUrl);
  const prepared = await prepare(ctx, options, playlist);
  result.skippedIncomplete = prepared.skippedIncomplete;
  if (prepared.complete.length === 0) return idleStep(ctx, prepared, options, result);

  const outcomes = await mapLimit(prepared.complete, options.concurrency ?? 6, (segment) =>
    processSegment(ctx, segment, prepared.observedAt.get(segment.sequence) ?? now));
  const totals = await commitSegments(ctx, outcomes, prepared.start);
  const outcome = await decideCompletion(ctx, options, totals, playlist, prepared.plannedRest - prepared.complete.length);
  await saveProgress(ctx, totals, outcome);

  result.published = totals.published;
  result.reused = totals.reused;
  result.failed = totals.failed;
  result.skippedClaimed = totals.claimed ? 1 : 0;
  result.error = totals.error;
  result.latenciesMs = totals.latenciesMs;
  result.lastSequence = totals.lastSequence;
  result.done = outcome.done;

  const updated = await readRun(env, runId);
  if (updated) await publish(env, updated.vttKey && updated.manifestKey ? updated : await ensureKeys(env, updated), deps);
  return result;
}
/** Backfill: pass until the playlist is exhausted. Bounded by `maxSteps`. */
export async function captureEvent(
  env: CaptureEnv, runId: string, deps: CaptureDeps,
  options: { limit?: number; concurrency?: number; maxSteps?: number } = {},
): Promise<StepResult> {
  const limit = options.limit ?? 120;
  const maxSteps = options.maxSteps ?? 200;
  let last: StepResult | null = null;
  for (let step = 0; step < maxSteps; step++) {
    last = await captureStep(env, runId, { limit, live: false, concurrency: options.concurrency }, deps);
    if (last.done || last.failed > 0 || last.published === 0) break;
  }
  return last ?? { runId, published: 0, skippedIncomplete: 0, skippedClaimed: 0, reused: 0, failed: 0,
    lastSequence: null, done: false, observedAt: deps.now(), latenciesMs: [], error: 'no steps' };
}