import { readFile } from 'node:fs/promises';
import { auth, AUTH_DDL } from '@chester-hill-solutions/auth-d1';
import { drizzleAdapter } from '@chester-hill-solutions/auth-d1/drizzle-adapter';
import { authSchema } from '@chester-hill-solutions/auth-d1/schema';
import { hashPassword } from 'better-auth/crypto';
import { testUtils } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';
import { Miniflare } from 'miniflare';
import { describe, expect, it } from 'vitest';
import {
  consumeRateLimit, createAppAuth, createAuthInstance, postLoginPath, requireStaffSession,
  requireVerifiedBrowserSession, sessionExpiresAt, type PasswordResetDelivery,
} from '../src/web/auth.server';
import { testD1 } from './helpers/d1';

const setCookies = (headers: Headers): string[] =>
  (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.()
  ?? (headers.get('set-cookie') ? [headers.get('set-cookie') as string] : []);

const origin = 'https://civic.example';
const domain = 'staff.example';
const protectedUrl = `${origin}/admin?pipeline=FIN-07`;

/** Statements from a real migration, with comment-only lines removed for D1. */
async function migrationStatements(file: string, keep: (statement: string) => boolean): Promise<string[]> {
  return (await readFile(`services/home/auth-migrations/${file}`, 'utf8'))
    .split('\n').filter(line => !line.trim().startsWith('--')).join('\n')
    .split(';').map(statement => statement.trim()).filter(statement => statement && keep(statement));
}

async function rateLimitSchema(database: D1Database): Promise<void> {
  const statements = await migrationStatements('0014_workspace_invitation.sql', statement => statement.includes('auth_rate_limit'));
  await database.batch(statements.map(statement => database.prepare(statement)));
}

describe('auth rate limits', () => {
  it('blocks over the limit and recovers in the next window without a lockout', async () => {
    const { db, close } = testD1({ schema: `CREATE TABLE auth_rate_limit (bucket TEXT NOT NULL, key TEXT NOT NULL,
      window_start INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (bucket, key, window_start));` });
    try {
      const now = Date.UTC(2026, 11, 7, 12, 0, 0);
      const rule = { bucket: 'probe', key: 'k', limit: 2, windowSeconds: 60 };
      expect(await consumeRateLimit(db, rule, now)).toEqual({ allowed: true });
      expect(await consumeRateLimit(db, rule, now)).toEqual({ allowed: true });
      expect(await consumeRateLimit(db, rule, now)).toMatchObject({ allowed: false });
      await db.prepare('INSERT INTO auth_rate_limit (bucket, key, window_start, count) VALUES (?, ?, ?, ?)')
        .bind(rule.bucket, 'stale', Math.floor(now / 60_000) * 60_000 - 10 * 60_000, 1).run();
      expect(await consumeRateLimit(db, rule, now)).toMatchObject({ allowed: false });
      expect(await db.prepare('SELECT count(*) AS n FROM auth_rate_limit WHERE key = ?').bind('stale').first()).toEqual({ n: 0 });
      expect(await consumeRateLimit(db, rule, now + 60_000)).toEqual({ allowed: true });
    } finally { close(); }
  });
});

describe('post-sign-in return paths', () => {
  const request = new Request(`${origin}/sign-in`);

  it.each([
    '/admin?pipeline=FIN-07',
    '/workspaces/team-a?lang=fr',
    '/procurement?intent=watch&returnTo=%2Fen%2Frecord%2Fpchain%253Aw0107-275641%23watch',
    '/procurement?intent=watch&returnTo=%2Fen%2Frecord%2Fpchain%253Aw0107-275641%23watch#watch',
    '/en/record/pchain%3Aw0107-275641#watch',
    '/en/record/pchain%3Aw0107-275641?lang=fr#c4',
  ])('keeps the same-origin target %s', target => {
    expect(postLoginPath(request, target)).toBe(target);
  });

  it.each([
    'https://another.example/steal',
    '//another.example/steal',
    '/\\another.example/steal',
    'javascript:alert(1)',
    '/workspaces/team-a\u0000',
    '/admin\r\nSet-Cookie: injected=1',
    '/',
    '/sign-in?continue=/admin',
  ])('refuses %s and falls back to the workspace home', target => {
    expect(postLoginPath(request, target)).toBe('/workspaces');
  });

  it('falls back when no target was supplied', () => {
    expect(postLoginPath(request, null)).toBe('/workspaces');
    expect(postLoginPath(request, '')).toBe('/workspaces');
  });
});

describe('workspace draft return paths', () => {
  const draft = '/workspaces/team-a/files/setup?draft=6f1c9d0e-2b3a-4c5d-8e9f-0a1b2c3d4e5f&lang=fr';
  const request = new Request(`${origin}${draft}`);

  it('sends a signed-out draft request to sign-in with the full draft URL', async () => {
    const result = requireVerifiedBrowserSession(request, async () => ({ user: null, headers: new Headers() }), new URL(request.url));
    await expect(result).rejects.toMatchObject({ status: 302 });
    const response = await result.catch(error => error as Response);
    const login = new URL(response.headers.get('Location') ?? '/', origin);
    expect(login.pathname).toBe('/sign-in');
    expect(login.searchParams.get('continue')).toBe(draft);
  });

  it('returns the full draft URL after sign-in, search params included', () => {
    expect(postLoginPath(request, draft)).toBe(draft);
    expect(postLoginPath(request, `${draft}#setup-question`)).toBe(`${draft}#setup-question`);
  });
});

describe('session expiry read', () => {
  const expiresAt = new Date('2026-12-07T23:30:00Z');

  it('reads the real expiry from a better-auth session payload', () => {
    expect(sessionExpiresAt({ headers: new Headers(), response: { session: { expiresAt }, user: { id: 'operator' } } }))
      .toBe(expiresAt.getTime());
    expect(sessionExpiresAt({ response: { session: { expiresAt: expiresAt.getTime() } } })).toBe(expiresAt.getTime());
  });

  it.each([
    null,
    undefined,
    {},
    { response: null },
    { response: { session: null } },
    { response: { session: {} } },
    { response: { session: { expiresAt: 'tomorrow' } } },
    { response: { session: { expiresAt: Number.NaN } } },
  ])('treats %s as unknown instead of inventing an expiry', value => {
    expect(sessionExpiresAt(value)).toBeNull();
  });
});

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
      async () => true,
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
    }), domain, undefined, async () => true)).rejects.toMatchObject({ status: 403 });
  });

  it('reports a failed session read without exposing the storage error', async () => {
    await expect(requireStaffSession(new Request(protectedUrl), async () => { throw new Error('D1 read failed'); }, domain, undefined, async () => true))
      .rejects.toMatchObject({ status: 503 });
  });

  it('separates a verified user identity from staff privileges', async () => {
    const workspaceRequest = new Request(`${origin}/workspaces/team-b?lang=fr`);
    const user = { id: 'pilot', email: 'pilot@example.org', emailVerified: true };
    const session = async () => ({ user, headers: new Headers() });
    await expect(requireVerifiedBrowserSession(workspaceRequest, session)).resolves.toMatchObject({ user });
    await expect(requireStaffSession(new Request(protectedUrl), session, domain, undefined, async () => true)).rejects.toMatchObject({ status: 403 });
    await expect(requireVerifiedBrowserSession(workspaceRequest, async () => ({
      user: { ...user, emailVerified: false }, headers: new Headers(),
    }))).rejects.toMatchObject({ status: 403 });
  });

  it('denies staff to a verified staff-domain user without a Google account', async () => {
    const user = { id: 'boss', email: `boss@${domain}`, emailVerified: true };
    const session = async () => ({ user, headers: new Headers() });
    await expect(requireStaffSession(new Request(protectedUrl), session, domain, undefined, async () => false))
      .rejects.toMatchObject({ status: 403 });
    await expect(requireStaffSession(new Request(protectedUrl), session, domain, undefined, async () => true))
      .resolves.toMatchObject({ user });
    await expect(requireStaffSession(new Request(protectedUrl), session, domain, undefined, async () => { throw new Error('db down'); }))
      .rejects.toMatchObject({ status: 403 });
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
    expect(await database.prepare('SELECT value FROM verification').first<string>('value')).toContain('"callbackURL":"/workspaces"');

    const workspaceUrl = `${origin}/workspaces/team-a?lang=fr`;
    const workspaceSignIn = await app.beginSignIn(new Request(`${origin}/sign-in`, {
      method: 'POST', headers: { Origin: origin },
    }), '/workspaces/team-a?lang=fr');
    expect(workspaceSignIn.status).toBe(303);
    const workspaceRedirect = await database.prepare("SELECT value FROM verification WHERE value LIKE '%/workspaces/team-a%'").first<string>('value');
    expect(workspaceRedirect).toContain('"callbackURL":"/workspaces/team-a?lang=fr"');

    const gateTarget = '/procurement?intent=watch&returnTo=' + encodeURIComponent('/en/record/pchain%3Aw0107-275641#c4');
    const gateSignIn = await app.beginSignIn(new Request(`${origin}/sign-in`, {
      method: 'POST', headers: { Origin: origin },
    }), gateTarget);
    expect(gateSignIn.status).toBe(303);
    const gateRedirect = await database.prepare("SELECT value FROM verification WHERE value LIKE '%/procurement%'").first<string>('value');
    expect(gateRedirect).toContain('"callbackURL":"/procurement?intent=watch');
    expect(gateRedirect).toContain('%23c4');

    const anchorSignIn = await app.beginSignIn(new Request(`${origin}/sign-in`, {
      method: 'POST', headers: { Origin: origin },
    }), '/en/record/pchain%3Aw0107-275641#watch');
    expect(anchorSignIn.status).toBe(303);
    const anchorRedirect = await database.prepare("SELECT value FROM verification WHERE value LIKE '%\"callbackURL\":\"/en/record/%'").first<string>('value');
    expect(anchorRedirect).toContain('"callbackURL":"/en/record/pchain%3Aw0107-275641#watch"');

    const testAuth = auth({
      baseURL: origin,
      secret: env.APP_AUTH_SECRET,
      database: drizzleAdapter(drizzle(database, { schema: authSchema }), { provider: 'sqlite', schema: authSchema }),
      advanced: { cookiePrefix: 'civicsignal' },
      plugins: [testUtils()],
    });
    const { test } = await testAuth.$context;
    const operator = await test.saveUser(test.createUser({ email: `operator@${domain}`, emailVerified: true }));
    await database.prepare("INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at) VALUES (?, ?, 'google', ?, ?, ?)")
      .bind(crypto.randomUUID(), operator.email, operator.id, Date.now(), Date.now()).run();
    const { headers } = await test.login({ userId: operator.id });
    const access = await app.requireStaff(new Request(protectedUrl, { headers }));
    expect(access.user.id).toBe(operator.id);
    expect(access.headers.get('Cache-Control')).toBe('private, no-store');
    const workspaceSession = await app.requireWorkspaceUser(new Request(workspaceUrl, { headers }));
    expect(workspaceSession.user.id).toBe(operator.id);
    const storedExpiry = await database.prepare('SELECT expires_at FROM session WHERE user_id = ?')
      .bind(operator.id).first<number>('expires_at');
    expect(workspaceSession.expiresAt).toBe(storedExpiry);
    expect(workspaceSession.expiresAt).toBeGreaterThan(Date.now());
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

    const draft = '/workspaces/team-a/files/setup?draft=6f1c9d0e-2b3a-4c5d-8e9f-0a1b2c3d4e5f&lang=fr';
    const draftRequest = new Request(`${origin}${draft}`);
    const draftError = await app.requireWorkspaceUser(draftRequest).catch(error => error);
    if (!(draftError instanceof Response)) throw new Error('expected a sign-in redirect');
    expect(draftError.status).toBe(302);
    const draftLogin = new URL(draftError.headers.get('Location') ?? '/', origin);
    expect(draftLogin.pathname).toBe('/sign-in');
    expect(draftLogin.searchParams.get('continue')).toBe(draft);
    expect(postLoginPath(draftRequest, draftLogin.searchParams.get('continue'))).toBe(draft);

    const signup = await app.handler(new Request(`${origin}/api/auth/sign-up/email`, { method: 'POST' }));
    expect(signup.status).toBe(404);
  } finally {
    await mf.dispose();
  }
}, 20_000);

it.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('password sign-in works for workspace users and never satisfies staff', async () => {
  const name = 'civicsignal-web-auth-password-local';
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
    await rateLimitSchema(database);
    const baseEnv = {
      APP_AUTH_DB: database,
      APP_ORIGIN: origin,
      APP_AUTH_SECRET: 'only-for-local-civicsignal-auth-test-01234',
      APP_GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com',
      APP_GOOGLE_CLIENT_SECRET: 'local-test-client-secret',
      APP_STAFF_DOMAIN: domain,
    };
    const form = (email: string, password: string, ip?: string) => new Request(`${origin}/sign-in`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded', ...(ip ? { 'CF-Connecting-IP': ip } : {}) },
      body: new URLSearchParams({ intent: 'password', email, password }).toString(),
    });
    const appOff = createAppAuth(baseEnv);
    await expect(appOff.beginEmailSignIn(form('a@example.org', 'whatever-12345'))).rejects.toMatchObject({ status: 404 });

    const app = createAppAuth({ ...baseEnv, APP_PASSWORD_AUTH: 'on' });
    const db = drizzle(database, { schema: authSchema });
    const seedPasswordUser = async (email: string) => {
      const id = crypto.randomUUID();
      await db.insert(authSchema.user).values({ id, name: 'Seeded', email, emailVerified: true });
      await db.insert(authSchema.account).values({ accountId: id, providerId: 'credential', userId: id, password: await hashPassword('correct-horse-test-1') });
      return id;
    };
    const previewId = await seedPasswordUser('preview@example.org');
    const bossId = await seedPasswordUser(`boss@${domain}`);

    const wrong = await app.beginEmailSignIn(form('preview@example.org', 'wrong-password-1'));
    expect(wrong.status).toBe(303);
    expect(wrong.headers.get('Location')).toContain('error=1');
    expect(setCookies(wrong.headers).join(' ')).not.toContain('session_token');

    const signup = await app.handler(new Request(`${origin}/api/auth/sign-up/email`, { method: 'POST' }));
    expect(signup.status).toBe(404);

    const login = async (email: string) => {
      const res = await app.beginEmailSignIn(form(email, 'correct-horse-test-1'), '/workspaces');
      expect(res.status).toBe(303);
      expect(res.headers.get('Location')).toBe('/workspaces');
      const pair = setCookies(res.headers).find(cookie => cookie.includes('session_token='))?.split(';')[0];
      if (!pair) throw new Error('no session cookie issued');
      return new Headers([['Cookie', pair]]);
    };
    const previewHeaders = await login('preview@example.org');
    expect((await app.requireWorkspaceUser(new Request(`${origin}/workspaces`, { headers: previewHeaders }))).user.id).toBe(previewId);
    await expect(app.requireStaff(new Request(protectedUrl, { headers: previewHeaders }))).rejects.toMatchObject({ status: 403 });

    const bossHeaders = await login(`boss@${domain}`);
    await expect(app.requireStaff(new Request(protectedUrl, { headers: bossHeaders }))).rejects.toMatchObject({ status: 403 });
    expect(bossId).toBeTruthy();

    // The main instance itself refuses sign-up even with the flag on, and the
    // mounted /api/auth handler never exposes the endpoint.
    await expect(createAuthInstance({ ...baseEnv, APP_PASSWORD_AUTH: 'on' }).instance.api.signUpEmail({
      body: { name: 'Self', email: 'self@example.org', password: 'correct-horse-test-1' },
    })).rejects.toMatchObject({ body: expect.objectContaining({ code: 'EMAIL_PASSWORD_SIGN_UP_DISABLED' }) });
    expect((await app.handler(new Request(`${origin}/api/auth/sign-up/email`, { method: 'POST' }))).status).toBe(404);

    // Five attempts per email and IP, then 429 with Retry-After; the next window recovers.
    for (let attempt = 0; attempt < 5; attempt += 1) await app.beginEmailSignIn(form('limited@example.org', 'wrong-password-1'));
    const limited = await app.beginEmailSignIn(form('limited@example.org', 'wrong-password-1'));
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
    // Another client's failures must not lock this address out: the bucket is email+IP.
    expect((await app.beginEmailSignIn(form('limited@example.org', 'wrong-password-1', '198.51.100.9'))).status).toBe(303);
    await database.prepare("UPDATE auth_rate_limit SET window_start = window_start - ? WHERE bucket = 'password-sign-in-email'")
      .bind(15 * 60 * 1000).run();
    expect((await app.beginEmailSignIn(form('limited@example.org', 'wrong-password-1'))).status).toBe(303);
  } finally {
    await mf.dispose();
  }
}, 20_000);

it.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('resets only credential accounts, revokes sessions, and answers generically', async () => {
  const name = 'civicsignal-web-auth-reset-local';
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
    await rateLimitSchema(database);
    const sent: PasswordResetDelivery[] = [];
    const authBindings = {
      APP_AUTH_DB: database,
      APP_ORIGIN: origin,
      APP_AUTH_SECRET: 'only-for-local-civicsignal-auth-test-01234',
      APP_GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com',
      APP_GOOGLE_CLIENT_SECRET: 'local-test-client-secret',
      APP_STAFF_DOMAIN: domain,
      APP_PASSWORD_AUTH: 'on',
    };
    const withoutSender = createAppAuth(authBindings);
    const app = createAppAuth({ ...authBindings, APP_RESET_PASSWORD_SENDER: delivery => { sent.push(delivery); } });
    const db = drizzle(database, { schema: authSchema });
    const seed = async (email: string, provider: 'credential' | 'google') => {
      const id = crypto.randomUUID();
      await db.insert(authSchema.user).values({ id, name: 'Seeded', email, emailVerified: true });
      await db.insert(authSchema.account).values({ accountId: id, providerId: provider, userId: id,
        ...(provider === 'credential' ? { password: await hashPassword('correct-horse-test-1') } : {}) });
      return id;
    };
    const previewId = await seed('preview@example.org', 'credential');
    const googleId = await seed(`staff@${domain}`, 'google');
    const post = () => new Request(`${origin}/reset-password`, {
      method: 'POST', headers: { Origin: origin, 'CF-Connecting-IP': '203.0.113.7' },
    });

    // Without a delivery channel the answer is honest, and identical for every address.
    expect(await withoutSender.requestPasswordReset(post(), 'unknown@example.org')).toEqual({ unavailable: true });
    expect(await withoutSender.requestPasswordReset(post(), 'preview@example.org')).toEqual({ unavailable: true });

    // Unknown addresses and Google-only staff get the same answer and no mail.
    expect(await app.requestPasswordReset(post(), 'unknown@example.org')).toEqual({ sent: true });
    expect(await app.requestPasswordReset(post(), `staff@${domain}`)).toEqual({ sent: true });
    expect(sent).toHaveLength(0);

    expect(await app.requestPasswordReset(post(), 'preview@example.org')).toEqual({ sent: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].user.email).toBe('preview@example.org');

    // A real session is revoked by the reset, and the token is single use.
    const login = await app.beginEmailSignIn(new Request(`${origin}/sign-in`, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ intent: 'password', email: 'preview@example.org', password: 'correct-horse-test-1' }).toString(),
    }));
    expect(login.status).toBe(303);
    expect(await database.prepare('SELECT count(*) AS n FROM session WHERE user_id = ?').bind(previewId).first()).toEqual({ n: 1 });
    expect(await app.resetPassword(post(), sent[0].token, 'new-correct-horse-2')).toEqual({ reset: true });
    expect(await database.prepare('SELECT count(*) AS n FROM session WHERE user_id = ?').bind(previewId).first()).toEqual({ n: 0 });
    expect(await app.resetPassword(post(), sent[0].token, 'another-horse-3')).toEqual({ invalid: true });

    // Even a minted token cannot give a Google-only staff account a password.
    await database.prepare("INSERT INTO verification(id, identifier, value, expires_at) VALUES ('v-google', 'reset-password:google-token', ?, ?)")
      .bind(googleId, Date.now() + 60_000).run();
    expect(await app.resetPassword(post(), 'google-token', 'staff-password-9')).toEqual({ invalid: true });
    expect(await database.prepare("SELECT count(*) AS n FROM account WHERE user_id = ? AND provider_id = 'credential'")
      .bind(googleId).first()).toEqual({ n: 0 });
  } finally {
    await mf.dispose();
  }
}, 20_000);
