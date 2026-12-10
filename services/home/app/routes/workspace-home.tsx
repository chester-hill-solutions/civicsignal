import { Suspense, useEffect, useId, useRef, useState } from 'react';
import { Await, data, Link, redirect, useLocation, useNavigation } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { briefCheckTime } from '../../../../src/web/policy-brief';
import { markVisited, readWorkspaceOverview, type RecentWorkspaceWatch } from '../../../../src/web/workspace-overview.server';
import { appEnv } from '../env.server';
import { SectionHeader } from '../../components/ui/section-header';
import { StatusBadge } from '../../components/ui/status-badge';
import { WorkspaceEmpty } from '../../components/ui/workspace-empty';
import { watchStateTone } from '../workspace-state';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { workspaceGazetteRequest } from '../workspace-gazette.server';
import { savedBriefCopy } from '../saved-brief-copy';
import { policyFileHref, policyGazetteHref, policyWatchHref, savedBriefHref, workspaceBriefingsHref, workspaceFilesHref, workspaceWatchlistHref } from '../workspace-paths';
import { summarizeWorkspaceWatch, workspaceWatchCopy } from '../workspace-watch-copy';
import { liveOverviewCopy, liveNowSession, workspaceLiveHref } from '../workspace-copy';
import { loadCalendarLive } from '../calendar-live.server';

import { readWorkspaceForm, workspaceReadError } from '../workspace.server';
import { featureState, resolvedWorkspace, workspaceGate } from '../middleware.server';
import type { Route } from './+types/workspace-home';

const copy = {
  en: {
    title: 'Overview', description: 'Catch up on what changed and what needs you across your policy files.',
    inbox: 'Activity', reviewed: 'Reviewed', reviewing: 'Marking…', markedReviewed: 'Marked as reviewed.',
    firstVisit: 'First visit', firstVisitDetail: 'No earlier visit to compare.',
    loadingActivity: 'Loading activity…', activityUnavailable: 'Activity could not load.', retry: 'Retry',
    newSince: (total: number) => total === 0 ? 'Nothing new since your last visit'
      : total === 1 ? '1 new since your last visit' : `${total} new since your last visit`,
    newBreakdown: (counts: { checks: number; briefs: number; files: number }) => [
      counts.checks ? `${counts.checks} ${counts.checks === 1 ? 'check' : 'checks'}` : null,
      counts.briefs ? `${counts.briefs} ${counts.briefs === 1 ? 'brief' : 'briefs'}` : null,
      counts.files ? `${counts.files} ${counts.files === 1 ? 'file' : 'files'}` : null,
    ].filter(Boolean).join(' · '),
    needAction: (count: number) => count === 1 ? '1 item needs action' : `${count} items need action`,
    flagged: (count: number) => count === 1 ? '1 flagged item' : `${count} flagged items`,
    draftBriefs: (count: number) => count === 1 ? '1 draft brief' : `${count} draft briefs`,
    watch: 'Recently updated', watchLink: 'Open Watchlist', noWatched: 'No watch entries are saved yet.',
    noChecks: 'No completed checks yet.', noChecksUnavailable: 'No completed checks can run while Gazette checks are unavailable.',
    unreadable: 'No recent saved check results could be read.', partial: 'Some recent saved check results are unavailable.',
    watchSummary: (count: number, flags: number, available: boolean) => `${count} saved${flags ? ` · ${flags} flagged` : ''} · ${available ? 'checks available' : 'checks unavailable'}`,
    loadingWatch: 'Loading recent checks…', watchUnavailable: 'Recent checks could not load.',
    briefings: 'Recent briefings', briefingLink: 'View all briefings', noBriefs: 'No briefings have been saved yet.',
    draftAttention: (count: number) => count === 1 ? '1 draft brief needs attention' : `${count} draft briefs need attention`,
    loadingBriefs: 'Loading recent briefings…', briefsUnavailable: 'Recent briefings could not load.',
    files: 'Recent policy files', fileLink: 'View all policy files', noFiles: 'No policy files yet.', create: 'Create a policy file', created: 'Created',
    loadingFiles: 'Loading recent policy files…', filesUnavailable: 'Recent policy files could not load.',
  },
  fr: {
    title: 'Aperçu', description: 'Rattrapez ce qui a changé et ce qui vous attend dans vos dossiers.',
    inbox: 'Activité', reviewed: 'Examiné', reviewing: 'En cours…', markedReviewed: 'Marqué comme examiné.',
    firstVisit: 'Première visite', firstVisitDetail: 'Aucune visite antérieure à comparer.',
    loadingActivity: 'Chargement de l’activité…', activityUnavailable: 'L’activité n’a pas pu être chargée.', retry: 'Réessayer',
    newSince: (total: number) => total === 0 ? 'Rien de nouveau depuis votre dernière visite'
      : total === 1 ? '1 nouveauté depuis votre dernière visite' : `${total} nouveautés depuis votre dernière visite`,
    newBreakdown: (counts: { checks: number; briefs: number; files: number }) => [
      counts.checks ? `${counts.checks} ${counts.checks === 1 ? 'vérification' : 'vérifications'}` : null,
      counts.briefs ? `${counts.briefs} ${counts.briefs === 1 ? 'note' : 'notes'}` : null,
      counts.files ? `${counts.files} ${counts.files === 1 ? 'dossier' : 'dossiers'}` : null,
    ].filter(Boolean).join(' · '),
    needAction: (count: number) => count === 1 ? '1 élément à traiter' : `${count} éléments à traiter`,
    flagged: (count: number) => count === 1 ? '1 élément signalé' : `${count} éléments signalés`,
    draftBriefs: (count: number) => count === 1 ? '1 note en brouillon' : `${count} notes en brouillon`,
    watch: 'Mis à jour récemment', watchLink: 'Ouvrir la liste de veille', noWatched: 'Aucune entrée de veille n’est enregistrée pour le moment.',
    noChecks: 'Aucune vérification complète pour le moment.', noChecksUnavailable: 'Aucune vérification complète ne peut être exécutée tant que les vérifications de la Gazette sont indisponibles.',
    unreadable: 'Aucun résultat récent enregistré n’a pu être lu.', partial: 'Certains résultats récents enregistrés sont indisponibles.',
    watchSummary: (count: number, flags: number, available: boolean) => `${count} enregistrées${flags ? ` · ${flags} signalées` : ''} · ${available ? 'vérifications disponibles' : 'vérifications indisponibles'}`,
    loadingWatch: 'Chargement des vérifications récentes…', watchUnavailable: 'Les vérifications récentes n’ont pas pu être chargées.',
    briefings: 'Notes de breffage récentes', briefingLink: 'Voir toutes les notes', noBriefs: 'Aucune note de breffage enregistrée pour le moment.',
    draftAttention: (count: number) => count === 1 ? '1 note en brouillon à revoir' : `${count} notes en brouillon à revoir`,
    loadingBriefs: 'Chargement des notes récentes…', briefsUnavailable: 'Les notes récentes n’ont pas pu être chargées.',
    files: 'Dossiers récents', fileLink: 'Voir tous les dossiers', noFiles: 'Aucun dossier pour le moment.', create: 'Créer un dossier', created: 'Créé le',
    loadingFiles: 'Chargement des dossiers récents…', filesUnavailable: 'Les dossiers récents n’ont pas pu être chargés.',
  },
};

type Language = keyof typeof copy;
type Overview = Route.ComponentProps['loaderData'];
type Deferred = Overview['deferred'];
type Workspace = Overview['workspace'];

export async function loader({ context }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const { headers } = gate;
  try {
    const env = context.get(appEnv);
    const gazetteAvailable = Boolean(workspaceGazetteRequest(env, gate.workspaceId));
    // Workspace access and the visit baseline are awaited; every list and count
    // streams from the shared batch so a slow secondary read cannot block first paint.
    const overview = await readWorkspaceOverview(gate.database, { userId: gate.userId, workspaceId: gate.workspaceId },
      { gazetteAvailable }, resolvedWorkspace(gate));
    // The "Live now" entry is a positive affordance only: it streams beside the
    // overview batch, and a denied gate, preview off, unavailable feed or stale
    // signal all resolve to unavailable, which renders nothing.
    const live = featureState(context, 'workspace.parlvu').allowed && env.PARLVU_PREVIEW === 'on'
      ? loadCalendarLive(env)
      : Promise.resolve({ state: 'unavailable' } as const);
    return data({
      workspace: overview.workspace, gazetteAvailable: overview.gazetteAvailable,
      visitBaseline: overview.visitBaseline, deferred: { ...overview.deferred, live },
    }, { headers });
  } catch (error) {
    return workspaceReadError(error, headers);
  }
}

export async function action({ context, request, url }: Route.ActionArgs) {
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const gate = workspaceGate(context);
  const { headers, database } = gate;
  let form: FormData;
  try { form = await readWorkspaceForm(request); }
  catch (error) {
    const status = error instanceof RequestInputError ? error.status : 400;
    return data(null, { status, headers });
  }
  // Only the Reviewed action moves the visit baseline; a page load never does.
  if (form.get('intent') !== 'review') return data(null, { status: 400, headers });
  try {
    // The write keeps its own requireWorkspace; only the extra auth call is gone.
    await markVisited(database, { userId: gate.userId, workspaceId: gate.workspaceId }, new Date().toISOString());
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

// Streaming placeholders reserve height and say what is loading; the text is polite,
// not assertive, because a secondary panel arriving late is not an emergency.
function PanelLoading({ message }: { message: string }) {
  return <div className="workspace-home-panel-loading" aria-live="polite">
    <p>{message}</p>
    <span className="workspace-home-skeleton" aria-hidden="true" />
    <span className="workspace-home-skeleton" aria-hidden="true" />
  </div>;
}

function PanelError({ message, retry }: { message: string; retry: string }) {
  const location = useLocation();
  return <div className="workspace-home-panel-error" role="alert">
    <p>{message}</p>
    <a href={`${location.pathname}${location.search}`}>{retry}</a>
  </div>;
}

// The live read is secondary, so it streams: the entry appears only after the
// API confirms a fresh live session, and nothing renders for offline, stale or
// unavailable reads. The polite fallback reserves no space and says what it is
// checking.
function LiveNow({ live, workspace, language }: {
  live: Deferred['live']; workspace: Workspace; language: Language;
}) {
  const t = liveOverviewCopy[language];
  return <Suspense fallback={<p className="workspace-home-live-loading" aria-live="polite">{t.loading}</p>}>
    <Await resolve={live} errorElement={null}>
      {status => {
        const session = liveNowSession(status);
        return session ? <section className="workspace-home-live" aria-labelledby="home-live">
          <h2 id="home-live">{t.liveNow}</h2>
          <p className="workspace-home-live-title">{session.title}</p>
          <p className="workspace-home-live-detail">{t.detail}</p>
          <Link className="workspace-home-live-link" to={workspaceLiveHref(workspace.id, session.id, language)}>{t.watch}</Link>
        </section> : null;
      }}
    </Await>
  </Suspense>;
}

function InboxStrip({ inbox, visitBaseline, workspace, language }: {
  inbox: Deferred['inbox']; visitBaseline: string | null; workspace: Workspace; language: Language;
}) {
  const t = copy[language];
  const navigation = useNavigation();
  const reviewing = navigation.state !== 'idle' && navigation.formData?.get('intent') === 'review';
  const [announced, setAnnounced] = useState(false);
  const wasReviewing = useRef(false);
  useEffect(() => {
    // Announce only the transition back to idle after a Reviewed submission;
    // the region starts empty so a first paint never announces anything.
    if (reviewing) setAnnounced(false);
    else if (wasReviewing.current) setAnnounced(true);
    wasReviewing.current = reviewing;
  }, [reviewing]);
  const watchlist = localeHref(workspaceWatchlistHref(workspace.id), language);
  const briefings = localeHref(workspaceBriefingsHref(workspace.id), language);
  return <section className="workspace-home-inbox" aria-labelledby="home-inbox">
    <div className="workspace-home-inbox-head">
      <h2 id="home-inbox">{t.inbox}</h2>
      <form method="post" className="workspace-home-review">
        <input type="hidden" name="intent" value="review" />
        <button type="submit" disabled={reviewing}>{reviewing ? t.reviewing : t.reviewed}</button>
      </form>
    </div>
    {visitBaseline === null && <p className="workspace-home-inbox-baseline">
      <strong>{t.firstVisit}</strong> <span>{t.firstVisitDetail}</span>
    </p>}
    <Suspense fallback={<p className="workspace-home-inbox-loading" aria-live="polite">{t.loadingActivity}</p>}>
      <Await resolve={inbox} errorElement={<PanelError message={t.activityUnavailable} retry={t.retry} />}>
        {activity => {
          const fresh = activity.newSinceVisit.checks + activity.newSinceVisit.briefs + activity.newSinceVisit.files;
          const urgent = activity.flagCount + activity.draftBriefCount;
          return <>
            {visitBaseline !== null && <p className="workspace-home-inbox-new">
              {t.newSince(fresh)}
              {fresh > 0 && <span className="workspace-home-inbox-breakdown"> · {t.newBreakdown(activity.newSinceVisit)}</span>}
            </p>}
            {urgent > 0 && <p className="workspace-home-inbox-action">
              <span>{t.needAction(urgent)}</span>
              {activity.flagCount > 0 && <Link to={watchlist}>{t.flagged(activity.flagCount)}</Link>}
              {activity.draftBriefCount > 0 && <Link to={briefings}>{t.draftBriefs(activity.draftBriefCount)}</Link>}
            </p>}
          </>;
        }}
      </Await>
    </Suspense>
    <p className="sr-only" aria-live="polite">{announced ? t.markedReviewed : ''}</p>
  </section>;
}

type RecentWatchOverview = {
  recentChecks: RecentWorkspaceWatch[]; hasWatchedItems: boolean; hasUnavailableChecks: boolean; gazetteAvailable: boolean;
};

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
        <StatusBadge tone={watchStateTone[entry.state]}>{stateLabel}</StatusBadge>{' · '}
        {t.checked}{' '}
        <time dateTime={entry.result.checkedAt}>{briefCheckTime(entry.result.checkedAt, language)}</time>
      </p>
    </div>
  </li>;
}

function RecentWatch({ checks, inbox, gazetteAvailable, workspace, language }: {
  checks: Deferred['checks']; inbox: Deferred['inbox']; gazetteAvailable: boolean; workspace: Workspace; language: Language;
}) {
  const t = copy[language];
  return <section className="workspace-home-watch workspace-surface-section" aria-labelledby="home-updated">
    <SectionHeader id="home-updated" title={t.watch}
      action={<Link to={localeHref(workspaceWatchlistHref(workspace.id), language)}>{t.watchLink}</Link>} />
    <Suspense fallback={<PanelLoading message={t.loadingWatch} />}>
      <Await resolve={inbox} errorElement={<PanelError message={t.watchUnavailable} retry={t.retry} />}>
        {activity => <>
          <p className="workspace-watch-summary">{t.watchSummary(activity.watchCount, activity.flagCount, gazetteAvailable)}</p>
          <Suspense fallback={<PanelLoading message={t.loadingWatch} />}>
            <Await resolve={checks} errorElement={<PanelError message={t.watchUnavailable} retry={t.retry} />}>
              {recentChecks => {
                const signals = {
                  recentChecks, hasWatchedItems: activity.hasWatchedItems,
                  hasUnavailableChecks: activity.hasUnavailableChecks, gazetteAvailable,
                };
                const empty = recentWatchEmptyState(signals);
                return <>
                  {recentChecks.length ? <ul className="workspace-editorial-list" role="list">
                    {recentChecks.map(entry => <RecentWatchRow key={JSON.stringify([entry.kind, entry.file.id, entry.id])}
                      entry={entry} language={language} workspaceId={workspace.id} gazetteAvailable={gazetteAvailable} />)}
                  </ul> : empty && <WorkspaceEmpty title={t[empty]} />}
                  {recentWatchShowsPartial(signals) && <p className="workspace-editorial-meta">{t.partial}</p>}
                </>;
              }}
            </Await>
          </Suspense>
        </>}
      </Await>
    </Suspense>
  </section>;
}

function RecentBriefings({ briefs, inbox, workspace, language }: {
  briefs: Deferred['briefs']; inbox: Deferred['inbox']; workspace: Workspace; language: Language;
}) {
  const t = copy[language];
  const briefCopy = savedBriefCopy[language];
  const briefings = localeHref(workspaceBriefingsHref(workspace.id), language);
  return <section className="workspace-surface-section" aria-labelledby="home-briefings">
    <SectionHeader id="home-briefings" title={t.briefings} action={<Link to={briefings}>{t.briefingLink}</Link>} />
    <Suspense fallback={null}>
      <Await resolve={inbox} errorElement={<PanelError message={t.briefsUnavailable} retry={t.retry} />}>
        {activity => activity.draftBriefCount > 0
          ? <p className="workspace-home-brief-drafts"><Link to={briefings}>{t.draftAttention(activity.draftBriefCount)}</Link></p>
          : null}
      </Await>
    </Suspense>
    <Suspense fallback={<PanelLoading message={t.loadingBriefs} />}>
      <Await resolve={briefs} errorElement={<PanelError message={t.briefsUnavailable} retry={t.retry} />}>
        {recentBriefs => recentBriefs.length ? <ul className="workspace-editorial-list" role="list">{recentBriefs.map(brief => {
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
        })}</ul> : <WorkspaceEmpty title={t.noBriefs} />}
      </Await>
    </Suspense>
  </section>;
}

function RecentFiles({ files, workspace, language }: {
  files: Deferred['files']; workspace: Workspace; language: Language;
}) {
  const t = copy[language];
  const fileList = localeHref(workspaceFilesHref(workspace.id), language);
  const formatter = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', { dateStyle: 'medium', timeZone: 'America/Toronto' });
  return <section className="workspace-surface-section" aria-labelledby="home-policy-files">
    <SectionHeader id="home-policy-files" title={t.files} action={<Link to={fileList}>{t.fileLink}</Link>} />
    <Suspense fallback={<PanelLoading message={t.loadingFiles} />}>
      <Await resolve={files} errorElement={<PanelError message={t.filesUnavailable} retry={t.retry} />}>
        {recentFiles => recentFiles.length ? <ul className="workspace-editorial-list" role="list">{recentFiles.map(file => <li className="workspace-editorial-row" key={file.id}>
          <div>
            <h3 className="workspace-editorial-title"><Link to={localeHref(policyFileHref(workspace.id, file.id), language)}>{file.title}</Link></h3>
            <p className="workspace-editorial-meta">{t.created}{' '}
              <time dateTime={new Date(file.createdAt).toISOString()}>{formatter.format(file.createdAt)}</time>
            </p>
          </div>
        </li>)}</ul> : <WorkspaceEmpty title={t.noFiles}
          action={workspace.canWritePolicy ? <Link to={`${fileList}#create-policy-file`}>{t.create}</Link> : undefined} />}
      </Await>
    </Suspense>
  </section>;
}

export default function WorkspaceHome({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  const { workspace, gazetteAvailable, visitBaseline, deferred } = loaderData;
  return <section className="workspace-surface" aria-labelledby="workspace-home-title">
    <header className="workspace-surface-header"><div>
      <h1 id="workspace-home-title">{t.title}</h1>
      <p className="workspace-surface-description">{t.description}</p>
    </div></header>
    <LiveNow live={deferred.live} workspace={workspace} language={language} />
    <InboxStrip inbox={deferred.inbox} visitBaseline={visitBaseline} workspace={workspace} language={language} />
    <div className="workspace-home-layout">
      <RecentFiles files={deferred.files} workspace={workspace} language={language} />
      <div className="workspace-home-rail">
        <RecentBriefings briefs={deferred.briefs} inbox={deferred.inbox} workspace={workspace} language={language} />
        <RecentWatch checks={deferred.checks} inbox={deferred.inbox} gazetteAvailable={gazetteAvailable} workspace={workspace} language={language} />
      </div>
    </div>
  </section>;
}
