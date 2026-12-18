import { redirect } from 'react-router';
import { appEnv, type AppEnv } from '../env.server';
import {
  procurementGateIntents, procurementWorkspaceHref, safeProcurementCatalogueFrom, safeProcurementReturnTo,
  type ProcurementGateIntent,
} from '../../../../src/procurement/gate';
import {
  findChainIdBySolicitation, listChains, procurementChainSorts,
  type ProcurementChainSort, type ProcurementDatabase,
} from '../../../../src/procurement/store';
import { listProcurementOrganizations, watchChain, type ProcurementOrganizationChoice } from '../../../../src/procurement/workspace';
import { workspaceRequest } from '../workspace.server';
import type { ChainListItem, ChainListResult } from '../../../../src/procurement/chain';

type LoaderContext = { get(context: typeof appEnv): AppEnv };

export type ProcurementEntryDeps = {
  /** Test seam: the deferred organization read. Defaults to the real store read. */
  listOrganizations?: (db: ProcurementDatabase) => Promise<ProcurementOrganizationChoice[]>;
};

/**
 * The public front door payload.
 *
 * Everything the first paint needs is awaited: the page of records, the total
 * and the active filter values. The organization choices are secondary (they
 * only fill one select), so they are returned as a promise under an object key
 * and streamed into the page with <Await>.
 */
export type ProcurementFrontDoorData = {
  kind: 'list';
  lang: 'en' | 'fr';
  /** The solicitation utility: kept on the same URL, redirecting when found. */
  lookup: { query: string; notFound: boolean };
  query: string;
  organization: string | null;
  sort: ProcurementChainSort;
  page: number;
  /** Safe workspace watch path to return to, carried under `from` (never the gate). */
  from: string | null;
  limit: number;
  total: number;
  nextOffset: number | null;
  items: ChainListItem[];
  deferred: { organizations: Promise<ProcurementOrganizationChoice[]> };
};

function intentFrom(value: string | null): ProcurementGateIntent {
  return procurementGateIntents.find(intent => intent === value) ?? 'watch';
}

/** URL filters for the public list; an unknown sort or page falls back to the default. */
function frontDoorFilters(url: URL): { query: string; organization: string | null; sort: ProcurementChainSort; page: number } {
  const query = (url.searchParams.get('q') ?? '').trim();
  const organization = (url.searchParams.get('organization') ?? '').trim() || null;
  const sortParam = url.searchParams.get('sort');
  const sort = procurementChainSorts.find(value => value === sortParam) ?? 'active';
  const requestedPage = Number.parseInt(url.searchParams.get('page') ?? '', 10);
  const page = Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  return { query, organization, sort, page };
}

function chainIdFromReturnTo(returnTo: string): string | null {
  const match = /^\/(?:en|fr)\/record\/([^#?]+)/u.exec(returnTo);
  if (!match?.[1]) return null;
  try { return decodeURIComponent(match[1]); } catch { return null; }
}

/**
 * The signed-in branch, unchanged from the lookup-only entry: an intent or a
 * return target still performs its watch action or lands in the workspace view.
 * Always throws, so the public branch below stays readable.
 */
async function redirectThroughProcurementGate(
  env: AppEnv, request: Request, url: URL, lang: 'en' | 'fr',
): Promise<never> {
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

export async function loadProcurementEntry(
  { context, request, url }: { context: LoaderContext; request: Request; url: URL },
  deps: ProcurementEntryDeps = {},
): Promise<ProcurementFrontDoorData> {
  const env = context.get(appEnv);
  const lang = url.searchParams.get('lang') === 'fr' ? 'fr' as const : 'en' as const;

  // Anything carrying an intent or a return target still goes through the
  // signed-in gate, so watch and brief links keep their action. The catalogue's
  // `from` context is deliberately not a gate parameter.
  if (url.searchParams.has('intent') || url.searchParams.has('returnTo')) {
    return redirectThroughProcurementGate(env, request, url, lang);
  }

  const db = env.PROCUREMENT_DB;
  if (!db) throw new Response('Procurement store is not connected.', { status: 503 });

  // The solicitation utility shares this URL: a number that resolves still
  // redirects to its record, exactly as before, and an unknown one is
  // reported above the list rather than replacing it.
  const solicitation = (url.searchParams.get('solicitation') ?? '').trim();
  if (solicitation) {
    const chainId = await findChainIdBySolicitation(db, solicitation);
    if (chainId) throw redirect('/' + lang + '/record/' + encodeURIComponent(chainId));
  }

  const { query, organization, sort, page } = frontDoorFilters(url);
  const limit = 25;
  const offset = (page - 1) * limit;

  let result: ChainListResult;
  try {
    result = await listChains(db, {
      organizationId: organization ?? undefined,
      query: query || undefined,
      sort, limit, offset,
    });
  } catch (error) {
    if (String(error).includes('no such table')) throw new Response('Procurement store is not migrated.', { status: 503 });
    throw error;
  }

  // Start after the critical read, do not await: the first paint has the
  // records already and the select fills in when this resolves.
  const organizations = (deps.listOrganizations ?? listProcurementOrganizations)(db);

  return {
    kind: 'list', lang,
    lookup: { query: solicitation, notFound: solicitation !== '' },
    query, organization, sort, page,
    from: safeProcurementCatalogueFrom(url.searchParams.get('from')),
    limit,
    total: result.total, nextOffset: result.nextOffset, items: result.items,
    deferred: { organizations },
  };
}
