import { RouterContextProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import archivedSitting from './fixtures/parlvu/live-2026-12-08.json';
import { mapLiveResponse, type CalendarLive } from '../services/home/app/calendar-live.server';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { evaluateFeature, featureKeys, type GateConfig } from '../services/home/app/gates';
import { workspaceGateContext, type WorkspaceGate } from '../services/home/app/middleware.server';
import { liveOverviewCopy, liveNowSession, nextSittingDate, workspaceLiveHref } from '../services/home/app/workspace-copy';
import { readWorkspaceCalendar } from '../src/web/workspace-calendar';

// The Overview route is a .tsx module; import it through Vite without a static
// JSX specifier, the same pattern as test/parlvu-workspace.test.ts.
type HomeModule = {
  loader: (args: { context: RouterContextProvider; request: Request; url: URL; params: { workspaceId: string } }) => Promise<unknown>;
};
const home = await vi.importActual('../services/home/app/routes/workspace-home.tsx') as HomeModule;

type LiveModule = { copy: Record<'en' | 'fr', Record<string, unknown>> };
const liveRoute = await vi.importActual('../services/home/app/routes/workspace-live.tsx') as LiveModule;

const config: GateConfig = { plan: 'free', disabled: false, quotaExhausted: false, killSwitch: new Set(), allowlist: {}, overrides: {} };
const actor = { workspaceId: 'ws', role: 'owner' as const, canWritePolicy: true, canManageMembers: true };

function gate(features: Partial<WorkspaceGate['features']> = {}): WorkspaceGate {
  const resolved = Object.fromEntries(featureKeys.map(key => [key, evaluateFeature(key, config, actor)])) as WorkspaceGate['features'];
  return { workspaceId: 'ws', workspaceName: 'Workspace', userId: 'user', role: 'owner', canWritePolicy: true,
    canManageMembers: true, plan: 'free', headers: new Headers(), database: database(),
    access: {} as WorkspaceGate['access'], features: { ...resolved, ...features } };
}

// The Overview loader awaits its critical data and only streams the live read;
// this fake answers the visit baseline and the shared overview batch.
function database(): D1Database {
  return {
    prepare: () => ({ bind: () => ({ first: async () => null }) }),
    batch: async () => [
      { results: [] }, { results: [] }, { results: [] },
      { results: [{ watchCount: 0 }] }, { results: [{ flagCount: 0 }] }, { results: [{ draftBriefCount: 0 }] },
      { results: [{ newChecks: 0 }] }, { results: [{ newBriefs: 0 }] }, { results: [{ newFiles: 0 }] },
    ],
  } as unknown as D1Database;
}

const allowedLive = { allowed: true as const, source: 'override' as const };
const deniedLive = { allowed: false as const, denial: 'plan_upgrade_required' as const, source: 'plan' as const };

function context(env: Partial<AppEnv>, gateValue = gate({ 'workspace.parlvu': allowedLive })): RouterContextProvider {
  const provider = new RouterContextProvider();
  provider.set(workspaceGateContext, gateValue);
  provider.set(appEnv, env as AppEnv);
  return provider;
}

function envFor(fetch: (input: RequestInfo | URL) => Promise<Response>): Partial<AppEnv> {
  return { PARLVU_PREVIEW: 'on', CIVICSIGNAL_API: { fetch } as unknown as AppEnv['CIVICSIGNAL_API'],
    WORKSPACE_STATUTE_LOOKUP_ID: 'ws', WORKSPACE_STATUTE_LOOKUP_KEY: 'test-key' };
}

function loaderArgs(provider: RouterContextProvider) {
  const url = new URL('http://localhost/workspaces/ws');
  return { context: provider, request: new Request(url), url, params: { workspaceId: 'ws' } };
}

function payload(result: unknown): { deferred: { live: Promise<CalendarLive> } } {
  return (result as { data: { deferred: { live: Promise<CalendarLive> } } }).data;
}

// A fresh page signal: the archived sitting row made live and unstale.
const archived = archivedSitting as { sessions: Record<string, unknown>[] };
function freshLiveRow() {
  return { ...archived.sessions[0], status: 'live', live: true, stale: false, actualEndAt: null, hansard: null, superseded: false };
}

describe('Overview live entry predicate', () => {
  it('shows the entry for a fresh live session', () => {
    const live = mapLiveResponse({ fetchedAt: 1, sessions: [freshLiveRow()] });
    expect(liveNowSession(live)?.id).toBe(archived.sessions[0]?.id);
  });

  it('hides the entry when the live signal is stale', () => {
    const live = mapLiveResponse({ fetchedAt: 1, sessions: [{ ...freshLiveRow(), live: false, stale: true }] });
    expect(liveNowSession(live)).toBeNull();
  });

  it('hides the entry when every session is adjourned', () => {
    expect(liveNowSession(mapLiveResponse(archivedSitting))).toBeNull();
  });

  it('hides the entry for an empty 200 list', () => {
    expect(liveNowSession(mapLiveResponse({ fetchedAt: 1, sessions: [] }))).toBeNull();
  });

  it('hides the entry for unavailable and malformed reads, never claiming no meetings', () => {
    expect(liveNowSession({ state: 'unavailable' })).toBeNull();
    const malformed = mapLiveResponse({ sessions: 'none' });
    expect(malformed).toEqual({ state: 'unavailable' });
    expect(liveNowSession(malformed)).toBeNull();
  });
});

describe('Overview loader live read', () => {
  it('streams a fresh live session beside the critical overview data', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      expect(new URL(new Request(input).url).pathname).toBe('/api/parlvu/live');
      return Response.json({ fetchedAt: 1, sessions: [freshLiveRow()] });
    });
    const result = payload(await home.loader(loaderArgs(context(envFor(fetch)))));
    await expect(result.deferred.live).resolves.toMatchObject({ state: 'ready' });
    const live = await result.deferred.live;
    expect(liveNowSession(live)?.id).toBe(archived.sessions[0]?.id);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not read or show live when the workspace.parlvu gate is denied', async () => {
    const fetch = vi.fn();
    const result = payload(await home.loader(loaderArgs(
      context(envFor(fetch), gate({ 'workspace.parlvu': deniedLive })))));
    await expect(result.deferred.live).resolves.toEqual({ state: 'unavailable' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not show live while the ParlVu preview is off', async () => {
    const fetch = vi.fn();
    const result = payload(await home.loader(loaderArgs(context({ ...envFor(fetch), PARLVU_PREVIEW: 'off' }))));
    await expect(result.deferred.live).resolves.toEqual({ state: 'unavailable' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['501 while the preview is off', () => Promise.resolve(Response.json({ code: 'UNSUPPORTED_COVERAGE' }, { status: 501 }))],
    ['500 from the API', () => Promise.resolve(new Response(null, { status: 500 }))],
    ['a malformed JSON body', () => Promise.resolve(new Response('not json', { status: 200 }))],
    ['a transport timeout', () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError'))],
  ])('resolves %s to unavailable, which the entry hides', async (_name, reply) => {
    const fetch = vi.fn(reply);
    const result = payload(await home.loader(loaderArgs(context(envFor(fetch)))));
    const live = await result.deferred.live;
    expect(live).toEqual({ state: 'unavailable' });
    expect(liveNowSession(live)).toBeNull();
  });
});

describe('Live surface href', () => {
  it('encodes the workspace id in the path and the session id once in the query', () => {
    const href = workspaceLiveHref('ws / 1', '46229:2026-12-07');
    expect(href).toBe('/workspaces/ws%20%2F%201/live?session=46229%3A2026-12-07');
    const url = new URL(href, 'http://localhost');
    expect(url.searchParams.get('session')).toBe('46229:2026-12-07');
  });

  it('carries the language as a query value without dropping the session', () => {
    const url = new URL(workspaceLiveHref('ws', '46229:2026-12-07', 'fr'), 'http://localhost');
    expect(url.pathname).toBe('/workspaces/ws/live');
    expect(url.searchParams.get('session')).toBe('46229:2026-12-07');
    expect(url.searchParams.get('lang')).toBe('fr');
  });
});

describe('next sitting date', () => {
  const read = (now: Date) => (week?: string) => readWorkspaceCalendar({ week, now });

  it('returns the sitting day in a known week', () => {
    expect(nextSittingDate(read(new Date('2026-12-10T15:00:00Z')))).toBe('2026-12-10');
  });

  it('scans forward past a quiet week to the next scheduled sitting', () => {
    expect(nextSittingDate(read(new Date('2026-12-14T15:00:00Z')))).toBe('2027-01-25');
  });

  it('returns null for a bounded quiet run and an unsupported year', () => {
    expect(nextSittingDate(read(new Date('2026-12-14T15:00:00Z')), 1)).toBeNull();
    expect(nextSittingDate(read(new Date('2031-03-03T15:00:00Z')), 1)).toBeNull();
  });
});

describe('live entry and offline copy', () => {
  it('keeps the Overview live entry EN and FR keys in parity', () => {
    expect(Object.keys(liveOverviewCopy.fr).sort()).toEqual(Object.keys(liveOverviewCopy.en).sort());
    for (const key of Object.keys(liveOverviewCopy.en) as (keyof typeof liveOverviewCopy.en)[]) {
      expect(typeof liveOverviewCopy.fr[key]).toBe(typeof liveOverviewCopy.en[key]);
    }
  });

  it('adds the offline state keys to the Live surface in both languages', () => {
    expect(Object.keys(liveRoute.copy.fr).sort()).toEqual(Object.keys(liveRoute.copy.en).sort());
    for (const key of ['offline', 'offlineBody', 'nextSitting', 'nextSittingUnknown']) {
      expect(liveRoute.copy.en[key]).toBeDefined();
      expect(liveRoute.copy.fr[key]).toBeDefined();
    }
  });
});
