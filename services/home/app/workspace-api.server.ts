import { createSearchParams } from '@chester-hill-solutions/search-params';
import { apiOrigin } from './api-docs-content';
import type { AppEnv } from './env.server';

export type WorkspaceApiEnv = Pick<AppEnv,
  'CIVICSIGNAL_API_URL' | 'WORKSPACE_STATUTE_LOOKUP_ID' | 'WORKSPACE_STATUTE_LOOKUP_KEY'> & {
  /** The binding is only ever used for fetch, and test stubs provide just that. */
  CIVICSIGNAL_API?: Pick<NonNullable<AppEnv['CIVICSIGNAL_API']>, 'fetch'>;
};

function apiBase(env: WorkspaceApiEnv) {
  const value = env.CIVICSIGNAL_API_URL?.trim();
  if (!value) return apiOrigin;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname))
      ? url.origin : null;
  } catch {
    return null;
  }
}

export type WorkspaceApiOptions = {
  /** Forwarded to the API; used for If-None-Match on the sitting answer. */
  headers?: HeadersInit;
  /** Long-poll reads need more than the default 8 s. */
  timeoutMs?: number;
};

/**
 * Build one authenticated request function. `workspaceId` is present only for
 * workspace-scoped routes: those carry the workspace in the query and the API
 * checks it against the key's issuing workspace.
 */
function apiRequest(env: WorkspaceApiEnv, workspaceId: string | null) {
  const api = env.CIVICSIGNAL_API;
  const base = apiBase(env);
  const key = env.WORKSPACE_STATUTE_LOOKUP_KEY?.trim();
  if ((!api && !base) || !base || !key || /\s/u.test(key)) return null;
  return (path: string, query: Record<string, string | number> = {}, options: WorkspaceApiOptions = {}) => {
    const url = new URL(path, base);
    const scoped = ['/api/statutes', '/api/changes', '/api/gazette/changes'].includes(path);
    url.search = createSearchParams({ ...query, ...(scoped && workspaceId ? { workspace: workspaceId } : {}) }).toString();
    const headers = new Headers({ Accept: 'application/json', Authorization: `Bearer ${key}` });
    for (const [name, value] of new Headers(options.headers)) headers.set(name, value);
    const request = new Request(url, {
      headers, redirect: 'manual', signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
    });
    if (env.CIVICSIGNAL_API_URL) return fetch(request);
    if (!api) throw new Error('The API service binding is unavailable.');
    return api.fetch(request);
  };
}

/**
 * The workspace API key is the credential boundary. It is reused for the
 * committee and Hansard preview routes; never log it or send it anywhere but
 * the service binding.
 *
 * Workspace-scoped routes require the URL workspace to be the key's issuing
 * workspace. This is the pilot policy-file lookup, not a general feed credential.
 */
export function workspaceApiRequest(env: WorkspaceApiEnv, workspaceId: string) {
  if (!workspaceId || env.WORKSPACE_STATUTE_LOOKUP_ID !== workspaceId) return null;
  return apiRequest(env, workspaceId);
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
  const request = apiRequest(env, null);
  return request
    ? (path: '/api/parlvu/live' | `/api/parlvu/sitting/${string}`,
        query: Record<string, string | number> = {}, options: WorkspaceApiOptions = {}) => request(path, query, options)
    : null;
}
