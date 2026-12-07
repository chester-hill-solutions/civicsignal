import { AccessError } from '../access';
import { discoverLiveSessions, isoDate, torontoDate, type DiscoveryDeps } from '../parlvu/discovery.server';
import { readParlvuLiveSessions, upsertParlvuSessions } from '../parlvu/store.server';
import type { KVNamespaceLike } from '../spine/kv-cache';
import type { Env } from '../types';

/** The only ParlVu live path in v1: exact match, no subpaths or query. */
export const PARLVU_LIVE_PATH = '/api/parlvu/live';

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
      const { fetchedAt, sessions } = await discoverLiveSessions(deps, cache);
      await upsertParlvuSessions(db, sessions, fetchedAt);
      return readParlvuLiveSessions(db, isoDate(torontoDate(fetchedAt)), fetchedAt);
    };
  };
}