import type { RouterContextProvider } from 'react-router';
import { createAppAuth } from '../../../../src/web/auth.server';
import { createWorkspaceAccess } from '../../../../src/web/workspace-access.server';
import { procurementStoreMessages, readWatchedChainStatus } from '../../../../src/procurement/workspace';
import { readPublicProcurementChain, type PublicProcurementChain } from '../../../../src/procurement/public';
import type { ProcurementRecordViewer } from '../../../../src/procurement/record-view';
import { safeProcurementCatalogueFrom } from '../../../../src/procurement/gate';
import { appEnv, type AppEnv } from '../env.server';
import { optionalProcurementStore } from '../procurement-env.server';

type LoaderContext = Pick<RouterContextProvider, 'get'>;

export type ProcurementRecordData = PublicProcurementChain & {
  lang: 'en' | 'fr';
  /** Safe workspace return context from the public catalogue, when present. */
  from?: string | null;
  /** Per-user watch state; never present on an anonymous or JSON response. */
  viewer?: ProcurementRecordViewer | null;
  /** Set when the request carried a session cookie; never cache publicly. */
  privateCache?: boolean;
};

function notFound() {
  return new Response(null, { status: 404 });
}

function unavailable(message: string) {
  return new Response(message, { status: 503, headers: { 'Content-Type': 'text/plain; charset=UTF-8' } });
}

const SESSION_COOKIE = /(?:^|;\s*)(?:__Secure-)?civicsignal\.session_token(?:\.\d+)?=/u;

/** Is a CivicSignal session cookie present? Only then is the session read. */
export function hasProcurementSessionCookie(request: Request | null | undefined): boolean {
  if (!request) return false;
  return SESSION_COOKIE.test(request.headers.get('cookie') ?? '');
}

/**
 * Read the signed-in reader's watch state for this chain, failing to anonymous
 * on any session or store failure so the public record never breaks.
 */
async function readRecordViewer(env: AppEnv, request: Request, chainId: string): Promise<ProcurementRecordViewer | null> {
  try {
    const session = await createAppAuth(env).readSession(request);
    if (!session.user) return null;
    const authDb = env.APP_AUTH_DB;
    const procurementDb = optionalProcurementStore(env);
    if (!authDb || !procurementDb) return { watched: false, workspaceId: null, workspaceName: null };
    const workspaces = await createWorkspaceAccess(authDb).listWorkspaces(session.user.id);
    const status = await readWatchedChainStatus(procurementDb, session.user.id, workspaces, chainId);
    return { watched: status.watched, workspaceId: status.workspaceId, workspaceName: status.workspaceName };
  } catch {
    return null;
  }
}

/**
 * The JSON form is always the anonymous public projection: it is cacheable by
 * everyone and never carries a per-user watch confirmation.
 */
export function procurementRecordResponse(data: ProcurementRecordData, format: string | null): ProcurementRecordData | Response {
  if (format !== 'json') return data;
  const publicData: ProcurementRecordData = { ...data };
  delete publicData.viewer;
  delete publicData.privateCache;
  delete publicData.from;
  return Response.json(publicData, { headers: { 'Cache-Control': 'public, max-age=60' } });
}

/**
 * Cache contract for the record page. Anonymous HTML stays publicly cacheable
 * for a minute; any request carrying a session cookie is private and uncached,
 * and both forms vary on Cookie so a shared cache cannot mix the two.
 */
export function procurementRecordCacheHeaders(data: ProcurementRecordData, format: string | null = null): Headers {
  if (format === 'json') return new Headers({ 'Cache-Control': 'public, max-age=60' });
  if (data.privateCache) return new Headers({ 'Cache-Control': 'private, no-store', Vary: 'Cookie' });
  return new Headers({ 'Cache-Control': 'public, max-age=60', Vary: 'Cookie' });
}

export async function loadProcurementRecord(args: {
  context: LoaderContext;
  params: { lang?: string; chainId?: string };
  request?: Request;
}): Promise<ProcurementRecordData> {
  const lang = args.params.lang === 'fr' ? 'fr' : args.params.lang === 'en' ? 'en' : null;
  if (!lang || !args.params.chainId) throw notFound();
  let chainId: string;
  try {
    chainId = decodeURIComponent(args.params.chainId);
  } catch {
    throw notFound();
  }
  const db = optionalProcurementStore(args.context.get(appEnv));
  if (!db) throw unavailable(procurementStoreMessages.notConnected);
  let data: PublicProcurementChain;
  try {
    const loaded = await readPublicProcurementChain(db, chainId);
    if (!loaded) throw notFound();
    data = loaded;
  } catch (error) {
    if (error instanceof Response) throw error;
    if (String(error).includes('no such table')) throw unavailable(procurementStoreMessages.notMigrated);
    throw error;
  }
  const env = args.context.get(appEnv);
  const from = args.request ? safeProcurementCatalogueFrom(new URL(args.request.url).searchParams.get('from')) : null;
  const privateCache = hasProcurementSessionCookie(args.request);
  const viewer = privateCache && args.request ? await readRecordViewer(env, args.request, chainId) : null;
  return {
    ...data, lang,
    ...(from ? { from } : {}),
    ...(viewer ? { viewer } : {}),
    ...(privateCache ? { privateCache: true } : {}),
  };
}
