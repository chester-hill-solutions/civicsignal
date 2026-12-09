import { useId } from 'react';
import { data, Link, redirect } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { briefCheckTime } from '../../../../src/web/policy-brief';
import { markVisited, readWorkspaceOverview, type RecentWorkspaceWatch } from '../../../../src/web/workspace-overview.server';
import { appEnv } from '../env.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { workspaceGazetteRequest } from '../workspace-gazette.server';
import { savedBriefCopy } from '../saved-brief-copy';
import { policyFileHref, policyGazetteHref, policyWatchHref, savedBriefHref, workspaceBriefingsHref, workspaceFilesHref, workspaceWatchlistHref } from '../workspace-copy';
import { summarizeWorkspaceWatch, workspaceWatchCopy } from '../workspace-watch-copy';

import { readWorkspaceForm, workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/workspace-home';

const copy = {
  en: {
    title: 'Overview', description: 'Catch up on saved watch results and work across your policy files.',
    watch: 'Recently updated', watchLink: 'Open Watchlist', noWatched: 'No watch entries are saved yet.',
    noChecks: 'No completed checks yet.', noChecksUnavailable: 'No completed checks can run while Gazette checks are unavailable.',
    unreadable: 'No recent saved check results could be read.', partial: 'Some recent saved check results are unavailable.',
    watchSummary: (count: number, flags: number, available: boolean) => `${count} saved${flags ? ` · ${flags} flagged` : ''} · ${available ? 'checks available' : 'checks unavailable'}`,
    briefings: 'Recent briefings', briefingLink: 'View all briefings', noBriefs: 'No briefings have been saved yet.',
    files: 'Recent policy files', fileLink: 'View all policy files', noFiles: 'No policy files yet.', create: 'Create a policy file', created: 'Created',
  },
  fr: {
    title: 'Aperçu', description: 'Consultez les résultats de veille enregistrés et les travaux dans vos dossiers.',
    watch: 'Mis à jour récemment', watchLink: 'Ouvrir la liste de veille', noWatched: 'Aucune entrée de veille n’est enregistrée pour le moment.',
    noChecks: 'Aucune vérification complète pour le moment.', noChecksUnavailable: 'Aucune vérification complète ne peut être exécutée tant que les vérifications de la Gazette sont indisponibles.',
    unreadable: 'Aucun résultat récent enregistré n’a pu être lu.', partial: 'Certains résultats récents enregistrés sont indisponibles.',
    watchSummary: (count: number, flags: number, available: boolean) => `${count} enregistrées${flags ? ` · ${flags} signalées` : ''} · ${available ? 'vérifications disponibles' : 'vérifications indisponibles'}`,
    briefings: 'Notes de breffage récentes', briefingLink: 'Voir toutes les notes', noBriefs: 'Aucune note de breffage enregistrée pour le moment.',
    files: 'Dossiers récents', fileLink: 'Voir tous les dossiers', noFiles: 'Aucun dossier pour le moment.', create: 'Créer un dossier', created: 'Créé le',
  },
};

type Language = keyof typeof copy;
type Overview = Route.ComponentProps['loaderData'];

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const { user, database, headers } = await workspaceRequest(context.get(appEnv), request, url);
  try {
    const gazetteAvailable = Boolean(workspaceGazetteRequest(context.get(appEnv), params.workspaceId));
    const overview = await readWorkspaceOverview(database, { userId: user.id, workspaceId: params.workspaceId }, { gazetteAvailable });
    // Slice 1 keeps the current overview markup; slice 2 streams these with <Await>.
    const [recentChecks, recentBriefs, recentFiles, inbox] = await Promise.all([
      overview.deferred.checks, overview.deferred.briefs, overview.deferred.files, overview.deferred.inbox,
    ]);
    return data({ workspace: overview.workspace, gazetteAvailable: overview.gazetteAvailable, visitBaseline: overview.visitBaseline,
      recentChecks, recentBriefs, recentFiles, ...inbox }, { headers });
  } catch (error) {
    return workspaceReadError(error, headers);
  }
}

export async function action({ context, request, url, params }: Route.ActionArgs) {
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const { user, headers, database } = await workspaceRequest(context.get(appEnv), request, url);
  let form: FormData;
  try { form = await readWorkspaceForm(request); }
  catch (error) {
    const status = error instanceof RequestInputError ? error.status : 400;
    return data(null, { status, headers });
  }
  // Only the Reviewed action moves the visit baseline; a page load never does.
  if (form.get('intent') !== 'review') return data(null, { status: 400, headers });
  try {
    await markVisited(database, { userId: user.id, workspaceId: params.workspaceId }, new Date().toISOString());
  } catch (error) {
    if (error instanceof RequestInputError) return data(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
  // Back to the same page, keeping the language path and any query.
  return redirect(`${url.pathname}${url.search}`, { headers });
}

export function headers({ loaderHeaders, parentHeaders }: Route.HeadersArgs) {
  return parentHeaders.has('Cache-Control') ? parentHeaders : loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${copy[languageFromParams(new URLSearchParams(location.search))].title} · CivicSignal` }];
}

function SectionHeader({ id, title, link }: { id: string; title: string; link?: { label: string; target: string } }) {
  return <header className="workspace-home-section-header">
    <h2 id={id}>{title}</h2>
    {link && <Link to={link.target}>{link.label}</Link>}
  </header>;
}

type RecentWatchOverview = Pick<Overview, 'recentChecks' | 'hasWatchedItems' | 'hasUnavailableChecks' | 'gazetteAvailable'>;

// One ordered decision keeps the empty copy distinct: none watched, checks cannot run
// (Gazette off), saved results could not be read, or nothing has completed yet.
function recentWatchEmptyState(overview: RecentWatchOverview) {
  if (overview.recentChecks.length > 0) return null;
  if (!overview.hasWatchedItems) return 'noWatched' as const;
  if (!overview.gazetteAvailable) return 'noChecksUnavailable' as const;
  if (overview.hasUnavailableChecks) return 'unreadable' as const;
  return 'noChecks' as const;
}

function recentWatchShowsPartial(overview: RecentWatchOverview) {
  return overview.recentChecks.length > 0 && overview.hasUnavailableChecks;
}

function RecentWatchRow({ entry, language, workspaceId, gazetteAvailable }: {
  entry: RecentWorkspaceWatch; language: Language; workspaceId: string; gazetteAvailable: boolean;
}) {
  const t = workspaceWatchCopy[language];
  const id = useId();
  const detail = entry.kind === 'provision' ? policyWatchHref(workspaceId, entry.file.id) : policyGazetteHref(workspaceId, entry.file.id);
  const stateLabel = entry.state === 'not-watching-exclusions' ? t.excluded : t.states[entry.state];
  return <li className="workspace-editorial-row">
    <div>
      <h3 className="workspace-editorial-title">
        <Link to={localeHref(detail, language)} lang={entry.language} aria-describedby={id}>{entry.title}</Link>
      </h3>
      <p className="workspace-editorial-meta workspace-home-watch-meta" id={id}>
        <Link to={localeHref(policyFileHref(workspaceId, entry.file.id), language)}>{entry.file.title}</Link>
        <span>{t[entry.kind]} · {t[entry.language]}</span>
      </p>
    </div>
    <div className="workspace-home-watch-result">
      <p>{summarizeWorkspaceWatch(entry.result, t, { state: entry.state, canCheck: gazetteAvailable })}</p>
      <p className="workspace-editorial-meta">
        <span className="watch-state" data-state={entry.state}>{stateLabel}</span>{' · '}
        {t.checked}{' '}
        <time dateTime={entry.result.checkedAt}>{briefCheckTime(entry.result.checkedAt, language)}</time>
      </p>
    </div>
  </li>;
}

function RecentWatch({ overview, language }: { overview: Overview; language: Language }) {
  const { workspace, recentChecks, watchCount, flagCount, gazetteAvailable } = overview;
  const t = copy[language];
  const empty = recentWatchEmptyState(overview);
  return <section className="workspace-home-watch workspace-surface-section" aria-labelledby="home-updated">
    <SectionHeader id="home-updated" title={t.watch} link={{ label: t.watchLink, target: localeHref(workspaceWatchlistHref(workspace.id), language) }} />
    <p className="workspace-watch-summary">{t.watchSummary(watchCount, flagCount, gazetteAvailable)}</p>
    {recentChecks.length ? <ul className="workspace-editorial-list" role="list">
      {recentChecks.map(entry => <RecentWatchRow key={JSON.stringify([entry.kind, entry.file.id, entry.id])}
        entry={entry} language={language} workspaceId={workspace.id} gazetteAvailable={gazetteAvailable} />)}
    </ul> : empty && <p className="workspace-surface-empty">{t[empty]}</p>}
    {recentWatchShowsPartial(overview) && <p className="workspace-editorial-meta">{t.partial}</p>}
  </section>;
}

function RecentBriefings({ overview, language }: { overview: Overview; language: Language }) {
  const { workspace, recentBriefs } = overview;
  const t = copy[language];
  const briefCopy = savedBriefCopy[language];
  return <section className="workspace-surface-section" aria-labelledby="home-briefings">
    <SectionHeader id="home-briefings" title={t.briefings} link={{ label: t.briefingLink, target: localeHref(workspaceBriefingsHref(workspace.id), language) }} />
    {recentBriefs.length ? <ul className="workspace-editorial-list" role="list">{recentBriefs.map(brief => {
      const date = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', { day: 'numeric', month: 'short' })
        .format(brief.savedAt);
      const href = localeHref(savedBriefHref(workspace.id, brief.fileId, brief.id), language);
      return <li className="workspace-editorial-row" key={JSON.stringify([brief.fileId, brief.id])}>
        <div>
          <h3 className="workspace-editorial-title">
            <Link to={href} aria-label={`${brief.firstLine || brief.title} · ${date}`}>{brief.firstLine || brief.title}</Link>
          </h3>
          <p className="workspace-editorial-meta">{briefCopy.counts(brief.sourceCount, brief.noteCount)} · {date}</p>
        </div>
      </li>;
    })}</ul> : <p className="workspace-surface-empty">{t.noBriefs}</p>}
  </section>;
}

function RecentFiles({ overview, language }: { overview: Overview; language: Language }) {
  const { workspace, recentFiles } = overview;
  const t = copy[language];
  const fileList = localeHref(workspaceFilesHref(workspace.id), language);
  const canStart = recentFiles.length === 0 && workspace.canWritePolicy;
  const formatter = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', { dateStyle: 'medium', timeZone: 'America/Toronto' });
  return <section className="workspace-surface-section" aria-labelledby="home-policy-files">
    <SectionHeader id="home-policy-files" title={t.files} link={canStart ? undefined : { label: t.fileLink, target: fileList }} />
    {recentFiles.length ? <ul className="workspace-editorial-list" role="list">{recentFiles.map(file => <li className="workspace-editorial-row" key={file.id}>
      <div>
        <h3 className="workspace-editorial-title"><Link to={localeHref(policyFileHref(workspace.id, file.id), language)}>{file.title}</Link></h3>
        <p className="workspace-editorial-meta">{t.created}{' '}
          <time dateTime={new Date(file.createdAt).toISOString()}>{formatter.format(file.createdAt)}</time>
        </p>
      </div>
    </li>)}</ul> : <div className="workspace-surface-empty">
      <p>{t.noFiles}</p>
      {canStart && <Link to={`${fileList}#create-policy-file`}>{t.create}</Link>}
    </div>}
  </section>;
}

export default function WorkspaceHome({ loaderData: overview }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  return <section className="workspace-surface" aria-labelledby="workspace-home-title">
    <header className="workspace-surface-header"><div>
      <h1 id="workspace-home-title">{t.title}</h1>
      <p className="workspace-surface-description">{t.description}</p>
    </div></header>
    <div className="workspace-home-layout">
      <RecentFiles overview={overview} language={language} />
      <div className="workspace-home-rail">
        <RecentBriefings overview={overview} language={language} />
        <RecentWatch overview={overview} language={language} />
      </div>
    </div>
  </section>;
}
