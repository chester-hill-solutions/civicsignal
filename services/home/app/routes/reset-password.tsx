import { getOptionalStringParam } from '@chester-hill-solutions/search-params';
import { data, Form, Link, useSearchParams } from 'react-router';
import { createAppAuth } from '../../../../src/web/auth.server';
import { appEnv } from '../env.server';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { CivicSignalShell, languageFromParams } from '../root';
import type { Route } from './+types/reset-password';

const copy = {
  en: {
    metaTitle: 'Reset password · CivicSignal', heading: 'Reset password',
    requestLead: 'Enter your email and we will send a reset link if an account exists.',
    confirmLead: 'Choose a new password for your account.',
    emailLabel: 'Email', passwordLabel: 'New password', confirmLabel: 'Confirm new password',
    requestCta: 'Send reset link', resetCta: 'Update password',
    sent: 'If an account exists, we sent a reset link.',
    unavailable: 'Email password reset is not available yet. Ask a workspace admin for help.',
    done: 'Password updated. Sign in.',
    signIn: 'Back to sign in',
    invalid: 'This reset link is no longer valid. Request a new one.',
    mismatch: 'The passwords do not match.',
    short: 'Use a password of 8 to 128 characters.',
    rateLimited: (minutes: number) => `Too many attempts. Try again in ${minutes} minutes.`,
  },
  fr: {
    metaTitle: 'Réinitialiser le mot de passe · CivicSignal', heading: 'Réinitialiser le mot de passe',
    requestLead: 'Saisissez votre courriel et nous enverrons un lien de réinitialisation si un compte existe.',
    confirmLead: 'Choisissez un nouveau mot de passe pour votre compte.',
    emailLabel: 'Courriel', passwordLabel: 'Nouveau mot de passe', confirmLabel: 'Confirmer le nouveau mot de passe',
    requestCta: 'Envoyer le lien', resetCta: 'Mettre à jour le mot de passe',
    sent: 'Si un compte existe, nous avons envoyé un lien de réinitialisation.',
    unavailable: 'La réinitialisation par courriel n’est pas encore disponible. Demandez de l’aide à un administrateur de l’espace.',
    done: 'Mot de passe mis à jour. Connectez-vous.',
    signIn: 'Retour à la connexion',
    invalid: 'Ce lien n’est plus valide. Demandez-en un nouveau.',
    mismatch: 'Les mots de passe ne correspondent pas.',
    short: 'Utilisez un mot de passe de 8 à 128 caractères.',
    rateLimited: (minutes: number) => `Trop de tentatives. Réessayez dans ${minutes} minutes.`,
  },
};

type Language = keyof typeof copy;
type ResetState = 'request' | 'sent' | 'unavailable' | 'done' | 'invalid' | 'mismatch' | 'short' | 'limited';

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
    if (!email || email.length > 254) return data<{ state: ResetState }>({ state: 'request' }, { status: 400 });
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
  return <CivicSignalShell>
    <section className="auth-panel" aria-labelledby="reset-heading">
      <h1 id="reset-heading">{t.heading}</h1>
      {state === 'sent' && <p role="status">{t.sent}</p>}
      {state === 'unavailable' && <p role="status">{t.unavailable}</p>}
      {state === 'done' && <p role="status">{t.done}</p>}
      {state === 'invalid' && <p role="alert">{t.invalid}</p>}
      {state === 'mismatch' && <p role="alert">{t.mismatch}</p>}
      {state === 'short' && <p role="alert">{t.short}</p>}
      {state === 'limited' && <p role="alert">{t.rateLimited(Math.max(1, Math.ceil((retryAfter ?? 60) / 60)))}</p>}
      {(state === 'request' || state === 'limited') && !loaderData.confirm && <Form method="post">
        <input type="hidden" name="intent" value="request" />
        <label>{t.emailLabel}<Input type="email" name="email" autoComplete="email" required maxLength={254} size="touch" /></label>
        <p>{t.requestLead}</p>
        <Button type="submit" size="touch">{t.requestCta}</Button>
      </Form>}
      {loaderData.confirm && state !== 'done' && <Form method="post">
        <input type="hidden" name="intent" value="reset" />
        <input type="hidden" name="token" value={token} />
        <p>{t.confirmLead}</p>
        <label>{t.passwordLabel}<Input type="password" name="password" autoComplete="new-password" required minLength={8} maxLength={128} size="touch" /></label>
        <label>{t.confirmLabel}<Input type="password" name="confirmation" autoComplete="new-password" required minLength={8} maxLength={128} size="touch" /></label>
        <Button type="submit" size="touch">{t.resetCta}</Button>
      </Form>}
      <p><Link to="/sign-in">{t.signIn}</Link></p>
    </section>
  </CivicSignalShell>;
}
