import { getIntParam } from '@chester-hill-solutions/search-params';
import { data, Link, useLocation } from 'react-router';
import { readWorkspaceBriefings, workspaceLibraryMaxPage } from '../../../../src/web/workspace-library.server';
import { StatusBadge } from '../../components/ui/status-badge';
import { WorkspaceEmpty } from '../../components/ui/workspace-empty';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, resolvedWorkspace, workspaceGate } from '../middleware.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { formatSavedBriefTime, savedBriefCopy } from '../saved-brief-copy';
import { policyFileHref, savedBriefHref, workspaceBriefingsHref, workspaceFilesHref } from '../workspace-paths';
import { WorkspaceLibraryPagination } from '../workspace-library';
import { WorkspaceOnboardingNotice } from '../workspace-onboarding';
import { workspaceReadError } from '../workspace.server';
import type { Route } from './+types/workspace-briefings';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.brief')];

const copy = {
  en: {
    title: 'Briefings', description: 'Reopen saved briefs from across your policy files.', files: 'Browse policy files', openFile: 'Open policy file',
    empty: 'No briefs have been saved in this workspace yet.', emptyPage: 'There are no more briefings on this page.',
    listLabel: 'Saved briefs', savedSnapshot: 'Saved snapshot', firstPage: 'Back to the first page',
    errorTitle: 'Briefings are temporarily unavailable', errorBody: 'Try again. Your saved briefs are not changed.', retry: 'Try again',
  },
  fr: {
    title: 'Notes de breffage', description: 'Retrouvez les notes de breffage enregistrées dans vos dossiers.', files: 'Parcourir les dossiers', openFile: 'Ouvrir le dossier',
    empty: 'Aucune note de breffage n’a été enregistrée dans cet espace de travail.', emptyPage: 'Cette page ne contient plus de notes de breffage.',
    listLabel: 'Notes de breffage enregistrées', savedSnapshot: 'Instantané enregistré', firstPage: 'Retour à la première page',
    errorTitle: 'Les notes de breffage sont temporairement indisponibles', errorBody: 'Réessayez. Vos notes de breffage enregistrées ne sont pas modifiées.', retry: 'Réessayer',
  },
};

export async function loader({ context, url }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const denied = featureDenial(context, 'workspace.brief');
  if (denied) return data({ denied, workspaceId: gate.workspaceId }, { headers: gate.headers });
  const { headers, database } = gate;
  const page = getIntParam(url.searchParams, 'page', { min: 1, max: workspaceLibraryMaxPage }) ?? 1;
  try {
    const result = await readWorkspaceBriefings(database, { userId: gate.userId, workspaceId: gate.workspaceId }, page, resolvedWorkspace(gate));
    return data({ ...result, page, workspaceId: gate.workspaceId, denied: null, canWritePolicy: gate.canWritePolicy }, { headers });
  } catch (error) {
    return workspaceReadError(error, headers);
  }
}

export function headers({ loaderHeaders }: Route.HeadersArgs) { return loaderHeaders; }

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${copy[languageFromParams(new URLSearchParams(location.search))].title} · CivicSignal` }];
}

function BriefingList({ items, language, workspaceId }: {
  items: Extract<Route.ComponentProps['loaderData'], { denied: null }>['items']; language: keyof typeof copy; workspaceId: string;
}) {
  const t = copy[language];
  const versions = savedBriefCopy[language];
  return <ul className="workspace-editorial-list" aria-label={t.listLabel}>{items.map(brief => {
    const savedTime = formatSavedBriefTime(brief.savedAt, language);
    return <li className="workspace-editorial-row" key={`${brief.fileId}/${brief.id}`}>
      <div>
        <h2 className="workspace-editorial-title">
          <Link to={localeHref(savedBriefHref(workspaceId, brief.fileId, brief.id), language)}
            aria-label={`${brief.firstLine || brief.title} · ${t.savedSnapshot} · ${savedTime} · ${versions[brief.language]}`}>{brief.firstLine || brief.title}</Link>
        </h2>
        <p className="workspace-editorial-meta"><StatusBadge tone="muted">{t.savedSnapshot}</StatusBadge>{' · '}
          <time dateTime={new Date(brief.savedAt).toISOString()}>{savedTime}</time> · {brief.fileTitle}
        </p>
        <p className="workspace-editorial-meta muted">{versions.counts(brief.sourceCount, brief.noteCount)} · {versions.authorship(brief.author)} · {versions[brief.language]}</p>
      </div>
      <div className="workspace-editorial-actions">
        <Link to={localeHref(policyFileHref(workspaceId, brief.fileId), language)}
          aria-label={`${t.openFile} · ${brief.fileTitle}`}>{t.openFile}</Link>
      </div>
    </li>;
  })}</ul>;
}

export default function WorkspaceBriefings({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={copy[language].title} language={language} />;
  const { items, workspaceId, page, hasNext, canWritePolicy } = loaderData;
  const t = copy[language];
  return <section className="workspace-surface" aria-labelledby="workspace-briefings-title">
    <header className="workspace-surface-header"><div>
      <h1 id="workspace-briefings-title">{t.title}</h1>
      <p className="workspace-surface-description">{t.description}</p>
    </div></header>
    {items.length ? <BriefingList items={items} language={language} workspaceId={workspaceId} />
      : page === 1 ? <WorkspaceOnboardingNotice kind="briefings-empty" language={language} workspaceId={workspaceId}
        canWrite={canWritePolicy} secondary={{ href: localeHref(workspaceFilesHref(workspaceId), language), label: t.files }} />
        : <WorkspaceEmpty title={t.emptyPage} action={<Link to={localeHref(workspaceBriefingsHref(workspaceId), language)}>{t.firstPage}</Link>} />}
    <WorkspaceLibraryPagination path={workspaceBriefingsHref(workspaceId)} language={language} page={page} hasNext={hasNext} />
  </section>;
}

export function ErrorBoundary() {
  const language = useAppLanguage();
  const t = copy[language];
  const location = useLocation();
  return <section className="workspace-surface" aria-labelledby="workspace-briefings-error-title">
    <header className="workspace-surface-header"><div>
      <h1 id="workspace-briefings-error-title">{t.errorTitle}</h1>
      <p className="workspace-surface-description">{t.errorBody}</p>
    </div></header>
    <div className="policy-file-actions">
      <Link to={`${location.pathname}${location.search}`}>{t.retry}</Link>
    </div>
  </section>;
}
