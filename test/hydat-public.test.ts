import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

// Home's entrypoint imports the react-router server build through a lazy
// virtual module. Stub the handler so the public HYDAT branch can be exercised
// without a Vite build; every non-HYDAT path still falls through the stub.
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
import { DAT_05_ORIGIN, MAX_DAYS, hydatPublicResponse } from '../services/home/hydat-public';
import type { AppEnv } from '../services/home/app/env.server';

const origin = 'https://civicsignal.chesterhillsolutions.ca';
const station = '05JA004';

const lookup = {
  release: { id: '20261019', date: '2026-10-19', internalRelease: '2026-10-19 07:27:03.999', retainedAt: '2026-12-08T00:00:00.000Z' },
  station: {
    id: station, name: 'PINTO CREEK NEAR WOODROW', jurisdiction: 'BC', status: 'D',
    latitude: 49.1, longitude: -121.9, drainageArea: 12.3, realTime: true,
    rawDatabase: 'must not leak',
  },
  series: {
    flow: { firstYear: 1970, lastYear: 1994, years: 25, days: 6500 },
    level: { firstYear: 1980, lastYear: 1994, years: 15, days: 4000 },
    sediment: { firstYear: 1990, lastYear: 1994, years: 5, days: 100 },
  },
};

const daily = {
  release: { id: '20261019', date: '2026-10-19' },
  station,
  series: 'flow',
  year: 1994,
  days: [
    { date: '1994-03-01', value: 1.2, symbol: null },
    { date: '1994-03-02', value: 1.3, symbol: 'B' },
  ],
};

function binding(response: (url: URL) => unknown = () => lookup, status = 200) {
  const calls: string[] = [];
  const fetcher = {
    fetch: async (request: Request) => {
      calls.push(request.url);
      return new Response(JSON.stringify(response(new URL(request.url))), {
        status, headers: { 'content-type': 'application/json' },
      });
    },
  } as unknown as Fetcher;
  return { fetcher, calls };
}

function get(path: string, fetcher?: Fetcher, method = 'GET') {
  const env = { APP_ORIGIN: origin, ...(fetcher ? { DAT_05: fetcher } : {}) } as AppEnv;
  return homeAppWorker.fetch(new Request(origin + path, { method }), env);
}

function expectAttribution(body: { attribution: Record<string, unknown> }, id: string) {
  expect(body.attribution).toMatchObject({
    byline: 'Data Source: Environment and Climate Change Canada',
    publisher: 'Water Office, Environment and Climate Change Canada',
    licence: 'Open Government Licence – Canada 2.0',
    licenceUrl: 'https://open.canada.ca/en/open-government-licence-canada',
    stationRecordUrl: `https://wateroffice.ec.gc.ca/report/real_time_e.html?stn=${id}`,
    derived: true,
  });
  expect(String(body.attribution.notice)).toMatch(/not the official record/i);
}

describe('public HYDAT station lookup', () => {
  it('serves station metadata through the DAT-05 service binding with attribution', async () => {
    const { fetcher, calls } = binding();
    const response = await get(`/api/hydat/station/${station}`, fetcher);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe('public, max-age=3600, stale-while-revalidate=86400');
    expect(response.headers.get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(calls).toEqual([`${DAT_05_ORIGIN}/stations/${station}`]);

    const body = await response.json<{ schemaVersion: number; data: Record<string, unknown>; attribution: Record<string, unknown> }>();
    expect(body.schemaVersion).toBe(1);
    expect(body.data).toMatchObject({
      release: { id: '20261019', date: '2026-10-19' },
      station: { id: station, name: 'PINTO CREEK NEAR WOODROW', jurisdiction: 'BC', realTime: true },
      series: {
        flow: { firstYear: 1970, lastYear: 1994, years: 25, days: 6500 },
        level: { firstYear: 1980, lastYear: 1994, years: 15, days: 4000 },
      },
    });
    // Whitelisted: an extra upstream field and an extra series are not served.
    expect(JSON.stringify(body.data)).not.toContain('must not leak');
    expect(body.data.series).not.toHaveProperty('sediment');
    expectAttribution(body, station);
  });

  it('answers HEAD with headers and no body', async () => {
    const { fetcher } = binding();
    const response = await get(`/api/hydat/station/${station}`, fetcher, 'HEAD');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('public');
    expect(await response.text()).toBe('');
  });
});

describe('public HYDAT year-scoped daily series', () => {
  it('maps the public query to one year of one series and attributes the response', async () => {
    const { fetcher, calls } = binding(() => daily);
    const response = await get(`/api/hydat/series/${station}?series=flow&year=1994`, fetcher);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('public, max-age=86400, stale-while-revalidate=604800');
    expect(calls).toEqual([`${DAT_05_ORIGIN}/stations/${station}/daily?series=flow&year=1994`]);
    const body = await response.json<{ data: Record<string, unknown>; attribution: Record<string, unknown> }>();
    expect(body.data).toEqual({
      release: { id: '20261019', date: '2026-10-19' },
      station, series: 'flow', year: 1994,
      days: [
        { date: '1994-03-01', value: 1.2, symbol: null },
        { date: '1994-03-02', value: 1.3, symbol: 'B' },
      ],
    });
    expectAttribution(body, station);
  });

  it('uses a short cache for the current year', async () => {
    const year = new Date().getUTCFullYear();
    const { fetcher } = binding(() => ({ ...daily, year }));
    const response = await get(`/api/hydat/series/${station}?series=flow&year=${year}`, fetcher);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('public, max-age=300, stale-while-revalidate=600');
  });
});

describe('public HYDAT bounds', () => {
  const cases = [
    { label: 'a year before the bounded range', path: '/api/hydat/series/05JA004?series=flow&year=1799' },
    { label: 'a year after the bounded range', path: '/api/hydat/series/05JA004?series=flow&year=2101' },
    { label: 'a year range', path: '/api/hydat/series/05JA004?series=flow&year=1990-2000' },
    { label: 'more than one year', path: '/api/hydat/series/05JA004?series=flow&year=1994&year=1995' },
    { label: 'a missing year', path: '/api/hydat/series/05JA004?series=flow' },
    { label: 'an unknown series', path: '/api/hydat/series/05JA004?series=sediment&year=1994' },
    { label: 'more than one series', path: '/api/hydat/series/05JA004?series=flow&series=level&year=1994' },
    { label: 'a malformed station', path: '/api/hydat/station/05ja004' },
    { label: 'an extra path segment', path: '/api/hydat/series/05JA004/extra?series=flow&year=1994', status: 404 },
  ];
  it.each(cases)('refuses $label without calling DAT-05', async ({ path, status = 400 }) => {
    const { fetcher, calls } = binding();
    const response = await get(path, fetcher);
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(calls).toEqual([]);
    const body = await response.json<Record<string, unknown>>();
    expect(body).toMatchObject({
      error: expect.any(String),
      code: status === 404 ? 'NOT_FOUND' : 'INVALID_ARGUMENT',
      correlationId: expect.stringMatching(/^req_/),
      timestamp: expect.any(Number),
    });
    expect(response.headers.get('x-correlation-id')).toBe(body.correlationId);
  });

  it('caps a daily series at one calendar year', async () => {
    const overflow = { ...daily, days: Array.from({ length: MAX_DAYS + 1 }, (_, index) => ({
      date: '1994-01-01', value: index, symbol: null,
    })) };
    const { fetcher } = binding(() => overflow);
    const response = await get(`/api/hydat/series/${station}?series=flow&year=1994`, fetcher);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({
      error: 'hydat service returned an out-of-bounds series', code: 'UPSTREAM_UNAVAILABLE',
      correlationId: expect.stringMatching(/^req_/), timestamp: expect.any(Number),
    });
  });

  it('fails closed when the DAT-05 binding is absent', async () => {
    const response = await get(`/api/hydat/station/${station}`);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: 'hydat service unavailable', code: 'UPSTREAM_UNAVAILABLE',
      correlationId: expect.stringMatching(/^req_/), timestamp: expect.any(Number),
    });
  });

  it('answers an unknown station with the API envelope', async () => {
    const { fetcher } = binding(() => ({ error: 'unknown station' }), 404);
    const response = await get(`/api/hydat/station/${station}`, fetcher);
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({
      error: 'unknown station', code: 'NOT_FOUND',
      correlationId: expect.stringMatching(/^req_/), timestamp: expect.any(Number),
    });
  });

  it('explains an empty year with the station coverage bounds', async () => {
    const { fetcher, calls } = binding((url) => url.pathname.endsWith('/daily') ? { ...daily, days: [] } : lookup);
    const outside = await get(`/api/hydat/series/${station}?series=flow&year=1800`, fetcher);
    expect(outside.status).toBe(200);
    expect(await outside.json()).toMatchObject({
      data: { station, series: 'flow', year: 1800, days: [], coverage: { firstYear: 1970, lastYear: 1994 },
        coverageNote: expect.stringContaining('outside') },
    });
    expect(calls).toEqual([`${DAT_05_ORIGIN}/stations/${station}/daily?series=flow&year=1800`,
      `${DAT_05_ORIGIN}/stations/${station}`]);
    const inside = await get(`/api/hydat/series/${station}?series=flow&year=1994`, fetcher);
    expect(await inside.json()).toMatchObject({
      data: { year: 1994, days: [], coverage: { firstYear: 1970, lastYear: 1994 },
        coverageNote: expect.stringContaining('published') },
    });
  });

  it('still explains an empty year when coverage cannot be read', async () => {
    const { fetcher } = binding((url) => url.pathname.endsWith('/daily') ? { ...daily, days: [] } : {});
    const response = await get(`/api/hydat/series/${station}?series=flow&year=1994`, fetcher);
    const body = await response.json<{ data: Record<string, unknown> }>();
    expect(body.data).toMatchObject({ days: [], coverageNote: expect.stringContaining('could not be read') });
    expect(body.data).not.toHaveProperty('coverage');
  });

  it('returns null for paths that are not HYDAT', async () => {
    expect(await hydatPublicResponse(new Request(origin + '/api/statutes'), {})).toBeNull();
  });

  it('refuses a write', async () => {
    const { fetcher } = binding();
    const response = await get(`/api/hydat/station/${station}`, fetcher, 'POST');
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toContain('GET');
    expect(await response.json()).toMatchObject({ code: 'METHOD_NOT_ALLOWED' });
  });
});

describe('DAT-05 has no public surface of its own', () => {
  const dat05 = JSON.parse(readFileSync('services/dat-05/wrangler.jsonc', 'utf8')) as Record<string, unknown>;

  it('disables workers.dev, preview URLs, routes and custom domains', () => {
    expect(dat05.workers_dev).toBe(false);
    expect(dat05.preview_urls).toBe(false);
    expect(dat05.routes).toBeUndefined();
    expect(dat05.route).toBeUndefined();
    expect(JSON.stringify(dat05)).not.toContain('workers.dev');
    expect(JSON.stringify(dat05)).not.toContain('custom_domain');
  });

  it('is reached from Home only by a service binding', () => {
    const home = JSON.parse(readFileSync('services/home/wrangler.jsonc', 'utf8')) as {
      services: { binding: string; service: string }[];
    };
    expect(home.services).toContainEqual({ binding: 'DAT_05', service: 'civicsignal-stage-dat-05' });
    // The Home surface is the one public host; DAT-05 never gets a route.
    expect((home as unknown as { routes: unknown[] }).routes)
      .toEqual([{ pattern: 'civicsignal.chesterhillsolutions.ca', custom_domain: true }]);
  });
});
