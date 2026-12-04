import { useId } from 'react';
import { data, Link } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { createPolicyFiles } from '../../../../src/web/policy-files.server';
import { readWorkspaceWatchlist, type WorkspaceWatch } from '../../../../src/web/workspace-watchlist.server';
import { appEnv } from '../env.server';
import { workspaceGazetteRequest } from '../workspace-gazette.server';
import { workspaceStatuteRequest } from '../workspace-statute.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyFileHref, policyGazetteHref, policyWatchHref, workspaceFilesHref, workspaceWatchlistHref } from '../workspace-copy';
import { workspaceWatchCopy } from '../workspace-watch-copy';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/workspace-watchlist';

type Language = keyof typeof workspaceWatchCopy;

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  const { user, database, headers } = await workspaceRequest(env, request, url);
  const after = url.searchParams.get('after') ?? undefined;
  try {
    const actor = { userId: user.id, workspaceId: params.workspaceId };
    const gazetteAvailable = Boolean(workspaceGazetteRequest(env, params.workspaceId));
    const statuteAvailable = Boolean(workspaceStatuteRequest(env, params.workspaceId));
    const result = await readWorkspaceWatchlist(database, actor, { after });
    const items = result.items.map(item => {
      const canCheck = item.kind === 'provision' ? statuteAvailable : gazetteAvailable;
      return !canCheck && item.state === 'watching' ? { ...item, state: 'saved-not-watching' as const } : item;
    });
    const files = (await createPolicyFiles(database).list(actor)).files;
    return data({ ...result, items, files, after, gazetteAvailable, statuteAvailable }, { headers });
  } catch (error) {
    if (error instanceof RequestInputError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export function headers({ loaderHeaders }: Route.HeadersArgs) { return loaderHeaders; }
export function meta({ location }: Route.MetaArgs) {
  const language = languageFromParams(new URLSearchParams(location.search));
  return [{ title: `${workspaceWatchCopy[language].heading} · CivicSignal` }];
}

function WatchlistRow({ entry, language, workspaceId }: {
  entry: WorkspaceWatch; language: Language; workspaceId: string;
}) {
  const t = workspaceWatchCopy[language];
  const id = useId();
  const fileHref = policyFileHref(workspaceId, entry.file.id);
  const detailHref = entry.kind === 'provision' ? policyWatchHref(workspaceId, entry.file.id) : policyGazetteHref(workspaceId, entry.file.id);
  const stateLabel = entry.state === 'not-watching-exclusions' ? t.excluded : t.states[entry.state];
  return <li className="workspace-watch-row">
    <div>
      <h2 className="workspace-watch-term">
        <Link to={localeHref(detailHref, language)} id={`${id}-watch`} lang={entry.language}
          aria-labelledby={`${id}-watch ${id}-file`}>{entry.title}</Link>
      </h2>
      <p className="workspace-watch-meta">
        <Link id={`${id}-file`} to={localeHref(fileHref, language)}>{entry.file.title}</Link> · {t[entry.kind]} · {t[entry.language]}
      </p>
    </div>
    <span className="watch-state" data-state={entry.state}>{stateLabel}</span>
  </li>;
}

export default function WorkspaceWatchlist({ loaderData: { workspace, items, files, after, next,
  gazetteAvailable, statuteAvailable } }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = workspaceWatchCopy[language];
  const path = workspaceWatchlistHref(workspace.id);
  const nextParams = new URLSearchParams(language === 'fr' ? { lang: language } : {});
  if (next) nextParams.set('after', next);
  return <section className="workspace-surface" aria-labelledby="watchlist-title">
    <header className="workspace-surface-header"><div>
      <h1 id="watchlist-title">{t.heading}</h1>
      <p className="workspace-surface-description">{t.description}</p>
    </div></header>
    {!gazetteAvailable && <div className="workspace-notice" role="status"><p>{t.capabilityUnavailable}</p></div>}
    {items.length ? <ul className="workspace-editorial-list" role="list" aria-label={t.items}>
      {items.map(entry => <WatchlistRow key={JSON.stringify([entry.file.id, entry.kind, entry.id])}
        entry={entry} language={language} workspaceId={workspace.id} />)}</ul> : <div className="workspace-surface-empty">
      <p>{after ? t.emptyPage : t.empty}</p>
      <Link to={localeHref(workspaceFilesHref(workspace.id), language)}>{t.files}</Link>
    </div>}
    {workspace.canWritePolicy && <section className="workspace-section" aria-labelledby="watch-add-title">
      <h2 id="watch-add-title">{t.addTitle}</h2>
      <p className="muted">{t.addDescription}</p>
      {files.length ? <ul className="workspace-editorial-list" role="list">
        {files.map(file => <li className="workspace-editorial-row" key={file.id}>
          <h3 className="workspace-editorial-title">
            <Link to={localeHref(policyFileHref(workspace.id, file.id), language)}>{file.title}</Link>
          </h3>
          <div className="workspace-editorial-actions">
            <Link to={localeHref(policyFileHref(workspace.id, file.id), language)}>{t.openFile}</Link>
            <Link to={localeHref(policyGazetteHref(workspace.id, file.id), language)}>{t.addGazette}</Link>
          </div>
        </li>)}
      </ul> : <p className="workspace-surface-empty">{t.addNoFiles}{' '}
        <Link to={localeHref(workspaceFilesHref(workspace.id), language)}>{t.createFile}</Link></p>}
    </section>}
    {(after || next) && <nav className="workspace-surface-controls" aria-label={t.pages}>
      {after && <Link to={localeHref(path, language)}>{t.first}</Link>}
      {next && <Link to={`${path}?${nextParams}`} rel="next">{t.next}</Link>}
    </nav>}
  </section>;
}
