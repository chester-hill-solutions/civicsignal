import { useId } from 'react';
import { validateFormData } from '@chester-hill-solutions/validation';
import { data, Link, redirect, useFetcher } from 'react-router';
import { createPolicyFileForm, createPolicyFiles, PolicyFileError } from '../../../../src/web/policy-files.server';
import { WorkspaceAccessError } from '../../../../src/web/workspace-access.server';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { appEnv } from '../env.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyFileHref, workspaceHref, workspaceRolesCopy } from '../workspace-copy';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/workspace';

const copy = {
  en: { members: 'Members', files: 'Policy files', empty: 'No shared policy files yet.', name: 'Policy file name (required)',
    create: 'Create policy file', saving: 'Creating…', invalid: 'Enter a policy file name of 1 to 160 characters.',
    unavailable: 'Couldn’t create the file. Try again.', forbidden: 'Your role can read policy files.', resubmit: 'Reload the page and try again.' },
  fr: { members: 'Membres', files: 'Dossiers', empty: 'Aucun dossier partagé pour le moment.', name: 'Nom du dossier (obligatoire)',
    create: 'Créer un dossier', saving: 'Création…', invalid: 'Saisissez un nom de dossier de 1 à 160 caractères.',
    unavailable: 'Impossible de créer le dossier. Réessayez.', forbidden: 'Votre rôle permet de consulter les dossiers.', resubmit: 'Rechargez la page et réessayez.' },
};

type Language = keyof typeof copy;
type CreateResult = { error: 'invalid' | 'unavailable' | 'forbidden' | 'resubmit' };

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const { user, headers, database } = await workspaceRequest(context.get(appEnv), request, url);
  try {
    const result = await createPolicyFiles(database).list({ userId: user.id, workspaceId: params.workspaceId });
    return data({ ...result, operationId: crypto.randomUUID() }, { headers });
  } catch (error) {
    return workspaceReadError(error, headers);
  }
}

export async function action({ context, params, request, url }: Route.ActionArgs) {
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const { user, headers, database } = await workspaceRequest(context.get(appEnv), request, url);
  try {
    const parsed = await validateFormData(createPolicyFileForm, await request.formData());
    if (!parsed.success) return data<CreateResult>({ error: 'invalid' }, { status: 400, headers });
    const fileId = await createPolicyFiles(database).create({ userId: user.id, workspaceId: params.workspaceId, ...parsed.data });
    return redirect(localeHref(policyFileHref(params.workspaceId, fileId), languageFromParams(url.searchParams)), { status: 303, headers });
  } catch (error) {
    if (error instanceof WorkspaceAccessError && error.status === 404) throw new Response(null, { status: 404, headers });
    if (error instanceof WorkspaceAccessError && error.status === 403) return data<CreateResult>({ error: 'forbidden' }, { status: 403, headers });
    if (error instanceof PolicyFileError) return data<CreateResult>({ error: 'resubmit' }, { status: error.status, headers });
    return data<CreateResult>({ error: 'unavailable' }, { status: 503, headers });
  }
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}
export function meta() { return [{ title: 'Workspace · CivicSignal' }]; }

function CreateFileForm({ operationId, language, destination }: { operationId: string; language: Language; destination: string }) {
  const t = copy[language];
  const fetcher = useFetcher<typeof action>();
  const id = useId();
  return <fetcher.Form className="workspace-form" method="post" action={destination} aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>{t.create}</h3>
    <input type="hidden" name="operationId" value={operationId} />
    <label htmlFor={`${id}-name`}>{t.name}</label>
    <Input id={`${id}-name`} name="title" required maxLength={160} size="touch" />
    <Button type="submit" size="touch" pending={fetcher.state !== 'idle'} pendingLabel={t.saving}>{t.create}</Button>
    <p role="status">{fetcher.data && t[fetcher.data.error]}</p>
  </fetcher.Form>;
}

export default function Workspace({ loaderData: { workspace, files, operationId } }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  const path = workspaceHref(workspace.id);
  return <section className="workspace-page" aria-labelledby="workspace-title">
    <header className="page-head">
      <div><h1 id="workspace-title">{workspace.name}</h1><Badge variant="secondary">{workspaceRolesCopy[language][workspace.role]}</Badge></div>
      {workspace.canManageMembers && <Link className="workspace-members-link" to={localeHref(`${path}/members`, language)}>{t.members}</Link>}
    </header>
    <section className="workspace-section" aria-labelledby="workspace-files-title">
      <h2 id="workspace-files-title">{t.files}</h2>
      {files.length ? <ul className="workspace-list">{files.map(file => <li key={file.id}>
        <Link to={localeHref(policyFileHref(workspace.id, file.id), language)}>{file.title}</Link>
      </li>)}</ul> : <p className="muted">{t.empty}</p>}
      {workspace.canWritePolicy && <CreateFileForm operationId={operationId} language={language} destination={localeHref(path, language)} />}
    </section>
  </section>;
}
