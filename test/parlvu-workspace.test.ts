import { readFileSync } from 'node:fs';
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

const liveSource = readFileSync(new URL('../services/home/app/routes/workspace-live.tsx', import.meta.url), 'utf8');
const transcriptSource = readFileSync(new URL('../services/home/app/parlvu-transcript.tsx', import.meta.url), 'utf8');
const marksSource = readFileSync(new URL('../services/home/app/parlvu-marks-panel.tsx', import.meta.url), 'utf8');

type AnswerProxyModule = {
  loader: (args: { context: RouterContextProvider; request: Request; url: URL; params: { workspaceId: string } }) => Promise<Response>;
};

const answerProxy = await vi.importActual('../services/home/app/routes/workspace-live-answer.ts') as AnswerProxyModule;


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
    expect(result.answer).toBeNull();
    expect(result.answerDate).toBe('today');
  });

  it('keeps the answer unavailable rather than inventing it when the API binding is absent', async () => {
    const provider = context({ PARLVU_PREVIEW: 'on' }, gate({ 'workspace.parlvu': allowedLive }));
    const result = payload(await live.loader(loaderArgs(provider)));
    expect(result).toMatchObject({ denied: null, workspaceId: 'ws', workspaceName: 'Workspace',
      answerDate: 'today', answer: null, answerEtag: null, answerUnavailable: true });
  });

  it('passes the requested day through to the answer loader', async () => {
    const provider = context({ PARLVU_PREVIEW: 'on' }, gate({ 'workspace.parlvu': allowedLive }));
    expect(payload(await live.loader(loaderArgs(provider, '?date=yesterday'))).answerDate).toBe('yesterday');
    expect(payload(await live.loader(loaderArgs(provider, '?date=2026-12-08'))).answerDate).toBe('2026-12-08');
  });

  it('withholds the cite-to-brief action when the brief gate is dark', async () => {
    const deniedBrief = { allowed: false as const, denial: 'plan_upgrade_required' as const, source: 'plan' as const };
    const blocked = context({ PARLVU_PREVIEW: 'on' },
      gate({ 'workspace.parlvu': allowedLive, 'workspace.brief': deniedBrief }));
    expect(payload(await live.loader(loaderArgs(blocked))).canCiteToBrief).toBe(false);
    const allowed = context({ PARLVU_PREVIEW: 'on' }, gate({ 'workspace.parlvu': allowedLive }));
    expect(payload(await live.loader(loaderArgs(allowed))).canCiteToBrief).toBe(true);
  });
});

describe('live and transcript reduced hierarchy', () => {
  it('keeps availability, session facts and the official player together without duplicate headings', () => {
    expect(liveSource).toContain('className="workspace-surface" aria-labelledby="parlvu-live-title"');
    expect(liveSource).not.toContain('workspace-surface-description');
    expect(liveSource).not.toContain('parlvu-player-title');
    expect(liveSource).toContain('className="workspace-live-offline"');
    expect(liveSource).toContain('className="workspace-live-next-sitting"');
    expect(liveSource).toContain('className="workspace-live-identity"');
    expect(liveSource).toContain('className="workspace-live-session-actions"');
    expect(liveSource).not.toContain('parlvu-transcript-section-title');
    expect(liveSource).toContain('<TranscriptPanel');
    expect(liveSource).toContain('{loading && <p className="workspace-live-loading" role="status">{t.loading}</p>}');
  });

  it('states the transcript caveat once and keeps controls and help accessible', () => {
    expect(transcriptSource).toContain("unofficial: 'Machine transcript - unofficial. Hansard is the official record.'");
    expect(transcriptSource).toContain('className="parlvu-transcript-toolbar"');
    expect(transcriptSource).toContain('className="parlvu-transcript-help"');
    expect(transcriptSource).toContain('<summary>{t.help}</summary>');
    expect(transcriptSource).not.toContain('officialNote');
    expect(transcriptSource).not.toContain('parlvu-official-note');
    expect(transcriptSource).toContain('className="parlvu-language-toggle"');
    expect(transcriptSource).toContain('className="parlvu-skip"');
    expect(transcriptSource).toContain('className="parlvu-downloads"');
    expect(transcriptSource).toContain('aria-pressed={announce}');
  });

  it('keeps mark, clip-save and permission controls intact', () => {
    expect(marksSource).toContain('aria-keyshortcuts="M"');
    expect(marksSource).toContain('{draft !== null && <p className="parlvu-mark-status" role="status" aria-live="polite"');
    expect(marksSource).toContain("(save.status === 'saved' || save.status === 'duplicate') && canCiteToBrief");
    expect(marksSource).toContain('<p className="parlvu-mark-permission">{t.save.permission}</p>');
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

function proxyAnswer() {
  return {
    date: '2026-12-08', resolvedFrom: 'yesterday', checkedAt: Date.now(),
    state: 'ended-awaiting-hansard', sittingNumber: 181, chamber: 'house',
    title: 'HoC Sitting No. 181', sessions: [], hansard: null, liveEdge: null, behindSeconds: null,
    captions: { state: 'ended', lastSegmentAt: null, stoppedAt: null, unavailable: false },
    coverage: { track: null, transcribedMs: 0, transcribedSeconds: 0, transcribedMinutes: 0,
      audioMs: 0, audioSeconds: 0, audioMinutes: 0, percent: 0, complete: false, partial: false,
      transcribedToMs: null, transcribedToClock: null, audioClock: '00:00:00' },
    highlights: [],
    record: { authority: 'parlvu', officialUrl: null, citationUrl: null,
      notice: { en: 'ParlVu is the only record so far.', fr: 'ParlVu est le seul compte rendu.' } },
    notices: { en: 'ParlVu is the only record so far.', fr: 'ParlVu est le seul compte rendu.' },
    attribution: { parlvu: { label: 'ParlVu', url: 'https://parlvu.parl.gc.ca/' },
      hansard: { label: 'Hansard', url: 'https://www.ourcommons.ca/' },
      notice: { en: 'Unofficial', fr: 'Non officiel' } },
  };
}

function proxyEnv(etag = 'W/"fixture"'): Partial<AppEnv> {
  const answer = proxyAnswer();
  const fetch = async (request: Request): Promise<Response> => request.headers.get('if-none-match') === etag
    ? new Response(null, { status: 304, headers: { etag } })
    : Response.json(answer, { headers: { etag } });
  return {
    PARLVU_PREVIEW: 'on',
    CIVICSIGNAL_API: { fetch } as unknown as AppEnv['CIVICSIGNAL_API'],
    WORKSPACE_STATUTE_LOOKUP_ID: 'ws',
    WORKSPACE_STATUTE_LOOKUP_KEY: 'test-key',
  };
}

function proxyArgs(provider: RouterContextProvider, headers: Record<string, string> = {}) {
  const url = new URL('http://localhost/workspaces/ws/live/answer?date=yesterday');
  return { context: provider, request: new Request(url, { headers }), url, params: { workspaceId: 'ws' } };
}

describe('workspace sitting answer proxy', () => {
  it('serves a 200 answer through a signed-in workspace context', async () => {
    const provider = context(proxyEnv(), gate({ 'workspace.parlvu':
      { allowed: true as const, source: 'allowlist' as const } }));
    const response = await answerProxy.loader(proxyArgs(provider));
    expect(response.status).toBe(200);
    expect(response.headers.get('etag')).toBe('W/"fixture"');
    const body = await response.json() as Record<string, unknown>;
    expect(body).toMatchObject({ date: '2026-12-08', state: 'ended-awaiting-hansard', sittingNumber: 181 });
  });

  it('passes If-None-Match through to a 304', async () => {
    const provider = context(proxyEnv(), gate({ 'workspace.parlvu':
      { allowed: true as const, source: 'allowlist' as const } }));
    const response = await answerProxy.loader(proxyArgs(provider, { 'If-None-Match': 'W/"fixture"' }));
    expect(response.status).toBe(304);
    expect(response.headers.get('etag')).toBe('W/"fixture"');
  });
});
