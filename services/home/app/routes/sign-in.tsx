import { useSearchParams } from 'react-router';
import { getOptionalStringParam } from '@chester-hill-solutions/search-params';
import { createAppAuth } from '../../../../src/web/auth.server';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { CivicSignalShell, languageFromParams } from '../root';
import { appEnv } from '../env.server';
import { procurementGateReturnTarget } from '../../../../src/procurement/gate';
import type { Route } from './+types/sign-in';

export function loader({ context }: Route.LoaderArgs) {
  return { passwordAuth: context.get(appEnv).APP_PASSWORD_AUTH?.trim().toLowerCase() === 'on' };
}

export async function action({ request, context, url }: Route.ActionArgs) {
  const appAuth = createAppAuth(context.get(appEnv));
  const redirectTo = getOptionalStringParam(url.searchParams, 'continue', { trim: false });
  const form = await request.clone().formData().catch(() => null);
  if (form?.get('intent') === 'password') return appAuth.beginEmailSignIn(request, redirectTo);
  return appAuth.beginSignIn(request, redirectTo);
}

export function meta() {
  return [{ title: 'Staff sign-in · CivicSignal' }];
}

export default function SignIn({ loaderData }: Route.ComponentProps) {
  const [search] = useSearchParams();
  const french = languageFromParams(search) === 'fr';
  const continueTo = getOptionalStringParam(search, 'continue', { trim: false });
  const workspace = /^\/workspaces(?:[/?]|$)/u.test(continueTo ?? '');
  const notNowHref = procurementGateReturnTarget(continueTo);
  const title = workspace ? (french ? 'Connexion à votre espace' : 'Workspace sign-in')
    : (french ? 'Connexion du personnel' : 'Staff sign-in');
  return (
    <CivicSignalShell>
      <section className="auth-panel" aria-labelledby="sign-in-heading">
        <h1 id="sign-in-heading">{title}</h1>
        <p>{french ? 'Utilisez votre compte Google @chsolutions.ca.' : 'Use your @chsolutions.ca Google account.'}</p>
        {search.has('error') && <p role="alert">{french ? 'Connexion refusée. Vérifiez votre compte et réessayez.' : 'Sign-in was declined. Check your account and try again.'}</p>}
        <form method="post"><Button type="submit" size="touch">{french ? 'Continuer avec Google' : 'Continue with Google'}</Button></form>
        {loaderData.passwordAuth && <>
          <p>{french ? 'Ou connectez-vous avec l’e-mail et le mot de passe.' : 'Or sign in with email and password.'}</p>
          <form method="post">
            <input type="hidden" name="intent" value="password" />
            <label>{french ? 'E-mail' : 'Email'}<Input type="email" name="email" autoComplete="username" required size="touch" /></label>
            <label>{french ? 'Mot de passe' : 'Password'}<Input type="password" name="password" autoComplete="current-password" required size="touch" /></label>
            <Button type="submit" size="touch">{french ? 'Se connecter avec l’e-mail' : 'Sign in with email'}</Button>
          </form>
        </>}
        {notNowHref && <p><a href={notNowHref}>{french ? 'Pas maintenant' : 'Not now'}</a></p>}
      </section>
    </CivicSignalShell>
  );
}
