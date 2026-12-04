import { useId } from 'react';
import { data, Link } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { briefCheckTime } from '../../../../src/web/policy-brief';
import { readWorkspaceWatchlist, type WorkspaceWatch, type WorkspaceWatchResult } from '../../../../src/web/workspace-watchlist.server';
import { appEnv } from '../env.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyFileHref, policyGazetteHref, policyWatchHref, workspaceHref, workspaceWatchlistHref } from '../workspace-copy';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/workspace-watchlist';

const copy = {
  en: {
    heading: 'Watchlist', description: 'Review the latest saved results for followed provisions and Gazette terms across your policy files.',
    items: 'Watched items', provision: 'Followed provision', gazette: 'Gazette term', en: 'English', fr: 'French',
    empty: 'Nothing is being watched yet.', emptyPage: 'No watched items on this page.', files: 'Policy files', pages: 'Watchlist pages',
    first: 'First page', next: 'Next page',
    never: 'No completed check yet', unavailable: 'Saved result unavailable', checked: 'Last checked', window: 'Checked window',
    quiet: 'No matching changes in the checked window', predates: 'Publication predates the checked window',
    baseline: 'Archive baseline', more: 'More pages available', noMatches: 'No matches in this saved page',
    changes: (count: number) => count === 1 ? '1 recorded change' : `${count} recorded changes`,
    matches: (count: number) => count === 1 ? '1 match in this saved page' : `${count} matches in this saved page`,
  },
  fr: {
    heading: 'Liste de veille', description: 'Consultez les derniers résultats enregistrés pour les dispositions suivies et les termes de la Gazette dans vos dossiers.',
    items: 'Éléments suivis', provision: 'Disposition suivie', gazette: 'Terme de la Gazette', en: 'Anglais', fr: 'Français',
    empty: 'Aucun élément n’est suivi pour le moment.', emptyPage: 'Aucun élément suivi sur cette page.', files: 'Dossiers', pages: 'Pages de veille',
    first: 'Première page', next: 'Page suivante',
    never: 'Aucune vérification complète', unavailable: 'Résultat enregistré indisponible', checked: 'Dernière vérification', window: 'Période vérifiée',
    quiet: 'Aucun changement correspondant dans la période vérifiée', predates: 'La publication est antérieure à la période vérifiée',
    baseline: 'Relevé des archives', more: 'D’autres pages sont disponibles', noMatches: 'Aucun résultat dans cette page enregistrée',
    changes: (count: number) => count === 1 ? '1 changement enregistré' : `${count} changements enregistrés`,
    matches: (count: number) => count === 1 ? '1 résultat dans cette page enregistrée' : `${count} résultats dans cette page enregistrée`,
  },
};

type Language = keyof typeof copy;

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
  return [{ title: `${copy[language].heading} · CivicSignal` }];
}

function summarize(result: WorkspaceWatchResult, t: typeof copy[Language]) {
  switch (result.state) {
    case 'unchecked': return t.never;
    case 'unavailable': return t.unavailable;
    case 'provision':
      if (result.matchCount > 0) return t.changes(result.matchCount);
      return result.publicationPredatesWindow ? t.predates : t.quiet;
    case 'gazette': {
      const matches = result.matchCount === 0 ? t.noMatches : t.matches(result.matchCount);
      return [result.baseline && t.baseline, matches, result.hasMore && t.more].filter(Boolean).join(' · ');
    }
  }
}

function WatchlistRow({ entry, language, workspaceId }: { entry: WorkspaceWatch; language: Language; workspaceId: string }) {
  const t = copy[language];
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
      <p>{summarize(entry.result, t)}</p>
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
  const t = copy[language];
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
      <Link to={localeHref(workspaceHref(workspace.id), language)}>{t.files}</Link>
    </div>}
    {(after || next) && <nav className="workspace-surface-controls" aria-label={t.pages}>
      {after && <Link to={localeHref(path, language)}>{t.first}</Link>}
      {next && <Link to={`${path}?${nextParams}`} rel="next">{t.next}</Link>}
    </nav>}
  </section>;
}
