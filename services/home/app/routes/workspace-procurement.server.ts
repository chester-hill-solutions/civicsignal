import { data, redirect } from 'react-router';
import { appEnv } from '../env.server';
import { languageFromParams } from '../root';
import { safeProcurementReturnTo } from '../../../../src/procurement/gate';
import { markReviewed, readProcurementWatchHome, unwatchChain, watchChain, type ProcurementWorkspaceActor } from '../../../../src/procurement/workspace';
import type { ProcurementDatabase } from '../../../../src/procurement/store';
import { workspaceGate } from '../middleware.server';
import { readWorkspaceForm } from '../workspace.server';

type Scope = 'pursuit' | 'alerts' | 'organization';

function store(context: Parameters<typeof workspaceGate>[0]): ProcurementDatabase {
  const db = (context.get(appEnv) as { PROCUREMENT_DB?: D1Database }).PROCUREMENT_DB;
  if (!db) throw new Response('Procurement store is not connected.', { status: 503 });
  return db;
}

export async function loadProcurementWatch(context: Parameters<typeof workspaceGate>[0], request: Request, scope: Scope) {
  const gate = workspaceGate(context);
  const url = new URL(request.url);
  const db = store(context);
  const view = await readProcurementWatchHome(db, { workspaceId: gate.workspaceId, userId: gate.userId }, {
    scope: scope === 'organization' ? 'organization' : 'pursuit',
    organizationId: scope === 'organization' ? 'org:dnd' : undefined,
    now: new Date().toISOString(),
    unreadOnly: scope === 'alerts',
  });
  return data({
    view, lang: languageFromParams(url.searchParams), workspaceId: gate.workspaceId,
    returnTo: safeProcurementReturnTo(url.searchParams.get('returnTo')),
    scope,
  }, { headers: gate.headers });
}

export async function procurementWatchAction(context: Parameters<typeof workspaceGate>[0], request: Request) {
  const gate = workspaceGate(context);
  const db = store(context);
  const form = await readWorkspaceForm(request);
  const actor: ProcurementWorkspaceActor = { workspaceId: gate.workspaceId, userId: gate.userId };
  const intent = String(form.get('intent') ?? '');
  const chainId = String(form.get('chainId') ?? '').trim();
  if (intent === 'watch' && chainId) await watchChain(db, actor, chainId, new Date().toISOString());
  if (intent === 'unwatch' && chainId) await unwatchChain(db, actor, chainId, new Date().toISOString());
  if (intent === 'review') await markReviewed(db, actor, new Date().toISOString());
  const url = new URL(request.url);
  const query = new URLSearchParams();
  const lang = languageFromParams(url.searchParams);
  if (lang === 'fr') query.set('lang', 'fr');
  const returnTo = safeProcurementReturnTo(url.searchParams.get('returnTo'));
  if (returnTo) query.set('returnTo', returnTo);
  throw redirect(url.pathname + (query.size ? '?' + query.toString() : ''), { headers: gate.headers });
}