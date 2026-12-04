import { useId } from 'react';
import { data, Link } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { briefCheckTime } from '../../../../src/web/policy-brief';
import { readWorkspaceWatchlist, type WorkspaceWatch } from '../../../../src/web/workspace-watchlist.server';
import { appEnv } from '../env.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyFileHref, policyGazetteHref, policyWatchHref, workspaceFilesHref, workspaceWatchlistHref } from '../workspace-copy';
import { summarizeWorkspaceWatch, workspaceWatchCopy } from '../workspace-watch-copy';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/workspace-watchlist';

type Language = keyof typeof workspaceWatchCopy;

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const { user, database, headers } = await workspaceRequest(context.get(appEnv), request, url);
  const after = url.searchParams.get('after') ?? undefined;
  try {
    const result = await readWorkspaceWatchlist(database, { userId: user.id, workspaceId: params.workspaceId }, { after });
    return data({ ...result, after }, { headers });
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

function WatchlistRow({ entry, language, workspaceId }: { entry: WorkspaceWatch; language: Language; workspaceId: string }) {
  const t = workspaceWatchCopy[language];
  const id = useId();
  const fileHref = policyFileHref(workspaceId, entry.file.id);
  const detailHref = entry.kind === 'provision' ? policyWatchHref(workspaceId, entry.file.id) : policyGazetteHref(workspaceId, entry.file.id);
  return <li className="workspace-editorial-row">
    <div>
      <h2 className="workspace-editorial-title">
        <Link to={localeHref(detailHref, language)} id={`${id}-watch`} lang={entry.language}
          aria-labelledby={`${id}-watch ${id}-file`}>{entry.title}</Link>
      </h2>
      <p className="workspace-editorial-meta">
        <Link id={`${id}-file`} to={localeHref(fileHref, language)}>{entry.file.title}</Link> · {t[entry.kind]} · {t[entry.language]}
      </p>
    </div>
    <div className="workspace-watch-result">
      <p>{summarizeWorkspaceWatch(entry.result, t)}</p>
      {'checkedAt' in entry.result && <p className="workspace-editorial-meta">{t.checked} <time dateTime={entry.result.checkedAt}>
        {briefCheckTime(entry.result.checkedAt, language)}
      </time></p>}
      {entry.result.state === 'provision' && <p className="workspace-editorial-meta">
        {t.window} <time dateTime={entry.result.recordedWindow.since}>{briefCheckTime(entry.result.recordedWindow.since, language)}</time>
        {' – '}<time dateTime={entry.result.recordedWindow.until}>{briefCheckTime(entry.result.recordedWindow.until, language)}</time>
      </p>}
    </div>
  </li>;
}

export default function WorkspaceWatchlist({ loaderData: { workspace, items, after, next } }: Route.ComponentProps) {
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
    {items.length ? <ul className="workspace-editorial-list" role="list" aria-label={t.items}>
      {items.map(entry => <WatchlistRow key={JSON.stringify([entry.file.id, entry.kind, entry.id])}
        entry={entry} language={language} workspaceId={workspace.id} />)}</ul> : <div className="workspace-surface-empty">
      <p>{after ? t.emptyPage : t.empty}</p>
      <Link to={localeHref(workspaceFilesHref(workspace.id), language)}>{t.files}</Link>
    </div>}
    {(after || next) && <nav className="workspace-surface-controls" aria-label={t.pages}>
      {after && <Link to={localeHref(path, language)}>{t.first}</Link>}
      {next && <Link to={`${path}?${nextParams}`} rel="next">{t.next}</Link>}
    </nav>}
  </section>;
}
