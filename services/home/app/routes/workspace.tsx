import { useId } from 'react';
import { ArrowRight } from 'lucide-react';
import { data, Link, useFetcher } from 'react-router';
import { createPolicyFiles } from '../../../../src/web/policy-files.server';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { appEnv } from '../env.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyFileHref, workspaceHref } from '../workspace-copy';
import type { createWorkspacePolicyFile } from '../workspace-file-create.server';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/workspace';

const copy = {
  en: { files: 'Policy files', description: 'Open a file to review its notes, evidence and briefings.', empty: 'No policy files yet.', name: 'Policy file name (required)',
    create: 'Create policy file', saving: 'Creating…', invalid: 'Enter a policy file name of 1 to 160 characters.',
    unavailable: 'Couldn’t create the file. Try again.', forbidden: 'Your role can read policy files.', resubmit: 'Reload the page and try again.' },
  fr: { files: 'Dossiers', description: 'Ouvrez un dossier pour consulter ses notes, ses sources et ses notes de breffage.', empty: 'Aucun dossier pour le moment.', name: 'Nom du dossier (obligatoire)',
    create: 'Créer un dossier', saving: 'Création…', invalid: 'Saisissez un nom de dossier de 1 à 160 caractères.',
    unavailable: 'Impossible de créer le dossier. Réessayez.', forbidden: 'Votre rôle permet de consulter les dossiers.', resubmit: 'Rechargez la page et réessayez.' },
};

type Language = keyof typeof copy;
export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const { user, headers, database } = await workspaceRequest(context.get(appEnv), request, url);
  try {
    const result = await createPolicyFiles(database).list({ userId: user.id, workspaceId: params.workspaceId });
    return data({ ...result, operationId: crypto.randomUUID() }, { headers });
  } catch (error) {
    return workspaceReadError(error, headers);
  }
}

export function headers({ loaderHeaders, parentHeaders }: Route.HeadersArgs) {
  return parentHeaders.has('Cache-Control') ? parentHeaders : loaderHeaders;
}
export function meta({ location }: Route.MetaArgs) {
  const language = languageFromParams(new URLSearchParams(location.search));
  return [{ title: `${copy[language].files} · CivicSignal` }];
}

function CreateFileForm({ operationId, language, destination }: { operationId: string; language: Language; destination: string }) {
  const t = copy[language];
  const fetcher = useFetcher<typeof createWorkspacePolicyFile>();
  const id = useId();
  return <fetcher.Form className="workspace-form" method="post" action={destination} aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>{t.create}</h2>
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
  return <section className="workspace-surface" aria-labelledby="workspace-title">
    <header className="workspace-surface-header">
      <div><h1 id="workspace-title">{t.files}</h1><p className="workspace-surface-description">{t.description}</p></div>
    </header>
    <div className={workspace.canWritePolicy ? 'workspace-overview' : undefined}>
      {files.length ? <ul className="workspace-editorial-list">{files.map(file => <li className="workspace-editorial-row" key={file.id}>
        <Link className="workspace-editorial-title workspace-file-list-link" to={localeHref(policyFileHref(workspace.id, file.id), language)}>
          {file.title}<ArrowRight aria-hidden="true" size={16} />
        </Link>
      </li>)}</ul> : <p className="workspace-surface-empty">{t.empty}</p>}
      {workspace.canWritePolicy && <div className="workspace-overview-aside">
        <CreateFileForm operationId={operationId} language={language} destination={localeHref(path, language)} />
      </div>}
    </div>
  </section>;
}
