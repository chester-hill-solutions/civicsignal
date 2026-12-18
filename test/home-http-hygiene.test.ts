import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, UNSAFE_ErrorResponseImpl } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { errorPageCopy } from '../services/home/app/error-page-copy';

// The Home entrypoint imports the react-router server build through a lazy
// virtual module. Stub the render handler so the routes that run before
// rendering can be exercised without a Vite build.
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

import worker from '../src/index';
import homeAppWorker from '../services/home/app-worker';
import type { AppEnv } from '../services/home/app/env.server';

type RootModule = { ErrorBoundary: (props: { error: unknown }) => ReactNode };

// The boundary is a .tsx module and this test is .ts, so load it through Vite
// without a static JSX specifier, as test/session-expiry.test.ts does.
const { ErrorBoundary } = await vi.importActual('../services/home/app/root.tsx') as RootModule;

const origin = 'https://civicsignal.test';

function home(path: string, method = 'GET'): Promise<Response> {
  return homeAppWorker.fetch(new Request(origin + path, { method }), {} as AppEnv);
}

function api(path: string, method = 'GET'): Promise<Response> {
  return worker.fetch(new Request(origin + path, { method }), {}, {
    waitUntil() {}, passThroughOnException() {}, props: {},
  } as unknown as ExecutionContext);
}

describe('error page', () => {
  it('titles and explains a 404 in both languages', () => {
    expect(errorPageCopy(404, false, '/missing')).toEqual({
      title: 'Page not found · CivicSignal',
      heading: 'Page not found',
      reason: 'This address does not match a page on CivicSignal.',
    });
    expect(errorPageCopy(404, true, '/fr/missing')).toEqual({
      title: 'Page introuvable · CivicSignal',
      heading: 'Page introuvable',
      reason: 'Cette adresse ne correspond à aucune page de CivicSignal.',
    });
  });

  it('keeps the 403 surface headings and the 503 heading', () => {
    expect(errorPageCopy(403, false, '/workspaces/example').heading).toBe('Workspace access required');
    expect(errorPageCopy(403, true, '/workspaces/example').heading).toBe('Accès à l’espace de travail requis');
    expect(errorPageCopy(403, false, '/admin').heading).toBe('Staff access required');
    expect(errorPageCopy(403, true, '/admin').heading).toBe('Accès réservé au personnel');
    expect(errorPageCopy(503, false, '/admin').heading).toBe('Admin is temporarily unavailable');
    expect(errorPageCopy(503, true, '/admin').heading).toBe('Administration temporairement indisponible');
    for (const [status, path] of [[403, '/admin'], [503, '/admin']] as const) {
      expect(errorPageCopy(status, false, path).reason).toBeNull();
    }
  });

  it('renders the 404 title, heading, reason and back link', () => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ['/fr/missing'] },
      createElement(ErrorBoundary, { error: new UNSAFE_ErrorResponseImpl(404, 'Not Found', undefined) })));
    expect(html).toContain('<title>Page introuvable · CivicSignal</title>');
    expect(html).toContain('<h1>Page introuvable</h1>');
    expect(html).toContain('<p>Cette adresse ne correspond à aucune page de CivicSignal.</p>');
    expect(html).toContain('<a href="/">Retour</a>');
  });
});

describe('HEAD on the Home-served root', () => {
  it('mirrors GET / with no body', async () => {
    const get = await home('/');
    const head = await home('/', 'HEAD');
    expect(get.status).toBe(200);
    expect(head.status).toBe(200);
    expect(head.headers.get('content-type')).toBe(get.headers.get('content-type'));
    expect(head.headers.get('cache-control')).toBe(get.headers.get('cache-control'));
    expect(await head.text()).toBe('');
  });
});

describe('public cache policy', () => {
  it('serves the landing page as a short public cache', async () => {
    for (const path of ['/', '/?lang=fr']) {
      const response = await home(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get('cache-control'), path).toBe('public, max-age=300');
    }
  });

  it.each([
    '/llms.txt',
    '/.well-known/civicsignal.json',
    '/api/openapi.json',
    '/api/geds/openapi.json',
    '/api/funding-programs/openapi.json',
    '/api/departmental-publications/openapi.json',
    '/api/consultations/openapi.json',
    '/api/parliament/openapi.json',
    '/api/bills/openapi.json',
    '/api/committees/openapi.json',
    '/api/debates/openapi.json',
    '/api/gazette/openapi.json',
    '/api/written-questions/openapi.json',
  ])(
    'serves %s as a short public cache', async (path) => {
      const response = await api(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get('cache-control'), path).toBe('public, max-age=300');
    });

  it('never caches the health check', async () => {
    const response = await api('/health');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});
