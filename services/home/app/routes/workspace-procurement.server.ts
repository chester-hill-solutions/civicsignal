import { data, redirect } from 'react-router';
import { appEnv } from '../env.server';
import { languageFromParams } from '../root';
import { safeProcurementReturnTo } from '../../../../src/procurement/gate';
import {
  markReviewed, procurementStoreMessages, procurementStoreStateFromError, readProcurementWatchHome,
  unwatchChain, watchChain, type ProcurementWorkspaceActor,
} from '../../../../src/procurement/workspace';
import type { ProcurementDatabase } from '../../../../src/procurement/store';
import { workspaceGate } from '../middleware.server';
import { readWorkspaceForm } from '../workspace.server';

/** The three procurement watch surfaces. One route module serves all of them. */
export type ProcurementWatchScope = 'pursuit' | 'alerts' | 'organization';

/** The procurement D1 binding, or an explicit not-connected error the route boundary can name. */
export function procurementStore(context: Parameters<typeof workspaceGate>[0]): ProcurementDatabase {
  const db = (context.get(appEnv) as { PROCUREMENT_DB?: D1Database }).PROCUREMENT_DB;
  if (!db) throw new Error(procurementStoreMessages.notConnected);
  return db;
}

/**
 * Run a procurement workspace read or write, normalising store failures.
 *
 * A missing binding stays "not connected"; D1's "no such table" becomes
 * "not migrated" so the surface can say which fact is true instead of showing
 * a raw 503 or a generic workspace error. The failure is thrown as a 503
 * Response (the route ErrorBoundary renders the surface); redirects and
 * unknown errors pass through untouched.
 */
export async function withProcurementStore<T>(
  context: Parameters<typeof workspaceGate>[0],
  run: (db: ProcurementDatabase) => Promise<T>,
): Promise<T> {
  try {
    return await run(procurementStore(context));
  } catch (error) {
    const state = procurementStoreStateFromError(error);
    if (!state) throw error;
    throw new Response(state === 'not-migrated' ? procurementStoreMessages.notMigrated : procurementStoreMessages.notConnected, {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=UTF-8', 'Cache-Control': 'private, no-store' },
    });
  }
}

/**
 * The organization id a URL may select, or null.
 *
 * Organization watch has no implicit department: without a valid parameter the
 * workspace picks the organization the stored chains are mostly about. The
 * shape check only keeps junk out of the view and the store query; an unknown
 * but well-formed id simply matches nothing.
 */
export function procurementOrganizationParam(value: string | null): string | null {
  const id = value?.trim() ?? '';
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(id) ? id : null;
}

export async function loadProcurementWatch(context: Parameters<typeof workspaceGate>[0], request: Request, scope: ProcurementWatchScope) {
  const gate = workspaceGate(context);
  const url = new URL(request.url);
  const view = await withProcurementStore(context, db => readProcurementWatchHome(db, {
    workspaceId: gate.workspaceId, userId: gate.userId,
  }, {
    scope: scope === 'organization' ? 'organization' : 'pursuit',
    organizationId: scope === 'organization'
      ? procurementOrganizationParam(url.searchParams.get('organization')) ?? undefined
      : undefined,
    now: new Date().toISOString(),
    unreadOnly: scope === 'alerts',
  }));
  return data({
    view, lang: languageFromParams(url.searchParams), workspaceId: gate.workspaceId,
    returnTo: safeProcurementReturnTo(url.searchParams.get('returnTo')),
    scope,
  }, { headers: gate.headers });
}

export async function procurementWatchAction(context: Parameters<typeof workspaceGate>[0], request: Request) {
  const gate = workspaceGate(context);
  const form = await readWorkspaceForm(request);
  const actor: ProcurementWorkspaceActor = { workspaceId: gate.workspaceId, userId: gate.userId };
  const intent = String(form.get('intent') ?? '');
  const chainId = String(form.get('chainId') ?? '').trim();
  await withProcurementStore(context, async db => {
    if (intent === 'watch' && chainId) await watchChain(db, actor, chainId, new Date().toISOString());
    if (intent === 'unwatch' && chainId) await unwatchChain(db, actor, chainId, new Date().toISOString());
    if (intent === 'review') await markReviewed(db, actor, new Date().toISOString());
  });
  const url = new URL(request.url);
  const query = new URLSearchParams();
  const lang = languageFromParams(url.searchParams);
  if (lang === 'fr') query.set('lang', 'fr');
  const returnTo = safeProcurementReturnTo(url.searchParams.get('returnTo'));
  if (returnTo) query.set('returnTo', returnTo);
  throw redirect(url.pathname + (query.size ? '?' + query.toString() : ''), { headers: gate.headers });
}
