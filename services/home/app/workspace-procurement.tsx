import { Form, Link, useLoaderData } from 'react-router';
import type { WatchView } from '../../../src/procurement/chain';

const copy = {
  en: {
    title: 'Watch', description: 'Since your last visit. Needs action today first.', needsActionToday: 'Needs action today', thisWeek: 'This week', alertsTitle: 'In-app alerts', unread: 'unread', reviewed: 'Reviewed',
    review: 'Mark reviewed', since: 'Since', empty: 'No watched changes yet.', alerts: 'In-app alerts',
    organization: 'Organization watch', brief: 'Create a cited brief', back: 'Back to the record', watch: 'Watch',
    unwatch: 'Stop watching', events: { new: 'New', changed: 'Changed', planned: 'Planned', acan: 'ACAN', awarded: 'Awarded' },
    action: 'Action', citation: 'Source',
  },
  fr: {
    title: 'Veille', description: 'Depuis votre dernière visite. L’action du jour d’abord.', needsActionToday: 'À traiter aujourd’hui', thisWeek: 'Cette semaine', alertsTitle: 'Alertes dans l’application', unread: 'non lues', reviewed: 'Examiné',
    review: 'Marquer comme examiné', since: 'Depuis', empty: 'Aucun changement suivi pour le moment.', alerts: 'Alertes dans l’application',
    organization: 'Veille de l’organisation', brief: 'Créer une note citée', back: 'Retour à la fiche', watch: 'Suivre',
    unwatch: 'Cesser de suivre', events: { new: 'Nouveau', changed: 'Modifié', planned: 'Prévu', acan: 'PAC', awarded: 'Attribué' },
    action: 'Action', citation: 'Source',
  },
} as const;

export function ProcurementWatchPage({ view, lang, workspaceId, returnTo, scope }: {
  view: WatchView; lang: 'en' | 'fr'; workspaceId: string; returnTo: string | null; scope: 'pursuit' | 'alerts' | 'organization';
}) {
  const t = copy[lang];
  const heading = scope === 'alerts' ? t.alertsTitle : t.title;
  const group = scope === 'organization' ? t.thisWeek : scope === 'alerts' ? t.alertsTitle : t.needsActionToday;
  const base = '/workspaces/' + encodeURIComponent(workspaceId) + '/procurement';
  const query = returnTo ? '?returnTo=' + encodeURIComponent(returnTo) : '';
  return <section className="proc-watch" aria-labelledby="procurement-watch-title">
    <header className="workspace-surface-header"><div>
      <h1 id="procurement-watch-title">{heading}</h1>
      <p className="workspace-surface-description">{t.description}</p>
      <p><strong>{view.unreadCount}</strong> {t.unread} · {t.since} {view.since}{view.reviewedAt ? ' · ' + t.reviewed + ' ' + view.reviewedAt : ''}</p>
    </div></header>
    <nav aria-label="Procurement watch views">
      <Link to={base + '/alerts' + query}>{t.alerts}</Link>{' · '}
      <Link to={base + '/organization' + query}>{t.organization}</Link>{' · '}
      <Link to={base + '/briefs/new' + query}>{t.brief}</Link>
      {returnTo && <>{' · '}<Link to={returnTo}>{t.back}</Link></>}
    </nav>
    <Form method="post">
      <input type="hidden" name="intent" value="review" />
      <button type="submit">{t.review}</button>
    </Form>
    <h2>{group} · {view.items.length}</h2>
    {view.items.length === 0 ? <p>{t.empty}</p> : <ul>
      {view.items.map(item => <li key={item.chainId + ':' + item.changedAt}>
        <p><Link to={item.url}>{item.title[lang] ?? item.title.en}</Link> · <strong>{t.events[item.event]}</strong> · {item.changedAt}</p>
        <p>{t.action}: {item.action.label[lang]} · {t.citation}: <a href={item.citation.url ?? item.citation.receipt.sourceUrl}>{item.citation.recordId}</a></p>
        <Form method="post">
          <input type="hidden" name="intent" value="unwatch" />
          <input type="hidden" name="chainId" value={item.chainId} />
          <button type="submit">{t.unwatch}</button>
        </Form>
      </li>)}
    </ul>}
  </section>;
}

export function ProcurementWatchRoute({ scope }: { scope: 'pursuit' | 'alerts' | 'organization' }) {
  const data = useLoaderData<{
    view: WatchView; lang: 'en' | 'fr'; workspaceId: string; returnTo: string | null; scope: string;
  }>();
  return <ProcurementWatchPage view={data.view} lang={data.lang} workspaceId={data.workspaceId} returnTo={data.returnTo} scope={scope} />;
}