import { createSearchParams } from '@chester-hill-solutions/search-params';
import { apiOrigin } from './api-docs-content';

export type WorkspaceApiEnv = {
  CIVICSIGNAL_API?: Pick<Fetcher, 'fetch'>;
  WORKSPACE_STATUTE_LOOKUP_ID?: string;
  WORKSPACE_STATUTE_LOOKUP_KEY?: string;
};

/**
 * The workspace API key is the credential boundary. It is reused for the
 * committee and Hansard preview routes; never log it or send it anywhere but
 * the service binding.
 */
export function workspaceApiRequest(env: WorkspaceApiEnv, workspaceId: string) {
  const api = env.CIVICSIGNAL_API;
  const key = env.WORKSPACE_STATUTE_LOOKUP_KEY?.trim();
  if (!api || !key || /\s/u.test(key) || !workspaceId || env.WORKSPACE_STATUTE_LOOKUP_ID !== workspaceId) return null;
  return (path: string, query: Record<string, string | number> = {}) => {
    const url = new URL(path, apiOrigin);
    url.search = createSearchParams({ ...query, workspace: workspaceId }).toString();
    return api.fetch(new Request(url, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${key}` },
      redirect: 'manual', signal: AbortSignal.timeout(8000),
    }));
  };
}
