import { landingPageResponse } from '../../src/routes/landing-page';
import { languageFromParams } from './app/language-path';
import { homeSecurityHeaders } from './security-headers';

/**
 * The public landing page on the Home surface.
 *
 * Discovery documents are not redirected here: they are served on this host by
 * `api-surface.ts`. The page advertises the origin it was requested on, so its
 * links stay on the one public surface.
 */
export default {
  fetch(request: Request): Response {
    const url = new URL(request.url);
    if (url.pathname !== '/') {
      return new Response(null, { status: 404, headers: homeSecurityHeaders(url) });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { ...homeSecurityHeaders(url), Allow: 'GET, HEAD' } });
    }

    const origin = url.origin;
    const discovery = { instructions: `${origin}/llms.txt`, capabilities: `${origin}/.well-known/civicsignal.json` };
    const page = landingPageResponse(crypto.randomUUID(), {
      apiOrigin: origin, discovery, language: languageFromParams(url.searchParams),
    });
    return request.method === 'HEAD' ? new Response(null, { headers: page.headers }) : page;
  },
} satisfies ExportedHandler;
