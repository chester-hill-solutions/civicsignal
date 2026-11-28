import { agentGuide } from '../../src/routes/agent-guides';
import { CAPABILITIES_PATH, INSTRUCTIONS_PATH, documentLegacyManifest, legacyInstructions } from './legacy-discovery';

interface Env { API: Fetcher }

async function discovery(request: Request, url: URL, api: Fetcher | undefined) {
  const head = request.method === 'HEAD';
  const headers = new Headers();
  const origin = request.headers.get('Origin');
  if (origin) headers.set('Origin', origin);

  try {
    if (!api) throw new Error('Missing API binding');
    // Build a fresh request so credentials never enter the public discovery path.
    const upstream = await api.fetch(new Request(url.origin + CAPABILITIES_PATH, { headers }));
    const body = await upstream.text();
    const manifest: unknown = JSON.parse(body);
    if (!upstream.ok || !manifest || typeof manifest !== 'object' || !('version' in manifest) || typeof manifest.version !== 'string') {
      throw new Error('Invalid API manifest');
    }
    if (manifest.version === '0.1.0') {
      const legacy = documentLegacyManifest(manifest, url.origin);
      const text = url.pathname === INSTRUCTIONS_PATH;
      const content = text ? legacyInstructions(legacy) : JSON.stringify(legacy, null, 2);
      return documentedResponse(head ? null : content, upstream, text ? 'text/plain' : 'application/json');
    }
    if (url.pathname === INSTRUCTIONS_PATH) {
      const instructions = await api.fetch(new Request(url.origin + INSTRUCTIONS_PATH, { headers }));
      return head ? new Response(null, instructions) : instructions;
    }
    return documentedResponse(head ? null : body, upstream, 'application/json');
  } catch {
    return new Response(head ? null : 'API discovery is temporarily unavailable.\n', {
      status: 503, headers: { 'Content-Type': 'text/plain; charset=UTF-8', 'Cache-Control': 'no-store' },
    });
  }
}

function documentedResponse(body: string | null, upstream: Response, contentType: string) {
  const headers = new Headers(upstream.headers);
  for (const header of ['Content-Length', 'Content-Encoding', 'ETag']) headers.delete(header);
  headers.set('Content-Type', contentType + '; charset=UTF-8');
  return new Response(body, { headers });
}

export default {
  async fetch(request: Request, env?: Env): Promise<Response> {
    const url = new URL(request.url);
    const guide = agentGuide(url.pathname, url.origin);
    const isDiscovery = url.pathname === CAPABILITIES_PATH || url.pathname === INSTRUCTIONS_PATH;
    if (guide === undefined && !isDiscovery) return new Response(null, { status: 404 });
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    if (guide !== undefined) return new Response(request.method === 'HEAD' ? null : guide, {
      headers: { 'Content-Type': 'text/markdown; charset=UTF-8' },
    });

    return discovery(request, url, env?.API);
  },
} satisfies ExportedHandler<Env>;
