import { agentGuide, PIPELINE_INVENTORY_PATH } from '../../src/routes/agent-guides';
import { pipelineInventoryResponse } from '../../src/routes/pipeline-inventory';

interface Env { API: Fetcher }

const discoveryPaths = ['/.well-known/civicsignal.json', '/llms.txt'];

async function discovery(request: Request, url: URL, api: Fetcher | undefined) {
  const head = request.method === 'HEAD';
  const headers = new Headers();
  const origin = request.headers.get('Origin');
  if (origin) headers.set('Origin', origin);

  try {
    if (!api) throw new Error('Missing API binding');
    // Forward only the canonical public GET and the CORS origin.
    const upstream = await api.fetch(new Request(url.origin + url.pathname, { headers }));
    const response = new Response(head ? null : upstream.body, upstream);
    if (upstream.ok) response.headers.append('Link', `<${PIPELINE_INVENTORY_PATH}>; rel="related"; type="application/json"`);
    return response;
  } catch {
    return new Response(head ? null : 'API discovery is temporarily unavailable.\n', {
      status: 503, headers: { 'Content-Type': 'text/plain; charset=UTF-8', 'Cache-Control': 'no-store' },
    });
  }
}

export default {
  async fetch(request: Request, env?: Env): Promise<Response> {
    const url = new URL(request.url);
    const inventory = pipelineInventoryResponse(url.pathname, request.method);
    if (inventory) return inventory;
    const guide = agentGuide(url.pathname, url.origin);
    const isDiscovery = discoveryPaths.includes(url.pathname);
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
