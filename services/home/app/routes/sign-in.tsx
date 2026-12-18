import { useEffect, useRef } from 'react';
import { data, Link, useActionData, useSearchParams } from 'react-router';
import { getOptionalStringParam } from '@chester-hill-solutions/search-params';
import { createAppAuth } from '../../../../src/web/auth.server';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { CivicSignalShell, languageFromParams, localeHref } from '../root';
import { appEnv } from '../env.server';
import { procurementGateReturnTarget } from '../../../../src/procurement/gate';
import { signInCopy, signInSurface } from '../sign-in-copy';
import type { Route } from './+types/sign-in';

export function loader({ context }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  return {
    passwordAuth: env.APP_PASSWORD_AUTH?.trim().toLowerCase() === 'on',
    staffDomain: env.APP_STAFF_DOMAIN?.trim().toLowerCase() || null,
  };
}

export async function action({ request, context, url }: Route.ActionArgs) {
  const appAuth = createAppAuth(context.get(appEnv));
  const redirectTo = getOptionalStringParam(url.searchParams, 'continue', { trim: false });
  const form = await request.clone().formData().catch(() => null);
  const response = form?.get('intent') === 'password'
    ? await appAuth.beginEmailSignIn(request, redirectTo)
    : await appAuth.beginSignIn(request, redirectTo);
  if (response.status !== 429) return response;
  const retryAfter = Number(response.headers.get('Retry-After')) || 60;
  return data({ rateLimited: true, retryAfter }, { status: 429, headers: response.headers });
}

export function meta({ location }: Route.MetaArgs) {
  const search = new URLSearchParams(location.search);
  const french = languageFromParams(search) === 'fr';
  const continueTo = getOptionalStringParam(search, 'continue', { trim: false });
  return [{ title: signInCopy({ french, surface: signInSurface(continueTo), passwordAuth: false }).metaTitle }];
}

export default function SignIn({ loaderData }: Route.ComponentProps) {
  const [search] = useSearchParams();
  const actionData = useActionData<typeof action>();
  const french = languageFromParams(search) === 'fr';
  const continueTo = getOptionalStringParam(search, 'continue', { trim: false });
  const notNowHref = procurementGateReturnTarget(continueTo);
  const language = french ? 'fr' : 'en';
  const copy = signInCopy({ french, surface: signInSurface(continueTo), passwordAuth: loaderData.passwordAuth,
    staffDomain: loaderData.staffDomain, continueTo });
  const alerts = [
    search.has('error') ? copy.error : null,
    actionData?.rateLimited ? copy.rateLimited(Math.max(1, Math.ceil(actionData.retryAfter / 60))) : null,
  ].filter((message): message is string => message !== null);
  const alertRef = useRef<HTMLDivElement>(null);
  const alertKey = alerts.join('|');
  useEffect(() => {
    if (!alertKey) return;
    let inner = 0;
    // The app shell focuses the page h1 on route changes; focus the alert one
    // frame later so an error or rate-limit announcement wins over the heading.
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => alertRef.current?.focus());
    });
    return () => {
      cancelAnimationFrame(outer);
      if (inner) cancelAnimationFrame(inner);
    };
  }, [alertKey]);
  return (
    <CivicSignalShell>
      <section className="auth-panel" aria-labelledby="sign-in-heading">
        <h1 id="sign-in-heading">{copy.heading}</h1>
        <p>{copy.lead}</p>
        {copy.continueNotice && <p className="muted">{copy.continueNotice}</p>}
        {alerts.length > 0 && <div className="auth-alert" role="alert" tabIndex={-1} ref={alertRef}>
          {alerts.map(message => <p key={message}>{message}</p>)}
        </div>}
        <form method="post"><Button type="submit" size="touch">{copy.googleCta}</Button></form>
        {loaderData.passwordAuth && <section aria-labelledby="password-sign-in-heading">
          <h2 id="password-sign-in-heading">{copy.passwordHeading}</h2>
          <p>{copy.passwordLead}</p>
          <form method="post">
            <input type="hidden" name="intent" value="password" />
            <label>{copy.emailLabel}<Input type="email" name="email" autoComplete="username" required size="touch" /></label>
            <label>{copy.passwordLabel}<Input type="password" name="password" autoComplete="current-password" required size="touch" /></label>
            <Button type="submit" size="touch">{copy.passwordCta}</Button>
          </form>
          {copy.forgotPassword && <p><Link to={localeHref('/reset-password', language)}>{copy.forgotPassword}</Link></p>}
        </section>}
        {copy.participantPending && <p>{copy.participantPending}</p>}
        {notNowHref && <p><a href={notNowHref}>{copy.declineCta}</a></p>}
      </section>
    </CivicSignalShell>
  );
}
