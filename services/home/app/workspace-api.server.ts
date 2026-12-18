import { createSearchParams } from '@chester-hill-solutions/search-params';
import { legacyWorkspaceApiKey, resolveWorkspaceApiKey } from '../../../src/admin/workspace-credentials.server';
import { apiOrigin } from './api-docs-content';
import { workspaceFeatureAllowed } from './gates.server';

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

function entitlementsForPath(path: string): readonly ('workspace.file_feed' | 'workspace.parlvu')[] {
  if (path === '/api/workspace/feed' || path === '/api/workspace/related' || path === '/api/workspace/record' ||
      path === '/api/changes' || path === '/api/gazette/changes') return ['workspace.file_feed'];
  if (path === '/api/parlvu/live') return ['workspace.file_feed', 'workspace.parlvu'];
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
    if (import.meta.env.MODE === 'development' && url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)) {
      return url.origin;
    }
    return null;
  } catch {
    return null;
  }
}

function apiSetup(env: WorkspaceApiEnv, workspaceId: string) {
  const api = env.CIVICSIGNAL_API;
  const apiUrl = env.CIVICSIGNAL_API_URL?.trim();
  if (!api && !apiUrl) return null;
  const base = apiBase(env);
  if (!base || !workspaceId || workspaceId.trim() !== workspaceId) return null;
  return { api, apiUrl, base };
}

function buildWorkspaceApiRequest(env: WorkspaceApiEnv, workspaceId: string, setup: NonNullable<ReturnType<typeof apiSetup>>, key: string) {
  const { api, apiUrl, base } = setup;
  return async (path: string, query: Record<string, string | number> = {}) => {
    if (typeof path !== 'string' || !canonicalPaths.has(path)) {
      return new Response(null, { status: 400 });
    }
    try {
      for (const entitlement of entitlementsForPath(path)) {
        if (!await workspaceFeatureAllowed(env.APP_AUTH_DB, env, workspaceId, entitlement)) {
          return new Response(null, { status: 403 });
        }
      }
    } catch {
      return new Response(null, { status: 503 });
    }
    const url = new URL(path, base);
    const scoped = ['/api/statutes', '/api/changes', '/api/gazette/changes'].includes(path);
    url.search = createSearchParams({ ...query, ...(scoped ? { workspace: workspaceId } : {}) }).toString();
    const request = new Request(url, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${key}`, 'X-CivicSignal-Workspace': workspaceId },
      redirect: 'manual', signal: AbortSignal.timeout(15_000),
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
