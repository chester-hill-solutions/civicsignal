import type { ReactNode } from 'react';
import { data, Link, Outlet, useLocation } from 'react-router';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { createPolicySetups } from '../../../../src/web/policy-setup.server';
import { PolicyFileError } from '../../../../src/web/policy-files.server';
import { Button, buttonVariants } from '../../components/ui/button';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, resolvedWorkspace, workspaceGate } from '../middleware.server';
import { copy as feedCopy } from '../policy-file-feed-copy';
import { policyFileTabLabels } from '../policy-file-copy';
import { localeHref, useAppLanguage } from '../root';
import { policyFileTabActive, policyFileTabs, type PolicyFileTabKey } from '../workspace-copy';
import { policyBriefHref, policyFileHref, policySetupHref, workspaceHref } from '../workspace-paths';
import { workspaceStatuteLookup } from '../workspace-statute.server';
import { readWorkspacePolicyFile, workspaceReadError } from '../workspace.server';
import type { Route } from './+types/policy-file-layout';

export const middleware: Route.MiddlewareFunction[] = [
  featureMiddleware('workspace.policy_files'),
  featureMiddleware('workspace.policy_view'),
];

const copy = {
  en: {
    metaTitle: 'Policy file', purposeFallback: 'No watch terms yet.', setWatchTerms: 'Set watch terms',
    brief: 'Prepare brief', addNote: 'Add a note', sections: 'File sections',
  },
  fr: {
    metaTitle: 'Dossier', purposeFallback: 'Aucun terme de veille pour le moment.', setWatchTerms: 'Définir les termes de veille',
    brief: 'Préparer une note de breffage', addNote: 'Ajouter une note', sections: 'Sections du dossier',
  },
};

type Language = 'en' | 'fr';
type LayoutData = Extract<Route.ComponentProps['loaderData'], { denied: null }>;

function tabLabel(key: PolicyFileTabKey, language: Language) {
  return policyFileTabLabels[language][key];
}

export async function loader({ context, params }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const denied = featureDenial(context, 'workspace.policy_files');
  if (denied) return data({ denied, workspaceId: gate.workspaceId }, { headers: gate.headers });
  const env = context.get(appEnv);
  const resolved = resolvedWorkspace(gate);
  const { record, headers, database, userId } = await readWorkspacePolicyFile(
    { database: gate.database, userId: gate.userId, headers: gate.headers }, params, resolved);
  try {
    const actor = { ...params, userId };
    const [setup, gazette] = await Promise.all([
      createPolicySetups(database).readFileSetup(actor, resolved),
      createPolicyGazette(database).read(actor, resolved),
    ]);
    return data({
      workspace: record.workspace,
      file: record.file,
      setup,
      briefReady: record.evidence.length > 0 || gazette.savedKeys.length > 0,
      lookupAvailable: record.workspace.canWritePolicy && Boolean(workspaceStatuteLookup(env, params.workspaceId)),
      denied: null,
    }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

function primaryAction({ workspace, file, setup, briefReady, lookupAvailable, isIndex, language, openFinder, openNote }: {
  workspace: LayoutData['workspace']; file: LayoutData['file']; setup: LayoutData['setup'];
  briefReady: boolean; lookupAvailable: boolean; isIndex: boolean; language: Language;
  openFinder: () => void; openNote: () => void;
}): ReactNode {
  // One primary action per state: set up, then brief when evidence exists,
  // then the in-page work the file index still allows.
  if (!workspace.canWritePolicy) return null;
  const t = copy[language];
  if (!setup) return <Link to={localeHref(policySetupHref(workspace.id), language)} data-slot="button"
    className={buttonVariants({ size: 'touch' })}>{t.setWatchTerms}</Link>;
  if (briefReady) return <Link to={localeHref(policyBriefHref(workspace.id, file.id), language)} data-slot="button"
    className={buttonVariants({ size: 'touch' })}>{t.brief}</Link>;
  if (!isIndex) return null;
  return lookupAvailable
    ? <Button type="button" size="touch" onPress={openFinder}>{feedCopy[language].findProvision}</Button>
    : <Button type="button" size="touch" onPress={openNote}>{t.addNote}</Button>;
}

function PolicyFileLayoutContent({ workspace, file, setup, briefReady, lookupAvailable }: LayoutData) {
  const language = useAppLanguage();
  const { pathname } = useLocation();
  const t = copy[language];
  const tabs = policyFileTabs(workspace.id, file.id, language, { canWritePolicy: workspace.canWritePolicy });
  const isIndex = policyFileTabActive(pathname, { key: 'file', href: localeHref(policyFileHref(workspace.id, file.id), language) });
  const openFinder = () => {
    const details = document.getElementById('evidence-finder');
    if (!(details instanceof HTMLDetailsElement)) return;
    details.open = true;
    details.scrollIntoView({ block: 'start' });
    details.querySelector<HTMLInputElement>('input')?.focus();
  };
  const openNote = () => { window.dispatchEvent(new Event('civicsignal:note-focus')); };
  const primary = primaryAction({ workspace, file, setup, briefReady, lookupAvailable, isIndex, language, openFinder, openNote });
  return <section className="workspace-page policy-file" aria-labelledby="policy-file-title">
    <header className="workspace-surface-header policy-file-header">
      <div className="policy-file-header-main">
        <Link to={localeHref(workspaceHref(workspace.id), language)}>{workspace.name}</Link>
        <h1 id="policy-file-title">{file.title}</h1>
        <p className="workspace-surface-description">{setup?.draft.question.trim() || t.purposeFallback}</p>
      </div>
      {primary && <div className="policy-file-header-actions">{primary}</div>}
    </header>
    <nav className="policy-file-tabs" aria-label={t.sections}>
      {tabs.map(tab => <Link key={tab.key} to={tab.href}
        aria-current={policyFileTabActive(pathname, tab) ? 'page' : undefined}>{tabLabel(tab.key, language)}</Link>)}
    </nav>
    <Outlet />
  </section>;
}

export default function PolicyFileLayout({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={copy[language].metaTitle} language={language} />;
  return <PolicyFileLayoutContent {...loaderData} />;
}
