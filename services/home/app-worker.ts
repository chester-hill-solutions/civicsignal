import { createRequestHandler, RouterContextProvider } from 'react-router';
import { appEnv, type AppEnv } from './app/env.server';
import publicHome from './worker';
import { apiSurfaceResponse, isPublicApiPath } from './api-surface';
import { hydatPublicResponse } from './hydat-public';
import { loadProcurementRecord, procurementRecordResponse } from './app/routes/procurement-record.server';
import { matchParlvuPublicPath, parlvuDataResponse } from './app/routes/parlvu-public.server';
import { homeSecurityHeaders } from './security-headers';

const render = createRequestHandler(() => import('virtual:react-router/server-build'), import.meta.env.MODE);

/**
 * Canonical locale redirects for the landing and docs paths.
 *
 * `/fr` and `/fr/docs` are not route families: French there is `?lang=fr`
 * (`/en` and `/en/docs` are the English spelling of the same pages). The
 * /en|/fr segment stays canonical only where it is a route parameter
 * (ParlVu, record, brief). Other query parameters are preserved.
 */
function canonicalLocaleRedirect(url: URL): Response | null {
  const match = /^\/(en|fr)(\/docs)?\/?$/.exec(url.pathname);
  if (!match) return null;
  const french = match[1] === 'fr';
  const pathname = match[2] ? '/docs' : '/';
  const params = new URLSearchParams();
  if (french) params.set('lang', 'fr');
  for (const [name, value] of url.searchParams) {
    if (name !== 'lang') params.append(name, value);
  }
  const query = params.toString();
  return new Response(null, {
    status: 302,
    headers: { Location: `${pathname}${query ? `?${query}` : ''}`, 'Cache-Control': 'no-store' },
  });
}

/**
 * Apply the Home security headers, and — unless the route owns its own cache
 * contract — the app's private default and noindex.
 */
function applyHomeHeaders(
  response: Response,
  request: Request,
  url: URL,
  { preserveRouteHeaders = false }: { preserveRouteHeaders?: boolean } = {},
): Response {
  const headers = new Headers(response.headers);
  const publicRecord = /^\/(en|fr)\/record\//.test(url.pathname) || /^\/(en|fr)\/brief\//.test(url.pathname);
  // ParlVu captions are public and cacheable, but stay noindex until the
  // transcription/retention rights questions in docs/parlvu/06 close.
  const publicCaption = /^\/(en|fr)\/parlvu\//.test(url.pathname);
  if (!preserveRouteHeaders && !publicRecord && !publicCaption) headers.set('Cache-Control', 'private, no-store');
  const docsDocument = (url.pathname === '/docs' || url.pathname === '/docs/') && response.ok
    && (request.method === 'GET' || request.method === 'HEAD');
  if (!preserveRouteHeaders && !docsDocument && !publicRecord) headers.set('X-Robots-Tag', 'noindex, nofollow');
  for (const [name, value] of Object.entries(homeSecurityHeaders(url))) headers.set(name, value);
  return new Response(response.body, { status: response.status, headers });
}

export default {
  async fetch(request: Request, env: AppEnv): Promise<Response> {
    const url = new URL(request.url);
    const localeRedirect = canonicalLocaleRedirect(url);
    if (localeRedirect) return localeRedirect;
    const { pathname, searchParams } = url;
    if (pathname === '/') return publicHome.fetch(request);

    // DAT-05 is reachable only through this surface, by service binding.
    // Its route owns validation, attribution, bounds and the cache directive.
    const hydat = await hydatPublicResponse(request, env);
    if (hydat) return applyHomeHeaders(hydat, request, url, { preserveRouteHeaders: true });

    // The API's product routes, including discovery, are served on this
    // hostname through the binding; there is no public API host.
    if (isPublicApiPath(pathname)) {
      const api = await apiSurfaceResponse(request, env.CIVICSIGNAL_API);
      return applyHomeHeaders(api, request, url, { preserveRouteHeaders: true });
    }

    const context = new RouterContextProvider();
    context.set(appEnv, env);

    // Document requests render HTML even when a loader returns a Response, so
    // the record's JSON form is served here, before rendering.
    const segments = pathname.split('/').filter(Boolean);
    const recordMatch = segments.length === 3 && (segments[0] === 'en' || segments[0] === 'fr') && segments[1] === 'record'
      ? { lang: segments[0], chainId: segments[2] }
      : null;
    const parlvuMatch = matchParlvuPublicPath(pathname);
    let response: Response;
    let preserveRouteHeaders = false;
    if (parlvuMatch && parlvuMatch.kind !== 'page') {
      response = await parlvuDataResponse(env, parlvuMatch, request);
      preserveRouteHeaders = true;
    } else if (recordMatch && searchParams.get('format') === 'json') {
      try {
        const data = await loadProcurementRecord({ context, params: recordMatch });
        const record = procurementRecordResponse(data, 'json');
        response = record instanceof Response
          ? record
          : Response.json(record, { headers: { 'Cache-Control': 'public, max-age=60' } });
      } catch (error) {
        if (!(error instanceof Response)) throw error;
        response = error;
      }
    } else {
      response = await render(request, context);
    }
    return applyHomeHeaders(response, request, url, { preserveRouteHeaders });
  },
} satisfies ExportedHandler<AppEnv>;
