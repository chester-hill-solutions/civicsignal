import { data, Link, redirect } from 'react-router';
import { Badge } from '../../components/ui/badge';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../components/ui/empty';
import { appEnv } from '../env.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { workspaceRoleLabel } from '../workspace-copy';
import { workspaceHref } from '../workspace-paths';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/workspaces';

export async function loader({ context, request, url }: Route.LoaderArgs) {
  const { user, headers, access } = await workspaceRequest(context.get(appEnv), request, url);
  const workspaces = await access.listWorkspaces(user.id).catch((error: unknown) => workspaceReadError(error, headers));
  // Single-workspace users skip the list and land in their Inbox. The list is
  // server-filtered to readable memberships, so only an allowed workspace can
  // become the destination.
  const [workspace] = workspaces;
  if (workspaces.length === 1 && workspace) {
    const language = languageFromParams(url.searchParams);
    throw redirect(localeHref(workspaceHref(workspace.id), language), { headers });
  }
  return data({ workspaces }, { headers });
}

export function headers({ loaderHeaders }: Route.HeadersArgs) { return loaderHeaders; }
export function meta() { return [{ title: 'Workspaces · CivicSignal' }]; }

export default function Workspaces({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  const french = language === 'fr';
  return <section className="workspace-page" aria-labelledby="workspaces-title">
    <header className="page-head"><h1 id="workspaces-title">{french ? 'Vos espaces de travail' : 'Your workspaces'}</h1></header>
    {loaderData.workspaces.length ? <ul className="workspace-list">
      {loaderData.workspaces.map(workspace => <li key={workspace.id}>
        <Link to={localeHref(workspaceHref(workspace.id), language)}>{workspace.name}</Link>
        <Badge variant="secondary">{workspaceRoleLabel(language, workspace.role)}</Badge>
      </li>)}
    </ul> : <Empty>
      <EmptyHeader>
        <EmptyTitle>{french ? 'Aucun espace de travail' : 'No workspaces yet'}</EmptyTitle>
        <EmptyDescription>{french ? 'Demandez au propriétaire de votre espace de vous ajouter.' : 'Ask your workspace owner to add your account.'}</EmptyDescription>
      </EmptyHeader>
    </Empty>}
  </section>;
}
