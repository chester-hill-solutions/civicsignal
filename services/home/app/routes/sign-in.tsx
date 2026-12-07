import { useSearchParams } from 'react-router';
import { getOptionalStringParam } from '@chester-hill-solutions/search-params';
import { createAppAuth } from '../../../../src/web/auth.server';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { CivicSignalShell, languageFromParams } from '../root';
import { appEnv } from '../env.server';
import { procurementGateReturnTarget } from '../../../../src/procurement/gate';
import { signInCopy } from '../sign-in-copy';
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
  if (form?.get('intent') === 'password') return appAuth.beginEmailSignIn(request, redirectTo);
  return appAuth.beginSignIn(request, redirectTo);
}

export function meta({ location }: Route.MetaArgs) {
  const search = new URLSearchParams(location.search);
  const french = languageFromParams(search) === 'fr';
  const continueTo = getOptionalStringParam(search, 'continue', { trim: false });
  const workspace = /^\/workspaces(?:[/?]|$)/u.test(continueTo ?? '');
  return [{ title: signInCopy({ french, workspace, passwordAuth: false }).metaTitle }];
}

export default function SignIn({ loaderData }: Route.ComponentProps) {
  const [search] = useSearchParams();
  const french = languageFromParams(search) === 'fr';
  const continueTo = getOptionalStringParam(search, 'continue', { trim: false });
  const workspace = /^\/workspaces(?:[/?]|$)/u.test(continueTo ?? '');
  const notNowHref = procurementGateReturnTarget(continueTo);
  const copy = signInCopy({ french, workspace, passwordAuth: loaderData.passwordAuth, staffDomain: loaderData.staffDomain });
  return (
    <CivicSignalShell>
      <section className="auth-panel" aria-labelledby="sign-in-heading">
        <h1 id="sign-in-heading">{copy.heading}</h1>
        <p>{copy.lead}</p>
        {search.has('error') && <p role="alert">{copy.error}</p>}
        <form method="post"><Button type="submit" size="touch">{copy.googleCta}</Button></form>
        {loaderData.passwordAuth && <>
          <p>{copy.passwordLead}</p>
          <form method="post">
            <input type="hidden" name="intent" value="password" />
            <label>{copy.emailLabel}<Input type="email" name="email" autoComplete="username" required size="touch" /></label>
            <label>{copy.passwordLabel}<Input type="password" name="password" autoComplete="current-password" required size="touch" /></label>
            <Button type="submit" size="touch">{copy.passwordCta}</Button>
          </form>
        </>}
        {copy.participantPending && <p>{copy.participantPending}</p>}
        {notNowHref && <p><a href={notNowHref}>{copy.declineCta}</a></p>}
      </section>
    </CivicSignalShell>
  );
}
