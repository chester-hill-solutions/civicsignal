import { data, Link, redirect } from 'react-router';
import { Badge } from '../../components/ui/badge';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../components/ui/empty';
import { appEnv } from '../env.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { workspaceRoleLabel } from '../workspace-copy';
import { workspaceHref } from '../workspace-paths';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/workspaces';

export const copy = {
  en: {
    metaTitle: 'Workspaces · CivicSignal', title: 'Your workspaces',
    lead: 'Choose a workspace to open its Inbox.',
    listLabel: 'Workspace list',
    emptyTitle: 'No workspaces yet',
    emptyDescription: 'Ask your workspace owner to add your account.',
  },
  fr: {
    metaTitle: 'Espaces de travail · CivicSignal', title: 'Vos espaces de travail',
    lead: 'Choisissez un espace de travail pour ouvrir sa boîte de réception.',
    listLabel: 'Liste des espaces de travail',
    emptyTitle: 'Aucun espace de travail',
    emptyDescription: 'Demandez au propriétaire de votre espace de vous ajouter.',
  },
};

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
export function meta({ location }: Route.MetaArgs) {
  const language = languageFromParams(new URLSearchParams(location.search));
  return [{ title: copy[language].metaTitle }];
}

export default function Workspaces({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  return <section className="workspace-page" aria-labelledby="workspaces-title">
    <header className="page-head"><div>
      <h1 id="workspaces-title">{t.title}</h1>
      <p>{t.lead}</p>
    </div></header>
    {loaderData.workspaces.length ? <ul className="workspace-list workspaces-list" aria-label={t.listLabel}>
      {loaderData.workspaces.map(workspace => <li key={workspace.id}>
        <Link to={localeHref(workspaceHref(workspace.id), language)}>{workspace.name}</Link>
        <Badge variant="secondary">{workspaceRoleLabel(language, workspace.role)}</Badge>
      </li>)}
    </ul> : <Empty>
      <EmptyHeader>
        <EmptyTitle>{t.emptyTitle}</EmptyTitle>
        <EmptyDescription>{t.emptyDescription}</EmptyDescription>
      </EmptyHeader>
    </Empty>}
  </section>;
}
