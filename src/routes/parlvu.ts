import { AccessError } from '../access';
import { answerVersionKey, etagFor, ifNoneMatchMatches, resolveSittingDate } from '../parlvu/answer';
import { archiveParlvuSource, type ParlvuArchiveBucket, type ParlvuArchivedSource } from '../parlvu/archive.server';
import { discoverLiveSessions, type DiscoveredSession, type DiscoveryDeps } from '../parlvu/discovery.server';
import { buildSittingAnswer, refreshSittingSessions, sittingVersion } from '../parlvu/sitting.server';
import { isoDate, torontoDate } from '../parlvu/time';
import { RequestInputError } from '../http';
import {
  markParlvuSupersessions, PARLVU_RETENTION_DAYS, pruneParlvuSessions, readParlvuLiveSessions,
  redactParlvuMedia, upsertParlvuSessions,
} from '../parlvu/store.server';
import type { KVNamespaceLike } from '../spine/kv-cache';
import type { Env } from '../types';

/** The only ParlVu live path in v1: exact match, no subpaths or query. */
export const PARLVU_LIVE_PATH = '/api/parlvu/live';
/** The sitting answer: /api/parlvu/sitting/<YYYY-MM-DD|today|yesterday>. */
export const PARLVU_SITTING_PREFIX = '/api/parlvu/sitting/';
export const PARLVU_SITTING_MAX_WAIT_SECONDS = 25;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The list plus the session's own player page, so the row can be replayed. */
function manifestFor(session: DiscoveredSession, archived: ParlvuArchivedSource[]): ParlvuArchivedSource[] {
  return archived.filter((source) => source.kind === 'list'
    || (source.kind === 'player' && source.eventId === session.eventId));
}

/**
 * Authenticated workspace route. `deps` is the test seam for the upstream
 * fetch and clock; production uses global fetch and Date.now.
 */
export function prepareParlvu(url: URL, deps: DiscoveryDeps = {}) {
  if (url.pathname !== PARLVU_LIVE_PATH || url.search !== '') return undefined;
  return (env: Env) => {
    if (env.PARLVU_PREVIEW !== 'on') {
      throw new AccessError('UNSUPPORTED_COVERAGE', 'The ParlVu live preview is disabled.', 501);
    }
    const db = env.CIVIC_DB;
    if (!db) throw new AccessError('RETRIEVAL_UNAVAILABLE', 'ParlVu live storage is unavailable.', 503);
    return async () => {
      const cache = env.CIVIC_CACHE as KVNamespaceLike | undefined;
      const { fetchedAt, sessions, sources } = await discoverLiveSessions(deps, cache);

      // Archive is audit material, not a reason to fail the live read. The
      // rights gate keeps the whole route off in production for now.
      const bucket = env.CORPORA as ParlvuArchiveBucket | undefined;
      const archived: ParlvuArchivedSource[] = [];
      if (bucket) {
        for (const source of sources) {
          try {
            archived.push(await archiveParlvuSource(bucket, source));
          } catch {
            // Archive is audit material; a storage failure must not hide the
            // live feed. The manifest simply keeps its previous objects.
          }
        }
      }

      await upsertParlvuSessions(db, sessions.map((session) => {
        const manifest = manifestFor(session, archived);
        return manifest.length ? { ...session, archiveManifest: manifest } : session;
      }), fetchedAt);
      await markParlvuSupersessions(db, env.HANSARD_DB ?? db, fetchedAt);
      const cutoff = isoDate(torontoDate(fetchedAt - PARLVU_RETENTION_DAYS * DAY_MS));
      await pruneParlvuSessions(db, cutoff, bucket);
      await redactParlvuMedia(db, fetchedAt);
      return readParlvuLiveSessions(db, isoDate(torontoDate(fetchedAt)), fetchedAt);
    };
  };
}

type SittingTrack = 'fl' | 'en' | 'fr';

function sittingTrack(value: string | null): SittingTrack | null | undefined {
  if (value === null) return null;
  return value === 'fl' || value === 'en' || value === 'fr' ? value : undefined;
}

function waitSeconds(value: string | null): number {
  if (value === null) return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(PARLVU_SITTING_MAX_WAIT_SECONDS, Math.floor(parsed))) : 0;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sittingHeaders(etag: string, now: number, state?: string): Headers {
  const headers = new Headers({
    'content-type': 'application/json; charset=UTF-8',
    'cache-control': 'private, no-cache, max-age=0, must-revalidate',
    'etag': etag,
    'vary': 'Authorization',
    'x-civicsignal-checked-at': String(now),
  });
  if (state) headers.set('x-civicsignal-sitting-state', state);
  return headers;
}

function notModified(etag: string, now: number): Response {
  return new Response(null, { status: 304, headers: sittingHeaders(etag, now) });
}

/**
 * The sitting answer route. It is deliberately separate from the metadata
 * live route: reads are cheap, conditional and long-pollable, and they never
 * run transcription. Discovery is refreshed at most once per 30 s for the
 * requested date, so a past sitting can be resolved after the fact.
 *
 * The route returns a Response so ETag/304 and the bounded long-poll can be
 * expressed without changing the shared JSON helper; index.ts passes it
 * through with security headers and does not meter conditional polls.
 */
export function prepareParlvuSitting(url: URL, deps: DiscoveryDeps = {}) {
  if (!url.pathname.startsWith(PARLVU_SITTING_PREFIX)) return undefined;
  let raw: string;
  try {
    raw = decodeURIComponent(url.pathname.slice(PARLVU_SITTING_PREFIX.length));
  } catch {
    return undefined;
  }
  if (!raw || raw.includes('/')) return undefined;
  if (!/^(today|yesterday|\d{4}-\d{2}-\d{2})$/u.test(raw)) return undefined;

  return async (env: Env, request: Request): Promise<Response> => {
    if (env.PARLVU_PREVIEW !== 'on') {
      throw new AccessError('UNSUPPORTED_COVERAGE', 'The ParlVu sitting answer is disabled.', 501);
    }
    const db = env.CIVIC_DB;
    if (!db) throw new AccessError('RETRIEVAL_UNAVAILABLE', 'ParlVu sitting storage is unavailable.', 503);

    for (const key of url.searchParams.keys()) {
      if (key !== 'wait' && key !== 'track') throw new RequestInputError(`Unknown query parameter: ${key}.`);
    }
    const track = sittingTrack(url.searchParams.get('track'));
    if (track === undefined) throw new RequestInputError('track must be fl, en or fr.');
    const wait = waitSeconds(url.searchParams.get('wait'));

    const clock = () => deps.now?.() ?? Date.now();
    const startedAt = clock();
    const today = isoDate(torontoDate(startedAt));
    const resolved = resolveSittingDate(raw, startedAt, today);
    if (!resolved) throw new RequestInputError('Use today, yesterday or a YYYY-MM-DD date.');

    const refresh = await refreshSittingSessions(env, resolved.date, startedAt, { deps });
    await markParlvuSupersessions(db, env.HANSARD_DB ?? db, startedAt);

    const version = async (now: number) => {
      const parts = await sittingVersion(db, env.CAPTIONS_DB, resolved.date, now);
      // A 304 must not hide the live -> stale transition when no row changes.
      if (resolved.date === today) parts.push(String(Math.floor(now / 60_000)));
      return parts;
    };

    const current = await version(startedAt);
    const etag = await etagFor(answerVersionKey(current));
    if (ifNoneMatchMatches(request.headers.get('if-none-match'), etag)) {
      return notModified(etag, startedAt);
    }

    if (wait > 0 && resolved.date === today) {
      for (let second = 0; second < wait; second++) {
        await sleep(1000);
        const now = clock();
        const nextEtag = await etagFor(answerVersionKey(await version(now)));
        if (nextEtag !== etag) {
          const answer = await buildSittingAnswer(env, resolved.date, {
            resolvedFrom: resolved.resolvedFrom, now, track,
            discoveryFailed: refresh === 'failed',
          });
          return new Response(JSON.stringify(answer), { status: 200, headers: sittingHeaders(nextEtag, now, answer.state) });
        }
      }
      const now = clock();
      const finalEtag = await etagFor(answerVersionKey(await version(now)));
      return notModified(finalEtag, now);
    }

    const now = clock();
    const etagAtRead = await etagFor(answerVersionKey(await version(now)));
    const answer = await buildSittingAnswer(env, resolved.date, {
      resolvedFrom: resolved.resolvedFrom, now, track,
      discoveryFailed: refresh === 'failed',
    });
    return new Response(JSON.stringify(answer), { status: 200, headers: sittingHeaders(etagAtRead, now, answer.state) });
  };
}
