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
}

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

export function createAppAuth(env: AppAuthBindings) {
  const origin = configuredOrigin(env.APP_ORIGIN);
  const secret = env.APP_AUTH_SECRET?.trim();
  const clientId = env.APP_GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.APP_GOOGLE_CLIENT_SECRET?.trim();
  const staffDomain = env.APP_STAFF_DOMAIN?.trim().toLowerCase();
  const passwordAuth = env.APP_PASSWORD_AUTH?.trim().toLowerCase() === 'on';
  if (!origin || !secret || secret.length < 32 || !clientId || !clientSecret || !env.APP_AUTH_DB ||
    !staffDomain || !/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/u.test(staffDomain)) {
    throw unavailable();
  }

  const db = drizzle(env.APP_AUTH_DB, { schema: authSchema });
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
    emailAndPassword: { enabled: passwordAuth, disableSignUp: true },
    databaseHooks: { user: { create: { before: async user => isStaff(user, staffDomain) || passwordAuth } } },
    account: { accountLinking: { enabled: false }, encryptOAuthTokens: true },
    session: { expiresIn: 8 * 60 * 60, disableSessionRefresh: true },
    advanced: { cookiePrefix: 'civicsignal', ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
    onAPIError: { errorURL: `${origin}${signInPath}` },
  });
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
      const headers = new Headers({ 'Content-Type': 'application/json', Origin: origin });
      const clientIp = request.headers.get('CF-Connecting-IP');
      if (clientIp) headers.set('CF-Connecting-IP', clientIp);
      const response = await instance.handler(new Request(`${origin}${authPath}/sign-in/email`, {
        method: 'POST', headers, body: JSON.stringify({ email, password }),
      }));
      if (response.status === 429) return response;
      if (!response.ok) { await response.body?.cancel().catch(() => undefined); return errorRedirect(); }
      await response.body?.cancel();
      return redirect(postLoginPath(request, redirectTo), response.headers, 303);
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
