import { createSearchParams } from '@chester-hill-solutions/search-params';
import { apiOrigin } from './api-docs-content';

export type WorkspaceApiEnv = {
  CIVICSIGNAL_API?: Pick<Fetcher, 'fetch'>;
  CIVICSIGNAL_API_URL?: string;
  WORKSPACE_STATUTE_LOOKUP_ID?: string;
  WORKSPACE_STATUTE_LOOKUP_KEY?: string;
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

/**
 * The workspace API key is the credential boundary. It is reused for the
 * committee and Hansard preview routes; never log it or send it anywhere but
 * the service binding.
 */
export function workspaceApiRequest(env: WorkspaceApiEnv, workspaceId: string) {
  const api = env.CIVICSIGNAL_API;
  const base = apiBase(env);
  const key = env.WORKSPACE_STATUTE_LOOKUP_KEY?.trim();
  if ((!api && !base) || !base || !key || /\s/u.test(key) || !workspaceId || env.WORKSPACE_STATUTE_LOOKUP_ID !== workspaceId) return null;
  return (path: string, query: Record<string, string | number> = {}) => {
    const url = new URL(path, base);
    const scoped = ['/api/statutes', '/api/changes', '/api/gazette/changes'].includes(path);
    url.search = createSearchParams({ ...query, ...(scoped ? { workspace: workspaceId } : {}) }).toString();
    const request = new Request(url, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${key}` },
      redirect: 'manual', signal: AbortSignal.timeout(8000),
    });
    if (env.CIVICSIGNAL_API_URL) return fetch(request);
    if (!api) throw new Error('The API service binding is unavailable.');
    return api.fetch(request);
  };
}
