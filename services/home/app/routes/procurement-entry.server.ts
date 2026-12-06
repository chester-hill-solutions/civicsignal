import { redirect } from 'react-router';
import { appEnv, type AppEnv } from '../env.server';
import { procurementGateIntents, procurementWorkspaceHref, safeProcurementReturnTo, type ProcurementGateIntent } from '../../../../src/procurement/gate';
import { watchChain } from '../../../../src/procurement/workspace';
import { workspaceRequest } from '../workspace.server';
type LoaderContext = { get(context: typeof appEnv): AppEnv };

function intentFrom(value: string | null): ProcurementGateIntent {
  return procurementGateIntents.find(intent => intent === value) ?? 'watch';
}

function chainIdFromReturnTo(returnTo: string): string | null {
  const match = /^\/(?:en|fr)\/record\/([^#?]+)/u.exec(returnTo);
  if (!match?.[1]) return null;
  try { return decodeURIComponent(match[1]); } catch { return null; }
}

export async function loadProcurementEntry({ context, request, url }: { context: LoaderContext; request: Request; url: URL }) {
  const env = context.get(appEnv);
  const { user, headers, access } = await workspaceRequest(env, request, url);
  const workspaces = await access.listWorkspaces(user.id);
  if (!workspaces.length) throw new Response(null, { status: 404, headers });
  const requested = url.searchParams.get('workspaceId');
  const workspace = workspaces.find(item => item.id === requested) ?? workspaces[0];
  if (!workspace) throw new Response(null, { status: 404, headers });
  const intent = intentFrom(url.searchParams.get('intent'));
  const returnTo = safeProcurementReturnTo(url.searchParams.get('returnTo')) ?? '/';
  if (intent === 'watch') {
    const chainId = chainIdFromReturnTo(returnTo);
    const db = env.PROCUREMENT_DB;
    if (chainId && db) {
      await watchChain(db, { workspaceId: workspace.id, userId: user.id }, chainId, new Date().toISOString());
      throw redirect(returnTo, { headers });
    }
  }
  const target = procurementWorkspaceHref(workspace.id, intent);
  const query = new URLSearchParams({ lang: url.searchParams.get('lang') === 'fr' ? 'fr' : 'en', returnTo });
  throw redirect(target + '?' + query.toString(), { headers });
}