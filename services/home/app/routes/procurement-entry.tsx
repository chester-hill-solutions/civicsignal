import { redirect } from 'react-router';
import { appEnv } from '../env.server';
import { languageFromParams } from '../root';
import { procurementGateIntents, procurementWorkspaceHref, safeProcurementReturnTo, type ProcurementGateIntent } from '../../../../src/procurement/gate';
import { watchChain } from '../../../../src/procurement/workspace';
import { workspaceRequest } from '../workspace.server';
import type { Route } from './+types/procurement-entry';

function intentFrom(value: string | null): ProcurementGateIntent {
  return procurementGateIntents.find(intent => intent === value) ?? 'watch';
}

function chainIdFromReturnTo(returnTo: string): string | null {
  const match = /^\/(?:en|fr)\/record\/([^#?]+)/u.exec(returnTo);
  if (!match?.[1]) return null;
  try { return decodeURIComponent(match[1]); } catch { return null; }
}

export async function loader({ context, request, url }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  const { user, headers, access } = await workspaceRequest(env, request, url);
  const workspaces = await access.listWorkspaces(user.id);
  if (!workspaces.length) throw new Response(null, { status: 404, headers });
  const requested = url.searchParams.get('workspaceId');
  const workspace = workspaces.find(item => item.id === requested) ?? workspaces[0];
  if (!workspace) throw new Response(null, { status: 404, headers });
  const intent = intentFrom(url.searchParams.get('intent'));
  const returnTo = safeProcurementReturnTo(url.searchParams.get('returnTo')) ?? '/';
  const now = new Date().toISOString();
  if (intent === 'watch') {
    const chainId = chainIdFromReturnTo(returnTo);
    const db = env.PROCUREMENT_DB;
    if (chainId && db) {
      await watchChain(db, { workspaceId: workspace.id, userId: user.id }, chainId, now);
      throw redirect(returnTo, { headers });
    }
  }
  const target = procurementWorkspaceHref(workspace.id, intent);
  const query = new URLSearchParams({ lang: languageFromParams(url.searchParams), returnTo });
  throw redirect(target + '?' + query.toString(), { headers });
}
