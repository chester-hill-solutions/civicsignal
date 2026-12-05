import { data, Link, NavLink, Outlet } from 'react-router';
import { Binoculars, CalendarDays, FileSearch, FileStack, Files, LayoutDashboard, LibraryBig, Users } from 'lucide-react';
import { Badge } from '../../components/ui/badge';
import { localeHref, useAppLanguage } from '../root';
import { workspaceBriefingsHref, workspaceCalendarHref, workspaceFilesHref, workspaceHref, workspaceRolesCopy, workspaceSourceRecordsHref, workspaceSourcesHref, workspaceWatchlistHref } from '../workspace-copy';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, workspaceGate, workspaceScopeMiddleware } from '../middleware.server';
import { createWorkspacePolicyFile } from '../workspace-file-create.server';
import type { Route } from './+types/workspace-scope';

export const middleware: Route.MiddlewareFunction[] = [workspaceScopeMiddleware, featureMiddleware('workspace.core')];

export function action(args: Route.ActionArgs) { return createWorkspacePolicyFile(args); }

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
  en: { navigation: 'Workspace navigation', overview: 'Overview', files: 'Policy files', calendar: 'Calendar', watchlist: 'Watchlist', records: 'Source records', sources: 'Saved sources', briefings: 'Briefings', members: 'Members', workspaces: 'Your workspaces' },
  fr: { navigation: 'Navigation de l’espace de travail', overview: 'Aperçu', files: 'Dossiers', calendar: 'Calendrier', watchlist: 'Liste de veille', records: 'Documents sources', sources: 'Sources enregistrées', briefings: 'Notes de breffage', members: 'Membres', workspaces: 'Vos espaces de travail' },
};

export default function WorkspaceScope({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={loaderData.name} language={language} />;
  const workspace = loaderData;
  const t = copy[language];
  const path = workspaceHref(workspace.id);
  const destinations = [
    { href: path, label: t.overview, Icon: LayoutDashboard },
    { href: workspaceCalendarHref(workspace.id), label: t.calendar, Icon: CalendarDays },
    { href: workspaceFilesHref(workspace.id), label: t.files, Icon: Files },
    { href: workspaceWatchlistHref(workspace.id), label: t.watchlist, Icon: Binoculars },
    { href: workspaceSourceRecordsHref(workspace.id), label: t.records, Icon: FileSearch },
    { href: workspaceSourcesHref(workspace.id), label: t.sources, Icon: LibraryBig },
    { href: workspaceBriefingsHref(workspace.id), label: t.briefings, Icon: FileStack },
    ...(workspace.canManageMembers ? [{ href: `${path}/members`, label: t.members, Icon: Users }] : []),
  ];
  return <div className="workspace-shell">
    <div className="workspace-rail">
      <div className="workspace-rail-identity">
        <Link className="workspace-rail-switch" to={localeHref('/workspaces', language)}>{t.workspaces}</Link>
        <p className="workspace-rail-name">{workspace.name}</p>
        <Badge variant="secondary">{workspaceRolesCopy[language][workspace.role]}</Badge>
      </div>
      <nav aria-label={t.navigation}>
        <ul>
          {destinations.map(({ href, label, Icon }) => <li key={href}>
            <NavLink to={localeHref(href, language)} end><Icon aria-hidden="true" />{label}</NavLink>
          </li>)}
        </ul>
      </nav>
    </div>
    <div className="workspace-main"><Outlet /></div>
  </div>;
}
