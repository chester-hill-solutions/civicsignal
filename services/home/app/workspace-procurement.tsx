import { useLoaderData } from 'react-router';
import { watchActionDisplay, type WatchView, type WatchViewItem } from '../../../src/procurement/chain';
import './procurement.css';

const copy = {
  en: {
    title: 'Since your last visit',
    alertsTitle: 'In-app alerts',
    organizationTitle: 'This week for DND',
    description: 'Changes since your last review. Needs action today first.',
    needsActionToday: 'Needs action today',
    thisWeek: 'This week',
    unread: 'unread',
    reviewed: 'Reviewed',
    since: 'Since',
    lastReviewed: 'Last reviewed',
    reviewedAt: 'Reviewed',
    empty: 'No watched changes yet.',
    noChanges: 'No changes since your last review.',
    alerts: 'In-app alerts',
    organization: 'Organization watch',
    brief: 'Create a cited brief',
    back: 'Back to the record',
    unwatch: 'Stop watching',
    actBy: 'Act by',
    noAction: 'No action',
    source: 'Source',
    viewSource: 'View source',
    scope: 'Scope',
    pursuitScope: 'Pursuit watch',
    organizationScope: 'Organization watch',
    baseline: 'Baseline',
    baselineNote: 'Reviewed moves the baseline to now. It does not delete This week.',
    whatCounts: 'What counts',
    whatCountsNote: 'New, changed, planned, ACAN and awarded chains since your last review. The watch is in-app only in M1.',
    watch: 'Watch',
    events: { new: 'New', changed: 'Changed', planned: 'Planned', acan: 'ACAN', awarded: 'Awarded' },
  },
  fr: {
    title: 'Depuis votre dernière visite',
    alertsTitle: 'Alertes dans l’application',
    organizationTitle: 'Cette semaine pour le MDN',
    description: 'Changements depuis votre dernier examen. L’action du jour d’abord.',
    needsActionToday: 'À traiter aujourd’hui',
    thisWeek: 'Cette semaine',
    unread: 'non lus',
    reviewed: 'Examiné',
    since: 'Depuis',
    lastReviewed: 'Dernier examen',
    reviewedAt: 'Examiné',
    empty: 'Aucun changement suivi pour le moment.',
    noChanges: 'Aucun changement depuis votre dernier examen.',
    alerts: 'Alertes dans l’application',
    organization: 'Veille de l’organisation',
    brief: 'Créer une note citée',
    back: 'Retour à la fiche',
    unwatch: 'Cesser de suivre',
    actBy: 'À traiter avant le',
    noAction: 'Aucune action',
    source: 'Source',
    viewSource: 'Voir la source',
    scope: 'Portée',
    pursuitScope: 'Veille de poursuite',
    organizationScope: 'Veille de l’organisation',
    baseline: 'Base',
    baselineNote: 'Examiné déplace la base à maintenant. Cela ne supprime pas Cette semaine.',
    whatCounts: 'Ce qui compte',
    whatCountsNote: 'Chaînes nouvelles, modifiées, prévues, PAC et attribuées depuis votre dernier examen. La veille est intégrée à l’application dans la M1.',
    watch: 'Suivre',
    events: { new: 'Nouveau', changed: 'Modifié', planned: 'Prévu', acan: 'PAC', awarded: 'Attribué' },
  },
} as const;

type Scope = 'pursuit' | 'alerts' | 'organization';

function fmtDate(value: string | null | undefined, lang: 'en' | 'fr') {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat(lang === 'fr' ? 'fr-CA' : 'en-CA', {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
  }).format(date);
}

function fmtDateTime(value: string | null | undefined, lang: 'en' | 'fr') {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat(lang === 'fr' ? 'fr-CA' : 'en-CA', {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC',
  }).format(date) + ' UTC';
}

function isToday(item: WatchViewItem) {
  return item.action.verdict === 'yes' || item.action.verdict === 'caution';
}

function WatchRow({ item, lang, t, canUnwatch }: {
  item: WatchViewItem; lang: 'en' | 'fr'; t: typeof copy.en | typeof copy.fr; canUnwatch: boolean;
}) {
  const title = item.title[lang] ?? item.title.en;
  const display = watchActionDisplay(item.action, lang, t.noAction);
  return <article className={`proc-watch-row ${item.unread ? 'is-unread' : 'is-read'}`}>
    <span className="proc-watch-unread" aria-hidden="true" />
    <div className="proc-watch-body">
      <div className="proc-watch-line">
        <span className="proc-watch-event">{t.events[item.event]}</span>
        <a className="proc-watch-titlelink" href={item.url}>{title}</a>
        {item.unread && <span className="proc-watch-new">{t.events.new}</span>}
      </div>
      <p className="proc-watch-action">{display.label}{' '}
        <a className="proc-watch-source" href={item.citation.url ?? item.citation.receipt.sourceUrl} aria-label={t.viewSource}>{t.source} ↗</a>
      </p>
      {canUnwatch && <form method="post">
        <input type="hidden" name="intent" value="unwatch" />
        <input type="hidden" name="chainId" value={item.chainId} />
        <button className="proc-watch-unwatch" type="submit">{t.unwatch}</button>
      </form>}
    </div>
    {display.deadline && <div className="proc-watch-side">
      <span className="proc-watch-act">{t.actBy} {fmtDate(display.deadline, lang)}</span>
      {display.daysLeft != null && <span className={'proc-watch-days ' + (display.daysLeft <= 7 ? 'is-warn' : '')}>{display.daysLeft} {lang === 'fr' ? 'jours' : 'days'}</span>}
    </div>}
  </article>;
}

function WatchGroup({ id, title, items, lang, t, canUnwatch }: {
  id: string; title: string; items: WatchViewItem[]; lang: 'en' | 'fr'; t: typeof copy.en | typeof copy.fr; canUnwatch: boolean;
}) {
  if (items.length === 0) return null;
  return <section className="proc-watch-group" aria-labelledby={id}>
    <div className="proc-watch-group-head"><h2 id={id}>{title}</h2><span>· {items.length}</span></div>
    {items.map(item => <WatchRow key={item.chainId + ':' + item.changedAt} item={item} lang={lang} t={t} canUnwatch={canUnwatch} />)}
  </section>;
}

export function ProcurementWatchPage({ view, lang, workspaceId, returnTo, scope }: {
  view: WatchView; lang: 'en' | 'fr'; workspaceId: string; returnTo: string | null; scope: Scope;
}) {
  const t = copy[lang];
  const base = '/workspaces/' + encodeURIComponent(workspaceId) + '/procurement';
  const query = returnTo ? '?returnTo=' + encodeURIComponent(returnTo) : '';
  const heading = scope === 'alerts' ? t.alertsTitle : scope === 'organization' ? t.organizationTitle : t.title;
  const today = scope === 'pursuit' ? view.items.filter(isToday) : [];
  const week = scope === 'pursuit' ? view.items.filter(item => !isToday(item)) : view.items;
  const reviewed = view.reviewedAt ? fmtDateTime(view.reviewedAt, lang) : null;
  const canUnwatch = scope !== 'organization';
  return <div className="proc-watch-page" lang={lang}>
    <div className="proc-watch-grid">
      <div className="proc-watch-main">
        <header className="proc-watch-head">
          <div>
            <h1 className="proc-watch-title">{heading}</h1>
            <p className="proc-watch-sub">
              <strong className="proc-watch-count">{view.unreadCount}</strong> {t.unread}
              <span aria-hidden="true">·</span>
              <span>{t.since} {fmtDateTime(view.since, lang)}</span>
              {reviewed && <><span aria-hidden="true">·</span><span>{t.reviewedAt} {reviewed}</span></>}
            </p>
          </div>
          <form method="post">
            <input type="hidden" name="intent" value="review" />
            <button className="proc-btn proc-watch-reviewed" type="submit">{t.reviewed}</button>
          </form>
        </header>
        {view.items.length === 0
          ? <p className="proc-watch-empty">{t.empty}</p>
          : <>
            <WatchGroup id="proc-watch-today" title={scope === 'pursuit' ? t.needsActionToday : scope === 'alerts' ? t.alertsTitle : t.thisWeek} items={scope === 'pursuit' ? today : week} lang={lang} t={t} canUnwatch={canUnwatch} />
            {scope === 'pursuit' && <WatchGroup id="proc-watch-week" title={t.thisWeek} items={week} lang={lang} t={t} canUnwatch={canUnwatch} />}
          </>}
        <nav className="proc-watch-nav" aria-label="Procurement watch views">
          <a href={base + '/alerts' + query}>{t.alerts}</a>
          <a href={base + '/organization' + query}>{t.organization}</a>
          <a href={base + '/briefs/new' + query}>{t.brief}</a>
          {returnTo && <a href={returnTo}>{t.back}</a>}
        </nav>
      </div>

      <aside className="proc-watch-rail" aria-label="Watch context">
        <div className="proc-watch-card proc-watch-card--first">
          <h2>{t.scope}</h2>
          <div className="proc-watch-item"><span className="proc-name">{scope === 'organization' ? t.organizationScope : t.pursuitScope}</span><span className="proc-state">{view.organizationId ? (view.organizationId === 'org:dnd' ? 'DND' : view.organizationId) : 'DND'}</span></div>
          <div className="proc-watch-item"><span className="proc-name">{t.since}</span><span className="proc-state">{fmtDateTime(view.since, lang)}</span></div>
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

export function ProcurementWatchRoute({ scope }: { scope: Scope }) {
  const data = useLoaderData<{
    view: WatchView; lang: 'en' | 'fr'; workspaceId: string; returnTo: string | null; scope: string;
  }>();
  return <ProcurementWatchPage view={data.view} lang={data.lang} workspaceId={data.workspaceId} returnTo={data.returnTo} scope={scope} />;
}