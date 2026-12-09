import { AccessError } from '../access';
import { archiveParlvuSource, type ParlvuArchiveBucket, type ParlvuArchivedSource } from '../parlvu/archive.server';
import { discoverLiveSessions, isoDate, torontoDate, type DiscoveredSession, type DiscoveryDeps } from '../parlvu/discovery.server';
import {
  markParlvuSupersessions, PARLVU_RETENTION_DAYS, pruneParlvuSessions, readParlvuLiveSessions,
  redactParlvuMedia, upsertParlvuSessions,
} from '../parlvu/store.server';
import type { KVNamespaceLike } from '../spine/kv-cache';
import type { Env } from '../types';

/** The only ParlVu live path in v1: exact match, no subpaths or query. */
export const PARLVU_LIVE_PATH = '/api/parlvu/live';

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
