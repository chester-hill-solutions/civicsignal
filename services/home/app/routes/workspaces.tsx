import { data, Link } from 'react-router';
import { Badge } from '../../components/ui/badge';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../components/ui/empty';
import { appEnv } from '../env.server';
import { localeHref, useAppLanguage } from '../root';
import { workspaceRolesCopy } from '../workspace-copy';
import { workspaceHref } from '../workspace-paths';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/workspaces';

export async function loader({ context, request, url }: Route.LoaderArgs) {
  const { user, headers, access } = await workspaceRequest(context.get(appEnv), request, url);
  try {
    return data({ workspaces: await access.listWorkspaces(user.id) }, { headers });
  } catch (error) {
    return workspaceReadError(error, headers);
  }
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
        <Badge variant="secondary">{workspaceRolesCopy[language][workspace.role]}</Badge>
      </li>)}
    </ul> : <Empty>
      <EmptyHeader>
        <EmptyTitle>{french ? 'Aucun espace de travail' : 'No workspaces yet'}</EmptyTitle>
        <EmptyDescription>{french ? 'Demandez au propriétaire de votre espace de vous ajouter.' : 'Ask your workspace owner to add your account.'}</EmptyDescription>
      </EmptyHeader>
    </Empty>}
  </section>;
}
