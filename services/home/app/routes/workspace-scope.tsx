import { data, Link, NavLink, Outlet } from 'react-router';
import { Binoculars, CalendarDays, FileSearch, FileStack, Files, LayoutDashboard, LibraryBig, Rss, ShoppingCart, Users } from 'lucide-react';
import { Badge } from '../../components/ui/badge';
import { localeHref, useAppLanguage } from '../root';
import { workspaceDestinationLabels, workspaceDestinations, workspaceRoleLabel, type WorkspaceDestination } from '../workspace-copy';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, workspaceGate, workspaceScopeMiddleware } from '../middleware.server';
import type { Route } from './+types/workspace-scope';

export const middleware: Route.MiddlewareFunction[] = [workspaceScopeMiddleware, featureMiddleware('workspace.core')];

export async function loader({ context }: Route.LoaderArgs) {
  const { workspaceId, workspaceName, role, canManageMembers, headers } = workspaceGate(context);
  const core = featureDenial(context, 'workspace.core');
  if (core) return data({ id: workspaceId, name: workspaceName, role, canManageMembers, denied: core }, { headers });
  return data({ id: workspaceId, name: workspaceName, role, canManageMembers, denied: null }, { headers });
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

const copy = {
  en: { navigation: 'Workspace navigation', workspaces: 'Your workspaces' },
  fr: { navigation: 'Navigation de l’espace de travail', workspaces: 'Vos espaces de travail' },
};

const destinationIcons: Record<WorkspaceDestination, typeof LayoutDashboard> = {
  overview: LayoutDashboard, feed: Rss, calendar: CalendarDays, files: Files, watchlist: Binoculars,
  records: FileSearch, sources: LibraryBig, briefings: FileStack, procurement: ShoppingCart, members: Users,
};

export default function WorkspaceScope({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={loaderData.name} language={language} />;
  const workspace = loaderData;
  const t = copy[language];
  const labels = workspaceDestinationLabels[language];
  const destinations = workspaceDestinations(workspace.id, { canManageMembers: workspace.canManageMembers });
  return <div className="workspace-shell">
    <div className="workspace-rail">
      <div className="workspace-rail-identity">
        <Link className="workspace-rail-switch" to={localeHref('/workspaces', language)}>{t.workspaces}</Link>
        <p className="workspace-rail-name">{workspace.name}</p>
        <Badge variant="secondary">{workspaceRoleLabel(language, workspace.role)}</Badge>
      </div>
      <nav aria-label={t.navigation}>
        <ul>
          {destinations.map(({ key, href }) => {
            const Icon = destinationIcons[key];
            return <li key={key}>
              <NavLink to={localeHref(href, language)} end><Icon aria-hidden="true" />{labels[key]}</NavLink>
            </li>;
          })}
        </ul>
      </nav>
    </div>
    <div className="workspace-main"><Outlet /></div>
  </div>;
}
