import { useEffect, useRef } from 'react';
import { getOptionalStringParam } from '@chester-hill-solutions/search-params';
import { data, Form, Link, useSearchParams } from 'react-router';
import { createAppAuth } from '../../../../src/web/auth.server';
import { appEnv } from '../env.server';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { CivicSignalShell, languageFromParams, localeHref } from '../root';
import type { Route } from './+types/reset-password';

export const copy = {
  en: {
    metaTitle: 'Reset password · CivicSignal', heading: 'Reset password',
    requestLead: 'Enter your email and we will send a reset link if an account exists.',
    confirmLead: 'Choose a new password for your account.',
    emailLabel: 'Email', passwordLabel: 'New password', confirmLabel: 'Confirm new password',
    passwordHint: 'Use 8 to 128 characters.',
    requestCta: 'Send reset link', resetCta: 'Update password',
    sent: 'If an account exists, we sent a reset link.',
    unavailable: 'Email password reset is not available yet. Ask a workspace admin for help.',
    done: 'Password updated. Sign in.',
    signIn: 'Back to sign in', requestAgain: 'Request a new reset link',
    invalid: 'This reset link is no longer valid. Request a new one.',
    emailInvalid: 'Enter a valid email address of up to 254 characters.',
    mismatch: 'The passwords do not match.',
    short: 'Use a password of 8 to 128 characters.',
    rateLimited: (minutes: number) => `Too many attempts. Try again in ${minutes} minutes.`,
  },
  fr: {
    metaTitle: 'Réinitialiser le mot de passe · CivicSignal', heading: 'Réinitialiser le mot de passe',
    requestLead: 'Saisissez votre courriel et nous enverrons un lien de réinitialisation si un compte existe.',
    confirmLead: 'Choisissez un nouveau mot de passe pour votre compte.',
    emailLabel: 'Courriel', passwordLabel: 'Nouveau mot de passe', confirmLabel: 'Confirmer le nouveau mot de passe',
    passwordHint: 'Utilisez de 8 à 128 caractères.',
    requestCta: 'Envoyer le lien', resetCta: 'Mettre à jour le mot de passe',
    sent: 'Si un compte existe, nous avons envoyé un lien de réinitialisation.',
    unavailable: 'La réinitialisation par courriel n’est pas encore disponible. Demandez de l’aide à un administrateur de l’espace.',
    done: 'Mot de passe mis à jour. Connectez-vous.',
    signIn: 'Retour à la connexion', requestAgain: 'Demander un nouveau lien de réinitialisation',
    invalid: 'Ce lien n’est plus valide. Demandez-en un nouveau.',
    emailInvalid: 'Saisissez une adresse courriel valide de 254 caractères au maximum.',
    mismatch: 'Les mots de passe ne correspondent pas.',
    short: 'Utilisez un mot de passe de 8 à 128 caractères.',
    rateLimited: (minutes: number) => `Trop de tentatives. Réessayez dans ${minutes} minutes.`,
  },
};

type Language = keyof typeof copy;
type ResetState = 'request' | 'sent' | 'unavailable' | 'done' | 'invalid' | 'emailInvalid' | 'mismatch' | 'short' | 'limited';
type ResetCopy = typeof copy.en;
const requestStates: ReadonlySet<ResetState> = new Set(['request', 'limited', 'emailInvalid']);
const resetStates: ReadonlySet<ResetState> = new Set(['request', 'limited', 'short', 'mismatch']);

export function loader({ context, request }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  if (env.APP_PASSWORD_AUTH?.trim().toLowerCase() !== 'on') throw new Response(null, { status: 404 });
  const token = getOptionalStringParam(new URL(request.url).searchParams, 'token', { trim: false }) ?? '';
  return data({ confirm: Boolean(token) }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function action({ context, request }: Route.ActionArgs) {
  const env = context.get(appEnv);
  if (env.APP_PASSWORD_AUTH?.trim().toLowerCase() !== 'on') throw new Response(null, { status: 404 });
  const appAuth = createAppAuth(env);
  appAuth.assertSameOrigin(request);
  const form = await request.formData();
  const intent = String(form.get('intent') ?? '');
  if (intent === 'request') {
    const email = String(form.get('email') ?? '').trim();
    if (!email || email.length > 254) return data<{ state: ResetState }>({ state: 'emailInvalid' }, { status: 400 });
    const result = await appAuth.requestPasswordReset(request, email);
    if ('limited' in result) return limited(result.limited);
    if ('unavailable' in result) return data<{ state: ResetState }>({ state: 'unavailable' });
    // The same answer whether or not the address has an account.
    return data<{ state: ResetState }>({ state: 'sent' });
  }
  if (intent !== 'reset') return data<{ state: ResetState }>({ state: 'invalid' }, { status: 400 });
  const token = String(form.get('token') ?? '').trim();
  const password = String(form.get('password') ?? '');
  const confirmation = String(form.get('confirmation') ?? '');
  if (password.length < 8 || password.length > 128) return data<{ state: ResetState }>({ state: 'short' }, { status: 400 });
  if (password !== confirmation) return data<{ state: ResetState }>({ state: 'mismatch' }, { status: 400 });
  const result = await appAuth.resetPassword(request, token, password);
  if ('limited' in result) return limited(result.limited);
  if ('invalid' in result) return data<{ state: ResetState }>({ state: 'invalid' }, { status: 400 });
  return data<{ state: ResetState }>({ state: 'done' });
}

function resetFeedback(state: ResetState, retryAfter: number | undefined, t: ResetCopy) {
  if (state === 'sent' || state === 'unavailable' || state === 'done') {
    return { alertText: null, statusText: t[state] };
  }
  if (state === 'invalid') return { alertText: t.invalid, statusText: null };
  if (state === 'emailInvalid') return { alertText: t.emailInvalid, statusText: null };
  if (state === 'mismatch') return { alertText: t.mismatch, statusText: null };
  if (state === 'short') return { alertText: t.short, statusText: null };
  if (state === 'limited') {
    return { alertText: t.rateLimited(Math.max(1, Math.ceil((retryAfter ?? 60) / 60))), statusText: null };
  }
  return { alertText: null, statusText: null };
}

function RequestResetForm({ t }: { t: ResetCopy }) {
  return <>
    <p>{t.requestLead}</p>
    <Form method="post">
      <input type="hidden" name="intent" value="request" />
      <label>{t.emailLabel}<Input type="email" name="email" autoComplete="email" required maxLength={254} size="touch" /></label>
      <Button type="submit" size="touch">{t.requestCta}</Button>
    </Form>
  </>;
}

function ConfirmResetForm({ t, token, state }: { t: ResetCopy; token: string; state: ResetState }) {
  return <>
    <p>{t.confirmLead}</p>
    <Form method="post">
      <input type="hidden" name="intent" value="reset" />
      <input type="hidden" name="token" value={token} />
      <label>{t.passwordLabel}<Input type="password" name="password" autoComplete="new-password" required minLength={8} maxLength={128} size="touch"
        aria-invalid={state === 'short' || undefined}
        aria-describedby={`reset-password-hint${state === 'short' ? ' reset-error' : ''}`} /></label>
      <p id="reset-password-hint" className="muted">{t.passwordHint}</p>
      <label>{t.confirmLabel}<Input type="password" name="confirmation" autoComplete="new-password" required minLength={8} maxLength={128} size="touch"
        aria-invalid={state === 'mismatch' || undefined}
        aria-describedby={state === 'mismatch' ? 'reset-error' : undefined} /></label>
      <Button type="submit" size="touch">{t.resetCta}</Button>
    </Form>
  </>;
}

function limited(retryAfterSeconds: number) {
  return data<{ state: ResetState; retryAfter: number }>({ state: 'limited', retryAfter: retryAfterSeconds }, {
    status: 429, headers: { 'Retry-After': String(retryAfterSeconds) },
  });
}

export function meta({ location }: Route.MetaArgs) {
  const french = languageFromParams(new URLSearchParams(location.search)) === 'fr';
  return [
    { title: copy[french ? 'fr' : 'en'].metaTitle },
    { name: 'referrer', content: 'no-referrer' },
  ];
}

export default function ResetPassword({ loaderData, actionData }: Route.ComponentProps) {
  const [search] = useSearchParams();
  const language: Language = languageFromParams(search) === 'fr' ? 'fr' : 'en';
  const t = copy[language];
  const token = getOptionalStringParam(search, 'token', { trim: false }) ?? '';
  const state: ResetState = actionData?.state ?? 'request';
  const retryAfter = (actionData as { retryAfter?: number } | undefined)?.retryAfter;
  const { alertText, statusText } = resetFeedback(state, retryAfter, t);
  const alertRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (alertText) alertRef.current?.focus();
  }, [alertText]);
  const showRequestForm = !loaderData.confirm && requestStates.has(state);
  const showResetForm = loaderData.confirm && resetStates.has(state);
  return <CivicSignalShell>
    <section className="auth-panel" aria-labelledby="reset-heading">
      <h1 id="reset-heading">{t.heading}</h1>
      {statusText && <p className="auth-status" role="status">{statusText}</p>}
      {alertText && <p id="reset-error" className="auth-alert" role="alert" tabIndex={-1} ref={alertRef}>{alertText}</p>}
      {showRequestForm && <RequestResetForm t={t} />}
      {showResetForm && <ConfirmResetForm t={t} token={token} state={state} />}
      {state === 'invalid' && <p><Link to={localeHref('/reset-password', language)}>{t.requestAgain}</Link></p>}
      <p><Link to={localeHref('/sign-in', language)}>{t.signIn}</Link></p>
    </section>
  </CivicSignalShell>;
}
