import { useId } from 'react';
import { ArrowRight } from 'lucide-react';
import { data, Link, useActionData, useFetcher } from 'react-router';
import { createPolicyFiles } from '../../../../src/web/policy-files.server';
import { Button, buttonVariants } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { appEnv } from '../env.server';
import { setupCopy } from '../policy-setup-copy';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyFileHref, policySetupHref, workspaceFilesHref } from '../workspace-copy';
import { createWorkspacePolicyFile } from '../workspace-file-create.server';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/workspace-files';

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

export function action(args: Route.ActionArgs) { return createWorkspacePolicyFile(args); }

export function headers({ loaderHeaders, actionHeaders, parentHeaders }: Route.HeadersArgs) {
  if (actionHeaders.has('Cache-Control')) return actionHeaders;
  return parentHeaders.has('Cache-Control') ? parentHeaders : loaderHeaders;
}
export function meta({ location }: Route.MetaArgs) {
  const language = languageFromParams(new URLSearchParams(location.search));
  return [{ title: `${copy[language].files} · CivicSignal` }];
}

function CreateFileForm({ operationId, language, destination }: { operationId: string; language: Language; destination: string }) {
  const t = copy[language];
  const fetcher = useFetcher<typeof action>();
  const documentResult = useActionData<typeof action>();
  const busy = fetcher.state !== 'idle';
  const result = busy ? undefined : fetcher.data ?? documentResult;
  const id = useId();
  return <fetcher.Form id="create-policy-file" className="workspace-form" method="post" action={destination} aria-labelledby={`${id}-title`} tabIndex={-1}
    aria-busy={busy || undefined} onSubmit={event => { if (busy) event.preventDefault(); }}>
    <h2 id={`${id}-title`}>{t.create}</h2>
    <input type="hidden" name="operationId" value={operationId} />
    <label htmlFor={`${id}-name`}>{t.name}</label>
    <Input id={`${id}-name`} name="title" required maxLength={160} size="touch" />
    <Button type="submit" size="touch" aria-disabled={busy || undefined}>{busy ? t.saving : t.create}</Button>
    <p role="status">{result && t[result.error]}</p>
  </fetcher.Form>;
}

export default function WorkspaceFiles({ loaderData: { workspace, files, operationId } }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  const path = workspaceFilesHref(workspace.id);
  return <section className="workspace-surface" aria-labelledby="workspace-title">
    <header className="workspace-surface-header">
      <div><h1 id="workspace-title">{t.files}</h1><p className="workspace-surface-description">{t.description}</p></div>
      {workspace.canWritePolicy && <Link to={localeHref(policySetupHref(workspace.id), language)} data-slot="button"
        className={buttonVariants({ size: 'touch', className: 'whitespace-normal' })}>{setupCopy[language].setupLink}</Link>}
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
