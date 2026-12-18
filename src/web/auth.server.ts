import { normalizeEmail, type AuthUser, type SessionReader, type SessionUserResult } from '@chester-hill-solutions/auth';
import { loginUrlWithContinue, safePostLoginRedirectPath } from '@chester-hill-solutions/auth/redirect';
import { auth, createSessionReader, mergeAuthSetCookieHeaders } from '@chester-hill-solutions/auth-d1';
import { drizzleAdapter } from '@chester-hill-solutions/auth-d1/drizzle-adapter';
import { authSchema } from '@chester-hill-solutions/auth-d1/schema';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';

const signInPath = '/sign-in';
const authPath = '/api/auth';
const workspacesPath = '/workspaces';

export interface AppAuthBindings {
  APP_AUTH_DB?: D1Database;
  APP_AUTH_SECRET?: string;
  APP_GOOGLE_CLIENT_ID?: string;
  APP_GOOGLE_CLIENT_SECRET?: string;
  APP_ORIGIN?: string;
  APP_STAFF_DOMAIN?: string;
  APP_PASSWORD_AUTH?: string;
  /**
   * Password-reset delivery hook. The deployment has no email provider, so it
   * is unset in production: a reset request keeps the generic answer and sends
   * nothing. A future email binding (or a test) supplies the sender.
   */
  APP_RESET_PASSWORD_SENDER?: PasswordResetSender;
}

export type PasswordResetDelivery = { user: { id: string; email: string }; token: string; url: string };
export type PasswordResetSender = (delivery: PasswordResetDelivery) => void | Promise<void>;

function failure(status: number, message: string): Response {
  return new Response(message, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

function unavailable(): Response {
  return failure(503, 'CivicSignal sign-in is temporarily unavailable.');
}

function redirect(location: string, headers: Headers, status: 302 | 303): Response {
  const responseHeaders = new Headers({ Location: location, 'Cache-Control': 'private, no-store' });
  mergeAuthSetCookieHeaders(responseHeaders, headers);
  return new Response(null, { status, headers: responseHeaders });
}

function isStaff(user: Pick<AuthUser, 'email' | 'emailVerified'>, staffDomain: string): boolean {
  const [name, domain, extra] = normalizeEmail(user.email).split('@');
  return user.emailVerified === true && Boolean(name) && domain === staffDomain && extra === undefined;
}

async function requireSignedIn(
  request: Request,
  getSession: SessionReader['getSessionUser'],
  url?: URL,
): Promise<{ user: AuthUser; headers: Headers }> {
  let session: SessionUserResult;
  try {
    session = await getSession(request);
  } catch {
    throw unavailable();
  }

  const { user, headers } = session;
  if (!user) {
    throw redirect(loginUrlWithContinue(request, { loginPath: signInPath, redirectParam: 'continue', url }), headers, 302);
  }
  headers.set('Cache-Control', 'private, no-store');
  return { user, headers };
}

export async function requireStaffSession(
  request: Request,
  getSession: SessionReader['getSessionUser'],
  staffDomain: string,
  url: URL | undefined,
  hasGoogleAccount: (userId: string) => Promise<boolean>,
) {
  const session = await requireSignedIn(request, getSession, url);
  if (!isStaff(session.user, staffDomain)) throw failure(403, 'This page is restricted to CivicSignal staff.');
  // Staff means a verified Google identity at the staff domain. A
  // password user can carry a staff-domain email; the provider
  // account row is the hard gate. Lookup failure denies (fail closed).
  let google = false;
  try { google = await hasGoogleAccount(session.user.id); } catch { google = false; }
  if (!google) throw failure(403, 'This page is restricted to CivicSignal staff.');
  return session;
}

export async function requireVerifiedBrowserSession(request: Request, getSession: SessionReader['getSessionUser'], url?: URL) {
  const session = await requireSignedIn(request, getSession, url);
  if (session.user.emailVerified !== true) throw failure(403, 'A verified email is required.');
  return session;
}

/**
 * Epoch milliseconds of a better-auth session read, or null when the payload
 * does not carry an expiry. Never estimates: an unreadable expiry is unknown.
 */
export function sessionExpiresAt(result: unknown): number | null {
  if (!result || typeof result !== 'object') return null;
  const response = (result as { response?: unknown }).response;
  if (!response || typeof response !== 'object') return null;
  const session = (response as { session?: unknown }).session;
  if (!session || typeof session !== 'object') return null;
  const value = (session as { expiresAt?: unknown }).expiresAt;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  return null;
}

type SessionExpirySource = {
  api: { getSession: (input: { headers: Headers; returnHeaders: true }) => Promise<unknown> };
};

/**
 * The real session expiry for the workspace shell. The CHS session reader
 * returns only the user, so this reads the same session through the auth
 * instance once more; a failed or shapeless read is unknown, never guessed.
 */
async function readSessionExpiry(instance: SessionExpirySource, request: Request): Promise<number | null> {
  try {
    return sessionExpiresAt(await instance.api.getSession({ headers: request.headers, returnHeaders: true }));
  } catch {
    return null;
  }
}

function configuredOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    const secure = url.protocol === 'https:' || (url.protocol === 'http:' && loopback);
    return secure && (value === url.origin || value === `${url.origin}/`) ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * The path to land on after sign-in. Any safe same-origin relative path is
 * kept so a reader returns to the page (and anchor) that asked them to sign
 * in: /admin, /workspaces, or a procurement gate such as
 * /procurement?intent=watch&returnTo=%2Fen%2Frecord%2F...%23watch.
 * Absolute, protocol-relative, backslash and javascript: targets are refused
 * by safePostLoginRedirectPath and fall back to the workspace home.
 */
export function postLoginPath(request: Request, raw: string | null | undefined): string {
  // Refuse raw control characters outright: URL parsing would otherwise strip
  // or percent-encode them into a different path than the caller supplied.
  if (raw && /[\u0000-\u001f\u007f]/u.test(raw)) return workspacesPath;
  const target = safePostLoginRedirectPath(request, raw, {
    blockedPaths: ['/', '/login', signInPath, authPath],
  });
  if (!target) return workspacesPath;
  // safePostLoginRedirectPath returns path+search only; the fragment is
  // client-side and cannot change the origin, so re-attach it after the
  // same checks when it is well formed.
  const fragment = safeFragment(raw);
  return fragment ? `${target}#${fragment}` : target;
}

function safeFragment(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  const index = trimmed?.indexOf('#') ?? -1;
  if (!trimmed || index < 0) return null;
  const fragment = trimmed.slice(index + 1);
  return fragment && !/[\u0000-\u001f\u007f]/u.test(fragment) ? fragment : null;
}

/* Fixed-window counters kept in D1 so limits hold across Worker isolates. */
export type RateLimitRule = { bucket: string; key: string; limit: number; windowSeconds: number };
export type RateLimitDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/** Opaque, bounded counter key: raw emails and invite tokens never reach D1. */
export async function rateLimitKey(...parts: string[]): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('\u0000')));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Count one attempt in the current window. Over the limit the caller answers
 * 429 with Retry-After; the next window starts a fresh count, so there is no
 * permanent lockout.
 */
export async function consumeRateLimit(binding: D1Database, rule: RateLimitRule, now = Date.now()): Promise<RateLimitDecision> {
  const windowMs = Math.max(1, rule.windowSeconds) * 1000;
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const row = await binding.prepare(`INSERT INTO auth_rate_limit (bucket, key, window_start, count) VALUES (?, ?, ?, 1)
    ON CONFLICT(bucket, key, window_start) DO UPDATE SET count = count + 1
    RETURNING count`).bind(rule.bucket, rule.key, windowStart).first<{ count: number }>();
  const count = row?.count ?? 1;
  // Counters are disposable: drop this bucket's finished windows on every
  // call, blocked or not. Scoped to the bucket because a long window (a day)
  // would otherwise look stale to a short one (an hour).
  await binding.prepare('DELETE FROM auth_rate_limit WHERE bucket = ? AND window_start < ?')
    .bind(rule.bucket, windowStart - windowMs).run().catch(() => undefined);
  if (count > rule.limit) {
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000)) };
  }
  return { allowed: true };
}

export function rateLimitedResponse(retryAfterSeconds: number): Response {
  return new Response('Too many attempts. Try again later.', {
    status: 429,
    headers: { 'Retry-After': String(retryAfterSeconds), 'Cache-Control': 'private, no-store' },
  });
}

export function rateLimitRetryAfter(decisions: RateLimitDecision[]): number | null {
  const blocked = decisions.filter((decision): decision is Extract<RateLimitDecision, { allowed: false }> => !decision.allowed);
  return blocked.length ? Math.max(...blocked.map(decision => decision.retryAfterSeconds)) : null;
}

/** The user behind an email only when it has a password credential. */
async function credentialUserId(database: D1Database, email: string): Promise<string | null> {
  const row = await database.prepare(`SELECT account.id FROM user AS account
    JOIN account AS credential ON credential.user_id = account.id AND credential.provider_id = 'credential'
    WHERE lower(trim(account.email)) = ? LIMIT 1`).bind(normalizeEmail(email)).first<{ id: string }>();
  return row?.id ?? null;
}

type AuthInstanceOptions = { inviteEmail?: string };

/**
 * The one better-auth configuration. The main instance disables sign-up. The
 * invite flow builds a scoped instance whose user-create hook admits only the
 * validated invite email; it is used server-side and never mounted as an HTTP
 * handler (the public /api/auth surface stays closed to sign-up).
 */
export function createAuthInstance(env: AppAuthBindings, options: AuthInstanceOptions = {}) {
  const origin = configuredOrigin(env.APP_ORIGIN);
  const secret = env.APP_AUTH_SECRET?.trim();
  const clientId = env.APP_GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.APP_GOOGLE_CLIENT_SECRET?.trim();
  const staffDomain = env.APP_STAFF_DOMAIN?.trim().toLowerCase();
  const passwordAuth = env.APP_PASSWORD_AUTH?.trim().toLowerCase() === 'on';
  const database = env.APP_AUTH_DB;
  if (!origin || !secret || secret.length < 32 || !clientId || !clientSecret || !database ||
    !staffDomain || !/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/u.test(staffDomain)) {
    throw unavailable();
  }
  const inviteEmail = options.inviteEmail ? normalizeEmail(options.inviteEmail) : null;
  if (inviteEmail && !passwordAuth) throw failure(404, 'Auth route not found.');

  const db = drizzle(database, { schema: authSchema });
  const instance = auth({
    appName: 'CivicSignal',
    baseURL: origin,
    basePath: authPath,
    secret,
    trustedOrigins: [origin],
    database: drizzleAdapter(db, { provider: 'sqlite', schema: authSchema }),
    socialProviders: { google: {
      clientId,
      clientSecret,
      hd: staffDomain,
      prompt: 'select_account',
      mapProfileToUser: profile => ({ emailVerified: profile.email_verified === true }),
    } },
    emailAndPassword: {
      enabled: inviteEmail ? true : passwordAuth,
      disableSignUp: inviteEmail ? false : true,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => {
        // Hand the sender the app's own reset page, not better-auth's API path.
        const url = `${origin}/reset-password?token=${encodeURIComponent(token)}`;
        await env.APP_RESET_PASSWORD_SENDER?.({ user: { id: user.id, email: user.email }, token, url });
      },
    },
    databaseHooks: { user: { create: { before: async user => {
      if (inviteEmail) {
        // The only account-creation path: the address must be the one the
        // inviter minted a token for, and accepting it establishes the email.
        if (normalizeEmail(user.email) !== inviteEmail) return false;
        return { data: { ...user, emailVerified: true } };
      }
      // Google identities stay staff-only whether or not password auth is on.
      return isStaff(user, staffDomain);
    } } } },
    account: { accountLinking: { enabled: false }, encryptOAuthTokens: true },
    session: { expiresIn: 8 * 60 * 60, disableSessionRefresh: true },
    advanced: { cookiePrefix: 'civicsignal', ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
    onAPIError: { errorURL: `${origin}${signInPath}` },
  });
  return { instance, db, database, origin, staffDomain, passwordAuth };
}

export function createAppAuth(env: AppAuthBindings) {
  const { instance, db, database, origin, staffDomain, passwordAuth } = createAuthInstance(env);
  const { getSessionUser } = createSessionReader(instance);
  const hasGoogleAccount = async (userId: string): Promise<boolean> => {
    const rows = await db.select({ providerId: authSchema.account.providerId }).from(authSchema.account)
      .where(and(eq(authSchema.account.userId, userId), eq(authSchema.account.providerId, 'google'))).limit(1);
    return rows.length > 0;
  };

  function checkOrigin(request: Request, mustBeSameOrigin: boolean): void {
    if (new URL(request.url).origin !== origin || (mustBeSameOrigin && request.headers.get('Origin') !== origin)) {
      throw failure(403, 'Sign-in requests must come from CivicSignal.');
    }
  }

  return {
    async requireStaff(request: Request, url?: URL) {
      checkOrigin(request, false);
      return requireStaffSession(request, getSessionUser, staffDomain, url, hasGoogleAccount);
    },
    async requireWorkspaceUser(request: Request, url?: URL) {
      checkOrigin(request, request.method !== 'GET' && request.method !== 'HEAD');
      const session = await requireVerifiedBrowserSession(request, getSessionUser, url);
      return { ...session, expiresAt: await readSessionExpiry(instance, request) };
    },
    async beginSignIn(request: Request, redirectTo?: string | null): Promise<Response> {
      if (request.method !== 'POST') throw failure(405, 'Use POST to sign in.');
      checkOrigin(request, true);
      const headers = new Headers({ 'Content-Type': 'application/json', Origin: origin });
      const clientIp = request.headers.get('CF-Connecting-IP');
      if (clientIp) headers.set('CF-Connecting-IP', clientIp);
      const response = await instance.handler(new Request(`${origin}${authPath}/sign-in/social`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ provider: 'google', callbackURL: postLoginPath(request, redirectTo) }),
      }));
      if (response.status === 429) return response;
      const location = response.headers.get('Location');
      if (!response.ok || !location) throw unavailable();
      await response.body?.cancel();
      return redirect(location, response.headers, 303);
    },
    async beginEmailSignIn(request: Request, redirectTo?: string | null): Promise<Response> {
      if (!passwordAuth) throw failure(404, 'Auth route not found.');
      if (request.method !== 'POST') throw failure(405, 'Use POST to sign in.');
      checkOrigin(request, true);
      const errorRedirect = (): Response => {
        const target = new URL(`${origin}${signInPath}`);
        target.searchParams.set('error', '1');
        const safe = safePostLoginRedirectPath(request, redirectTo);
        if (safe) target.searchParams.set('continue', safe);
        return redirect(target.pathname + target.search, new Headers(), 303);
      };
      const form = await request.formData().catch(() => null);
      const email = String(form?.get('email') ?? '').trim();
      const password = String(form?.get('password') ?? '');
      if (!form || !email || !password) return errorRedirect();
      const clientIp = request.headers.get('CF-Connecting-IP') ?? 'unknown';
      const limited = rateLimitRetryAfter(await Promise.all([
        consumeRateLimit(database, { bucket: 'password-sign-in-email', key: await rateLimitKey('sign-in', normalizeEmail(email), clientIp),
          limit: 5, windowSeconds: 15 * 60 }),
        consumeRateLimit(database, { bucket: 'password-sign-in-ip', key: await rateLimitKey('sign-in-ip', clientIp),
          limit: 20, windowSeconds: 15 * 60 }),
      ]));
      if (limited !== null) return rateLimitedResponse(limited);
      const headers = new Headers({ 'Content-Type': 'application/json', Origin: origin });
      if (clientIp !== 'unknown') headers.set('CF-Connecting-IP', clientIp);
      const response = await instance.handler(new Request(`${origin}${authPath}/sign-in/email`, {
        method: 'POST', headers, body: JSON.stringify({ email, password }),
      }));
      if (response.status === 429) return response;
      if (!response.ok) { await response.body?.cancel().catch(() => undefined); return errorRedirect(); }
      await response.body?.cancel();
      return redirect(postLoginPath(request, redirectTo), response.headers, 303);
    },
    /** Optional session read for public pages (invite, reset) that never redirect. */
    async readSession(request: Request) {
      let session: SessionUserResult;
      try { session = await getSessionUser(request); } catch { throw unavailable(); }
      return { user: session.user, headers: session.headers };
    },
    assertSameOrigin(request: Request): void { checkOrigin(request, true); },
    /** Sign out from a non-mounted page and return the cookie-clearing headers. */
    async signOut(request: Request): Promise<Headers> {
      checkOrigin(request, true);
      const result = await instance.api.signOut({ headers: request.headers, returnHeaders: true });
      return result.headers;
    },
    /**
     * Ask for a reset mail. Always answers the same way: unknown emails and
     * Google-only accounts get no mail, and no link is ever returned here.
     */
    async requestPasswordReset(request: Request, email: string): Promise<{ limited: number } | { sent: true } | { unavailable: true }> {
      if (!passwordAuth) throw failure(404, 'Auth route not found.');
      checkOrigin(request, true);
      // No delivery channel is configured yet: say so honestly instead of
      // claiming a link was sent. The answer is the same for every address.
      if (!env.APP_RESET_PASSWORD_SENDER) return { unavailable: true } as const;
      const clientIp = request.headers.get('CF-Connecting-IP') ?? 'unknown';
      const limited = rateLimitRetryAfter(await Promise.all([
        consumeRateLimit(database, { bucket: 'password-reset-email', key: await rateLimitKey('reset', normalizeEmail(email), clientIp),
          limit: 3, windowSeconds: 60 * 60 }),
        consumeRateLimit(database, { bucket: 'password-reset-ip', key: await rateLimitKey('reset-ip', clientIp),
          limit: 10, windowSeconds: 60 * 60 }),
      ]));
      if (limited !== null) return { limited } as const;
      if (await credentialUserId(database, email)) {
        await instance.api.requestPasswordReset({ body: { email: normalizeEmail(email) } });
      }
      return { sent: true } as const;
    },
    /**
     * Spend a reset token. A token that does not belong to a credential
     * account is refused, so a Google-only staff identity never gains a
     * password through reset.
     */
    async resetPassword(request: Request, token: string, newPassword: string): Promise<{ limited: number } | { invalid: true } | { reset: true }> {
      if (!passwordAuth) throw failure(404, 'Auth route not found.');
      checkOrigin(request, true);
      const clientIp = request.headers.get('CF-Connecting-IP') ?? 'unknown';
      const limited = rateLimitRetryAfter([await consumeRateLimit(database, {
        bucket: 'password-reset-confirm-ip', key: await rateLimitKey('reset-confirm', clientIp), limit: 20, windowSeconds: 60 * 60,
      })]);
      if (limited !== null) return { limited } as const;
      const owner = await database.prepare('SELECT value FROM verification WHERE identifier = ?')
        .bind(`reset-password:${token}`).first<{ value: string }>();
      if (!owner) return { invalid: true } as const;
      const credential = await database.prepare("SELECT id FROM account WHERE user_id = ? AND provider_id = 'credential'")
        .bind(owner.value).first();
      if (!credential) return { invalid: true } as const;
      try { await instance.api.resetPassword({ body: { token, newPassword } }); }
      catch { return { invalid: true } as const; }
      return { reset: true } as const;
    },
    /**
     * The only account-creation path. It builds the invite-scoped instance,
     * which is never mounted: the public handler below still exposes no
     * sign-up. Returns the session headers created by better-auth.
     */
    async createInvitedUser(input: { inviteEmail: string; name: string; password: string }) {
      if (!passwordAuth) throw failure(404, 'Auth route not found.');
      const scoped = createAuthInstance(env, { inviteEmail: input.inviteEmail });
      const result = await scoped.instance.api.signUpEmail({
        body: { name: input.name, email: normalizeEmail(input.inviteEmail), password: input.password },
        returnHeaders: true,
      });
      const user = (result.response as { user?: { id?: string } }).user;
      if (user?.id) return { userId: user.id, headers: result.headers };
      // A successful sign-up writes the row even if the payload shape is
      // unexpected; find it so a later failure can still remove it.
      const row = await database.prepare('SELECT id FROM user WHERE lower(trim(email)) = ?')
        .bind(normalizeEmail(input.inviteEmail)).first<{ id: string }>();
      if (!row) throw unavailable();
      return { userId: row.id, headers: result.headers };
    },
    async handler(request: Request): Promise<Response> {
      checkOrigin(request, false);
      const { pathname } = new URL(request.url);
      if (pathname === `${authPath}/callback/google` && (request.method === 'GET' || request.method === 'POST')) {
        return instance.handler(request);
      }
      if (pathname === `${authPath}/sign-out` && request.method === 'POST') {
        checkOrigin(request, true);
        const response = await instance.handler(request);
        if (!response.ok) return response;
        await response.body?.cancel();
        return redirect(signInPath, response.headers, 303);
      }
      return failure(404, 'Auth route not found.');
    },
  };
}
