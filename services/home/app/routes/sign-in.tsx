import { useSearchParams } from 'react-router';
import { createAppAuth } from '../../../../src/web/auth.server';
import { Button } from '../../components/ui/button';
import { CivicSignalShell } from '../root';
import { appEnv } from '../env.server';
import type { Route } from './+types/sign-in';

export function action({ request, context, url }: Route.ActionArgs) {
  return createAppAuth(context.get(appEnv)).beginSignIn(request, url.searchParams.get('continue') ?? undefined);
}

export function meta() {
  return [{ title: 'Staff sign-in · CivicSignal' }];
}

export default function SignIn() {
  const [search] = useSearchParams();
  const french = search.get('lang') === 'fr';
  return (
    <CivicSignalShell>
      <section className="auth-panel" aria-labelledby="sign-in-heading">
        <h1 id="sign-in-heading">{french ? 'Connexion du personnel' : 'Staff sign-in'}</h1>
        <p>{french ? 'Utilisez votre compte Google @chsolutions.ca.' : 'Use your @chsolutions.ca Google account.'}</p>
        {search.has('error') && <p role="alert">{french ? 'Connexion refusée. Vérifiez votre compte et réessayez.' : 'Sign-in was declined. Check your account and try again.'}</p>}
        <form method="post"><Button type="submit">{french ? 'Continuer avec Google' : 'Continue with Google'}</Button></form>
      </section>
    </CivicSignalShell>
  );
}
