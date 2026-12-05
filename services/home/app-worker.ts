import { createRequestHandler, RouterContextProvider } from 'react-router';
import { appEnv, type AppEnv } from './app/env.server';
import publicHome from './worker';

const render = createRequestHandler(() => import('virtual:react-router/server-build'), import.meta.env.MODE);
const publicPaths = new Set(['/', '/llms.txt', '/.well-known/civicsignal.json']);

export default {
  async fetch(request: Request, env: AppEnv): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (publicPaths.has(pathname)) return publicHome.fetch(request);

    const context = new RouterContextProvider();
    context.set(appEnv, env);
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
    return new Response(response.body, { status: response.status, headers });
  },
} satisfies ExportedHandler<AppEnv>;
