import { createSearchParams } from '@chester-hill-solutions/search-params';
import { legacyWorkspaceApiKey, resolveWorkspaceApiKey } from '../../../src/admin/workspace-credentials.server';
import { apiOrigin } from './api-docs-content';
import { resolveFeatures, workspaceFeatureAllowed } from './gates.server';

export type WorkspaceApiEnv = {
  APP_AUTH_DB?: D1Database;
  API_AUTH_DB?: D1Database;
  VAULT_MASTER_KEY?: string;
  FREE_MONTHLY_ALLOWANCE?: string;
  CIVICSIGNAL_API?: Pick<Fetcher, 'fetch'>;
  CIVICSIGNAL_API_URL?: string;
  WORKSPACE_STATUTE_LOOKUP_ID?: string;
  WORKSPACE_STATUTE_LOOKUP_KEY?: string;
  WORKSPACE_API_CREDENTIALS?: string;
  WORKSPACE_GATE_PLAN?: string;
  WORKSPACE_GATE_KILL?: string;
  WORKSPACE_GATE_ALLOW?: string;
  WORKSPACE_GATE_OVERRIDES?: string;
};

const canonicalPaths = new Set([
  '/api/statutes', '/api/changes', '/api/gazette/changes',
  '/api/workspace/feed', '/api/workspace/related', '/api/workspace/record', '/api/parlvu/live',
]);

function isCanonicalPath(path: string) {
  if (canonicalPaths.has(path)) return true;
  return /^\/api\/parlvu\/sitting\/[A-Za-z0-9._~-]+$/u.test(path);
}

function entitlementsForPath(path: string): readonly ('workspace.file_feed' | 'workspace.parlvu')[] {
  if (path === '/api/workspace/feed' || path === '/api/workspace/related' || path === '/api/workspace/record' ||
      path === '/api/changes' || path === '/api/gazette/changes') return ['workspace.file_feed'];
  if (path === '/api/parlvu/live' || path.startsWith('/api/parlvu/sitting/')) return ['workspace.file_feed', 'workspace.parlvu'];
  return [];
}

function apiBase(env: WorkspaceApiEnv) {
  const value = env.CIVICSIGNAL_API_URL?.trim();
  if (!value) return apiOrigin;
  try {
    const url = new URL(value);
    const canonicalOrigin = value === url.origin || value === `${url.origin}/`;
    if (!canonicalOrigin || url.username || url.password) return null;
    if (url.protocol === 'https:' && url.origin === new URL(apiOrigin).origin) return url.origin;
    if ((import.meta.env.MODE === 'development' || import.meta.env.MODE === 'test')
      && url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)) {
      return url.origin;
    }
    return null;
  } catch {
    return null;
  }
}

function apiSetup(env: WorkspaceApiEnv, workspaceId: string | null) {
  const api = env.CIVICSIGNAL_API;
  const apiUrl = env.CIVICSIGNAL_API_URL?.trim();
  if (!api && !apiUrl) return null;
  const base = apiBase(env);
  if (!base) return null;
  if (workspaceId !== null && (!workspaceId || workspaceId.trim() !== workspaceId)) return null;
  return { api, apiUrl, base };
}

export type WorkspaceApiOptions = {
  /** Forwarded to the API; used for If-None-Match on the sitting answer. */
  headers?: HeadersInit;
  /** Long-poll reads need more than the default timeout. */
  timeoutMs?: number;
};

/**
 * Build one authenticated request function. `workspaceId` is present only for
 * workspace-scoped routes: those carry the workspace in the query and header,
 * and the API checks them against the key's issuing workspace. Feature
 * entitlements are checked before the request leaves Home.
 */
function buildWorkspaceApiRequest(env: WorkspaceApiEnv, workspaceId: string | null, setup: NonNullable<ReturnType<typeof apiSetup>>, key: string) {
  const { api, apiUrl, base } = setup;
  return async (path: string, query: Record<string, string | number> = {}, options: WorkspaceApiOptions = {}) => {
    if (typeof path !== 'string' || !isCanonicalPath(path)) {
      return new Response(null, { status: 400 });
    }
    if (workspaceId !== null) {
      try {
        for (const entitlement of entitlementsForPath(path)) {
          const allowed = env.APP_AUTH_DB
            ? await workspaceFeatureAllowed(env.APP_AUTH_DB, env, workspaceId, entitlement)
            : resolveFeatures(env, { workspaceId, role: 'viewer', canWritePolicy: false, canManageMembers: false })[entitlement].allowed;
          if (!allowed) {
            return new Response(null, { status: 403 });
          }
        }
      } catch {
        return new Response(null, { status: 503 });
      }
    }
    const url = new URL(path, base);
    const scoped = ['/api/statutes', '/api/changes', '/api/gazette/changes'].includes(path);
    url.search = createSearchParams({ ...query, ...(scoped && workspaceId ? { workspace: workspaceId } : {}) }).toString();
    const headers = new Headers({ Accept: 'application/json', Authorization: `Bearer ${key}` });
    if (workspaceId !== null) headers.set('X-CivicSignal-Workspace', workspaceId);
    for (const [name, value] of new Headers(options.headers)) headers.set(name, value);
    const request = new Request(url, {
      headers, redirect: 'manual', signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
    });
    if (apiUrl) return fetch(request);
    return api!.fetch(request);
  };
}

/** Legacy bootstrap/local path. Runtime callers must use workspaceApiRequestResolved. */
export function workspaceApiRequest(env: WorkspaceApiEnv, workspaceId: string) {
  const setup = apiSetup(env, workspaceId);
  if (!setup) return null;
  const key = legacyWorkspaceApiKey(env, workspaceId);
  return key ? buildWorkspaceApiRequest(env, workspaceId, setup, key) : null;
}

/** Resolve the workspace's current credential from Vault, with the legacy env map only as fallback. */
export async function workspaceApiRequestResolved(env: WorkspaceApiEnv, workspaceId: string) {
  const setup = apiSetup(env, workspaceId);
  if (!setup) return null;
  const key = await resolveWorkspaceApiKey(env, workspaceId);
  return key ? buildWorkspaceApiRequest(env, workspaceId, setup, key) : null;
}

/**
 * The ParlVu live feed is authenticated but not workspace-scoped: it returns
 * public publisher metadata, carries no workspace parameter and the API meters
 * the call to the key's issuing workspace. Every signed-in workspace can read
 * it with the one configured feed credential; requiring the URL workspace to
 * equal the key's workspace would leave the panel unavailable everywhere but
 * the pilot workspace.
 */
export function workspaceLiveRequest(env: WorkspaceApiEnv) {
  const raw = env.WORKSPACE_STATUTE_LOOKUP_KEY;
  const key = raw && raw.trim() === raw && !/\s/u.test(raw) ? raw : null;
  if (!key) return null;
  const setup = apiSetup(env, null);
  if (!setup) return null;
  const request = buildWorkspaceApiRequest(env, null, setup, key);
  return (path: '/api/parlvu/live' | `/api/parlvu/sitting/${string}`,
    query: Record<string, string | number> = {}, options: WorkspaceApiOptions = {}) => request(path, query, options);
}
