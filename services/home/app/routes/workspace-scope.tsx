import { useSyncExternalStore } from 'react';
import { data, Link, NavLink, Outlet, useLocation } from 'react-router';
import { Binoculars, CalendarDays, ChevronDown, FileSearch, FileStack, Files, KeyRound, LayoutDashboard, LibraryBig, Rss, ShoppingCart, Users } from 'lucide-react';
import { Badge } from '../../components/ui/badge';
import { appEnv } from '../env.server';
import { localeHref, useAppLanguage } from '../root';
import { workspaceDestinationGroup, workspaceDestinations, workspaceRoleLabel, type WorkspaceDestination } from '../workspace-copy';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, workspaceGate, workspaceScopeMiddleware } from '../middleware.server';
import type { Route } from './+types/workspace-scope';

export const middleware: Route.MiddlewareFunction[] = [workspaceScopeMiddleware, featureMiddleware('workspace.core')];

export async function loader({ context }: Route.LoaderArgs) {
  const { workspaceId, workspaceName, role, canManageMembers, headers } = workspaceGate(context);
  const keysEnabled = context.get(appEnv).WORKSPACE_API_KEYS === 'on';
  const core = featureDenial(context, 'workspace.core');
  if (core) return data({ id: workspaceId, name: workspaceName, role, canManageMembers, keysEnabled, denied: core }, { headers });
  return data({ id: workspaceId, name: workspaceName, role, canManageMembers, keysEnabled, denied: null }, { headers });
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

const copy = {
  en: { navigation: 'Workspace navigation', more: 'More', overview: 'Inbox', feed: 'Feed', files: 'Policy files', calendar: 'Calendar', watchlist: 'Watchlist', records: 'Source records', sources: 'Saved sources', briefings: 'Briefings', procurement: 'Procurement', members: 'Members', keys: 'API keys', workspaces: 'Your workspaces' },
  fr: { navigation: 'Navigation de l’espace de travail', more: 'Plus', overview: 'Boîte de réception', feed: 'Fil', files: 'Dossiers', calendar: 'Calendrier', watchlist: 'Liste de veille', records: 'Documents sources', sources: 'Sources enregistrées', briefings: 'Notes de breffage', procurement: 'Approvisionnement', members: 'Membres', keys: 'Clés API', workspaces: 'Vos espaces de travail' },
};

/**
 * The rail's own breakpoint: below 48rem workspace-surfaces.css stacks the rail
 * above the page, so at 320 the ten links would precede the heading in tab and
 * screen-reader order. Collapse them there instead of reordering the rail.
 */
const narrowRailQuery = '(width < 48rem)';

function subscribeNarrowRail(onChange: () => void): () => void {
  const media = window.matchMedia(narrowRailQuery);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

/** True only after hydration on a narrow viewport; the server renders the wide rail. */
function useNarrowRail(): boolean {
  return useSyncExternalStore(subscribeNarrowRail,
    () => window.matchMedia(narrowRailQuery).matches, () => false);
}

const destinationIcons: Record<WorkspaceDestination, typeof LayoutDashboard> = {
  overview: LayoutDashboard, feed: Rss, calendar: CalendarDays, files: Files, watchlist: Binoculars,
  records: FileSearch, sources: LibraryBig, briefings: FileStack, procurement: ShoppingCart, members: Users, keys: KeyRound,
};

export default function WorkspaceScope({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  // Hooks run before any early return so the hook count never changes.
  const narrow = useNarrowRail();
  const { pathname } = useLocation();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={loaderData.name} language={language} />;
  const workspace = loaderData;
  const t = copy[language];
  const destinations = workspaceDestinations(workspace.id, {
    canManageMembers: workspace.canManageMembers,
    canManageKeys: workspace.canManageMembers && workspace.keysEnabled,
  });
  // The narrow summary keeps the current location visible while the links are
  // collapsed; NavLink still marks the active link with aria-current.
  const currentDestination = destinations.find(({ key, href }) => {
    const path = localeHref(href, language).split('?')[0];
    return key === 'overview' ? pathname === path : pathname === path || pathname.startsWith(`${path}/`);
  });
  const primary = destinations.filter(({ key }) => workspaceDestinationGroup(key) === 'monitoring');
  const more = destinations.filter(({ key }) => workspaceDestinationGroup(key) === 'more');
  const currentInMore = currentDestination ? workspaceDestinationGroup(currentDestination.key) === 'more' : false;
  const renderDestination = ({ key, href }: (typeof destinations)[number]) => {
    const Icon = destinationIcons[key];
    return <li key={key}>
      <NavLink to={localeHref(href, language)} end><Icon aria-hidden="true" />{t[key]}</NavLink>
    </li>;
  };
  // The same <nav> in both layouts: at narrow widths it is disclosed from a
  // closed <details>, so the workspace links no longer precede the page heading
  // in tab or screen-reader order. Primary monitoring destinations stay first;
  // lower-frequency and manager destinations sit in one quiet disclosure that
  // opens itself when the current page lives there. Nothing is rendered twice
  // and no href changes.
  const navigation = <nav aria-label={t.navigation}>
    <ul data-rail-group="primary">
      {primary.map(renderDestination)}
    </ul>
    {more.length > 0 && <details key={currentInMore ? 'more-open' : 'more-closed'} className="workspace-rail-more" open={currentInMore || undefined}>
      <summary>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
        <span>{t.more}</span>
        {!narrow && currentInMore && currentDestination && <span className="workspace-rail-current">· {t[currentDestination.key]}</span>}
      </summary>
      <ul>
        {more.map(renderDestination)}
      </ul>
    </details>}
  </nav>;
  return <div className="workspace-shell">
    <div className="workspace-rail">
      <div className="workspace-rail-identity">
        <Link className="workspace-rail-switch" to={localeHref('/workspaces', language)}>{t.workspaces}</Link>
        <p className="workspace-rail-name">{workspace.name}</p>
        <Badge variant="secondary">{workspaceRoleLabel(language, workspace.role)}</Badge>
      </div>
      {narrow
        ? <details>
            <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-2 font-semibold">
              <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
              <span>{t.navigation}</span>
              {currentDestination && <span className="muted font-normal">· {t[currentDestination.key]}</span>}
            </summary>
            {navigation}
          </details>
        : navigation}
    </div>
    <div className="workspace-main"><Outlet /></div>
  </div>;
}
