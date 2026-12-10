import { useId } from 'react';
import { ArrowRight } from 'lucide-react';
import { data, Link, useActionData, useFetcher } from 'react-router';
import { createPolicyFiles } from '../../../../src/web/policy-files.server';
import { createPolicySetups } from '../../../../src/web/policy-setup.server';
import { Button, buttonVariants } from '../../components/ui/button';
import { featureMiddleware, featureState, requireFeature, workspaceGate } from '../middleware.server';
import { Input } from '../../components/ui/input';
import { WorkspaceEmpty } from '../../components/ui/workspace-empty';
import { setupCopy } from '../policy-setup-copy';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyFileHref, policySetupHref, workspaceFilesHref } from '../workspace-paths';
import { createWorkspacePolicyFile } from '../workspace-file-create.server';
import { workspaceReadError } from '../workspace.server';
import type { Route } from './+types/workspace-files';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.policy_files')];

const copy = {
  en: { files: 'Policy files', description: 'Open a file to review its notes, evidence and briefings.', empty: 'No policy files yet.', name: 'Policy file name (required)',
    create: 'Create policy file', saving: 'Creating…', invalid: 'Enter a policy file name of 1 to 160 characters.',
    unavailable: 'Couldn’t create the file. Try again.', forbidden: 'Your role can read policy files.', resubmit: 'Reload the page and try again.',
    drafts: 'Drafts', draftsDescription: 'Saved setups that have not become shared files yet.', sharedFiles: 'Shared files', draftStep: 'Step', draftEdit: 'Draft', draftReview: 'Review',
    lastSaved: 'Last saved', resume: 'Resume', discard: 'Discard', discarding: 'Discarding…', discarded: 'Draft discarded.',
    discardConfirm: 'Discard this draft?', discardFailed: 'This draft changed or was already used. Reload the page.',
    feature_unavailable: 'Policy files are not available for this workspace.',
    plan_upgrade_required: 'Policy files are not included in the current plan.',
    workspace_disabled: 'This workspace is disabled.',
    quota_exhausted: 'This workspace has reached its plan limit.' },
  fr: { files: 'Dossiers', description: 'Ouvrez un dossier pour consulter ses notes, ses sources et ses notes de breffage.', empty: 'Aucun dossier pour le moment.', name: 'Nom du dossier (obligatoire)',
    create: 'Créer un dossier', saving: 'Création…', invalid: 'Saisissez un nom de dossier de 1 à 160 caractères.',
    unavailable: 'Impossible de créer le dossier. Réessayez.', forbidden: 'Votre rôle permet de consulter les dossiers.', resubmit: 'Rechargez la page et réessayez.',
    drafts: 'Brouillons', draftsDescription: 'Configurations enregistrées qui ne sont pas encore devenues des dossiers partagés.', sharedFiles: 'Dossiers partagés', draftStep: 'Étape', draftEdit: 'Brouillon', draftReview: 'Vérification',
    lastSaved: 'Dernier enregistrement', resume: 'Reprendre', discard: 'Supprimer', discarding: 'Suppression…', discarded: 'Brouillon supprimé.',
    discardConfirm: 'Supprimer ce brouillon ?', discardFailed: 'Ce brouillon a changé ou a déjà été utilisé. Rechargez la page.',
    feature_unavailable: 'Les dossiers ne sont pas disponibles dans cet espace.',
    plan_upgrade_required: 'Les dossiers ne font pas partie du forfait actuel.',
    workspace_disabled: 'Cet espace est désactivé.',
    quota_exhausted: 'Cet espace a atteint la limite de son forfait.' },
};

type Language = keyof typeof copy;
export async function loader({ context }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const decision = featureState(context, 'workspace.policy_files');
  if (!decision.allowed) return data({ denied: decision, workspace: { id: gate.workspaceId, name: gate.workspaceName } },
    { headers: gate.headers });
  // Success responses carry denied: null so the component can narrow the union.
  try {
    const actor = { userId: gate.userId, workspaceId: gate.workspaceId };
    const result = await createPolicyFiles(gate.database).list(actor);
    const draftsAllowed = featureState(context, 'workspace.drafts').allowed;
    const drafts = result.workspace.canWritePolicy && draftsAllowed
      ? await createPolicySetups(gate.database).listDrafts(actor) : [];
    return data({ ...result, drafts, operationId: crypto.randomUUID(), denied: null }, { headers: gate.headers });
  } catch (error) {
    return workspaceReadError(error, gate.headers);
  }
}

export function action(args: Route.ActionArgs) {
  requireFeature(args.context, 'workspace.policy_files');
  return createWorkspacePolicyFile(args);
}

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
    <p role="status">{result && 'error' in result ? t[result.error] : ''}</p>
  </fetcher.Form>;
}

type DraftSummary = { id: string; title: string; updatedAt: number; stage: 'edit' | 'review' };

function DraftRow({ draft, language, workspaceId, destination }: {
  draft: DraftSummary; language: Language; workspaceId: string; destination: string;
}) {
  const t = copy[language];
  const fetcher = useFetcher<typeof action>();
  const busy = fetcher.state !== 'idle';
  const result = busy ? undefined : fetcher.data;
  const params = new URLSearchParams({ draft: draft.id });
  if (language === 'fr') params.set('lang', 'fr');
  if (draft.stage === 'review') params.set('step', 'review');
  const saved = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  }).format(draft.updatedAt);
  return <div className="workspace-draft-strip">
    <div className="workspace-draft-main">
      <Link className="workspace-draft-title" to={`${policySetupHref(workspaceId)}?${params}`}>{draft.title || t.draftEdit}</Link>
      <span className="workspace-draft-meta">
        {draft.stage === 'review' ? t.draftReview : t.draftEdit} · {t.lastSaved}{' '}
        <time dateTime={new Date(draft.updatedAt).toISOString()}>{saved}</time>
      </span>
    </div>
    <div className="workspace-draft-actions">
      <Link className="workspace-draft-resume" to={`${policySetupHref(workspaceId)}?${params}`}>{t.resume}</Link>
      <fetcher.Form method="post" action={destination}>
        <input type="hidden" name="intent" value="discard-draft" />
        <input type="hidden" name="draftId" value={draft.id} />
        <button type="submit" className="workspace-draft-discard" aria-disabled={busy || undefined}
          onClick={event => { if (!window.confirm(t.discardConfirm)) event.preventDefault(); }}>
          {busy ? t.discarding : t.discard}
        </button>
      </fetcher.Form>
      <span role="status" className="workspace-draft-meta">{result && ('discarded' in result ? (result.discarded ? t.discarded : t.discardFailed) : '')}</span>
    </div>
  </div>;
}

function FeatureDenied({ denial, language }: { denial: 'feature_unavailable' | 'plan_upgrade_required' | 'workspace_disabled' | 'quota_exhausted'; language: Language }) {
  const t = copy[language];
  return <section className="workspace-surface" aria-labelledby="workspace-title">
    <header className="workspace-surface-header"><div>
      <h1 id="workspace-title">{t.files}</h1>
      <p className="workspace-surface-description">{t.description}</p>
    </div></header>
    <div className="workspace-notice" role="alert"><p>{t[denial]}</p></div>
  </section>;
}

export default function WorkspaceFiles({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied denial={loaderData.denied.denial} language={language} />;
  // The success branch always has denied: null.
  const { workspace, files, drafts, operationId } = loaderData;
  const t = copy[language];
  const path = workspaceFilesHref(workspace.id);
  return <section className="workspace-surface" aria-labelledby="workspace-title">
    <header className="workspace-surface-header">
      <div><h1 id="workspace-title">{t.files}</h1><p className="workspace-surface-description">{t.description}</p></div>
      {workspace.canWritePolicy && <Link to={localeHref(policySetupHref(workspace.id), language)} data-slot="button"
        className={buttonVariants({ size: 'touch', className: 'whitespace-normal' })}>{setupCopy[language].setupLink}</Link>}
    </header>
    {workspace.canWritePolicy && drafts.map(draft => <DraftRow key={draft.id} draft={draft} language={language}
      workspaceId={workspace.id} destination={localeHref(path, language)} />)}
    <div className={workspace.canWritePolicy ? 'workspace-files-layout' : undefined}>
      {files.length ? <ul className="workspace-editorial-list">{files.map(file => <li className="workspace-editorial-row" key={file.id}>
        <Link className="workspace-editorial-title workspace-file-list-link" to={localeHref(policyFileHref(workspace.id, file.id), language)}>
          {file.title}<ArrowRight aria-hidden="true" size={16} />
        </Link>
      </li>)}</ul> : <WorkspaceEmpty title={t.empty} />}
      {workspace.canWritePolicy && <aside>
        <CreateFileForm operationId={operationId} language={language} destination={localeHref(path, language)} />
      </aside>}
    </div>
  </section>;
}
