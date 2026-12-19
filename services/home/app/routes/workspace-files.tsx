import { ArrowRight } from 'lucide-react';
import { data, Link, useFetcher } from 'react-router';
import { createPolicyFiles } from '../../../../src/web/policy-files.server';
import { createPolicySetups } from '../../../../src/web/policy-setup.server';
import { buttonVariants } from '../../components/ui/button';
import { featureMiddleware, featureState, requireFeature, workspaceGate } from '../middleware.server';
import { WorkspaceEmpty } from '../../components/ui/workspace-empty';
import { setupCopy } from '../policy-setup-copy';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyFileHref, policySetupHref, workspaceFilesHref } from '../workspace-paths';
import { WorkspaceOnboardingNotice } from '../workspace-onboarding';
import { discardWorkspacePolicySetupDraft } from '../workspace-draft-discard.server';
import { workspaceReadError } from '../workspace.server';
import '../workspace-files.css';
import type { Route } from './+types/workspace-files';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.policy_files')];

export const copy = {
  en: { files: 'Policy files', description: 'Open a file to review its notes, evidence and briefings.', empty: 'No policy files yet.',
    drafts: 'Drafts', sharedFiles: 'Shared files', draftEdit: 'Draft', draftReview: 'Review',
    lastSaved: 'Last saved', resume: 'Resume', discard: 'Discard', discarding: 'Discarding…', discarded: 'Draft discarded.',
    discardConfirm: 'Discard this draft?', discardFailed: 'This draft changed or was already used. Reload the page.', reload: 'Reload',
    about: 'About monitoring and access', readOnly: 'You have read-only access to this workspace.',
    feature_unavailable: 'Policy files are not available for this workspace.',
    plan_upgrade_required: 'Policy files are not included in the current plan.',
    workspace_disabled: 'This workspace is disabled.',
    quota_exhausted: 'This workspace has reached its plan limit.' },
  fr: { files: 'Dossiers', description: 'Ouvrez un dossier pour consulter ses notes, ses sources et ses notes de breffage.', empty: 'Aucun dossier pour le moment.',
    drafts: 'Brouillons', sharedFiles: 'Dossiers partagés', draftEdit: 'Brouillon', draftReview: 'Vérification',
    lastSaved: 'Dernier enregistrement', resume: 'Reprendre', discard: 'Supprimer', discarding: 'Suppression…', discarded: 'Brouillon supprimé.',
    discardConfirm: 'Supprimer ce brouillon ?', discardFailed: 'Ce brouillon a changé ou a déjà été utilisé. Rechargez la page.', reload: 'Recharger',
    about: 'Sur la surveillance et l’accès', readOnly: 'Vous disposez d’un accès en lecture seule à cet espace de travail.',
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
    return data({ ...result, drafts, denied: null }, { headers: gate.headers });
  } catch (error) {
    return workspaceReadError(error, gate.headers);
  }
}

export function action(args: Route.ActionArgs) {
  requireFeature(args.context, 'workspace.policy_files');
  return discardWorkspacePolicySetupDraft(args);
}

export function headers({ loaderHeaders, actionHeaders, parentHeaders }: Route.HeadersArgs) {
  if (actionHeaders.has('Cache-Control')) return actionHeaders;
  return parentHeaders.has('Cache-Control') ? parentHeaders : loaderHeaders;
}
export function meta({ location }: Route.MetaArgs) {
  const language = languageFromParams(new URLSearchParams(location.search));
  return [{ title: `${copy[language].files} · CivicSignal` }];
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
  return <li className="workspace-draft-strip">
    <div className="workspace-draft-main">
      <Link className="workspace-draft-title" to={`${policySetupHref(workspaceId)}?${params}`}>{draft.title || t.draftEdit}</Link>
      <span className="workspace-draft-meta">
        {draft.stage === 'review' ? t.draftReview : t.draftEdit} · {t.lastSaved}{' '}
        <time dateTime={new Date(draft.updatedAt).toISOString()}>{saved}</time>
      </span>
    </div>
    <div className="workspace-draft-actions">
      <Link className="workspace-draft-resume" to={`${policySetupHref(workspaceId)}?${params}`}>{t.resume}</Link>
      <fetcher.Form method="post" action={destination} aria-busy={busy || undefined}>
        <input type="hidden" name="intent" value="discard-draft" />
        <input type="hidden" name="draftId" value={draft.id} />
        <button type="submit" className="workspace-draft-discard" aria-disabled={busy || undefined}
          aria-label={`${busy ? t.discarding : t.discard} — ${draft.title || t.draftEdit}`}
          onClick={event => { if (!window.confirm(t.discardConfirm)) event.preventDefault(); }}>
          {busy ? t.discarding : t.discard}
        </button>
      </fetcher.Form>
      {result && 'discarded' in result && (result.discarded
        ? <span className="workspace-draft-feedback" role="status">{t.discarded}</span>
        : <span className="workspace-draft-feedback" role="alert">
          {t.discardFailed}{' '}<Link to={destination} reloadDocument>{t.reload}</Link>
        </span>)}
    </div>
  </li>;
}

function FeatureDenied({ denial, language }: { denial: 'feature_unavailable' | 'plan_upgrade_required' | 'workspace_disabled' | 'quota_exhausted'; language: Language }) {
  const t = copy[language];
  return <section className="workspace-surface" data-surface="workspace-files" aria-labelledby="workspace-title">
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
  const { workspace, files, drafts } = loaderData;
  const t = copy[language];
  const path = workspaceFilesHref(workspace.id);
  return <section className="workspace-surface" data-surface="workspace-files" aria-labelledby="workspace-title">
    <header className="workspace-surface-header">
      <div><h1 id="workspace-title">{t.files}</h1><p className="workspace-surface-description">{t.description}</p></div>
      {workspace.canWritePolicy && <Link id="create-policy-file" to={localeHref(policySetupHref(workspace.id), language)} data-slot="button"
        className={buttonVariants({ size: 'touch', className: 'whitespace-normal' })}>{setupCopy[language].setupLink}</Link>}
    </header>
    {workspace.canWritePolicy && drafts.length > 0 && <section className="workspace-files-drafts" aria-labelledby="workspace-drafts-title">
      <div className="workspace-files-section-head">
        <h2 id="workspace-drafts-title">{t.drafts}</h2>
      </div>
      <ul className="workspace-draft-list">
        {drafts.map(draft => <DraftRow key={draft.id} draft={draft} language={language}
          workspaceId={workspace.id} destination={localeHref(path, language)} />)}
      </ul>
    </section>}
    {files.length ? <section aria-labelledby="workspace-shared-title">
      <div className="workspace-files-section-head"><h2 id="workspace-shared-title">{t.sharedFiles}</h2></div>
      <ul className="workspace-editorial-list">{files.map(file => <li className="workspace-editorial-row" key={file.id}>
        <Link className="workspace-editorial-title workspace-file-list-link" to={localeHref(policyFileHref(workspace.id, file.id), language)}>
          {file.title}<ArrowRight aria-hidden="true" size={16} />
        </Link>
      </li>)}</ul>
    </section> : <div className="workspace-files-empty-main">
      <WorkspaceEmpty title={t.empty} />
      {!workspace.canWritePolicy && <p className="muted" data-files-readonly>{t.readOnly}</p>}
      <details data-disclosure="files-about">
        <summary>{t.about}</summary>
        <WorkspaceOnboardingNotice kind="files-empty" language={language}
          workspaceId={workspace.id} canWrite={workspace.canWritePolicy} />
      </details>
    </div>}
  </section>;
}
