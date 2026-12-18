import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { testD1 } from './helpers/d1';
import { applyHomeAuthMigrations } from './helpers/home-migrations';
import { workspaceStatuteRequest } from '../services/home/app/workspace-statute.server';
import { checkWatchedProvision } from '../services/home/app/workspace-watch.server';
import { watchCheckLimit, watchWindow } from '../src/web/policy-watch';

const workspace = 'watch-pilot';
const scope = { sourceId: 'regulations-en-137538', language: 'en' } as const;
const now = Date.parse('2026-12-03T23:00:00Z');
const window = watchWindow('7', now);
const coverage = { status: 'observed-only', revision: '855cdfc6', asOf: '2026-11-16', lastRunAt: '2026-12-01T00:47:45Z' };
const item = { id: 11, rowId: scope.sourceId, change: 'changed', occurredAt: '2026-11-16', recordedAt: '2026-12-01T00:45:00Z',
  sourceUrl: 'https://laws-lois.justice.gc.ca/en/regulations/C.R.C.,_c._869/section-16.html' };

const auth = testD1({ schema: '' });
beforeAll(() => applyHomeAuthMigrations(auth.db));
afterAll(auth.close);

async function requestFor(fetch: (value: RequestInfo | URL) => Promise<Response>) {
  const request = await workspaceStatuteRequest({ APP_AUTH_DB: auth.db, CIVICSIGNAL_API: { fetch }, WORKSPACE_STATUTE_LOOKUP_ID: workspace,
    WORKSPACE_STATUTE_LOOKUP_KEY: 'local-only-test-key' }, workspace);
  if (!request) throw new Error('The fixture needs its local API binding.');
  return request;
}

const responseFor = (items: unknown[], hasMore = false) => Response.json({
  scope, recordedWindow: window, coverage, items, hasMore, count: items.length,
});

describe('workspace watch change check', () => {
  it('makes one exact metered call and distinguishes a complete zero from a partial page', async () => {
    const fetch = vi.fn(async (value: RequestInfo | URL) => {
      const request = new Request(value);
      const url = new URL(request.url);
      expect(url.pathname).toBe('/api/changes');
      expect(Object.fromEntries(url.searchParams)).toEqual({ ...scope, workspace,
        recordedSince: window.since, recordedUntil: window.until, limit: String(watchCheckLimit) });
      expect(request.headers.get('authorization')).toBe('Bearer local-only-test-key');
      return responseFor([]);
    });
    const request = await requestFor(fetch);
    await expect(checkWatchedProvision(request, scope, window, () => now)).resolves.toMatchObject({
      state: 'complete', check: { scope, recordedWindow: window, coverage, items: [] },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    fetch.mockResolvedValueOnce(responseFor(Array.from({ length: watchCheckLimit }, (_, index) => ({ ...item, id: index + 1 })), true));
    expect(await checkWatchedProvision(request, scope, window, () => now)).toMatchObject({
      state: 'partial', check: { items: [expect.objectContaining({ id: 1 }), ...Array.from({ length: 19 }, () => expect.any(Object))] },
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('rejects results for a neighbor, another recorded period, and an incomplete response with no page', async () => {
    const fetch = vi.fn<(_value: RequestInfo | URL) => Promise<Response>>()
      .mockResolvedValueOnce(responseFor([{ ...item, rowId: 'regulations-en-137539' }]))
      .mockResolvedValueOnce(responseFor([{ ...item, recordedAt: '2026-11-25T00:45:00Z' }]))
      .mockResolvedValueOnce(responseFor([], true));
    const request = await requestFor(fetch);
    for (let i = 0; i < 3; i++) await expect(checkWatchedProvision(request, scope, window)).resolves.toEqual({ state: 'uncertain' });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('preserves scope and dates but drops nonofficial event links and never retries an uncertain charge', async () => {
    const operationId = '505959dc-5a1b-41e0-8256-1574f569c27f';
    const fetch = vi.fn<(_value: RequestInfo | URL) => Promise<Response>>()
      .mockResolvedValueOnce(responseFor([{ ...item, sourceUrl: 'https://other.example/' }]))
      .mockResolvedValueOnce(Response.json({ code: 'USAGE_UNAVAILABLE', uncertain: true, operationId, month: '2026-12' }, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    const request = await requestFor(fetch);
    expect(await checkWatchedProvision(request, scope, window)).toMatchObject({ state: 'complete', check: { items: [{ ...item, sourceUrl: null }] } });
    expect(await checkWatchedProvision(request, scope, window)).toEqual({ state: 'uncertain', operationId, month: '2026-12' });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await checkWatchedProvision(request, scope, window)).toEqual({ state: 'quota' });
  });
});
