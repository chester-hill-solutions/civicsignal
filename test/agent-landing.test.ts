import { describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { agentLandingResponse } from '../src/routes/agent-landing';
import { deploymentCapabilities } from '../src/routes/capabilities';
import homepage from '../services/home/worker';
import homeAppWorker from '../services/home/app-worker';
import apiGuides from '../services/api-guides/worker';
import type { Env } from '../src/types';
import type { AppEnv } from '../services/home/app/env.server';

// The Home app worker renders through a virtual server build that only
// exists in its Vite build; stub the render handler and keep the real
// module for every other export so the non-public header block, which runs
// after rendering, can be exercised here.
vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router')>();
  return {
    ...actual,
    createRequestHandler: (() => async () => new Response('home app stub', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=UTF-8' },
    })) as unknown as typeof actual.createRequestHandler,
    RouterContextProvider: (class {
      private readonly values = new Map<unknown, unknown>();
      set(key: unknown, value: unknown): void { this.values.set(key, value); }
      get(key: unknown): unknown { return this.values.get(key); }
    }) as unknown as typeof actual.RouterContextProvider,
  };
});

function request(path: string, method = 'GET', env: Env = {}) {
  return worker.fetch(new Request(`https://civicsignal.test${path}`, { method }), env, {
    waitUntil() {}, passThroughOnException() {}, props: {},
    get tracing(): never { throw new Error('Public discovery should not require tracing.'); },
  });
}

const databaseBinding = {} as D1Database;
const previews: { path: string; config: Env; bindings?: Env }[] = [
  { path: '/api/funding-programs/openapi.json', config: { FUNDING_PREVIEW: 'on' }, bindings: { CIVIC_DB: databaseBinding } },
  { path: '/api/gazette/openapi.json', config: { GAZETTE_PREVIEW: 'on' }, bindings: { GAZETTE_DB: databaseBinding } },
  { path: '/api/debates/openapi.json', config: { HANSARD_PREVIEW: 'on' }, bindings: { CIVIC_DB: databaseBinding } },
  { path: '/api/geds/openapi.json', config: { GEDS_PREVIEW: 'on' }, bindings: { CIVIC_DB: databaseBinding } },
  { path: '/api/parliament/openapi.json', config: { PARLIAMENT_CATALOGUE_PREVIEW: 'on' }, bindings: { CIVIC_DB: databaseBinding } },
  { path: '/api/bills/openapi.json', config: { BILL_PREVIEW: 'on' }, bindings: { BILL_DB: databaseBinding } },
  { path: '/api/committees/openapi.json', config: { COMMITTEE_CORPUS_PREVIEW: 'on' }, bindings: { COMMITTEE_DB: databaseBinding } },
  { path: '/api/committees/openapi.json', config: { BILL_PREVIEW: 'on' } },
  { path: '/api/written-questions/openapi.json', config: { WRITTEN_QUESTIONS_PREVIEW: 'on' }, bindings: { CIVIC_DB: databaseBinding } },
];

describe('public agent landing page', () => {
  it.each([
    { path: '/auth.md', expected: ['Authorization: Bearer', 'Every MCP request also requires the key',
      'initialization and `tools/list`', 'civicsignal.retrieve', 'unknown, expired, or revoked keys',
      '## Get access', '/sign-in', '/accept-invite', '/workspaces', 'There is no public self-signup'] },
    { path: '/docs/agents.md', expected: ['pre-alpha', 'Streamable HTTP', 'status `available`', 'Private staging archives',
      '`cite_provision`', '`statute_changes`', '`statute_lookup`', '`brief_topic`', '/api/pipelines', '/docs/pipelines.md'] },
  ])('serves the advertised guide $path anonymously on both deployments', async ({ path, expected }) => {
    const url = new URL(path, 'https://civicsignal.test');
    for (const response of [await request(path), await apiGuides.fetch(new Request(url))]) {
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/markdown');
      const text = await response.text();
      for (const phrase of expected) expect(text).toContain(phrase);
      expect(text).toContain(new URL('/.well-known/civicsignal.json', url).href);
    }
    expect((await apiGuides.fetch(new Request(url, { method: 'POST' }))).status).toBe(405);
    expect(await (await apiGuides.fetch(new Request(url, { method: 'HEAD' }))).text()).toBe('');
    const llms = await request('/llms.txt');
    expect(await llms.text()).toContain(url.href);
  });

  it('serves the quickstart without credentials or database bindings', async () => {
    const response = await request('/');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(response.headers.get('link')).toBe('</llms.txt>; rel="help"');
    const html = await response.text();
    expect(html).toContain('Canadian policy research, with sources.');
    expect(html).toContain('Authorization: Bearer &lt;workspace API key&gt;');
    expect(html).toContain('<code>/mcp</code>');
    expect(html).toContain('curl "$CIVICSIGNAL_URL/.well-known/civicsignal.json"');
    // HYDAT is public and keyless, so it is listed even with no API bindings.
    expect(html).toContain('Available HTTP sources');
    expect(html).toContain('<li>HYDAT historical hydrometric data</li>');
    expect(html).not.toContain('/openapi.json');
    expect(html).not.toContain('<script');
    for (const path of ['/docs', '/procurement', '/sign-in']) {
      expect(html.split(`href="${path}"`)).toHaveLength(2);
    }
  });

  it('lists the available sources and MCP tools, including sources without an OpenAPI document', async () => {
    const capabilities = await deploymentCapabilities({}, 'https://civicsignal.test');
    const available = [{ id: 'statutes-canada', name: 'Federal statutes and regulations', status: 'available' as const,
      question: 'What does a provision say?', editions: [{ scope: 'CA', language: 'en' as const, request: '/api/statutes' }] }];
    const disabled = capabilities.sources.filter(source => source.id === 'parliament');
    const html = await agentLandingResponse('example', { ...capabilities, sources: [...available, ...disabled],
      mcp: { ...capabilities.mcp, tools: [{ name: 'cite_provision', description: 'Resolve a citation' }] } }).text();
    expect(html).toContain('Available HTTP sources');
    expect(html).toContain('<li>Federal statutes and regulations</li>');
    expect(html).toContain('<code>cite_provision</code>');
    expect(html).not.toContain('Parliamentary catalogues');
  });

  it.each([
    ['/llms.txt', 'text/plain'],
    ['/.well-known/civicsignal.json', 'application/json'],
  ])('links to the public resource %s', async (path, contentType) => {
    const page = await request('/');
    expect(await page.text()).toContain(`href="${path}"`);
    const resource = await request(path);
    expect(resource.status).toBe(200);
    expect(resource.headers.get('content-type')).toContain(contentType);
    expect(resource.headers.get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
    expect(resource.headers.get('Content-Security-Policy')).toBe("default-src 'none'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'");
    if (path === '/llms.txt') {
      const text = await resource.text();
      expect(text).toContain('CivicSignal is in pre-alpha');
      expect(text).toContain('ParlVu caption pages: https://civicsignal.test/{en|fr}/parlvu/<sessionId> (session ids like 46229:2026-12-07), with transcript.json and transcript.vtt?track=fl|en|fr.');
      expect(text).toContain('Topic retrieval: unavailable (unavailable); reranker: disabled. The manifest reports the configured topic policy; authenticated responses report the policy and provider outcomes actually used for the request.');
    } else {
      expect(await resource.json()).toMatchObject({
        version: '0.1.0-pre-alpha',
        retrieval: { semantic: false, exactCitations: false, mode: 'unavailable', reranker: 'disabled' },
      });
    }
  });

  it.each([
    ...new Set(previews.map(({ path }) => path)),
    '/api/consultations/openapi.json',
    '/api/departmental-publications/openapi.json',
  ])('serves the generated OpenAPI contract at %s without preview bindings', async (path) => {
    const response = await request(path);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    const contract = await response.json<{ openapi: string; paths: Record<string, unknown> }>();
    expect(contract.openapi).toBe('3.1.0');
    expect(Object.keys(contract.paths).length).toBeGreaterThan(0);
  });

  it.each(previews)('withholds $path when publication cannot be verified ($config)', async ({ path, config, bindings }) => {
    const disabled = await request('/', 'GET', bindings);
    expect(await disabled.text()).not.toContain(`href="${path}"`);
    if (bindings) {
      const unbound = await request('/', 'GET', config);
      expect(await unbound.text()).not.toContain(`href="${path}"`);
    }

    const enabled = await request('/', 'GET', { ...config, ...bindings });
    const html = await enabled.text();
    expect(html).not.toContain(`href="${path}"`);
    // HYDAT is public and keyless, so a sources section exists even when every
    // preview source is withheld; only the withheld path must be absent.
    expect(html).toContain('href="#sources"');
    expect(html).toContain('HYDAT historical hydrometric data');
    expect(html).toContain('href="#http-example"');

    const resource = await request(path);
    expect(resource.status).toBe(200);
    expect(resource.headers.get('content-type')).toContain('application/json');
  });

  it('serves HSTS and the exact generic API CSP on JSON responses', async () => {
    const response = await request('/health');
    expect(response.status).toBe(200);
    expect(response.headers.get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
    expect(response.headers.get('Content-Security-Policy'))
      .toBe("default-src 'none'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'");
  });

  it('serves HSTS with the unchanged landing CSP override on landing roots', async () => {
    const landingCsp = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'";
    for (const response of [await request('/'), homepage.fetch(new Request('https://civicsignal.test/'))]) {
      expect(response.status).toBe(200);
      expect(response.headers.get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
      expect(response.headers.get('Content-Security-Policy')).toBe(landingCsp);
    }
  });

  it('rejects a write to the landing page', async () => {
    const response = await request('/', 'POST');
    expect(response.status).toBe(405);
    expect(await response.json()).toMatchObject({ code: 'METHOD_NOT_ALLOWED' });
  });
});

describe('public documentation Worker', () => {
  const origin = 'https://civicsignal.test';
  const manifestPath = '/.well-known/civicsignal.json';

  it('publishes the same dated pipeline snapshot in the public API and developer docs', async () => {
    const api = '/api/pipelines';
    const docs = '/docs/pipelines.md';
    const viaGuides = (path: string, method = 'GET') => apiGuides.fetch(new Request(origin + path, { method }));
    const response = await viaGuides(api);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('link')).toContain(`<${docs}>`);
    expect(response.headers.get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
    expect(response.headers.get('Content-Security-Policy')).toBe("default-src 'none'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'");
    const snapshot = await response.json<{
      total: number; byPriority: Record<string, number>; byStatus: Record<string, number>;
      pipelines: { id: string; status: string; priority: string }[];
    }>();
    expect(snapshot.pipelines.length).toBeGreaterThanOrEqual(113);
    expect(snapshot.pipelines).toHaveLength(snapshot.total);
    expect(new Set(snapshot.pipelines.map(({ id }) => id)).size).toBe(snapshot.total);
    expect(snapshot.pipelines.find(({ id }) => id === 'LAW-05')).toMatchObject({ priority: 'P1' });
    for (const [status, count] of Object.entries(snapshot.byStatus)) {
      expect(snapshot.pipelines.filter(row => row.status === status)).toHaveLength(count);
    }
    for (const [priority, count] of Object.entries(snapshot.byPriority)) {
      expect(snapshot.pipelines.filter(row => row.priority === priority)).toHaveLength(count);
    }
    expect(await (await request(api)).json()).toEqual(snapshot);

    const guide = await viaGuides(docs);
    expect(guide.headers.get('content-type')).toContain('text/markdown');
    const markdown = await guide.text();
    expect(markdown).toContain(manifestPath);
    for (const { id } of snapshot.pipelines) expect(markdown).toContain(`| \`${id}\` |`);
    expect(await (await request(docs)).text()).toBe(markdown);
    expect((await viaGuides(api, 'HEAD')).headers.get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
    const options = await viaGuides(api, 'OPTIONS');
    expect(options.status).toBe(204);
    expect(options.headers.get('Content-Security-Policy')).toBe("default-src 'none'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'");
    const refused = await viaGuides(api, 'POST');
    expect(refused.status).toBe(405);
    expect(refused.headers.get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
    expect((await viaGuides(`${api}/other`)).status).toBe(404);
  });

  it.each([manifestPath, '/llms.txt'])('forwards only the canonical public request for %s', async (path) => {
    const fetch = vi.fn(async (_request: Request) => new Response('Test response', {
      status: 429, headers: { ETag: '"test"', 'Retry-After': '60' },
    }));
    const env = { API: { fetch } as unknown as Fetcher };
    for (const method of ['GET', 'HEAD']) {
      const response = await apiGuides.fetch(new Request(origin + path + '?session=example', {
        method, headers: { Origin: 'https://client.example', Authorization: 'Bearer example', Cookie: 'session=example' },
      }), env);
      expect(response.status).toBe(429);
      expect(response.headers.get('ETag')).toBe('"test"');
      expect(response.headers.get('Retry-After')).toBe('60');
      expect(await response.text()).toBe(method === 'HEAD' ? '' : 'Test response');
      const upstream = fetch.mock.lastCall?.[0];
      expect(upstream?.url).toBe(origin + path);
      expect(upstream?.method).toBe('GET');
      expect(upstream?.headers.get('Origin')).toBe('https://client.example');
      expect(upstream?.headers.get('Authorization')).toBeNull();
      expect(upstream?.headers.get('Cookie')).toBeNull();
    }
  });

  it('serves the API discovery documents and handles only documentation routes', async () => {
    const fetch = vi.fn(async (request: Request) => worker.fetch(request, {}, {
      waitUntil() {}, passThroughOnException() {}, props: {},
      get tracing(): never { throw new Error('Public discovery should not require tracing.'); },
    }));
    const env = { API: { fetch } as unknown as Fetcher };
    for (const path of [manifestPath, '/llms.txt']) {
      const direct = await request(path);
      const routed = await apiGuides.fetch(new Request(origin + path), env);
      expect(await routed.text()).toBe(await direct.text());
      expect(routed.headers.get('link')).toContain('</api/pipelines>');
      const head = await apiGuides.fetch(new Request(origin + path, { method: 'HEAD' }), env);
      expect(head.status).toBe(200);
      expect(await head.text()).toBe('');
    }
    const calls = fetch.mock.calls.length;
    const post = await apiGuides.fetch(new Request(origin + manifestPath, { method: 'POST' }), env);
    expect(post.status).toBe(405);
    expect(post.headers.get('Allow')).toBe('GET, HEAD');
    for (const path of ['/mcp', '/api/statutes', '/llms.txt.extra']) {
      expect((await apiGuides.fetch(new Request(origin + path), env)).status).toBe(404);
    }
    expect(fetch).toHaveBeenCalledTimes(calls);
  });
});

describe('dedicated CivicSignal homepage', () => {
  const origin = 'https://civicsignal.chesterhillsolutions.ca';

  it('provides its own quickstart with every link on the one public origin', async () => {
    const response = homepage.fetch(new Request(origin));
    expect(response.status).toBe(200);
    expect(response.headers.get('link')).toBe(`<${origin}/llms.txt>; rel="help"`);
    const html = await response.text();
    expect(html).toContain('Canadian policy research, with sources.');
    expect(html).toContain(`<code>${origin}/mcp</code>`);
    expect(html).toContain(`curl "${origin}/.well-known/civicsignal.json"`);
    expect(html).toContain(`href="${origin}/docs/agents.md"`);
    expect(html).toContain(`href="${origin}/auth.md"`);
    for (const path of ['/llms.txt', '/.well-known/civicsignal.json']) {
      expect(html).toContain(`href="${origin}${path}"`);
    }
    expect(html).not.toContain('api.civicsignal');
    expect(html).not.toContain('/openapi.json');
    for (const target of ['content', 'connect', 'http-example']) {
      expect(html).toContain(`id="${target}"`);
    }
  });

  it('supports HEAD and owns no other path', async () => {
    const head = homepage.fetch(new Request(origin, { method: 'HEAD' }));
    expect(head.status).toBe(200);
    expect(head.headers.get('content-type')).toContain('text/html');
    expect(await head.text()).toBe('');
    for (const path of ['/llms.txt', '/.well-known/civicsignal.json', '/api/statutes']) {
      const missing = homepage.fetch(new Request(origin + path));
      expect(missing.status).toBe(404);
      expect(missing.headers.get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
    }
    const post = homepage.fetch(new Request(origin, { method: 'POST' }));
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET, HEAD');
    expect(post.headers.get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
  });
});

describe('the API on the Home surface', () => {
  const origin = 'https://civicsignal.chesterhillsolutions.ca';

  function binding(fetch: (request: Request) => Response | Promise<Response>): AppEnv {
    return { APP_ORIGIN: origin, CIVICSIGNAL_API: { fetch } as unknown as Fetcher } as AppEnv;
  }

  it('forwards discovery to the binding with the Home origin and no session cookie', async () => {
    const seen: Request[] = [];
    const response = await homeAppWorker.fetch(
      new Request(`${origin}/llms.txt`, { headers: { Cookie: 'session=secret', Authorization: 'Bearer test' } }),
      binding((request) => {
        seen.push(request);
        return new Response('# CivicSignal\n', {
          headers: { 'Content-Type': 'text/plain; charset=UTF-8', 'Cache-Control': 'public, max-age=60' },
        });
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('# CivicSignal\n');
    expect(response.headers.get('content-type')).toBe('text/plain; charset=UTF-8');
    expect(response.headers.get('link')).toBe('</api/pipelines>; rel="related"; type="application/json"');
    // The API's cache contract survives; Home adds its security headers.
    expect(response.headers.get('cache-control')).toBe('public, max-age=60');
    expect(response.headers.get('strict-transport-security')).toBe('max-age=63072000; includeSubDomains');
    expect(seen[0].url).toBe(`${origin}/llms.txt`);
    expect(seen[0].headers.get('cookie')).toBeNull();
    expect(seen[0].headers.get('authorization')).toBe('Bearer test');
  });

  it('forwards data routes, drops the HEAD body and keeps Home session routes local', async () => {
    const seen: Request[] = [];
    const api = binding((request) => {
      seen.push(request);
      return new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } });
    });
    const head = await homeAppWorker.fetch(new Request(`${origin}/.well-known/civicsignal.json`, { method: 'HEAD' }), api);
    expect(seen[0].method).toBe('GET');
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');

    const statutes = await homeAppWorker.fetch(new Request(`${origin}/api/statutes?act=Criminal%20Code&section=322`), api);
    expect(statutes.status).toBe(200);
    expect(seen[1].url).toBe(`${origin}/api/statutes?act=Criminal%20Code&section=322`);

    const auth = await homeAppWorker.fetch(new Request(`${origin}/api/auth/sign-in`), api);
    expect(await auth.text()).toBe('home app stub');
    expect(seen).toHaveLength(2);
  });

  it('streams a POST body to the binding unchanged', async () => {
    const seen: Request[] = [];
    const api = binding(async (request) => {
      seen.push(request);
      return Response.json({ body: await request.text() });
    });
    const response = await homeAppWorker.fetch(new Request(`${origin}/api/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: 'session=secret' }, body: '{"question":"test"}',
    }), api);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ body: '{"question":"test"}' });
    expect(seen[0].method).toBe('POST');
    expect(seen[0].headers.get('cookie')).toBeNull();
  });

  it('answers 503 rather than reaching for a public host when the binding is absent', async () => {
    const response = await homeAppWorker.fetch(new Request(`${origin}/llms.txt`), { APP_ORIGIN: origin } as AppEnv);
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toContain('temporarily unavailable');
  });
});

describe('home app worker security headers', () => {
  const productionOrigin = 'https://civicsignal.chesterhillsolutions.ca';

  function fetchHome(url: string, env: AppEnv) {
    return homeAppWorker.fetch(new Request(url), env);
  }

  it('adds HSTS and the baseline headers to non-public production paths', async () => {
    const response = await fetchHome(`${productionOrigin}/sign-in`, { APP_ORIGIN: productionOrigin } as AppEnv);
    expect(response.status).toBe(200);
    expect(response.headers.get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
    expect(response.headers.get('Content-Security-Policy-Report-Only')).toBeNull();
    expect(response.headers.get('Content-Security-Policy')).toBeNull();
    expect(response.headers.get('Referrer-Policy')).toBe('same-origin');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
  });

  it('sends no referrer on invite and reset pages, whose URLs carry one-time tokens', async () => {
    for (const target of ['/accept-invite?token=secret', '/reset-password?token=secret', '/accept-invite/', '/reset-password/']) {
      const response = await fetchHome(`${productionOrigin}${target}`, { APP_ORIGIN: productionOrigin } as AppEnv);
      expect(response.status).toBe(200);
      expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
      expect(response.headers.get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
    }
  });

  it('adds HSTS to the record JSON shortcut', async () => {
    const response = await fetchHome(`${productionOrigin}/en/record/example-chain?format=json`, { APP_ORIGIN: productionOrigin } as AppEnv);
    expect(response.status).toBe(503);
    expect(response.headers.get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
    expect(response.headers.get('Referrer-Policy')).toBe('same-origin');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
  });
});