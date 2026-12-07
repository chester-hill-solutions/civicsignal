import { landingPageResponse } from '../../src/routes/landing-page';
import { homeSecurityHeaders } from './security-headers';

const apiOrigin = 'https://api.civicsignal.chesterhillsolutions.ca';
const publicPaths = new Set(['/', '/llms.txt', '/.well-known/civicsignal.json']);

export default {
  fetch(request: Request): Response {
    const url = new URL(request.url);
    const { pathname } = url;
    if (!publicPaths.has(pathname)) {
      return new Response(null, { status: 404, headers: homeSecurityHeaders(url) });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { ...homeSecurityHeaders(url), Allow: 'GET, HEAD' } });
    }

    if (pathname !== '/') {
      return new Response(null, { status: 302, headers: { ...homeSecurityHeaders(url), Location: apiOrigin + pathname } });
    }
    const discovery = { instructions: apiOrigin + '/llms.txt', capabilities: apiOrigin + '/.well-known/civicsignal.json' };
    const page = landingPageResponse(crypto.randomUUID(), { apiOrigin, discovery });
    return request.method === 'HEAD' ? new Response(null, { headers: page.headers }) : page;
  },
} satisfies ExportedHandler;
