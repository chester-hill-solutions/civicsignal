import { isRouteErrorResponse, Link, Outlet } from 'react-router';
import { workspaceAuthMiddleware, workspaceSessionContext } from '../middleware.server';
import { CivicSignalShell, localeHref, useAppLanguage } from '../root';
import { SessionExpiry } from '../session-expiry';
import type { Route } from './+types/workspace-layout';

export const middleware: Route.MiddlewareFunction[] = [workspaceAuthMiddleware];

export function loader({ context }: Route.LoaderArgs) {
  return { expiresAt: context.get(workspaceSessionContext)?.expiresAt ?? null };
}

export default function WorkspaceLayout({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  return <CivicSignalShell section="workspaces" signOut>
    <SessionExpiry expiresAt={loaderData.expiresAt} language={language} />
    <Outlet />
  </CivicSignalShell>;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const language = useAppLanguage();
  const denied = isRouteErrorResponse(error) && [403, 404].includes(error.status);
  const title = denied ? ['Workspace unavailable', 'Espace de travail inaccessible']
    : ['Workspaces are temporarily unavailable', 'Les espaces de travail sont temporairement indisponibles'];
  return <CivicSignalShell section="workspaces" signOut>
    <section className="workspace-page" aria-labelledby="workspace-error-title">
      <h1 id="workspace-error-title">{title[language === 'fr' ? 1 : 0]}</h1>
      <Link to={localeHref('/workspaces', language)}>{language === 'fr' ? 'Vos espaces de travail' : 'Your workspaces'}</Link>
    </section>
  </CivicSignalShell>;
}
