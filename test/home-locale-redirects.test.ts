import { describe, expect, it, vi } from 'vitest';

// The Home entrypoint imports the react-router server build through a lazy
// virtual module. Stub the render handler so the canonical locale redirects
// (which run before rendering) can be exercised without a Vite build; every
// non-redirected path falls through to the stub.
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

import homeAppWorker from '../services/home/app-worker';
import type { AppEnv } from '../services/home/app/env.server';

const origin = 'https://civicsignal.test';

function fetch(path: string): Promise<Response> {
  return homeAppWorker.fetch(new Request(origin + path), {} as AppEnv);
}

describe('canonical locale redirects', () => {
  it.each([
    ['/fr', '/?lang=fr'],
    ['/fr/docs', '/docs?lang=fr'],
    ['/en', '/'],
    ['/en/docs', '/docs'],
  ])('redirects %s to %s with 302', async (from, to) => {
    const response = await fetch(from);
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(to);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('preserves other query parameters and drops a contradictory lang', async () => {
    expect((await fetch('/fr/docs?utm=uat')).headers.get('location')).toBe('/docs?lang=fr&utm=uat');
    expect((await fetch('/fr?lang=en')).headers.get('location')).toBe('/?lang=fr');
    expect((await fetch('/en?lang=fr')).headers.get('location')).toBe('/');
    expect((await fetch('/en/docs?x=1&y=2')).headers.get('location')).toBe('/docs?x=1&y=2');
  });

  it('leaves localized route families and ?lang pages alone', async () => {
    for (const path of ['/en/parlvu/46266:2026-12-09', '/fr/parlvu/46266:2026-12-09?track=fr', '/docs?lang=fr', '/', '/?lang=fr']) {
      const response = await fetch(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get('location'), path).toBeNull();
    }
  });
});
