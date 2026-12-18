import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { workspaceApiRequest, type WorkspaceApiEnv } from '../services/home/app/workspace-api.server';
import { apiOrigin } from '../services/home/app/api-docs-content';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

let worker: Miniflare;
let database: D1Database;

beforeAll(async () => {
  const name = 'workspace-api-unit-test';
  worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
    name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
    manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
      type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
    } } },
  } }] });
  database = await worker.getD1Database('DB', name);
  await applyHomeAuthMigrations(database);
});

beforeEach(async () => { await database.prepare('DELETE FROM runtime_setting').run(); });
afterAll(async () => { await worker?.dispose(); });

function envFor(fetch: (input: RequestInfo | URL) => Promise<Response>, credentials: Record<string, unknown>, extra: Partial<WorkspaceApiEnv> = {}) {
  return {
    APP_AUTH_DB: database,
    CIVICSIGNAL_API: { fetch },
    WORKSPACE_API_CREDENTIALS: JSON.stringify(credentials), ...extra,
  } as WorkspaceApiEnv;
}

describe('workspace API credentials and metered identity', () => {
  it('resolves two workspace credentials independently during concurrent requests', async () => {
    const seen: Array<{ authorization: string | null; workspace: string | null; search: string }> = [];
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const request = new Request(input);
      seen.push({ authorization: request.headers.get('authorization'), workspace: request.headers.get('X-CivicSignal-Workspace'),
        search: new URL(request.url).search });
      return Response.json({});
    });
    const request = workspaceApiRequest(envFor(fetch, {
      alpha: { id: 'alpha', key: 'server-key-alpha' },
      beta: { id: 'beta', key: 'server-key-beta' },
    }), 'alpha');
    const beta = workspaceApiRequest(envFor(fetch, {
      alpha: { id: 'alpha', key: 'server-key-alpha' },
      beta: { id: 'beta', key: 'server-key-beta' },
    }), 'beta');
    expect(request).toBeTruthy();
    expect(beta).toBeTruthy();
    await Promise.all([request!('/api/workspace/feed'), beta!('/api/workspace/feed')]);
    expect(seen).toEqual(expect.arrayContaining([
      { authorization: 'Bearer server-key-alpha', workspace: 'alpha', search: '' },
      { authorization: 'Bearer server-key-beta', workspace: 'beta', search: '' },
    ]));
  });

  it('fails closed when identical server keys are assigned to different tenants', () => {
    const fetch = vi.fn();
    const env = envFor(fetch, {
      alpha: { id: 'alpha', key: 'duplicate-secret' },
      beta: { id: 'beta', key: 'duplicate-secret' },
    });
    expect(workspaceApiRequest(env, 'alpha')).toBeNull();
    expect(workspaceApiRequest(env, 'beta')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['missing workspace credential', {}, 'alpha'],
    ['credential mapped to the wrong workspace', { alpha: { id: 'beta', key: 'server-key' } }, 'alpha'],
    ['blank credential key', { alpha: { id: 'alpha', key: '' } }, 'alpha'],
    ['whitespace-only credential key', { alpha: { id: 'alpha', key: ' \t ' } }, 'alpha'],
    ['credential key with embedded whitespace', { alpha: { id: 'alpha', key: 'bad key' } }, 'alpha'],
    ['credential key with surrounding whitespace', { alpha: { id: 'alpha', key: ' server-key ' } }, 'alpha'],
    ['blank workspace map key', { ' ': { id: ' ', key: 'server-key' } }, ' '],
  ])('does not create an API request for %s', (_name, credentials, workspaceId) => {
    const fetch = vi.fn();
    const request = workspaceApiRequest(envFor(fetch, credentials), workspaceId);
    expect(request).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects a partial map as a whole instead of retaining valid entries', () => {
    const fetch = vi.fn();
    const request = workspaceApiRequest(envFor(fetch, {
      alpha: { id: 'alpha', key: 'server-key-alpha' },
      beta: { id: 'wrong-beta', key: 'server-key-beta' },
    }), 'alpha');
    expect(request).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('allows the legacy credential only for its exact single workspace ID', async () => {
    const fetch = vi.fn(async () => Response.json({}));
    const env = { APP_AUTH_DB: database, CIVICSIGNAL_API: { fetch }, WORKSPACE_STATUTE_LOOKUP_ID: 'alpha',
      WORKSPACE_STATUTE_LOOKUP_KEY: 'legacy-key' } as WorkspaceApiEnv;
    expect(workspaceApiRequest(env, 'beta')).toBeNull();
    const request = workspaceApiRequest(env, 'alpha');
    expect(request).toBeTruthy();
    await request!('/api/workspace/feed');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not fall back to a legacy key when a tenant credential map is configured', () => {
    const fetch = vi.fn();
    const request = workspaceApiRequest({ CIVICSIGNAL_API: { fetch }, WORKSPACE_STATUTE_LOOKUP_ID: 'alpha',
      WORKSPACE_STATUTE_LOOKUP_KEY: 'legacy-key',
      WORKSPACE_API_CREDENTIALS: JSON.stringify({ beta: { id: 'beta', key: 'server-key-beta' } }) }, 'alpha');
    expect(request).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fails closed on a malformed tenant map instead of using legacy credentials', () => {
    const fetch = vi.fn();
    const request = workspaceApiRequest({ CIVICSIGNAL_API: { fetch }, WORKSPACE_STATUTE_LOOKUP_ID: 'alpha',
      WORKSPACE_STATUTE_LOOKUP_KEY: 'legacy-key', WORKSPACE_API_CREDENTIALS: '{' }, 'alpha');
    expect(request).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['', '   ', ' legacy-key '])('rejects blank or whitespace-padded legacy credentials (%j)', key => {
    const fetch = vi.fn();
    const request = workspaceApiRequest({ CIVICSIGNAL_API: { fetch }, WORKSPACE_STATUTE_LOOKUP_ID: 'alpha',
      WORKSPACE_STATUTE_LOOKUP_KEY: key } as WorkspaceApiEnv, 'alpha');
    expect(request).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('returns null when neither an API binding nor an explicit URL exists', () => {
    expect(workspaceApiRequest({ WORKSPACE_API_CREDENTIALS: JSON.stringify({
      alpha: { id: 'alpha', key: 'server-key-alpha' },
    }) }, 'alpha')).toBeNull();
  });

  it('does not treat a whitespace-only API URL as an external fetch target', async () => {
    const bindingFetch = vi.fn(async () => Response.json({}));
    const externalFetch = vi.fn(async () => Response.json({}));
    vi.stubGlobal('fetch', externalFetch);
    try {
      const noTransport = workspaceApiRequest({ CIVICSIGNAL_API_URL: '   ',
        WORKSPACE_API_CREDENTIALS: JSON.stringify({ alpha: { id: 'alpha', key: 'server-key' } }) }, 'alpha');
      expect(noTransport).toBeNull();
      const viaBinding = workspaceApiRequest(envFor(bindingFetch, { alpha: { id: 'alpha', key: 'server-key' } }, {
        CIVICSIGNAL_API_URL: '   ',
      }), 'alpha');
      await viaBinding!('/api/workspace/feed');
      expect(bindingFetch).toHaveBeenCalledTimes(1);
      expect(externalFetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('accepts the fixed approved API origin for workspace credentials', async () => {
    const serviceFetch = vi.fn(async () => Response.json({ service: true }));
    const seen: Request[] = [];
    const externalFetch = vi.fn(async (input: RequestInfo | URL) => {
      seen.push(new Request(input));
      return Response.json({ external: true });
    });
    vi.stubGlobal('fetch', externalFetch);
    try {
      const request = workspaceApiRequest(envFor(serviceFetch, {
        alpha: { id: 'alpha', key: 'synthetic-workspace-key' },
      }, { CIVICSIGNAL_API_URL: apiOrigin }), 'alpha');
      expect(request).toBeTruthy();
      await request!('/api/workspace/feed');
      expect(externalFetch).toHaveBeenCalledTimes(1);
      expect(serviceFetch).not.toHaveBeenCalled();
      expect(new URL(seen[0]!.url).origin).toBe(apiOrigin);
      expect(new URL(seen[0]!.url).pathname).toBe('/api/workspace/feed');
      expect(seen[0]!.headers.get('authorization')).toBe('Bearer synthetic-workspace-key');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ['hostile HTTPS origin', 'https://attacker.example'],
    ['lookalike hostname with an approved-origin suffix', 'https://api.civicsignal.chesterhillsolutions.ca.attacker.example'],
    ['lookalike hostname with an approved-origin prefix', 'https://attacker-api.civicsignal.chesterhillsolutions.ca'],
    ['userinfo on the approved host', 'https://attacker.example@api.civicsignal.chesterhillsolutions.ca'],
    ['malformed IPv6 URL', 'https://[::1'],
    ['malformed URL text', 'not a URL'],
    ['approved origin with an off-origin path', `${apiOrigin}/proxy`],
    ['approved origin with a query', `${apiOrigin}?target=https://attacker.example`],
  ])('rejects %s before request construction or fetch', (_case, apiUrl) => {
    const serviceFetch = vi.fn(async () => Response.json({}));
    const externalFetch = vi.fn(async () => Response.json({}));
    const authorizationRequests: Request[] = [];
    const NativeRequest = globalThis.Request;
    vi.stubGlobal('fetch', externalFetch);
    vi.stubGlobal('Request', class extends NativeRequest {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        super(input, init);
        if (this.headers.has('authorization')) authorizationRequests.push(this);
      }
    });
    try {
      const request = workspaceApiRequest(envFor(serviceFetch, {
        alpha: { id: 'alpha', key: 'synthetic-workspace-key' },
      }, { CIVICSIGNAL_API_URL: apiUrl }), 'alpha');
      expect(request).toBeNull();
      expect(authorizationRequests).toEqual([]);
      expect(externalFetch).not.toHaveBeenCalled();
      expect(serviceFetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('retains loopback API URLs only in local development mode', async () => {
    const serviceFetch = vi.fn(async () => Response.json({ service: true }));
    const externalFetch = vi.fn(async () => Response.json({ external: true }));
    vi.stubGlobal('fetch', externalFetch);
    try {
      vi.stubEnv('MODE', 'development');
      const localRequest = workspaceApiRequest(envFor(serviceFetch, {
        alpha: { id: 'alpha', key: 'synthetic-workspace-key' },
      }, { CIVICSIGNAL_API_URL: 'http://127.0.0.1:8787' }), 'alpha');
      expect(localRequest).toBeTruthy();
      await localRequest!('/api/workspace/feed');
      expect(externalFetch).toHaveBeenCalledTimes(1);

      vi.stubEnv('MODE', 'production');
      const hostedRequest = workspaceApiRequest(envFor(serviceFetch, {
        alpha: { id: 'alpha', key: 'synthetic-workspace-key' },
      }, { CIVICSIGNAL_API_URL: 'http://127.0.0.1:8787' }), 'alpha');
      expect(hostedRequest).toBeNull();
      expect(externalFetch).toHaveBeenCalledTimes(1);
      expect(serviceFetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it('keeps retries on the same workspace billing credential without auto-retrying', async () => {
    const seen: string[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      seen.push(new Request(input).headers.get('authorization') ?? '');
      return new Response(null, { status: 503 });
    });
    const request = workspaceApiRequest(envFor(fetch, { alpha: { id: 'alpha', key: 'server-key-alpha' } }), 'alpha');
    await request!('/api/workspace/feed');
    await request!('/api/workspace/feed');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(seen).toEqual(['Bearer server-key-alpha', 'Bearer server-key-alpha']);
  });
});

describe('API worker workspace header guard', () => {
  it('checks the optional header after authentication and before billable preview work', async () => {
    const authenticatedWorkspaceId = 'authenticated-tenant';
    const authenticateRequest = vi.fn(async () => ({
      actor: { workspaceId: authenticatedWorkspaceId }, customer: { id: authenticatedWorkspaceId },
    }));
    const billableWork = vi.fn(async () => ({ ok: true }));
    vi.resetModules();
    vi.doMock('../src/access', async () => {
      const actual = await vi.importActual<typeof import('../src/access')>('../src/access');
      return { ...actual, authenticateRequest };
    });
    vi.doMock('../src/metering', async () => {
      const actual = await vi.importActual<typeof import('../src/metering')>('../src/metering');
      return { ...actual, runBillableRetrieval: billableWork };
    });
    try {
      const { default: worker } = await import('../src/index');
      const response = await worker.fetch(new Request('https://api.example.test/api/workspace/feed', {
        headers: { Authorization: 'Bearer authenticated-key', 'X-CivicSignal-Workspace': 'other-tenant' },
      }), {} as never, { waitUntil: vi.fn() } as never);
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: 'WORKSPACE_MISMATCH' });
      expect(authenticateRequest).toHaveBeenCalledTimes(1);
      expect(billableWork).not.toHaveBeenCalled();

      for (const path of [
        '/api/changes?workspace=other-tenant',
        '/api/statutes?workspace=other-tenant&act=Fixture%20Act&section=1',
      ]) {
        const mismatchedQuery = await worker.fetch(new Request(`https://api.example.test${path}`),
          {} as never, { waitUntil: vi.fn() } as never);
        expect(mismatchedQuery.status).toBe(403);
        expect(await mismatchedQuery.json()).toMatchObject({ code: 'WORKSPACE_MISMATCH' });
      }
      expect(authenticateRequest).toHaveBeenCalledTimes(3);
      expect(billableWork).not.toHaveBeenCalled();

      const compatible = await worker.fetch(new Request('https://api.example.test/api/workspace/feed'),
        {} as never, { waitUntil: vi.fn() } as never);
      expect(compatible.status).toBe(200);
      expect(await compatible.json()).toMatchObject({ ok: true });
      expect(authenticateRequest).toHaveBeenCalledTimes(4);
      expect(billableWork).toHaveBeenCalled();
    } finally {
      vi.doUnmock('../src/access');
      vi.doUnmock('../src/metering');
      vi.resetModules();
    }
  }, 20000);
});

describe('workspace API feature boundary', () => {
  it.each([
    ['/api/workspace/feed', 'workspace.file_feed'],
    ['/api/workspace/related', 'workspace.file_feed'],
    ['/api/workspace/record', 'workspace.file_feed'],
    ['/api/changes', 'workspace.file_feed'],
    ['/api/gazette/changes', 'workspace.file_feed'],
    ['/api/parlvu/live', 'workspace.file_feed'],
  ])('refuses %s before fetch when its workspace entitlement is disabled', async (path, feature) => {
    const fetch = vi.fn(async () => Response.json({}));
    const request = workspaceApiRequest(envFor(fetch, { alpha: { id: 'alpha', key: 'server-key' } }, {
      WORKSPACE_GATE_OVERRIDES: JSON.stringify({ workspaces: { alpha: { features: { [feature]: false } } } }),
    }), 'alpha');
    expect(request).toBeTruthy();
    await expect(request!(path)).resolves.toMatchObject({ status: 403 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('also requires the ParlVu entitlement for calendar retrieval', async () => {
    const fetch = vi.fn(async () => Response.json({}));
    const request = workspaceApiRequest(envFor(fetch, { alpha: { id: 'alpha', key: 'server-key' } }, {
      WORKSPACE_GATE_OVERRIDES: JSON.stringify({ workspaces: { alpha: { features: { 'workspace.parlvu': false } } } }),
    }), 'alpha');
    await expect(request!('/api/parlvu/live')).resolves.toMatchObject({ status: 403 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    'https://attacker.example/api/workspace/feed',
    '//attacker.example/api/workspace/feed',
    '/api/workspace/../workspace/feed',
    '/api/%77orkspace/feed',
    '/api//workspace/feed',
    '/api/workspace/feed?workspace=beta',
  ])('rejects noncanonical or off-origin path %s before fetch', async path => {
    const fetch = vi.fn(async () => Response.json({}));
    const request = workspaceApiRequest(envFor(fetch, { alpha: { id: 'alpha', key: 'server-key' } }), 'alpha');
    await expect(request!(path)).resolves.toMatchObject({ status: 400 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['/api/workspace/related', 'workspace.file_feed'],
    ['/api/parlvu/live', 'workspace.parlvu'],
  ])('sends the canonical %s endpoint through the authorized transport', async (path, feature) => {
    const seen: Request[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      seen.push(new Request(input));
      return Response.json({});
    });
    const request = workspaceApiRequest(envFor(fetch, { alpha: { id: 'alpha', key: 'server-key' } }, {
      WORKSPACE_GATE_OVERRIDES: JSON.stringify({ workspaces: { alpha: { features: { [feature]: true } } } }),
    }), 'alpha');
    await request!(path);
    expect(new URL(seen[0]!.url).pathname).toBe(path);
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer server-key');
  });
});
