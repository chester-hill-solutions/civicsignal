import { getIntParam } from '@chester-hill-solutions/search-params';
import { data, Link } from 'react-router';
import { readWorkspaceBriefings, workspaceLibraryMaxPage } from '../../../../src/web/workspace-library.server';
import { appEnv } from '../env.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { formatSavedBriefTime, savedBriefCopy } from '../saved-brief-copy';
import { policyFileHref, savedBriefHref, workspaceBriefingsHref, workspaceFilesHref } from '../workspace-copy';
import { WorkspaceLibraryPagination } from '../workspace-library';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/workspace-briefings';

const copy = {
  en: {
    title: 'Briefings', description: 'Reopen saved briefs from across your policy files.', files: 'Browse policy files', openFile: 'Open policy file',
    empty: 'No briefs have been saved in this workspace yet.', emptyPage: 'There are no more briefings on this page.',
  },
  fr: {
    title: 'Notes de breffage', description: 'Retrouvez les notes de breffage enregistrées dans vos dossiers.', files: 'Parcourir les dossiers', openFile: 'Ouvrir le dossier',
    empty: 'Aucune note de breffage n’a été enregistrée dans cet espace de travail.', emptyPage: 'Cette page ne contient plus de notes de breffage.',
  },
};

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const { user, headers, database } = await workspaceRequest(context.get(appEnv), request, url);
  const page = getIntParam(url.searchParams, 'page', { min: 1, max: workspaceLibraryMaxPage }) ?? 1;
  try {
    const result = await readWorkspaceBriefings(database, { userId: user.id, workspaceId: params.workspaceId }, page);
    return data({ ...result, page, workspaceId: params.workspaceId }, { headers });
  } catch (error) {
    return workspaceReadError(error, headers);
  }
}

export function headers({ loaderHeaders }: Route.HeadersArgs) { return loaderHeaders; }

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${copy[languageFromParams(new URLSearchParams(location.search))].title} · CivicSignal` }];
}

function BriefingList({ items, language, workspaceId }: {
  items: Route.ComponentProps['loaderData']['items']; language: keyof typeof copy; workspaceId: string;
}) {
  const t = copy[language];
  const versions = savedBriefCopy[language];
  return <ul className="workspace-editorial-list">{items.map(brief => {
    const savedTime = formatSavedBriefTime(brief.savedAt, language);
    return <li className="workspace-editorial-row" key={`${brief.fileId}/${brief.id}`}>
      <div>
        <h2 className="workspace-editorial-title">
          <Link to={localeHref(savedBriefHref(workspaceId, brief.fileId, brief.id), language)}
            aria-label={`${brief.title} · ${savedTime} · ${versions[brief.language]}`}>{brief.title}</Link>
        </h2>
        <p className="workspace-editorial-meta">
          <time dateTime={new Date(brief.savedAt).toISOString()}>{savedTime}</time> · {versions.authorship(brief.author)} · {versions[brief.language]}
        </p>
      </div>
      <div className="workspace-editorial-actions">
        <Link to={localeHref(policyFileHref(workspaceId, brief.fileId), language)}
          aria-label={`${t.openFile} · ${brief.fileTitle}`}>{t.openFile}</Link>
      </div>
    </li>;
  })}</ul>;
}

export default function WorkspaceBriefings({ loaderData: { items, workspaceId, page, hasNext } }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  return <section className="workspace-surface" aria-labelledby="workspace-briefings-title">
    <header className="workspace-surface-header"><div>
      <h1 id="workspace-briefings-title">{t.title}</h1>
      <p className="workspace-surface-description">{t.description}</p>
    </div></header>
    {items.length ? <BriefingList items={items} language={language} workspaceId={workspaceId} /> : <div className="workspace-surface-empty">
      <p>{page === 1 ? t.empty : t.emptyPage}</p>
      {page === 1 && <Link to={localeHref(workspaceFilesHref(workspaceId), language)}>{t.files}</Link>}
    </div>}
    <WorkspaceLibraryPagination path={workspaceBriefingsHref(workspaceId)} language={language} page={page} hasNext={hasNext} />
  </section>;
}
