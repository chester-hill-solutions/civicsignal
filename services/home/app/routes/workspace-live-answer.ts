import type { Route } from './+types/workspace-live-answer';
import { appEnv } from '../env.server';
import { featureDenial, workspaceGate } from '../middleware.server';
import { loadSittingAnswer } from '../parlvu-answer.server';

const MAX_WAIT = 25;

function waitSeconds(value: string | null): number {
  if (value === null) return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(MAX_WAIT, Math.floor(parsed))) : 0;
}

const PRIVATE = 'private, no-cache, max-age=0, must-revalidate';

/**
 * Browser-facing proxy for the sitting answer. The workspace gate and the
 * ParlVu preview flag are checked here as well as in the page, and the ETag is
 * passed through so a poll costs a 304 when nothing changed.
 */
export async function loader({ context, request, params, url }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const env = context.get(appEnv);
  if (env.PARLVU_PREVIEW !== 'on') throw new Response(null, { status: 404, headers: gate.headers });
  if (featureDenial(context, 'workspace.parlvu')) {
    const headers = new Headers(gate.headers);
    headers.set('content-type', 'application/json; charset=UTF-8');
    headers.set('cache-control', 'no-store');
    return new Response(JSON.stringify({ error: 'This workspace does not have the ParlVu preview.' }), { status: 403, headers });
  }
  const date = url.searchParams.get('date') ?? 'today';
  const wait = waitSeconds(url.searchParams.get('wait'));
  const loaded = await loadSittingAnswer(env, params.workspaceId, {
    date, wait, etag: request.headers.get('if-none-match'),
  });
  if (loaded.status === 'unavailable') {
    return new Response(JSON.stringify({ error: 'The sitting answer is unavailable.' }), {
      status: 503,
      headers: { 'content-type': 'application/json; charset=UTF-8', 'cache-control': 'no-store' },
    });
  }
  if (loaded.status === 'not-modified') {
    return new Response(null, {
      status: 304,
      headers: {
        'cache-control': PRIVATE,
        'vary': 'Cookie',
        ...(loaded.etag ? { etag: loaded.etag } : {}),
        'x-civicsignal-checked-at': String(Date.now()),
      },
    });
  }
  return new Response(JSON.stringify(loaded.answer), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=UTF-8',
      'cache-control': PRIVATE,
      'vary': 'Cookie',
      ...(loaded.etag ? { etag: loaded.etag } : {}),
      'x-civicsignal-checked-at': String(loaded.answer.checkedAt),
    },
  });
}
