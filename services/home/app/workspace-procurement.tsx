import { useLoaderData, useLocation, useRouteError } from 'react-router';
import { watchActionDisplay, type WatchView, type WatchViewItem } from '../../../src/procurement/chain';
import {
  isProcurementRecordTarget, procurementBriefAddHref, procurementCatalogueHref, procurementLangHref,
  procurementSourceLink, procurementWorkspaceIdFromPath, procurementWorkspaceViewHref, safeProcurementReturnTo,
  type ProcurementWorkspaceView,
} from '../../../src/procurement/gate';
import { procurementStoreStateFromError, unreadWatchItems, watchEmptyState } from '../../../src/procurement/workspace';
import { SectionHeader } from '../components/ui/section-header';
import { WorkspaceEmpty } from '../components/ui/workspace-empty';
import { useAppLanguage } from './root';
import { watchTime } from './watch-state-copy';
import './procurement.css';

const copy = {
  en: {
    title: 'Since your last visit',
    firstVisitTitle: 'Your watch starts here',
    firstVisitNote: 'Reviewed sets the baseline.',
    firstVisitSince: 'Watch start',
    alertsTitle: 'In-app alerts',
    description: 'Changes since your last review. Needs action today first.',
    needsActionToday: 'Needs action today',
    thisWeek: 'This week',
    unread: 'unread',
    reviewed: 'Reviewed',
    since: 'Since',
    lastReviewed: 'Last reviewed',
    reviewedAt: 'Reviewed',
    noChanges: 'No changes since your last review.',
    noOrgChanges: 'No changes for this organization in the last 7 days.',
    noUnread: 'No unread alerts.',
    nothingWatched: 'You’re not watching anything yet.',
    nothingWatchedNote: 'Watch a chain from its record to see it here.',
    organizationFallback: 'Organization',
    watched: 'watched',
    alerts: 'In-app alerts',
    organization: 'Organization watch',
    brief: 'Create a cited brief',
    findChain: 'Find a chain',
    addToBrief: 'Add to brief',
    addToBriefLabel: (title: string) => `Add “${title}” to a brief`,
    back: 'Back to the record',
    unwatch: 'Stop watching',
    actBy: 'Act by',
    noAction: 'No action',
    source: 'Source',
    viewSource: 'View source',
    scope: 'Scope',
    navLabel: 'Procurement watch views',
    contextLabel: 'Watch context',
    pursuitScope: 'Pursuit watch',
    organizationScope: 'Organization watch',
    baseline: 'Baseline',
    baselineNote: 'Reviewed moves the baseline to now. It does not delete This week.',
    whatCounts: 'What counts',
    whatCountsNote: 'New, changed, planned, ACAN and awarded chains since your last review. The watch is in-app only in M1.',
    watch: 'Watch',
    events: { new: 'New', changed: 'Changed', planned: 'Planned', acan: 'ACAN', awarded: 'Awarded' },
    store: {
      capability: 'Procurement watch',
      title: 'Procurement watch is unavailable',
      notConnected: 'The procurement store is unreachable right now. Nothing from your watch was deleted, and no saved selection was changed.',
      notMigrated: 'The procurement store is not set up in this deployment, so there is no procurement data here yet. Nothing from your watch was deleted.',
      generic: 'Procurement could not be loaded. Try again. If it keeps failing, your saved watch may not be up to date.',
      retry: 'Try again',
      actions: 'Actions that should work',
      watchHome: 'Procurement watch',
      alerts: 'In-app alerts',
      organization: 'Organization watch',
      brief: 'Create a cited brief',
      sourceRecord: 'Open the record you came from',
      sourceCanadaBuys: 'Open CanadaBuys',
      findChain: 'Find a chain in the public catalogue',
      sourceRecordNote: 'Official source: the record you came from.',
      sourceCanadaBuysNote: 'Official source: CanadaBuys.',
    },
  },
  fr: {
    title: 'Depuis votre dernière visite',
    firstVisitTitle: 'Votre veille commence ici',
    firstVisitNote: 'Examiné établit la base.',
    firstVisitSince: 'Début de la veille',
    alertsTitle: 'Alertes dans l’application',
    description: 'Changements depuis votre dernier examen. L’action du jour d’abord.',
    needsActionToday: 'À traiter aujourd’hui',
    thisWeek: 'Cette semaine',
    unread: 'non lus',
    reviewed: 'Examiné',
    since: 'Depuis',
    lastReviewed: 'Dernier examen',
    reviewedAt: 'Examiné',
    noChanges: 'Aucun changement depuis votre dernier examen.',
    noOrgChanges: 'Aucun changement pour cette organisation au cours des 7 derniers jours.',
    noUnread: 'Aucune alerte non lue.',
    nothingWatched: 'Vous ne suivez rien pour le moment.',
    nothingWatchedNote: 'Suivez une chaîne depuis sa fiche pour la voir ici.',
    organizationFallback: 'Organisation',
    watched: 'suivies',
    alerts: 'Alertes dans l’application',
    organization: 'Veille de l’organisation',
    brief: 'Créer une note citée',
    findChain: 'Trouver une chaîne',
    addToBrief: 'Ajouter à la note',
    addToBriefLabel: (title: string) => `Ajouter « ${title} » à une note`,
    back: 'Retour à la fiche',
    unwatch: 'Cesser de suivre',
    actBy: 'À traiter avant le',
    noAction: 'Aucune action',
    source: 'Source',
    viewSource: 'Voir la source',
    scope: 'Portée',
    navLabel: 'Vues de la veille des approvisionnements',
    contextLabel: 'Contexte de la veille',
    pursuitScope: 'Veille de poursuite',
    organizationScope: 'Veille de l’organisation',
    baseline: 'Base',
    baselineNote: 'Examiné déplace la base à maintenant. Cela ne supprime pas Cette semaine.',
    whatCounts: 'Ce qui compte',
    whatCountsNote: 'Chaînes nouvelles, modifiées, prévues, PAC et attribuées depuis votre dernier examen. La veille est intégrée à l’application dans la M1.',
    watch: 'Suivre',
    events: { new: 'Nouveau', changed: 'Modifié', planned: 'Prévu', acan: 'PAC', awarded: 'Attribué' },
    store: {
      capability: 'Veille des approvisionnements',
      title: 'La veille des approvisionnements est indisponible',
      notConnected: 'Le stockage des approvisionnements est injoignable pour le moment. Rien de votre veille n’a été supprimé et aucune sélection enregistrée n’a été modifiée.',
      notMigrated: 'Le stockage des approvisionnements n’est pas configuré dans ce déploiement : aucune donnée d’approvisionnement n’existe encore ici. Rien de votre veille n’a été supprimé.',
      generic: 'Les approvisionnements n’ont pas pu être chargés. Réessayez. Si l’échec persiste, votre veille enregistrée peut ne pas être à jour.',
      retry: 'Réessayer',
      actions: 'Actions qui devraient fonctionner',
      watchHome: 'Veille des approvisionnements',
      alerts: 'Alertes dans l’application',
      organization: 'Veille de l’organisation',
      brief: 'Créer une note citée',
      sourceRecord: 'Ouvrir la fiche d’où vous venez',
      sourceCanadaBuys: 'Ouvrir CanadaBuys',
      findChain: 'Trouver une chaîne dans le catalogue public',
      sourceRecordNote: 'Source officielle : la fiche d’où vous venez.',
      sourceCanadaBuysNote: 'Source officielle : CanadaBuys.',
    },
  },
} as const;

type Scope = 'pursuit' | 'alerts' | 'organization';
type Copy = typeof copy.en | typeof copy.fr;

function isToday(item: WatchViewItem) {
  return item.action.verdict === 'yes' || item.action.verdict === 'caution';
}

function emptyMessage(state: ReturnType<typeof watchEmptyState>, scope: Scope, t: Copy): string | null {
  if (state === 'nothing-watched') return t.nothingWatched;
  if (state === 'no-unread') return t.noUnread;
  if (state === 'no-changes') return scope === 'organization' ? t.noOrgChanges : t.noChanges;
  return null;
}

function WatchRow({ item, lang, t, canUnwatch, workspaceId, returnTo }: {
  item: WatchViewItem; lang: 'en' | 'fr'; t: Copy; canUnwatch: boolean;
  workspaceId: string; returnTo: string | null;
}) {
  const title = item.title[lang] ?? item.title.en;
  const display = watchActionDisplay(item.action, lang, t.noAction);
  const briefHref = procurementBriefAddHref(workspaceId, item.chainId, { lang, returnTo });
  return <article className={`proc-watch-row ${item.unread ? 'is-unread' : 'is-read'}`}>
    <span className="proc-watch-unread" aria-hidden="true" />
    <div className="proc-watch-body">
      <div className="proc-watch-line">
        <span className="proc-watch-event">{t.events[item.event]}</span>
        <a className="proc-watch-titlelink" href={item.url}>{title}</a>
        {item.unread && <span className="proc-watch-new">{t.events.new}</span>}
      </div>
      <p className="proc-watch-action">{display.label}{' '}
        <a className="proc-watch-source" href={item.citation.url ?? item.citation.receipt.sourceUrl}
          aria-label={`${t.viewSource}: ${title}`}>{t.source} ↗</a>
      </p>
      <div className="proc-watch-rowactions">
        <a className="proc-watch-brief" href={briefHref} aria-label={t.addToBriefLabel(title)}>{t.addToBrief}</a>
        {canUnwatch && <form method="post">
          <input type="hidden" name="intent" value="unwatch" />
          <input type="hidden" name="chainId" value={item.chainId} />
          <button className="proc-watch-unwatch" type="submit">{t.unwatch}</button>
        </form>}
      </div>
    </div>
    {display.deadline && <div className="proc-watch-side">
      <span className="proc-watch-act">{t.actBy} {watchTime(display.deadline, lang)}</span>
      {display.daysLeft != null && <span className={'proc-watch-days ' + (display.daysLeft <= 7 ? 'is-warn' : '')}>{display.daysLeft} {lang === 'fr' ? 'jours' : 'days'}</span>}
    </div>}
  </article>;
}

function WatchGroup({ id, title, items, lang, t, canUnwatch, workspaceId, returnTo }: {
  id: string; title: string; items: WatchViewItem[]; lang: 'en' | 'fr'; t: Copy; canUnwatch: boolean;
  workspaceId: string; returnTo: string | null;
}) {
  if (items.length === 0) return null;
  return <section className="proc-watch-group" aria-labelledby={id}>
    <SectionHeader id={id} title={title} count={<>· {items.length}</>} />
    {items.map(item => <WatchRow key={item.chainId + ':' + item.changedAt} item={item} lang={lang} t={t}
      canUnwatch={canUnwatch} workspaceId={workspaceId} returnTo={returnTo} />)}
  </section>;
}

export function ProcurementWatchPage({ view, lang, workspaceId, returnTo, scope }: {
  view: WatchView; lang: 'en' | 'fr'; workspaceId: string; returnTo: string | null; scope: Scope;
}) {
  const t = copy[lang];
  const href = (target: ProcurementWorkspaceView) => procurementWorkspaceViewHref(workspaceId, target, { lang, returnTo });
  const currentView: ProcurementWorkspaceView = scope === 'alerts' ? 'alerts'
    : scope === 'organization' ? 'organization' : 'watch';
  const catalogueHref = procurementCatalogueHref({ lang, from: href(currentView) });
  const organizationLabel = view.organizationLabel?.[lang] ?? view.organizationLabel?.en ?? t.organizationFallback;
  // Pursuit without a review uses the open sentinel '0000-01-01' as its window start;
  // that is not a date to print as "Jan 1, 1". Say this is the first visit instead.
  const firstVisit = !view.reviewedAt && view.since === '0000-01-01';
  const heading = scope === 'alerts' ? t.alertsTitle
    : scope === 'organization' ? t.thisWeek + ' · ' + organizationLabel
      : firstVisit ? t.firstVisitTitle : t.title;
  // Alerts are unread-only by contract. Filter again at the surface so a read
  // row can never reappear in the alerts UI, whatever the loader returned.
  const items = scope === 'alerts' ? unreadWatchItems(view) : view.items;
  const emptyState = watchEmptyState({
    scope: scope === 'organization' ? 'organization' : 'pursuit',
    itemCount: items.length, unreadCount: view.unreadCount, watchedCount: view.watchedCount,
    unreadOnly: scope === 'alerts',
  });
  const today = scope === 'pursuit' ? items.filter(isToday) : [];
  const week = scope === 'pursuit' ? items.filter(item => !isToday(item)) : items;
  const reviewed = view.reviewedAt ? watchTime(view.reviewedAt, lang) : null;
  const canUnwatch = scope !== 'organization';
  // returnTo is also '/', a workspace path or an anchor; "Back to the record"
  // only makes sense when it really is a record. The other view links keep it.
  const backHref = isProcurementRecordTarget(returnTo) ? procurementLangHref(returnTo, lang) : null;
  return <div className="proc-watch-page" lang={lang}>
    <div className="proc-watch-grid">
      <div className="proc-watch-main">
        <header className="proc-watch-head">
          <div>
            <h1 className="proc-watch-title">{heading}</h1>
            <p className="proc-watch-sub">
              <strong className="proc-watch-count">{view.unreadCount}</strong> {t.unread}
              <span aria-hidden="true">·</span>
              {firstVisit
                ? <span>{t.firstVisitNote}</span>
                : <span>{t.since} {watchTime(view.since, lang)}</span>}
              {reviewed && <><span aria-hidden="true">·</span><span>{t.reviewedAt} {reviewed}</span></>}
            </p>
          </div>
          <div className="proc-watch-head-actions">
            <a className="proc-btn proc-watch-find" href={catalogueHref}>{t.findChain}</a>
            <form method="post">
              <input type="hidden" name="intent" value="review" />
              <button className="proc-btn proc-watch-reviewed" type="submit">{t.reviewed}</button>
            </form>
          </div>
        </header>
        {emptyState === 'has-items'
          ? <>
            <WatchGroup id="proc-watch-today" title={scope === 'pursuit' ? t.needsActionToday : scope === 'alerts' ? t.alertsTitle : t.thisWeek}
              items={scope === 'pursuit' ? today : week} lang={lang} t={t} canUnwatch={canUnwatch}
              workspaceId={workspaceId} returnTo={returnTo} />
            {scope === 'pursuit' && <WatchGroup id="proc-watch-week" title={t.thisWeek} items={week} lang={lang} t={t}
              canUnwatch={canUnwatch} workspaceId={workspaceId} returnTo={returnTo} />}
          </>
          : <div data-watch-empty-state={emptyState}>
            <WorkspaceEmpty title={emptyMessage(emptyState, scope, t)}
              description={emptyState === 'nothing-watched' ? t.nothingWatchedNote : undefined}
              action={<a className="proc-btn proc-btn--primary proc-watch-find-empty" href={catalogueHref}>{t.findChain}</a>} />
          </div>}
        <nav className="proc-watch-nav" aria-label={t.navLabel}>
          <a href={href('watch')} aria-current={currentView === 'watch' ? 'page' : undefined}>{t.pursuitScope}</a>
          <a href={href('alerts')} aria-current={currentView === 'alerts' ? 'page' : undefined}>{t.alerts}</a>
          <a href={href('organization')} aria-current={currentView === 'organization' ? 'page' : undefined}>{t.organization}</a>
          <a href={href('brief')}>{t.brief}</a>
          <a href={catalogueHref}>{t.findChain}</a>
          {backHref && <a href={backHref}>{t.back}</a>}
        </nav>
      </div>

      <aside className="proc-watch-rail" aria-label={t.contextLabel}>
        <div className="proc-watch-card proc-watch-card--first">
          <h2>{t.scope}</h2>
          <div className="proc-watch-item"><span className="proc-name">{scope === 'organization' ? t.organizationScope : t.pursuitScope}</span><span className="proc-state">{scope === 'organization' ? organizationLabel : `${view.watchedCount} ${t.watched}`}</span></div>
          <div className="proc-watch-item"><span className="proc-name">{t.since}</span><span className="proc-state">{firstVisit ? t.firstVisitSince : watchTime(view.since, lang)}</span></div>
          <div className="proc-watch-item"><span className="proc-name">{t.lastReviewed}</span><span className="proc-state">{reviewed ?? '—'}</span></div>
        </div>
        <div className="proc-watch-card">
          <h2>{t.baseline}</h2>
          <p className="proc-watch-railnote">{t.baselineNote}</p>
        </div>
        <div className="proc-watch-card">
          <h2>{t.whatCounts}</h2>
          <p className="proc-watch-railnote">{t.whatCountsNote}</p>
        </div>
      </aside>
    </div>
  </div>;
}

/** The one route module serves every watch scope, so the scope comes from the loader, never a prop. */
export function ProcurementWatchRoute() {
  const data = useLoaderData<{
    view: WatchView; lang: 'en' | 'fr'; workspaceId: string; returnTo: string | null; scope: string;
  }>();
  const scope: Scope = data.scope === 'alerts' || data.scope === 'organization' ? data.scope : 'pursuit';
  return <ProcurementWatchPage view={data.view} lang={data.lang} workspaceId={data.workspaceId} returnTo={data.returnTo} scope={scope} />;
}

/**
 * The procurement truth surface for a store failure.
 *
 * It names the capability, says honestly whether data is retained (an
 * unreachable store is not the same fact as an unmigrated deployment), offers
 * a retry of the same URL and keeps the actions that should work - including
 * the official source, which is the held record when there is one and
 * CanadaBuys otherwise.
 */
export function ProcurementStoreSurface({ state, lang, workspaceId, returnTo, retryHref }: {
  state: ReturnType<typeof procurementStoreStateFromError>;
  lang: 'en' | 'fr'; workspaceId: string | null; returnTo: string | null; retryHref: string;
}) {
  const t = copy[lang].store;
  const source = procurementSourceLink(returnTo);
  const href = (target: ProcurementWorkspaceView) => workspaceId
    ? procurementWorkspaceViewHref(workspaceId, target, { lang, returnTo })
    : procurementLangHref('/workspaces', lang);
  const catalogueHref = procurementCatalogueHref({
    lang, from: workspaceId ? procurementWorkspaceViewHref(workspaceId, 'watch', { lang, returnTo }) : null,
  });
  return <section className="proc-store-panel" aria-labelledby="proc-store-title" lang={lang}
    data-procurement-store-state={state ?? 'unavailable'}>
    <p className="proc-eyebrow">{t.capability}</p>
    <h1 id="proc-store-title" className="proc-watch-title">{t.title}</h1>
    <p className="proc-store-honesty">{state === 'not-migrated' ? t.notMigrated
      : state === 'not-connected' ? t.notConnected : t.generic}</p>
    <p className="proc-store-retry"><a className="proc-btn proc-btn--primary" href={retryHref}>{t.retry}</a></p>
    <div className="proc-store-actions">
      <h2>{t.actions}</h2>
      <ul className="proc-store-links">
        <li><a href={href('watch')}>{t.watchHome}</a></li>
        <li><a href={href('alerts')}>{t.alerts}</a></li>
        <li><a href={href('organization')}>{t.organization}</a></li>
        <li><a href={href('brief')}>{t.brief}</a></li>
        <li><a href={catalogueHref}>{t.findChain}</a></li>
        <li><a href={source.href}>{source.kind === 'record' ? t.sourceRecord : t.sourceCanadaBuys}</a>
          <span className="proc-store-source-note">{source.kind === 'record' ? t.sourceRecordNote : t.sourceCanadaBuysNote}</span></li>
      </ul>
    </div>
  </section>;
}

/** Route-level ErrorBoundary for every procurement workspace surface. */
export function ProcurementRouteErrorBoundary() {
  const error = useRouteError();
  const location = useLocation();
  const lang = useAppLanguage();
  const returnTo = safeProcurementReturnTo(new URLSearchParams(location.search).get('returnTo'));
  return <div className="proc-watch-page proc-watch-unavailable">
    <ProcurementStoreSurface state={procurementStoreStateFromError(error)} lang={lang}
      workspaceId={procurementWorkspaceIdFromPath(location.pathname)} returnTo={returnTo}
      retryHref={location.pathname + location.search} />
  </div>;
}
