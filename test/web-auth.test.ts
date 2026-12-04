import { readFile } from 'node:fs/promises';
import { auth, AUTH_DDL } from '@chester-hill-solutions/auth-d1';
import { drizzleAdapter } from '@chester-hill-solutions/auth-d1/drizzle-adapter';
import { authSchema } from '@chester-hill-solutions/auth-d1/schema';
import { testUtils } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';
import { Miniflare } from 'miniflare';
import { describe, expect, it } from 'vitest';
import { createAppAuth, requireStaffSession, requireVerifiedBrowserSession } from '../src/web/auth.server';

const origin = 'https://civic.example';
const domain = 'staff.example';
const protectedUrl = `${origin}/admin?pipeline=FIN-07`;

describe('CivicSignal staff authorization', () => {
  it('fails closed when the browser-auth bindings are missing', () => {
    expect(() => createAppAuth({})).toThrow(expect.objectContaining({ status: 503 }));
  });

  it.each([
    ['/admin.data', '/admin?pipeline=FIN-07'],
    ['/admin/pipelines.data', '/admin/pipelines?lang=fr'],
  ])('redirects a missing identity from %s with its same-app continuation', async (dataPath, continuePath) => {
    const result = requireStaffSession(
      new Request(`${origin}${dataPath}`),
      async () => ({ user: null, headers: new Headers() }),
      domain,
      new URL(continuePath, origin),
    );
    await expect(result).rejects.toMatchObject({ status: 302 });
    const response = await result.catch(error => error as Response);
    const login = new URL(response.headers.get('Location') ?? '/', origin);
    expect(login.pathname).toBe('/sign-in');
    expect(login.searchParams.get('continue')).toBe(continuePath);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it.each([
    [`operator@${domain}`, false],
    [`operator@elsewhere.${domain}`, true],
    [`operator@${domain}.elsewhere`, true],
    ['operator@example.org', true],
  ])('rejects a session for %s with emailVerified=%s', async (email, emailVerified) => {
    await expect(requireStaffSession(new Request(protectedUrl), async () => ({
      user: { id: 'operator', email, emailVerified }, headers: new Headers(),
    }), domain)).rejects.toMatchObject({ status: 403 });
  });

  it('reports a failed session read without exposing the storage error', async () => {
    await expect(requireStaffSession(new Request(protectedUrl), async () => { throw new Error('D1 read failed'); }, domain))
      .rejects.toMatchObject({ status: 503 });
  });

  it('separates a verified user identity from staff privileges', async () => {
    const workspaceRequest = new Request(`${origin}/workspaces/team-b?lang=fr`);
    const user = { id: 'pilot', email: 'pilot@example.org', emailVerified: true };
    const session = async () => ({ user, headers: new Headers() });
    await expect(requireVerifiedBrowserSession(workspaceRequest, session)).resolves.toMatchObject({ user });
    await expect(requireStaffSession(new Request(protectedUrl), session, domain)).rejects.toMatchObject({ status: 403 });
    await expect(requireVerifiedBrowserSession(workspaceRequest, async () => ({
      user: { ...user, emailVerified: false }, headers: new Headers(),
    }))).rejects.toMatchObject({ status: 403 });
  });
});

it('uses the pinned CHS DDL for browser auth', async () => {
  const ddl = await readFile('services/home/auth-migrations/0001_browser_auth.sql', 'utf8');
  expect(ddl.replace(/^--[^\n]*\n/u, '').trim()).toBe(AUTH_DDL.trim());
});

it.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('starts Google sign-in and gates Admin on a real D1 session', async () => {
  const name = 'civicsignal-web-auth-local';
  const mf = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
    name,
    compatibilityDate: '2026-10-22',
    env: { APP_AUTH_DB: { type: 'd1', id: name, dev: { remote: false } } },
    manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
      type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
    } } },
  } }] });

  try {
    const database = await mf.getD1Database('APP_AUTH_DB', name);
    await database.batch(AUTH_DDL.split(';').filter(statement => statement.trim()).map(statement => database.prepare(statement)));
    const env = {
      APP_AUTH_DB: database,
      APP_ORIGIN: origin,
      APP_AUTH_SECRET: 'only-for-local-civicsignal-auth-test-01234',
      APP_GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com',
      APP_GOOGLE_CLIENT_SECRET: 'local-test-client-secret',
      APP_STAFF_DOMAIN: domain,
    };
    const app = createAppAuth(env);
    await expect(app.beginSignIn(new Request(`${origin}/sign-in`, {
      method: 'POST', headers: { Origin: 'https://another.example' },
    }))).rejects.toMatchObject({ status: 403 });
    const signIn = await app.beginSignIn(new Request(`${origin}/sign-in`, {
      method: 'POST', headers: { Origin: origin },
    }), '//another.example');
    expect(signIn.status).toBe(303);
    const provider = new URL(signIn.headers.get('Location') ?? '/', origin);
    expect(provider.origin).toBe('https://accounts.google.com');
    expect(provider.searchParams.get('hd')).toBe(domain);
    expect(provider.searchParams.get('code_challenge_method')).toBe('S256');
    expect(provider.searchParams.get('redirect_uri')).toBe(`${origin}/api/auth/callback/google`);
    expect(signIn.headers.get('Set-Cookie')).toMatch(/HttpOnly; Secure/iu);
    expect(await database.prepare('SELECT value FROM verification').first<string>('value')).toContain('"callbackURL":"/admin"');

    const workspaceUrl = `${origin}/workspaces/team-a?lang=fr`;
    const workspaceSignIn = await app.beginSignIn(new Request(`${origin}/sign-in`, {
      method: 'POST', headers: { Origin: origin },
    }), '/workspaces/team-a?lang=fr');
    expect(workspaceSignIn.status).toBe(303);
    const workspaceRedirect = await database.prepare("SELECT value FROM verification WHERE value LIKE '%/workspaces/team-a%'").first<string>('value');
    expect(workspaceRedirect).toContain('"callbackURL":"/workspaces/team-a?lang=fr"');

    const testAuth = auth({
      baseURL: origin,
      secret: env.APP_AUTH_SECRET,
      database: drizzleAdapter(drizzle(database, { schema: authSchema }), { provider: 'sqlite', schema: authSchema }),
      advanced: { cookiePrefix: 'civicsignal' },
      plugins: [testUtils()],
    });
    const { test } = await testAuth.$context;
    const operator = await test.saveUser(test.createUser({ email: `operator@${domain}`, emailVerified: true }));
    const { headers } = await test.login({ userId: operator.id });
    const access = await app.requireStaff(new Request(protectedUrl, { headers }));
    expect(access.user.id).toBe(operator.id);
    expect(access.headers.get('Cache-Control')).toBe('private, no-store');
    expect((await app.requireWorkspaceUser(new Request(workspaceUrl, { headers }))).user.id).toBe(operator.id);
    await expect(app.requireWorkspaceUser(new Request(workspaceUrl, {
      method: 'POST', headers: new Headers([...headers, ['Origin', 'https://another.example']]),
    }))).rejects.toMatchObject({ status: 403 });

    const signedOut = await app.handler(new Request(`${origin}/api/auth/sign-out`, {
      method: 'POST', headers: new Headers([...headers, ['Origin', origin]]),
    }));
    expect(signedOut.status).toBe(303);
    expect(signedOut.headers.get('Location')).toBe('/sign-in');
    expect(signedOut.headers.get('Set-Cookie')).toContain('Max-Age=0');
    await expect(app.requireStaff(new Request(protectedUrl, { headers }))).rejects.toMatchObject({ status: 302 });

    const signup = await app.handler(new Request(`${origin}/api/auth/sign-up/email`, { method: 'POST' }));
    expect(signup.status).toBe(404);
  } finally {
    await mf.dispose();
  }
}, 20_000);
