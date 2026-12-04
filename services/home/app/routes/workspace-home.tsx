import { useId } from 'react';
import { data, Link } from 'react-router';
import { briefCheckTime } from '../../../../src/web/policy-brief';
import { readWorkspaceOverview, type RecentWorkspaceWatch } from '../../../../src/web/workspace-overview.server';
import { appEnv } from '../env.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { formatSavedBriefTime, savedBriefCopy } from '../saved-brief-copy';
import { policyFileHref, policyGazetteHref, policyWatchHref, savedBriefHref, workspaceBriefingsHref, workspaceFilesHref, workspaceWatchlistHref } from '../workspace-copy';
import { summarizeWorkspaceWatch, workspaceWatchCopy } from '../workspace-watch-copy';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/workspace-home';

const copy = {
  en: {
    title: 'Overview', description: 'Catch up on saved watch results and work across your policy files.',
    watch: 'Recent watch activity', watchLink: 'Open Watchlist', noWatched: 'No provisions or Gazette terms are being watched yet.',
    noChecks: 'No completed checks yet.', unreadable: 'No recent saved check results could be read.', partial: 'Some recent saved check results are unavailable.',
    briefings: 'Recent briefings', briefingLink: 'View all briefings', noBriefs: 'No briefings have been saved yet.',
    files: 'Recent policy files', fileLink: 'View all policy files', noFiles: 'No policy files yet.', create: 'Create a policy file', created: 'Created',
  },
  fr: {
    title: 'Aperçu', description: 'Consultez les résultats de veille enregistrés et les travaux dans vos dossiers.',
    watch: 'Activité récente de la veille', watchLink: 'Ouvrir la liste de veille', noWatched: 'Aucune disposition ni aucun terme de la Gazette n’est suivi pour le moment.',
    noChecks: 'Aucune vérification complète pour le moment.', unreadable: 'Aucun résultat récent enregistré n’a pu être lu.', partial: 'Certains résultats récents enregistrés sont indisponibles.',
    briefings: 'Notes de breffage récentes', briefingLink: 'Voir toutes les notes', noBriefs: 'Aucune note de breffage enregistrée pour le moment.',
    files: 'Dossiers récents', fileLink: 'Voir tous les dossiers', noFiles: 'Aucun dossier pour le moment.', create: 'Créer un dossier', created: 'Créé le',
  },
};

type Language = keyof typeof copy;
type Overview = Route.ComponentProps['loaderData'];

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const { user, database, headers } = await workspaceRequest(context.get(appEnv), request, url);
  try {
    return data(await readWorkspaceOverview(database, { userId: user.id, workspaceId: params.workspaceId }), { headers });
  } catch (error) {
    return workspaceReadError(error, headers);
  }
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

function RecentWatchRow({ entry, language, workspaceId }: { entry: RecentWorkspaceWatch; language: Language; workspaceId: string }) {
  const t = workspaceWatchCopy[language];
  const id = useId();
  const path = entry.kind === 'provision' ? policyWatchHref(workspaceId, entry.file.id) : policyGazetteHref(workspaceId, entry.file.id);
  return <li className="workspace-editorial-row">
    <div>
      <h3 className="workspace-editorial-title">
        <Link to={localeHref(path, language)} lang={entry.language} aria-describedby={id}>{entry.title}</Link>
      </h3>
      <p className="workspace-editorial-meta workspace-home-watch-meta" id={id}>
        <Link to={localeHref(policyFileHref(workspaceId, entry.file.id), language)}>{entry.file.title}</Link>
        <span>{t[entry.kind]} · {t[entry.language]}</span>
      </p>
    </div>
    <div className="workspace-home-watch-result">
      <p>{summarizeWorkspaceWatch(entry.result, t)}</p>
      <p className="workspace-editorial-meta">{t.checked}{' '}
        <time dateTime={entry.result.checkedAt}>{briefCheckTime(entry.result.checkedAt, language)}</time>
      </p>
    </div>
  </li>;
}

function RecentWatch({ overview, language }: { overview: Overview; language: Language }) {
  const { workspace, recentChecks, hasWatchedItems, hasSavedChecks, hasUnavailableChecks } = overview;
  const t = copy[language];
  const empty = hasSavedChecks ? t.unreadable : hasWatchedItems ? t.noChecks : t.noWatched;
  return <section className="workspace-home-watch workspace-surface-section" aria-labelledby="home-watch">
    <SectionHeader id="home-watch" title={t.watch} link={{ label: t.watchLink, target: localeHref(workspaceWatchlistHref(workspace.id), language) }} />
    {recentChecks.length ? <ul className="workspace-editorial-list" role="list">
      {recentChecks.map(entry => <RecentWatchRow key={JSON.stringify([entry.kind, entry.file.id, entry.id])} entry={entry} language={language} workspaceId={workspace.id} />)}
    </ul> : <p className="workspace-surface-empty">{empty}</p>}
    {recentChecks.length > 0 && hasUnavailableChecks && <p className="workspace-editorial-meta">{t.partial}</p>}
  </section>;
}

function RecentBriefings({ overview, language }: { overview: Overview; language: Language }) {
  const { workspace, recentBriefs } = overview;
  const t = copy[language];
  const briefCopy = savedBriefCopy[language];
  return <section className="workspace-surface-section" aria-labelledby="home-briefings">
    <SectionHeader id="home-briefings" title={t.briefings} link={{ label: t.briefingLink, target: localeHref(workspaceBriefingsHref(workspace.id), language) }} />
    {recentBriefs.length ? <ul className="workspace-editorial-list" role="list">{recentBriefs.map(brief => {
      const timestamp = formatSavedBriefTime(brief.savedAt, language);
      const href = localeHref(savedBriefHref(workspace.id, brief.fileId, brief.id), language);
      return <li className="workspace-editorial-row" key={JSON.stringify([brief.fileId, brief.id])}>
        <div>
          <h3 className="workspace-editorial-title">
            <Link to={href} aria-label={`${brief.title} · ${timestamp} · ${briefCopy[brief.language]}`}>{brief.title}</Link>
          </h3>
          <p className="workspace-editorial-meta">
            <time dateTime={new Date(brief.savedAt).toISOString()}>{timestamp}</time> · {briefCopy.authorship(brief.author)} · {briefCopy[brief.language]}
          </p>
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
      <RecentWatch overview={overview} language={language} />
      <div className="workspace-home-rail">
        <RecentBriefings overview={overview} language={language} />
        <RecentFiles overview={overview} language={language} />
      </div>
    </div>
  </section>;
}
