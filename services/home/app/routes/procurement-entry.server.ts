import { redirect } from 'react-router';
import { appEnv, type AppEnv } from '../env.server';
import { procurementGateIntents, procurementWorkspaceHref, safeProcurementReturnTo, type ProcurementGateIntent } from '../../../../src/procurement/gate';
import { findChainIdBySolicitation } from '../../../../src/procurement/store';
import { watchChain } from '../../../../src/procurement/workspace';
import { workspaceRequest } from '../workspace.server';
type LoaderContext = { get(context: typeof appEnv): AppEnv };

export type ProcurementLookup = { lang: 'en' | 'fr'; query: string; notFound: boolean };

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
  const lang = url.searchParams.get('lang') === 'fr' ? 'fr' as const : 'en' as const;
  // A bare /procurement is the public lookup. Anything carrying an intent or
  // a return target still goes through the signed-in gate, so watch and brief
  // links keep their action.
  if (!url.searchParams.has('intent') && !url.searchParams.has('returnTo')) {
    const query = (url.searchParams.get('solicitation') ?? '').trim();
    if (!query) return { lang, query: '', notFound: false } satisfies ProcurementLookup;
    const db = env.PROCUREMENT_DB;
    if (!db) throw new Response('Procurement store is not connected.', { status: 503 });
    const chainId = await findChainIdBySolicitation(db, query);
    if (chainId) throw redirect('/' + lang + '/record/' + encodeURIComponent(chainId));
    return { lang, query, notFound: true } satisfies ProcurementLookup;
  }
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
  const query = new URLSearchParams({ lang, returnTo });
  throw redirect(target + '?' + query.toString(), { headers });
}
