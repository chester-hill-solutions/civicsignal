import { readFileSync } from 'node:fs';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, RouterContextProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { workspaceRequest } from '../services/home/app/workspace.server';
import { createWorkspaceAccess, type WorkspaceSummary } from '../src/web/workspace-access.server';
import { testD1 } from './helpers/d1';

type RouteModule = {
  default: ComponentType<{ loaderData: unknown }>;
  loader: (args: {
    context: RouterContextProvider;
    request: Request;
    url: URL;
    params: Record<string, string>;
    pattern: string;
  }) => Promise<unknown>;
};

// The route is a .tsx module and this test is .ts, so load it through Vite
// without a static JSX specifier, as the workspace route tests do.
const workspacesRoute = await vi.importActual('../services/home/app/routes/workspaces.tsx') as RouteModule;

vi.mock('../services/home/app/workspace.server', async importOriginal => {
  const actual = await importOriginal<typeof import('../services/home/app/workspace.server')>();
  return { ...actual, workspaceRequest: vi.fn() };
});

const origin = 'https://civic.example';
const HOME_SCHEMA = ['0001_browser_auth.sql', '0002_workspace_membership.sql']
  .map(file => readFileSync(`services/home/auth-migrations/${file}`, 'utf8')).join('\n');

type Fixture = { home: ReturnType<typeof testD1>; env: AppEnv };
const open: Fixture[] = [];

function fixture(): Fixture {
  const home = testD1({ schema: HOME_SCHEMA });
  home.sqlite.exec(`
    INSERT INTO workspace(id, name) VALUES
      ('ws-one', 'One'), ('ws-a', 'Alpha'), ('ws-b', 'Beta'), ('ws-denied', 'Denied');
    INSERT INTO user(id, name, email, email_verified) VALUES
      ('u-one', 'One', 'one@example.test', 1),
      ('u-many', 'Many', 'many@example.test', 1),
      ('u-zero', 'Zero', 'zero@example.test', 1),
      ('u-denied', 'Denied', 'denied@example.test', 1),
      ('u-mixed', 'Mixed', 'mixed@example.test', 1);
    INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
      ('m-one', 'ws-one', 'u-one', 'member'),
      ('m-many-a', 'ws-a', 'u-many', 'member'),
      ('m-many-b', 'ws-b', 'u-many', 'member'),
      ('m-denied', 'ws-denied', 'u-denied', 'member'),
      ('m-mixed-one', 'ws-one', 'u-mixed', 'member'),
      ('m-mixed-denied', 'ws-denied', 'u-mixed', 'member');
    INSERT INTO workspace_feature_permission(id, workspace_id, role_id, feature_id, allowed)
      VALUES ('deny-ws-denied-member-read', 'ws-denied', 'member', 'workspace.read', 0);
  `);
  const env: AppEnv = { APP_AUTH_DB: home.db, APP_ORIGIN: origin };
  vi.mocked(workspaceRequest).mockImplementation(async (_env, request) => {
    const id = request.headers.get('x-fixture-user') ?? '';
    return {
      user: { id, email: `${id}@example.test`, emailVerified: true },
      database: home.db,
      access: createWorkspaceAccess(home.db),
      headers: new Headers({
        'Cache-Control': 'private, no-store',
        'Set-Cookie': 'civicsignal.session_token=keep; Path=/; HttpOnly; Secure; SameSite=Lax',
      }),
    };
  });
  const created = { home, env };
  open.push(created);
  return created;
}

afterEach(() => {
  for (const item of open.splice(0)) item.home.close();
  vi.mocked(workspaceRequest).mockReset();
});

async function load(f: Fixture, user: string, path = '/workspaces') {
  const url = new URL(path, origin);
  const request = new Request(url, { headers: { 'x-fixture-user': user } });
  const context = new RouterContextProvider();
  context.set(appEnv, f.env);
  try {
    return await workspacesRoute.loader({ context, request, url, params: {}, pattern: '/workspaces' });
  } catch (error) {
    if (error instanceof Response) return error;
    throw error;
  }
}

type LoaderData = { data: { workspaces: WorkspaceSummary[] }; init?: { headers?: HeadersInit } };

function resultHeaders(result: unknown): Headers {
  return new Headers((result as LoaderData).init?.headers);
}

function resultData(result: unknown): { workspaces: WorkspaceSummary[] } {
  return (result as LoaderData).data;
}

describe('workspaces landing redirect', () => {
  it.each([
    ['/workspaces', '/workspaces/ws-one/feed'],
    ['/workspaces?lang=fr', '/workspaces/ws-one/feed?lang=fr'],
    ['/workspaces?lang=en', '/workspaces/ws-one/feed'],
  ])('sends a single-workspace user from %s to their Feed (%s) and keeps auth headers', async (path, location) => {
    const f = fixture();
    const result = await load(f, 'u-one', path);
    expect(result).toBeInstanceOf(Response);
    const response = result as Response;
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe(location);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('Set-Cookie')).toContain('civicsignal.session_token=keep');
  });

  it('keeps multi-workspace users on the workspace list', async () => {
    const f = fixture();
    const result = await load(f, 'u-many');
    expect(result).not.toBeInstanceOf(Response);
    expect(resultData(result).workspaces.map(workspace => workspace.id)).toEqual(['ws-a', 'ws-b']);
    expect(resultHeaders(result).get('Cache-Control')).toBe('private, no-store');
    expect(resultHeaders(result).get('Set-Cookie')).toContain('civicsignal.session_token=keep');
    // The French list still renders the same page without redirecting.
    const french = await load(f, 'u-many', '/workspaces?lang=fr');
    expect(french).not.toBeInstanceOf(Response);
    expect(resultData(french).workspaces).toHaveLength(2);
  });

  it('keeps zero-workspace users on the workspace list with the existing empty state', async () => {
    const f = fixture();
    const result = await load(f, 'u-zero');
    expect(result).not.toBeInstanceOf(Response);
    expect(resultData(result).workspaces).toEqual([]);
    expect(resultHeaders(result).get('Cache-Control')).toBe('private, no-store');
  });

  it('never redirects to a denied or unreadable membership', async () => {
    const f = fixture();

    const deniedOnly = await load(f, 'u-denied');
    expect(deniedOnly).not.toBeInstanceOf(Response);
    expect(resultData(deniedOnly).workspaces).toEqual([]);

    // The server list filter drops the denied workspace; only the readable one
    // can become the landing target.
    const listed = await createWorkspaceAccess(f.home.db).listWorkspaces('u-mixed');
    expect(listed.map(workspace => ({ id: workspace.id, role: workspace.role })))
      .toEqual([{ id: 'ws-one', role: 'member' }]);
    const mixed = await load(f, 'u-mixed', '/workspaces?lang=fr');
    expect(mixed).toBeInstanceOf(Response);
    expect((mixed as Response).headers.get('Location')).toBe('/workspaces/ws-one/feed?lang=fr');
  });

  it('ignores client-supplied workspace hints and still redirects to the server-listed workspace Feed', async () => {
    const f = fixture();
    const result = await load(f, 'u-one', '/workspaces?workspaceId=ws-denied&lang=fr');
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).headers.get('Location')).toBe('/workspaces/ws-one/feed?lang=fr');
  });

  it('links every workspace-list entry to its Feed in EN and FR and names the Feed in the lead', async () => {
    const f = fixture();
    const result = await load(f, 'u-many', '/workspaces');
    const workspaces = resultData(result).workspaces;
    const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ['/workspaces'] },
      createElement(workspacesRoute.default, { loaderData: { workspaces } })));
    expect(html).toContain('Choose a workspace to open its Feed.');
    expect(html).toContain('href="/workspaces/ws-a/feed"');
    expect(html).toContain('href="/workspaces/ws-b/feed"');
    expect(html).not.toContain('href="/workspaces/ws-a"');
    expect(html).not.toContain('Inbox');

    const french = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ['/workspaces?lang=fr'] },
      createElement(workspacesRoute.default, { loaderData: { workspaces } })));
    expect(french).toContain('Choisissez un espace de travail pour ouvrir son fil.');
    expect(french).toContain('href="/workspaces/ws-a/feed?lang=fr"');
  });
});
