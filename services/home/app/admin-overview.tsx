import { Database, Layers, Search, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import type { AdminOverview, AdminPipeline } from '../../../src/admin/monitoring';
import type { AdminDailyRefresh } from '../../../src/admin/daily-refresh';
import { monitoredStagingPublications, publicationCadence } from '../../../src/admin/publication-monitoring';
import { AdminDailyRefreshPanel } from './admin-daily-refresh';
import inventory from '../../../src/routes/pipeline-inventory.json';
import { Button } from '../components/ui/button';
import { DescriptionDetails, DescriptionItem, DescriptionList, DescriptionTerm } from '../components/ui/description-list';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../components/ui/empty';
import { Input } from '../components/ui/input';
import { MetricCard } from '../components/ui/metric-card';
import { NativeSelect } from '../components/ui/native-select';
import { StatusBadge, type StatusTone } from '../components/ui/status-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table';
import type { readServingSnapshot } from './admin-data.server';
import { countPipelinesNeedingAttention, inventoryEvidence, inventorySummary, registryFreshnessLabels, registryFreshnessStates,
  stagingFreshness, type FreshnessStatus } from './admin-freshness';
import './pipeline-catalogue.css';
import { useAppLanguage } from './root';

const strings = {
  en: {
    admin: 'Admin', overview: 'Overview', runs: 'Pipeline runs', preview: 'Recorded evidence', asOf: 'Evidence as of', checked: 'Checked',
    serving: 'Production serving', inventory: 'Source inventory', attention: 'Needs attention', rows: 'published rows',
    revision: 'Revision', freshness: 'Data as of', inventoryCount: 'source families', checkedCount: 'checked', usableCount: 'usable verdict', attentionCount: 'need attention',
    current: 'Current', stale: 'Stale',
    sourceChecked: 'Source head checked', headCheckAttempted: 'Source check attempted',
    headChanged: 'Source head differs', noHead: 'Source head could not be verified.', incompleteRevision: 'Full published revision could not be verified.',
    previewCounts: 'Live freshness counts are unavailable in the recorded preview.',
    archiveOccurrence: 'Archive occurrence', expectedArchive: 'Expected run',
    archiveCurrent: 'A verified archive meets the configured cadence.', archiveStale: 'The last verified archive predates the expected run.',
    archiveUnknown: 'The last verified archive could not be confirmed.', archiveNoRule: 'No archive freshness check is available here.', grace: 'One-hour grace period',
    watched: 'pipelines in this run view', found: 'shown', checkedUnknown: 'No serving readback', all: 'All environments',
    status: 'Run health', anyStatus: 'All run states', pipeline: 'Pipeline', environment: 'Environment', attempt: 'Last attempt',
    verified: 'Last verified data', detail: 'Run details', search: 'Find a pipeline', noResults: 'No pipelines match',
    clear: 'Clear filters', filters: 'Change the environment, run state, or search.', noData: 'Unknown', source: 'Source observation',
    finished: 'Run finished', started: 'Run occurrence', trigger: 'Trigger', cadence: 'Cadence', schedule: 'Schedule evidence', evidenceState: 'Verification', publicServing: 'Public serving',
    next: 'Expected occurrence', version: 'Version', records: 'Records', sources: 'Sources', instance: 'Run ID',
    noAttempt: 'No attempt recorded', noVerified: 'No verified data recorded', scheduled: 'Scheduled', manual: 'Manual',
    healthy: 'Complete', degraded: 'Degraded', failed: 'Failed', running: 'Running', unknown: 'Unknown',
    staging: 'Staging', production: 'Production', missing: 'Missed', available: 'Available', unverified: 'Unverified',
    scheduleVerified: 'Verified', scheduleMissed: 'Schedule missed', daily: 'Daily', refresh: 'Refresh', lastSync: 'Last published',
    showingDetails: 'Showing run details for',
  },
  fr: {
    admin: 'Administration', overview: 'Vue d’ensemble', runs: 'Exécutions des pipelines', preview: 'Données enregistrées', asOf: 'Données au', checked: 'Vérifié',
    serving: 'Production', inventory: 'Inventaire des sources', attention: 'À surveiller', rows: 'lignes publiées',
    revision: 'Révision', freshness: 'Données au', inventoryCount: 'familles de sources', checkedCount: 'vérifiées', usableCount: 'verdict utilisable', attentionCount: 'à surveiller',
    current: 'À jour', stale: 'En retard',
    sourceChecked: 'Dernière révision source vérifiée', headCheckAttempted: 'Vérification de la source tentée',
    headChanged: 'La révision source diffère', noHead: 'La dernière révision source n’a pas pu être vérifiée.', incompleteRevision: 'La révision publiée complète n’a pas pu être vérifiée.',
    previewCounts: 'Les données enregistrées de l’aperçu ne fournissent pas de bilan de fraîcheur en direct.',
    archiveOccurrence: 'Exécution archivée', expectedArchive: 'Exécution attendue',
    archiveCurrent: 'Une archive vérifiée respecte la fréquence configurée.', archiveStale: 'La dernière archive vérifiée précède l’exécution attendue.',
    archiveUnknown: 'La dernière archive vérifiée n’a pas pu être confirmée.', archiveNoRule: 'Aucune vérification de fraîcheur des archives ici.', grace: 'Délai de grâce d’une heure',
    watched: 'pipelines dans cette vue', found: 'affichés', checkedUnknown: 'Diffusion non vérifiée', all: 'Tous les environnements',
    status: 'État', anyStatus: 'Tous les états', pipeline: 'Pipeline', environment: 'Environnement', attempt: 'Dernière tentative',
    verified: 'Dernières données vérifiées', detail: 'Détails de l’exécution', search: 'Rechercher un pipeline', noResults: 'Aucun pipeline trouvé',
    clear: 'Effacer les filtres', filters: 'Modifiez l’environnement, l’état ou la recherche.', noData: 'Inconnu', source: 'Observation de la source',
    finished: 'Fin de l’exécution', started: 'Heure de l’exécution', trigger: 'Déclencheur', cadence: 'Fréquence', schedule: 'Exécution planifiée', evidenceState: 'Vérification', publicServing: 'Diffusion publique',
    next: 'Exécution attendue', version: 'Version', records: 'Enregistrements', sources: 'Sources', instance: 'ID d’exécution',
    noAttempt: 'Aucune tentative enregistrée', noVerified: 'Aucune donnée vérifiée', scheduled: 'Planifié', manual: 'Manuel',
    healthy: 'Terminé', degraded: 'Dégradé', failed: 'Échec', running: 'En cours', unknown: 'Inconnu',
    staging: 'Préproduction', production: 'Production', missing: 'Manquée', available: 'Disponible', unverified: 'Non vérifié',
    scheduleVerified: 'Vérifiée', scheduleMissed: 'Exécution manquée', daily: 'Quotidien', refresh: 'Actualiser', lastSync: 'Dernière publication',
    showingDetails: 'Détails affichés pour',
  },
};

const healthTones: Record<AdminPipeline['health'], StatusTone> = {
  healthy: 'ok', degraded: 'warn', failed: 'danger', running: 'action', unknown: 'muted',
};
const frenchNames: Record<string, string> = {
  'FIN-07': 'Possibilités de financement des IRSC',
  'FIN-13': 'Avis d’appel d’offres d’AchatsCanada',
  'REG-16': 'Avis de conformité de Santé Canada',
  'REG-05': 'Résultats des consultations fédérales',
};

type Language = keyof typeof strings;
type LiveServing = NonNullable<Awaited<ReturnType<typeof readServingSnapshot>>>;
type ServingSnapshot = Pick<LiveServing, 'revision' | 'rowCount' | 'asOf' | 'lastRunAt'> & Partial<LiveServing>;

function useFormat(language: Language) {
  const locale = language === 'fr' ? 'fr-CA' : 'en-CA';
  const time = new Intl.DateTimeFormat(locale, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Toronto', timeZoneName: 'short',
  });
  const precise = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'long', timeZone: 'UTC' });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  const number = new Intl.NumberFormat(locale);
  return {
    time: (value: string | null | undefined, fallback = strings[language].noData) => value
      ? <time title={precise.format(new Date(value))} dateTime={value}>{time.format(new Date(value))}</time>
      : <span className="muted">{fallback}</span>,
    date: (value: string) => <time dateTime={value}>{date.format(new Date(value))}</time>,
    number: (value: number) => number.format(value),
  };
}

function pipelineName(pipeline: AdminPipeline, language: Language) {
  if (language === 'en') return pipeline.name;
  return frenchNames[pipeline.id] ?? monitoredStagingPublications.find(({ id }) => id === pipeline.id)?.scope.fr
    ?? (pipeline.environment === 'production' ? 'Lois et règlements fédéraux' : pipeline.name);
}

function pipelineCadence(pipeline: AdminPipeline, language: Language) {
  const publication = monitoredStagingPublications.find(({ id }) => id === pipeline.id);
  return publication ? publicationCadence(publication.collection, language)
    : pipeline.schedule.cadence.replace(/^Daily/u, strings[language].daily);
}

function Health({ health, language }: { health: AdminPipeline['health']; language: Language }) {
  return <StatusBadge tone={healthTones[health]} status={health}>{strings[language][health]}</StatusBadge>;
}

const freshnessTones: Record<FreshnessStatus, StatusTone> = { current: 'ok', stale: 'warn', unknown: 'muted' };

function FreshnessBadge({ status, language }: { status: FreshnessStatus; language: Language }) {
  return <StatusBadge tone={freshnessTones[status]} status={status}>{strings[language][status]}</StatusBadge>;
}

function ServingCard({ language, serving }: { language: Language; serving: ServingSnapshot | null }) {
  const t = strings[language];
  const f = useFormat(language);
  const freshness = serving?.freshness;
  const source = freshness?.source;
  return (
    <section className="summary-card">
      <h2><Database aria-hidden="true" />{t.serving}</h2>
      <div className="stat freshness-metric"><FreshnessBadge status={freshness?.status ?? 'unknown'} language={language} /></div>
      {source ? <p>{t.sourceChecked} {f.time(source.observedAt)}</p>
        : freshness && <p>{t.headCheckAttempted} {f.time(freshness.checkedAt)}</p>}
      {source && freshness?.status === 'stale' && <p>{t.headChanged} <code>{source.revision.slice(0, 8)}</code></p>}
      {serving ? <>
        {(!freshness || freshness.status === 'unknown') && <p>{freshness?.reason === 'incomplete-serving-revision' ? t.incompleteRevision : t.noHead}</p>}
        <p>{f.number(serving.rowCount)} {t.rows} <span>·</span> <code>{serving.revision.slice(0, 8)}</code></p>
        <p>{t.freshness} {f.date(serving.asOf)} <span>·</span> {t.lastSync} {f.time(serving.lastRunAt)}</p>
      </> : <p>{t.checkedUnknown}</p>}
    </section>
  );
}

function InventoryCard({ language, overview, serving, daily }: {
  language: Language; overview: AdminOverview; serving: ServingSnapshot | null; daily?: AdminDailyRefresh;
}) {
  const t = strings[language];
  const f = useFormat(language);
  const summary = inventorySummary(inventory.pipelines, inventoryEvidence(overview, serving, daily));
  const counts = summary.counts;
  return (
    <section className="summary-card">
      <h2><Layers aria-hidden="true" />{t.inventory}</h2>
      <div className="stat">{overview.mode === 'live'
        ? <><strong>{f.number(summary.configured)} / {f.number(summary.total)}</strong> <span>{t.checkedCount}</span></>
        : <><strong>{f.number(summary.total)}</strong> <span>{t.inventoryCount}</span></>}</div>
      {overview.mode === 'live' ? (<>
        <dl className="freshness-totals">
          {registryFreshnessStates.map(status => <div key={status}>
            <dt><Link to={`/admin/pipelines?freshness=${status}${language === 'fr' ? '&lang=fr' : ''}`}>
              {registryFreshnessLabels[language][status]} <span className="sr-only">({f.number(counts[status])})</span>
            </Link></dt>
            <dd aria-hidden="true">{f.number(counts[status])}</dd>
          </div>)}
        </dl>
        <p>{f.number(summary.usable)} {t.usableCount} · {f.number(summary.attention)} {t.attentionCount}</p>
      </>) : <p>{t.previewCounts}</p>}
      <p>{t.asOf} {f.date(inventory.asOf)}</p>
    </section>
  );
}

function Detail({ term, children }: { term: string; children: React.ReactNode }) {
  return <DescriptionItem><DescriptionTerm>{term}</DescriptionTerm><DescriptionDetails>{children}</DescriptionDetails></DescriptionItem>;
}

function Inspector({ row, language, checkedAt }: { row: AdminPipeline; language: Language; checkedAt: string }) {
  const t = strings[language];
  const f = useFormat(language);
  const attempt = row.latestAttempt;
  const archived = row.lastVerifiedArchive;
  const freshness = stagingFreshness(row, checkedAt);
  const reason = freshness.expectedAt ? { current: t.archiveCurrent, stale: t.archiveStale, unknown: t.archiveUnknown }[freshness.status] : t.archiveNoRule;
  return (
    <aside className="inspector" id="run-details" aria-labelledby="detail-title">
      <div className="inspect-top">
        <div className="inspect-caption"><span>{t.detail}</span><code>{row.id}</code></div>
        <h2 id="detail-title">{pipelineName(row, language)}</h2>
        <div className="tags"><Health health={row.health} language={language} /><span className="muted">{t[row.environment]}</span></div>
      </div>
      {attempt?.detail && <p className="attempt-note" lang={language === 'fr' ? 'en' : undefined}>{attempt.detail}</p>}
      <section className="inspect-block">
        <h3>{t.attempt}</h3>
        {attempt ? <DescriptionList orientation="horizontal">
          <Detail term={t.started}>{f.time(attempt.occurredAt)}</Detail>
          {attempt.finishedAt && <Detail term={t.finished}>{f.time(attempt.finishedAt)}</Detail>}
          {attempt.observedAt && <Detail term={t.source}>{f.time(attempt.observedAt)}</Detail>}
          <Detail term={t.trigger}>{t[attempt.trigger]}</Detail>
          {attempt.recordCount != null && <Detail term={t.records}>{f.number(attempt.recordCount)}</Detail>}
          {attempt.instanceId && <Detail term={t.instance}><code>{attempt.instanceId}</code></Detail>}
        </DescriptionList> : <p className="muted">{t.noAttempt}</p>}
      </section>
      <section className="inspect-block">
        <h3>{t.verified}</h3>
        <div className="archive-freshness">
          <FreshnessBadge status={freshness.status} language={language} /> <span>{reason}</span>
          {freshness.expectedAt && <p>{t.expectedArchive} {f.time(freshness.expectedAt)} <span>·</span> {t.grace}</p>}
        </div>
        {archived ? <DescriptionList orientation="horizontal">
          <Detail term={archived.observedAt ? t.source : t.archiveOccurrence}>{f.time(archived.observedAt ?? archived.occurredAt)}</Detail>
          {archived.recordCount != null && <Detail term={t.records}>{f.number(archived.recordCount)}</Detail>}
          {archived.sourceCount != null && <Detail term={t.sources}>{f.number(archived.sourceCount)}</Detail>}
          {archived.version && <Detail term={t.version}><code>{archived.version}</code></Detail>}
        </DescriptionList> : <p className="muted">{t.noVerified}</p>}
      </section>
      <section className="inspect-block">
        <h3>{t.schedule}</h3>
        <DescriptionList orientation="horizontal">
          <Detail term={t.cadence}>{pipelineCadence(row, language)}</Detail>
          <Detail term={t.evidenceState}>{row.schedule.state === 'verified' ? t.scheduleVerified : t[row.schedule.state]}</Detail>
          {row.schedule.expectedAt && <Detail term={t.next}>{f.time(row.schedule.expectedAt)}</Detail>}
          <Detail term={t.publicServing}>{t[row.serving.status]}</Detail>
        </DescriptionList>
      </section>
    </aside>
  );
}

export function AdminOverviewScreen({ overview, serving, daily }: {
  overview: AdminOverview; serving: ServingSnapshot | null; daily?: AdminDailyRefresh;
}) {
  const { pathname, search } = useLocation();
  const [query, setQuery] = useState('');
  const [environment, setEnvironment] = useState('');
  const [health, setHealth] = useState('');
  const [selected, setSelected] = useState('');
  const language = useAppLanguage();
  const preview = overview.mode === 'preview';
  const t = strings[language];
  const f = useFormat(language);
  const attention = countPipelinesNeedingAttention(overview.pipelines);
  const needle = query.trim().toLocaleLowerCase();
  const rows = overview.pipelines.filter(row => (!environment || row.environment === environment) &&
    (!health || row.health === health) && `${row.name} ${pipelineName(row, language)} ${row.id}`.toLocaleLowerCase().includes(needle));
  const current = rows.find(row => row.id === selected) ?? rows[0];
  const activeFilters = Boolean(query || environment || health);
  function clearFilters() { setQuery(''); setEnvironment(''); setHealth(''); setSelected(''); }

  return (
    <>
      <header className="page-head" id="overview">
        <div><h1>{t.admin}</h1><p>{preview ? t.asOf : t.checked} {f.time(overview.checkedAt)}</p></div>
        {preview ? <StatusBadge tone="accent">{t.preview}</StatusBadge> : <Link className="refresh" to={`${pathname}${search}`} reloadDocument>{t.refresh}</Link>}
      </header>
      <div className="overview-cards" aria-label={t.overview}>
        <ServingCard language={language} serving={serving} />
        <InventoryCard language={language} overview={overview} serving={serving} daily={daily} />
        <section className="summary-card">
          <h2><ShieldCheck aria-hidden="true" />{t.attention}</h2>
          <MetricCard tone="plain" value={f.number(attention)} label={`${f.number(overview.pipelines.length)} ${t.watched}`} />
        </section>
      </div>
      {daily && <AdminDailyRefreshPanel run={daily} language={language} time={f.time} />}
      <section className="pipeline-runs" id="pipeline-runs" aria-labelledby="runs-title">
        <header className="runs-heading"><h2 id="runs-title">{t.runs}</h2><p aria-live="polite">{f.number(rows.length)} / {f.number(overview.pipelines.length)} {t.found}</p></header>
        {selected && current && <p className="sr-only" role="status">{t.showingDetails} {pipelineName(current, language)}</p>}
        <div className="run-grid">
          <div className="run-list">
            <div className="toolbar">
              <label className="search-field"><Search aria-hidden="true" /><Input type="search" size="touch" aria-label={t.search} placeholder={t.search} value={query} onChange={event => setQuery(event.currentTarget.value)} /></label>
              <NativeSelect size="touch" aria-label={t.environment} value={environment} onChange={event => setEnvironment(event.currentTarget.value)}><option value="">{t.all}</option><option value="production">{t.production}</option><option value="staging">{t.staging}</option></NativeSelect>
              <NativeSelect size="touch" aria-label={t.status} value={health} onChange={event => setHealth(event.currentTarget.value)}><option value="">{t.anyStatus}</option>{Object.keys(healthTones).map(state => <option key={state} value={state}>{t[state as AdminPipeline['health']]}</option>)}</NativeSelect>
            </div>
            {rows.length ? <Table data-control-table aria-labelledby="runs-title">
              <TableHeader><TableRow><TableHead scope="col">{t.pipeline}</TableHead><TableHead scope="col">{t.status}</TableHead><TableHead scope="col">{t.attempt}</TableHead><TableHead scope="col">{t.verified}</TableHead></TableRow></TableHeader>
              <TableBody>{rows.map(row => <TableRow key={row.id} data-selected={row.id === current?.id || undefined}>
                <TableHead scope="row"><button className="pipeline-link" type="button" aria-pressed={row.id === current?.id} aria-controls="run-details" onClick={() => setSelected(row.id)}>{pipelineName(row, language)}</button><small>{row.id} · {t[row.environment]}</small></TableHead>
                <TableCell data-label={t.status}><div className="grid justify-items-start gap-1">
                  <Health health={row.health} language={language} />
                  {row.schedule.state === 'missing' && <StatusBadge tone="warn" status="missing">{t.scheduleMissed}</StatusBadge>}
                </div></TableCell>
                <TableCell data-label={t.attempt}>{f.time(row.latestAttempt?.occurredAt)}</TableCell>
                  <TableCell data-label={t.verified}><div className="verified-cell"><FreshnessBadge status={stagingFreshness(row, overview.checkedAt).status} language={language} />
                    {f.time(row.lastVerifiedArchive?.observedAt ?? row.lastVerifiedArchive?.occurredAt)}</div></TableCell>
              </TableRow>)}</TableBody>
            </Table> : <Empty><EmptyHeader><EmptyTitle>{t.noResults}</EmptyTitle><EmptyDescription>{t.filters}</EmptyDescription></EmptyHeader>{activeFilters && <Button variant="outline" size="touch" onPress={clearFilters}>{t.clear}</Button>}</Empty>}
          </div>
          {current && <Inspector row={current} language={language} checkedAt={overview.checkedAt} />}
        </div>
      </section>
    </>
  );
}
