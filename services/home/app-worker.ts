import { createRequestHandler, RouterContextProvider } from 'react-router';
import { appEnv, type AppEnv } from './app/env.server';
import publicHome from './worker';
import { loadProcurementRecord, procurementRecordResponse } from './app/routes/procurement-record.server';

const render = createRequestHandler(() => import('virtual:react-router/server-build'), import.meta.env.MODE);
const publicPaths = new Set(['/', '/llms.txt', '/.well-known/civicsignal.json']);

// Preview Home deployments are served on this workers.dev host with
// APP_ORIGIN set to the same origin; production sets APP_ORIGIN to the
// custom domain below and is not served from workers.dev. The report-only
// CSP is preview-only, so it requires a positive preview signal and fails
// closed whenever either signal identifies production.
const previewHomeHost = 'preview-home-member-gazette.chester-hill-solutions.workers.dev';
const productionHomeHost = 'civicsignal.chesterhillsolutions.ca';

function appOriginHost(env: AppEnv): string | null {
  if (!env.APP_ORIGIN) return null;
  try {
    return new URL(env.APP_ORIGIN).hostname;
  } catch {
    return null;
  }
}

function isPreviewHome(url: URL, env: AppEnv): boolean {
  const hosts = [url.hostname, appOriginHost(env)];
  return !hosts.includes(productionHomeHost) && hosts.includes(previewHomeHost);
}

export default {
  async fetch(request: Request, env: AppEnv): Promise<Response> {
    const url = new URL(request.url);
    const { pathname, searchParams } = url;
    if (publicPaths.has(pathname)) return publicHome.fetch(request);

    const context = new RouterContextProvider();
    context.set(appEnv, env);

    // Document requests render HTML even when a loader returns a Response, so
    // the record's JSON form is served here, before rendering.
    const segments = pathname.split('/').filter(Boolean);
    const recordMatch = segments.length === 3 && (segments[0] === 'en' || segments[0] === 'fr') && segments[1] === 'record'
      ? { lang: segments[0], chainId: segments[2] }
      : null;
    if (recordMatch && searchParams.get('format') === 'json') {
      try {
        const data = await loadProcurementRecord({ context, params: recordMatch });
        const response = procurementRecordResponse(data, 'json');
        if (response instanceof Response) return response;
        return Response.json(response, { headers: { 'Cache-Control': 'public, max-age=60' } });
      } catch (error) {
        if (error instanceof Response) return error;
        throw error;
      }
    }
    const response = await render(request, context);
    const headers = new Headers(response.headers);
    const publicRecord = /^\/(en|fr)\/record\//.test(pathname) || /^\/(en|fr)\/brief\//.test(pathname);
    if (!publicRecord) headers.set('Cache-Control', 'private, no-store');
    const docsDocument = (pathname === '/docs' || pathname === '/docs/') && response.ok
      && (request.method === 'GET' || request.method === 'HEAD');
    if (!docsDocument && !publicRecord) headers.set('X-Robots-Tag', 'noindex, nofollow');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('X-Frame-Options', 'DENY');
    // Preserve Origin on same-origin form submissions so Router and auth can verify it.
    headers.set('Referrer-Policy', 'same-origin');
    headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    if (isPreviewHome(url, env)) {
      headers.set('Content-Security-Policy-Report-Only', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
    }
    return new Response(response.body, { status: response.status, headers });
  },
} satisfies ExportedHandler<AppEnv>;
