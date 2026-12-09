import { RouterContextProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { evaluateFeature, featureKeys, featureRegistry, type GateConfig } from '../services/home/app/gates';
import { workspaceGateContext, type WorkspaceGate } from '../services/home/app/middleware.server';
import { officialPlayerUrl } from '../src/parlvu/official-url';

type LiveModule = {
  copy: Record<'en' | 'fr', Record<string, string>>;
  loader: (args: { context: RouterContextProvider; request: Request; url: URL; params: { workspaceId: string } }) => Promise<unknown>;
  middleware: unknown[];
};

// The route is a .tsx module and the tooling tsconfig cannot typecheck JSX from
// a .ts test, so import it at runtime through Vite without a static specifier.
const live = await vi.importActual('../services/home/app/routes/workspace-live.tsx') as LiveModule;

const config: GateConfig = { plan: 'free', disabled: false, quotaExhausted: false, killSwitch: new Set(), allowlist: {}, overrides: {} };
const actor = { workspaceId: 'ws', role: 'owner' as const, canWritePolicy: true, canManageMembers: true };

function gate(features: Partial<WorkspaceGate['features']> = {}): WorkspaceGate {
  const resolved = Object.fromEntries(featureKeys.map(key => [key, evaluateFeature(key, config, actor)])) as WorkspaceGate['features'];
  return { workspaceId: 'ws', workspaceName: 'Workspace', userId: 'user', role: 'owner', canWritePolicy: true,
    canManageMembers: true, plan: 'free', headers: new Headers(), database: {} as D1Database,
    access: {} as WorkspaceGate['access'], features: { ...resolved, ...features } };
}

const allowedLive = { allowed: true as const, source: 'override' as const };
const deniedLive = { allowed: false as const, denial: 'plan_upgrade_required' as const, source: 'plan' as const };

function context(env: Partial<AppEnv>, gateValue = gate()): RouterContextProvider {
  const provider = new RouterContextProvider();
  provider.set(workspaceGateContext, gateValue);
  provider.set(appEnv, env as AppEnv);
  return provider;
}

function loaderArgs(provider: RouterContextProvider, search = '') {
  const url = new URL(`http://localhost/workspaces/ws/live${search}`);
  return { context: provider, request: new Request(url), url, params: { workspaceId: 'ws' } };
}

function payload(result: unknown): Record<string, unknown> {
  return (result as { data: Record<string, unknown> }).data;
}

describe('workspace.parlvu gate', () => {
  it('registers a dark read feature', () => {
    expect(featureKeys).toContain('workspace.parlvu');
    expect(featureRegistry['workspace.parlvu']).toEqual({
      label: 'ParlVu live', access: 'read', plans: { free: false, metered: false, enterprise: false },
    });
  });

  it('denies by default on every plan', () => {
    for (const plan of ['free', 'metered', 'enterprise'] as const) {
      expect(evaluateFeature('workspace.parlvu', { ...config, plan }, actor))
        .toMatchObject({ allowed: false, denial: 'plan_upgrade_required', source: 'plan' });
    }
  });

  it('can be enabled by allowlist or override', () => {
    expect(evaluateFeature('workspace.parlvu', { ...config, allowlist: { 'workspace.parlvu': ['ws'] } }, actor))
      .toMatchObject({ allowed: true, source: 'allowlist' });
    expect(evaluateFeature('workspace.parlvu', { ...config, overrides: { 'workspace.parlvu': true } }, actor))
      .toMatchObject({ allowed: true, source: 'override' });
  });
});

describe('official ParlVu player URL', () => {
  it('accepts an HTTPS ParlVu player URL with a known query key', () => {
    const url = 'https://senparlvu.parl.gc.ca/harmony/en/powerbrowser/powerbrowserv2?fk=123&globalstreamid=7';
    expect(officialPlayerUrl(url)).toBe(url);
  });

  it('rejects anything outside the publications allowlist', () => {
    expect(officialPlayerUrl(null)).toBeNull();
    expect(officialPlayerUrl('')).toBeNull();
    expect(officialPlayerUrl('http://senparlvu.parl.gc.ca/harmony/en/powerbrowser?fk=1')).toBeNull();
    expect(officialPlayerUrl('https://example.com/harmony/en/powerbrowser?fk=1')).toBeNull();
    expect(officialPlayerUrl('https://user@senparlvu.parl.gc.ca/harmony/en/powerbrowser?fk=1')).toBeNull();
    expect(officialPlayerUrl('https://senparlvu.parl.gc.ca/en/hansard?fk=1')).toBeNull();
    expect(officialPlayerUrl('https://senparlvu.parl.gc.ca/harmony/en/powerbrowser?other=1')).toBeNull();
    // [01] E2: the documented live player URL carries no query key, so it fails
    // the publications allowlist. O1/RIGHTS-2 decides the canonical form.
    expect(officialPlayerUrl('https://parlvu.parl.gc.ca/Harmony/en/PowerBrowser/PowerBrowserV2/20261207/-1/46229')).toBeNull();
  });
});

describe('live route loader', () => {
  it('hides the route with a 404 while PARLVU_PREVIEW is off', async () => {
    const provider = context({ PARLVU_PREVIEW: 'off' });
    await expect(live.loader(loaderArgs(provider))).rejects.toMatchObject({ status: 404 });
  });

  it('returns a soft denial when the workspace.parlvu gate is dark', async () => {
    const provider = context({ PARLVU_PREVIEW: 'on' }, gate({ 'workspace.parlvu': deniedLive }));
    const result = payload(await live.loader(loaderArgs(provider)));
    expect(result.denied).toMatchObject({ allowed: false, denial: 'plan_upgrade_required' });
    expect(result.initial).toBeNull();
    expect(result.date).toBe('today');
  });

  it('keeps the answer unavailable rather than inventing it when the API binding is absent', async () => {
    const provider = context({ PARLVU_PREVIEW: 'on' }, gate({ 'workspace.parlvu': allowedLive }));
    const result = payload(await live.loader(loaderArgs(provider)));
    expect(result).toMatchObject({ denied: null, workspaceId: 'ws', workspaceName: 'Workspace',
      date: 'today', initial: null, initialEtag: null, unavailable: true });
  });

  it('passes the requested day through to the answer loader', async () => {
    const provider = context({ PARLVU_PREVIEW: 'on' }, gate({ 'workspace.parlvu': allowedLive }));
    expect(payload(await live.loader(loaderArgs(provider, '?date=yesterday'))).date).toBe('yesterday');
    expect(payload(await live.loader(loaderArgs(provider, '?date=2026-12-08'))).date).toBe('2026-12-08');
  });
});

describe('live route copy', () => {
  it('keeps EN and FR keys in parity', () => {
    expect(Object.keys(live.copy.fr).sort()).toEqual(Object.keys(live.copy.en).sort());
    for (const key of Object.keys(live.copy.en)) {
      expect(typeof live.copy.fr[key]).toBe(typeof live.copy.en[key]);
    }
  });
});

type RouteEntry = { path?: string; file?: string; index?: boolean; children?: RouteEntry[] };

function routeChains(entries: RouteEntry[], file: string, chain: string[] = []): string[][] {
  return entries.flatMap(entry => {
    const next = entry.path ? [...chain, entry.path] : chain;
    if (entry.file === file) return [next];
    return entry.children ? routeChains(entry.children, file, next) : [];
  });
}

describe('live route registration', () => {
  it('registers live and its answer proxy only inside the workspace scope', async () => {
    const routes = (await import('../services/home/app/routes')).default as RouteEntry[];
    expect(routeChains(routes, 'routes/workspace-live.tsx')).toEqual([['workspaces', ':workspaceId', 'live']]);
    expect(routeChains(routes, 'routes/workspace-live-answer.ts')).toEqual([['workspaces', ':workspaceId', 'live/answer']]);
  });
});
