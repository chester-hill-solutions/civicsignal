import { readFileSync } from 'node:fs';
import { RouterContextProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { workspaceGateContext, type WorkspaceGate } from '../services/home/app/middleware.server';
import { listWorkspaceKeys } from '../services/home/app/workspace-keys.server';
import { workspaceRequest } from '../services/home/app/workspace.server';
import { rateLimitKey } from '../src/web/auth.server';
import { createWorkspaceAccess } from '../src/web/workspace-access.server';
import { testD1 } from './helpers/d1';

type RouteArgs = {
  context: RouterContextProvider;
  request: Request;
  url: URL;
  params: { workspaceId: string };
};
type RouteModule = {
  loader: (args: RouteArgs) => Promise<unknown>;
  action: (args: RouteArgs) => Promise<unknown>;
  headers: (args: { loaderHeaders: Headers; actionHeaders: Headers }) => Headers;
};

// The route is a .tsx module and this test is .ts, so load it through Vite
// without a static JSX specifier, as the workspace source-records test does.
const keysRoute = await vi.importActual('../services/home/app/routes/workspace-keys.tsx') as RouteModule;

vi.mock('../services/home/app/workspace.server', async importOriginal => {
  const actual = await importOriginal<typeof import('../services/home/app/workspace.server')>();
  return { ...actual, workspaceRequest: vi.fn() };
});

// Wrap the real store so the flag-off test can prove it is never read, while
// every other case still exercises the real list implementation.
vi.mock('../services/home/app/workspace-keys.server', async importOriginal => {
  const actual = await importOriginal<typeof import('../services/home/app/workspace-keys.server')>();
  return { ...actual, listWorkspaceKeys: vi.fn(actual.listWorkspaceKeys) };
});

const HOME_SCHEMA = ['0001_browser_auth.sql', '0002_workspace_membership.sql', '0014_workspace_invitation.sql', '0015_workspace_key_audit.sql']
  .map(file => readFileSync(`services/home/auth-migrations/${file}`, 'utf8')).join('\n');

type Fixture = { home: ReturnType<typeof testD1>; api: ReturnType<typeof testD1>; env: AppEnv };
const open: Fixture[] = [];

function fixture(): Fixture {
  const home = testD1({ schema: HOME_SCHEMA });
  const api = testD1();
  home.sqlite.exec(`
    INSERT INTO workspace(id, name) VALUES ('ws-a', 'Alpha'), ('ws-b', 'Beta');
    INSERT INTO user(id, name, email, email_verified) VALUES
      ('owner', 'Owner', 'owner@example.test', 1),
      ('admin', 'Admin', 'admin@example.test', 1),
      ('member', 'Member', 'member@example.test', 1),
      ('viewer', 'Viewer', 'viewer@example.test', 1),
      ('outsider', 'Outsider', 'outsider@example.test', 1),
      ('owner-b', 'Owner B', 'owner-b@example.test', 1);
    INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
      ('owner-a', 'ws-a', 'owner', 'owner'),
      ('admin-a', 'ws-a', 'admin', 'admin'),
      ('member-a', 'ws-a', 'member', 'member'),
      ('viewer-a', 'ws-a', 'viewer', 'viewer'),
      ('owner-b-b', 'ws-b', 'owner-b', 'owner');
  `);
  api.sqlite.exec(`
    INSERT INTO workspace(id, name) VALUES ('ws-a', 'Alpha'), ('ws-b', 'Beta');
    INSERT INTO civic_workspace_billing(workspace_id, plan, fuse_limit, fuse_soft_warn, enabled) VALUES
      ('ws-a', 'free', 10, 0, 1), ('ws-b', 'free', 10, 0, 1);
  `);
  const env: AppEnv = { APP_AUTH_DB: home.db, API_AUTH_DB: api.db, APP_ORIGIN: 'https://civic.example', WORKSPACE_API_KEYS: 'on' };
  vi.mocked(workspaceRequest).mockImplementation(async (_env, request) => {
    const id = request.headers.get('x-fixture-user') ?? '';
    return { user: { id, email: `${id}@example.test`, emailVerified: true },
      database: home.db, access: createWorkspaceAccess(home.db), headers: new Headers({ 'Cache-Control': 'private, no-store' }) };
  });
  const created = { home, api, env };
  open.push(created);
  return created;
}

afterEach(() => {
  for (const item of open.splice(0)) { item.home.close(); item.api.close(); }
  vi.mocked(workspaceRequest).mockReset();
  vi.mocked(listWorkspaceKeys).mockClear();
});

function gate(f: Fixture, overrides: Partial<WorkspaceGate> = {}): WorkspaceGate {
  return {
    workspaceId: 'ws-a', workspaceName: 'Alpha', userId: 'owner', role: 'owner',
    canWritePolicy: true, canManageMembers: true, plan: 'free',
    headers: new Headers({ 'Cache-Control': 'private, no-store' }),
    // The route keeps its own manage-members gate for the key write; it reads
    // that from the gate's access now instead of re-authenticating the request.
    database: f.home.db, access: createWorkspaceAccess(f.home.db),
    features: { 'workspace.api_keys': { allowed: true, source: 'plan' } } as WorkspaceGate['features'],
    ...overrides,
  };
}

function routeArgs(f: Fixture, options: {
  userId?: string; workspaceId?: string; form?: URLSearchParams; withGate?: boolean; headers?: Record<string, string>;
} = {}): RouteArgs {
  const { userId = 'owner', workspaceId = 'ws-a', form, withGate = true, headers = {} } = options;
  const url = new URL(`https://civic.example/workspaces/${workspaceId}/keys`);
  const request = new Request(url, {
    method: form ? 'POST' : 'GET',
    body: form,
    headers: { 'x-fixture-user': userId, ...headers },
  });
  const context = new RouterContextProvider();
  context.set(appEnv, f.env);
  if (withGate) context.set(workspaceGateContext, gate(f, { workspaceId, userId }));
  return { context, request, url, params: { workspaceId } };
}

function payload(result: unknown) {
  return (result as { data: unknown }).data;
}

function resultInit(result: unknown) {
  return (result as { init?: ResponseInit }).init;
}

const mintForm = (name = 'Production') => new URLSearchParams({ intent: 'mint', name, kind: 'server' });

describe('workspace keys route', () => {
  it('answers 404 for the loader and the action before authentication when the flag is not exactly on', async () => {
    const f = fixture();
    for (const value of [undefined, 'off', 'On', 'true']) {
      f.env.WORKSPACE_API_KEYS = value;
      await expect(keysRoute.loader(routeArgs(f, { withGate: false }))).rejects.toMatchObject({ status: 404 });
      await expect(keysRoute.action(routeArgs(f, { withGate: false, form: mintForm() }))).rejects.toMatchObject({ status: 404 });
    }
    expect(workspaceRequest).not.toHaveBeenCalled();
    expect(listWorkspaceKeys).not.toHaveBeenCalled();
    expect(f.api.sqlite.prepare('SELECT count(*) AS n FROM workspace_api_key').get()).toEqual({ n: 0 });
  });

  it('lets an owner and an admin list and mint keys', async () => {
    const f = fixture();
    for (const [userId, role] of [['owner', 'owner'], ['admin', 'admin']] as const) {
      expect(payload(await keysRoute.loader(routeArgs(f, { userId })))).toMatchObject({ role, keys: [] });
    }
    for (const userId of ['owner', 'admin'] as const) {
      expect(payload(await keysRoute.action(routeArgs(f, { userId, form: mintForm(`Key ${userId}`) }))))
        .toMatchObject({ outcome: 'minted', key: { name: `Key ${userId}`, rawKey: expect.stringMatching(/^sk_live_/u) } });
    }
    expect(f.api.sqlite.prepare('SELECT count(*) AS n FROM workspace_api_key').get()).toEqual({ n: 2 });
  });

  it('forbids members and viewers on both the loader and the action', async () => {
    const f = fixture();
    for (const userId of ['member', 'viewer']) {
      await expect(keysRoute.loader(routeArgs(f, { userId }))).rejects.toMatchObject({ status: 403 });
      const denied = await keysRoute.action(routeArgs(f, { userId, form: mintForm() }));
      expect(payload(denied)).toEqual({ error: 'forbidden' });
      expect(resultInit(denied)?.status).toBe(403);
    }
    expect(f.api.sqlite.prepare('SELECT count(*) AS n FROM workspace_api_key').get()).toEqual({ n: 0 });
  });

  it('hides the workspace from a non-member', async () => {
    const f = fixture();
    await expect(keysRoute.loader(routeArgs(f, { userId: 'outsider' }))).rejects.toMatchObject({ status: 404 });
    const denied = await keysRoute.action(routeArgs(f, { userId: 'outsider', form: mintForm() }));
    expect(payload(denied)).toEqual({ error: 'not-found' });
    expect(resultInit(denied)?.status).toBe(404);
  });

  it('returns the raw key only in the mint response and stores only its hash', async () => {
    const f = fixture();
    const minted = payload(await keysRoute.action(routeArgs(f, { form: mintForm() }))) as { key: { rawKey: string; id: string } };
    expect(minted.key.rawKey).toMatch(/^sk_live_/u);
    const row = f.api.sqlite.prepare('SELECT key_hash, capabilities FROM workspace_api_key').get() as { key_hash: string; capabilities: string };
    expect(row.key_hash).toMatch(/^[0-9a-f]{64}$/u);
    expect(row.capabilities).toBe('["civicsignal.retrieve"]');
    expect(JSON.stringify(row)).not.toContain(minted.key.rawKey);

    const listed = payload(await keysRoute.loader(routeArgs(f)));
    const serialized = JSON.stringify(listed);
    expect(serialized).not.toContain(minted.key.rawKey);
    expect(serialized).not.toContain(row.key_hash);
    expect(serialized).not.toContain('keyHash');
    expect(serialized).not.toContain('rawKey');
    expect(listed).toMatchObject({ keys: [{ id: minted.key.id, name: 'Production', kind: 'server', status: 'active' }] });
  });

  it('records the actor and the client IP in the audit trail', async () => {
    const f = fixture();
    await keysRoute.action(routeArgs(f, { headers: { 'cf-connecting-ip': '203.0.113.7' }, form: mintForm() }));
    expect(f.home.sqlite.prepare('SELECT workspace_id, actor_user_id, action, key_kind, source_ip FROM workspace_key_audit').get())
      .toEqual({ workspace_id: 'ws-a', actor_user_id: 'owner', action: 'mint', key_kind: 'server', source_ip: '203.0.113.7' });
  });

  it('rotates a server key with an overlap and reveals the replacement', async () => {
    const f = fixture();
    const minted = payload(await keysRoute.action(routeArgs(f, { form: mintForm('Rotating') }))) as { key: { id: string } };
    const rotated = payload(await keysRoute.action(routeArgs(f, {
      form: new URLSearchParams({ intent: 'rotate', keyId: minted.key.id, overlapHours: '2' }),
    }))) as { outcome: string; key: { rawKey: string; name: string }; oldKeyExpiresAt: number };
    expect(rotated).toMatchObject({ outcome: 'rotated', key: { name: 'Rotating', rawKey: expect.stringMatching(/^sk_live_/u) } });
    expect(rotated.oldKeyExpiresAt).toBeGreaterThan(Date.now());
    expect(f.api.sqlite.prepare('SELECT expires_at FROM workspace_api_key WHERE id = ?').get(minted.key.id))
      .toEqual({ expires_at: rotated.oldKeyExpiresAt });
  });

  it('treats another workspace’s key id as not found on revoke', async () => {
    const f = fixture();
    const minted = payload(await keysRoute.action(routeArgs(f, { form: mintForm() }))) as { key: { id: string } };
    const denied = await keysRoute.action(routeArgs(f, {
      userId: 'owner-b', workspaceId: 'ws-b', form: new URLSearchParams({ intent: 'revoke', keyId: minted.key.id }),
    }));
    expect(payload(denied)).toEqual({ error: 'not-found' });
    expect(resultInit(denied)?.status).toBe(404);
    expect(f.api.sqlite.prepare('SELECT status FROM workspace_api_key WHERE id = ?').get(minted.key.id)).toEqual({ status: 'active' });
  });

  it('answers 429 with Retry-After when the mint limit is spent', async () => {
    const f = fixture();
    const hourStart = Math.floor(Date.now() / (60 * 60 * 1000)) * 60 * 60 * 1000;
    f.home.sqlite.prepare('INSERT INTO auth_rate_limit (bucket, key, window_start, count) VALUES (?, ?, ?, ?)')
      .run('workspace-key-mint-actor', await rateLimitKey('key-mint-actor', 'owner'), hourStart, 5);
    const limited = await keysRoute.action(routeArgs(f, { form: mintForm() }));
    expect(payload(limited)).toEqual({ error: 'limited' });
    expect(resultInit(limited)?.status).toBe(429);
    expect(Number(new Headers(resultInit(limited)?.headers).get('Retry-After'))).toBeGreaterThan(0);
  });
});