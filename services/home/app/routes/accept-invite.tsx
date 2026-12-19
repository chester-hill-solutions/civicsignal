import { normalizeEmail } from '@chester-hill-solutions/auth';
import { mergeAuthSetCookieHeaders } from '@chester-hill-solutions/auth-d1';
import { getOptionalStringParam } from '@chester-hill-solutions/search-params';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { data, Form, Link, useSearchParams } from 'react-router';
import { consumeRateLimit, createAppAuth, rateLimitKey, rateLimitRetryAfter } from '../../../../src/web/auth.server';
import {
  accountExistsForEmail, findInvitation, hasMembership, invitationAcceptanceState, InvitationError, redeemForUser,
  signUpWithInvitation, type InvitationAcceptState, type InvitationView,
} from '../../../../src/web/invitations.server';
import { workspaceFeedHref } from '../workspace-copy';
import { appEnv } from '../env.server';
import { Button, buttonVariants } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { CivicSignalShell, languageFromParams, localeHref } from '../root';
import type { Route } from './+types/accept-invite';

export const copy = {
  en: {
    metaTitle: 'Workspace invitation · CivicSignal', heading: 'Workspace invitation',
    invitedTo: (workspace: string) => `You've been invited to ${workspace}.`,
    inviteFor: (email: string) => `This invitation is for ${email}.`,
    signInLead: 'Sign in with the invited email address to join.',
    signUpLead: 'Set a password to join the workspace.',
    signInCta: 'Sign in', nameLabel: 'Your name', passwordLabel: 'Password',
    passwordHint: 'At least 8 characters.', signUpCta: 'Set password and join', joinCta: 'Join workspace',
    wrongEmail: (email: string) => `This invitation is for ${email}. Sign in with that address.`,
    signOut: 'Sign out', backToSignIn: 'Back to sign in',
    expired: 'This invitation is no longer valid. Ask a workspace admin for a new one.',
    invalid: 'This invitation link is not valid. Ask a workspace admin for a new one.',
    consumed: 'This invitation was already used or canceled. Ask a workspace admin for a new one.',
    joined: 'You have already joined this workspace.', openWorkspace: 'Open Feed',
    unverified: 'Verify your email address before accepting this invitation.',
    existing: 'An account already exists for this email. Sign in instead.',
    rateLimited: (minutes: number) => `Too many attempts. Try again in ${minutes} minutes.`,
    unavailable: 'The invitation service is temporarily unavailable. Try again in a moment.',
    invalidName: 'Enter your name.', invalidPassword: 'Use a password of 8 to 128 characters.',
  },
  fr: {
    metaTitle: 'Invitation à un espace · CivicSignal', heading: 'Invitation à un espace',
    invitedTo: (workspace: string) => `Vous êtes invité·e dans ${workspace}.`,
    inviteFor: (email: string) => `Cette invitation est pour ${email}.`,
    signInLead: 'Connectez-vous avec l’adresse invitée pour joindre l’espace.',
    signUpLead: 'Définissez un mot de passe pour joindre l’espace.',
    signInCta: 'Se connecter', nameLabel: 'Votre nom', passwordLabel: 'Mot de passe',
    passwordHint: 'Au moins 8 caractères.', signUpCta: 'Définir le mot de passe et joindre', joinCta: 'Joindre l’espace',
    wrongEmail: (email: string) => `Cette invitation est pour ${email}. Connectez-vous avec cette adresse.`,
    signOut: 'Déconnexion', backToSignIn: 'Retour à la connexion',
    expired: 'Cette invitation n’est plus valide. Demandez-en une nouvelle à un administrateur de l’espace.',
    invalid: 'Ce lien d’invitation n’est pas valide. Demandez-en un nouveau à un administrateur de l’espace.',
    consumed: 'Cette invitation a déjà été utilisée ou annulée. Demandez-en une nouvelle à un administrateur de l’espace.',
    joined: 'Vous avez déjà joint cet espace.', openWorkspace: 'Ouvrir le fil',
    unverified: 'Vérifiez votre adresse courriel avant d’accepter cette invitation.',
    existing: 'Un compte existe déjà pour ce courriel. Connectez-vous plutôt.',
    rateLimited: (minutes: number) => `Trop de tentatives. Réessayez dans ${minutes} minutes.`,
    unavailable: 'Le service des invitations est temporairement indisponible. Réessayez dans un instant.',
    invalidName: 'Saisissez votre nom.', invalidPassword: 'Utilisez un mot de passe de 8 à 128 caractères.',
  },
};

type Language = keyof typeof copy;

const publicInvitation = (invitation: InvitationView) => ({
  workspaceName: invitation.workspaceName, email: invitation.email, roleId: invitation.roleId, expiresAt: invitation.expiresAt,
});

export async function loader({ context, request }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  const passwordAuth = env.APP_PASSWORD_AUTH?.trim().toLowerCase() === 'on';
  if (!passwordAuth) throw new Response(null, { status: 404 });
  const database = env.APP_AUTH_DB;
  if (!database) throw new Response(null, { status: 503 });
  const url = new URL(request.url);
  const token = getOptionalStringParam(url.searchParams, 'token', { trim: false }) ?? '';
  const invitation = await findInvitation(database, token);
  const session = await createAppAuth(env).readSession(request);
  const user = session.user;
  const hasAccount = invitation && !user
    ? await accountExistsForEmail(database, invitation.email).catch(() => true) : false;
  const alreadyMember = invitation && user && normalizeEmail(invitation.email) === normalizeEmail(user.email)
    ? await hasMembership(database, invitation.workspaceId, user.id).catch(() => false) : false;
  const headers = new Headers({ 'Cache-Control': 'private, no-store' });
  mergeAuthSetCookieHeaders(headers, session.headers);
  return data({
    state: invitationAcceptanceState(invitation, user, { hasAccount, alreadyMember }),
    invitation: invitation ? publicInvitation(invitation) : null,
    workspaceId: invitation?.workspaceId ?? null,
    signedInEmail: user?.email ?? null,
  }, { headers });
}

type ActionError = InvitationError['code'] | 'limited';

export async function action({ context, request, url }: Route.ActionArgs) {
  const env = context.get(appEnv);
  const passwordAuth = env.APP_PASSWORD_AUTH?.trim().toLowerCase() === 'on';
  if (!passwordAuth) throw new Response(null, { status: 404 });
  const database = env.APP_AUTH_DB;
  if (!database) throw new Response(null, { status: 503 });
  const appAuth = createAppAuth(env);
  appAuth.assertSameOrigin(request);
  const form = await request.formData();
  const intent = String(form.get('intent') ?? '');
  const token = String(form.get('token') ?? '').trim();
  const language: Language = languageFromParams(url.searchParams) === 'fr' ? 'fr' : 'en';
  const inviteUrl = `/accept-invite?token=${encodeURIComponent(token)}${language === 'fr' ? '&lang=fr' : ''}`;
  if (intent === 'sign-out') {
    const headers = await appAuth.signOut(request);
    headers.set('Location', inviteUrl);
    headers.set('Cache-Control', 'private, no-store');
    return new Response(null, { status: 303, headers });
  }
  const retryAfter = rateLimitRetryAfter(await Promise.all([
    consumeRateLimit(database, { bucket: 'invite-redeem-token', key: await rateLimitKey('invite', token), limit: 5, windowSeconds: 60 * 60 }),
    consumeRateLimit(database, { bucket: 'invite-redeem-ip', key: await rateLimitKey('invite-ip', request.headers.get('CF-Connecting-IP') ?? 'unknown'), limit: 10, windowSeconds: 60 * 60 }),
  ]));
  if (retryAfter !== null) {
    return data<{ error: ActionError; retryAfter: number }>({ error: 'limited', retryAfter }, {
      status: 429, headers: { 'Retry-After': String(retryAfter), 'Cache-Control': 'private, no-store' },
    });
  }
  const failure = (error: unknown) => error instanceof InvitationError
    ? data<{ error: ActionError }>({ error: error.code }, { status: error.status, headers: { 'Cache-Control': 'private, no-store' } })
    : data<{ error: ActionError }>({ error: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
  if (intent === 'sign-up') {
    const session = await appAuth.readSession(request);
    try {
      const accepted = await signUpWithInvitation(database, appAuth, {
        token, name: String(form.get('name') ?? ''), password: String(form.get('password') ?? ''),
        sessionUser: session.user,
      });
      const headers = new Headers({ Location: localeHref(workspaceFeedHref(accepted.workspaceId), language), 'Cache-Control': 'private, no-store' });
      mergeAuthSetCookieHeaders(headers, accepted.headers);
      return new Response(null, { status: 303, headers });
    } catch (error) { return failure(error); }
  }
  if (intent !== 'redeem') return data<{ error: ActionError }>({ error: 'invalid' }, { status: 400 });
  const session = await appAuth.readSession(request);
  if (!session.user) {
    const headers = new Headers({ Location: `/sign-in?continue=${encodeURIComponent(inviteUrl)}`, 'Cache-Control': 'private, no-store' });
    mergeAuthSetCookieHeaders(headers, session.headers);
    return new Response(null, { status: 302, headers });
  }
  try {
    const redeemed = await redeemForUser(database, {
      rawToken: token, userId: session.user.id, verifiedEmail: session.user.email,
      emailVerified: session.user.emailVerified === true,
    });
    return new Response(null, {
      status: 303,
      headers: { Location: localeHref(workspaceFeedHref(redeemed.workspaceId), language), 'Cache-Control': 'private, no-store' },
    });
  } catch (error) { return failure(error); }
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  const french = languageFromParams(new URLSearchParams(location.search)) === 'fr';
  return [
    { title: copy[french ? 'fr' : 'en'].metaTitle },
    { name: 'referrer', content: 'no-referrer' },
  ];
}

function ErrorNotice({ error, retryAfter, email, language, alertRef }: {
  error?: ActionError; retryAfter?: number; email: string; language: Language;
  alertRef: RefObject<HTMLParagraphElement | null>;
}) {
  if (!error) return null;
  const t = copy[language];
  const message = error === 'limited' ? t.rateLimited(Math.max(1, Math.ceil((retryAfter ?? 60) / 60)))
    : error === 'unavailable' ? t.unavailable
      : error === 'unverified' ? t.unverified
        : error === 'expired' ? t.expired
          : error === 'wrong-email' ? t.wrongEmail(email)
            : error === 'consumed' ? t.consumed
              : error === 'existing-account' ? t.existing
                : error === 'invalid-password' ? t.invalidPassword
                  : error === 'invalid-name' ? t.invalidName : t.invalid;
  return <p className="auth-alert" role="alert" tabIndex={-1} ref={alertRef}>{message}</p>;
}

type BodyProps = {
  state: InvitationAcceptState;
  t: typeof copy.en;
  language: Language;
  token: string;
  invitePath: string;
  invitation: { workspaceName: string; email: string } | null;
  signedInEmail: string | null;
  workspaceId: string | null;
};

function InvitationBody({ state, t, language, token, invitePath, invitation, signedInEmail, workspaceId }: BodyProps) {
  const form = (intent: string, children: ReactNode) => <Form method="post">
    <input type="hidden" name="intent" value={intent} />
    <input type="hidden" name="token" value={token} />
    {children}
  </Form>;
  const signInHref = localeHref(`/sign-in?continue=${encodeURIComponent(invitePath)}`, language);
  const outlineLink = buttonVariants({ variant: 'outline', size: 'touch', className: 'whitespace-normal' });
  const primaryLink = buttonVariants({ size: 'touch', className: 'whitespace-normal' });
  switch (state) {
    case 'invalid': return <div className="auth-recovery">
      <p>{t.invalid}</p>
      <Link className={outlineLink} to={localeHref('/sign-in', language)}>{t.backToSignIn}</Link>
    </div>;
    case 'expired': return <div className="auth-recovery">
      <p>{t.expired}</p>
      <Link className={outlineLink} to={localeHref('/sign-in', language)}>{t.backToSignIn}</Link>
    </div>;
    case 'joined': return <div className="auth-recovery">
      <p>{t.joined}</p>
      {workspaceId && <Link className={primaryLink} to={localeHref(workspaceFeedHref(workspaceId), language)}>{t.openWorkspace}</Link>}
    </div>;
    case 'wrong-email': return <div className="auth-recovery">
      <p>{t.wrongEmail(invitation?.email ?? signedInEmail ?? '')}</p>
      {form('sign-out', <Button type="submit" variant="outline" size="touch">{t.signOut}</Button>)}
    </div>;
    case 'unverified': return <div className="auth-recovery">
      <p>{t.unverified}</p>
      {form('sign-out', <Button type="submit" variant="outline" size="touch">{t.signOut}</Button>)}
    </div>;
    case 'signed-out': return <div className="auth-recovery">
      <p>{t.signInLead}</p>
      <Link className={primaryLink} to={signInHref}>{t.signInCta}</Link>
    </div>;
    case 'join': return form('redeem', <Button type="submit" size="touch">{t.joinCta}</Button>);
    case 'sign-up': return <>
      <p>{t.signUpLead}</p>
      {form('sign-up', <>
        <label>{t.nameLabel}<Input name="name" autoComplete="name" required maxLength={120} size="touch" /></label>
        <label>{t.passwordLabel}<Input type="password" name="password" autoComplete="new-password" required
          minLength={8} maxLength={128} size="touch" aria-describedby="password-hint" /></label>
        <p className="muted" id="password-hint">{t.passwordHint}</p>
        <Button type="submit" size="touch">{t.signUpCta}</Button>
      </>)}
      <p><Link className={outlineLink} to={signInHref}>{t.signInCta}</Link></p>
    </>;
  }
}

export default function AcceptInvite({ loaderData, actionData }: Route.ComponentProps) {
  const [search] = useSearchParams();
  const language: Language = languageFromParams(search) === 'fr' ? 'fr' : 'en';
  const t = copy[language];
  const token = getOptionalStringParam(search, 'token', { trim: false }) ?? '';
  const { state, invitation, signedInEmail, workspaceId } = loaderData;
  const error = (actionData as { error?: ActionError } | undefined)?.error;
  const retryAfter = (actionData as { retryAfter?: number } | undefined)?.retryAfter;
  const invitePath = `/accept-invite?token=${encodeURIComponent(token)}${language === 'fr' ? '&lang=fr' : ''}`;
  const alertRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) alertRef.current?.focus();
  }, [error, retryAfter]);
  return <CivicSignalShell>
    <section className="auth-panel" aria-labelledby="accept-invite-heading">
      <h1 id="accept-invite-heading">{t.heading}</h1>
      {invitation && <p>{t.invitedTo(invitation.workspaceName)}</p>}
      {invitation && <p className="muted">{t.inviteFor(invitation.email)}</p>}
      <ErrorNotice error={error} retryAfter={retryAfter} email={invitation?.email ?? signedInEmail ?? ''} language={language} alertRef={alertRef} />
      <InvitationBody state={state} t={t} language={language} token={token} invitePath={invitePath}
        invitation={invitation} signedInEmail={signedInEmail} workspaceId={workspaceId} />
    </section>
  </CivicSignalShell>;
}
