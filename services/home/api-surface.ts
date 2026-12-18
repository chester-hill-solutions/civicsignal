/**
 * The API on the Home surface.
 *
 * Home is the only public CivicSignal hostname (docs/PUBLIC-SURFACE.md). The
 * API Worker has no public address of its own: every product route it serves is
 * forwarded here through the `CIVICSIGNAL_API` service binding, so a caller
 * still sees one hostname and the API Worker still sees a request for that same
 * hostname (scheme, host and path intact). The manifest and the agent guides are
 * generated from the request origin, so their links point at Home.
 *
 * Server-side callers use the same binding directly; this module is only the
 * HTTP edge for clients outside Cloudflare.
 */
const API_PATHS = new Set([
  '/health',
  '/llms.txt',
  '/.well-known/civicsignal.json',
  '/auth.md',
  '/docs/agents.md',
  '/docs/pipelines.md',
  '/api/pipelines',
]);

/** The sitting answer family. Auth is enforced by the API, not by this edge. */
export const SITTING_ANSWER_PREFIX = '/api/parlvu/sitting/';

/** Discovery documents carry the inventory relation their API-host route had. */
const DISCOVERY_PATHS = new Set(['/llms.txt', '/.well-known/civicsignal.json']);
const INVENTORY_LINK = '</api/pipelines>; rel="related"; type="application/json"';

/**
 * True for routes the API Worker serves for clients. Home's own session routes
 * under `/api/auth/` are handled by the app and are never forwarded.
 */
export function isPublicApiPath(pathname: string): boolean {
  if (API_PATHS.has(pathname) || pathname === '/mcp') return true;
  if (pathname === '/api/auth' || pathname.startsWith('/api/auth/')) return false;
  // Kept explicit so the sitting answer cannot fall out of the surface when
  // the catch-all changes; the API still requires a workspace key.
  if (pathname.startsWith(SITTING_ANSWER_PREFIX)) return true;
  return pathname.startsWith('/api/');
}

/**
 * Forward one request to the API Worker. A `HEAD` becomes a `GET` because the
 * API answers `HEAD` with 405; the body is dropped on the way back. The Home
 * session cookie is stripped so it never reaches the API Worker.
 */
function forward(request: Request): Request {
  const headers = new Headers(request.headers);
  headers.delete('cookie');
  if (request.method === 'HEAD') return new Request(request.url, { method: 'GET', headers });
  return new Request(request, { headers });
}

function unavailable(): Response {
  return new Response('The API is temporarily unavailable.\n', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=UTF-8', 'Cache-Control': 'no-store' },
  });
}

export async function apiSurfaceResponse(
  request: Request,
  api: Pick<Fetcher, 'fetch'> | undefined,
): Promise<Response> {
  const { method } = request;
  if (!['GET', 'HEAD', 'POST', 'OPTIONS'].includes(method)) {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD, POST, OPTIONS' } });
  }
  if (!api) return unavailable();
  try {
    const upstream = await api.fetch(forward(request));
    const headers = new Headers(upstream.headers);
    if (DISCOVERY_PATHS.has(new URL(request.url).pathname)) headers.append('Link', INVENTORY_LINK);
    return new Response(method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers });
  } catch {
    return unavailable();
  }
}
