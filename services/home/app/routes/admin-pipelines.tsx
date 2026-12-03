import { useRef, useState } from 'react';
import { data, useSearchParams, type ShouldRevalidateFunctionArgs } from 'react-router';
import inventory from '../../../../src/routes/pipeline-inventory.json';
import { createAppAuth } from '../../../../src/web/auth.server';
import { Button } from '../../components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../components/ui/empty';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { StatusBadge, type StatusTone } from '../../components/ui/status-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';
import { readAdminData } from '../admin-data.server';
import { inventoryEvidence, registryFreshnessLabels, registryFreshnessStates, type RegistryFreshness } from '../admin-freshness';
import { appEnv } from '../env.server';
import '../pipeline-catalogue.css';
import type { Route } from './+types/admin-pipelines';

type InventoryStatus = keyof typeof inventory.byStatus;

const strings = {
  en: {
    title: 'Pipelines', description: 'Acquisition and verification of registered publication families.',
    asOf: 'Inventory as of', search: 'Search pipelines', placeholder: 'Enter an ID or name', name: 'Publication family',
    priority: 'Priority', status: 'Inventory status', allPriorities: 'All priorities', allStatuses: 'All statuses',
    freshness: 'Freshness', allFreshness: 'All freshness states', verified: 'Last verified data · Latest outcome',
    partialScope: 'Partial scope', noDate: 'No verified date', retained: 'Last-good data retained', staging: 'Staging', production: 'Production',
    outcomes: { complete: 'Complete', published: 'Published', degraded: 'Degraded', failed: 'Failed', running: 'Running', 'timed-out': 'Timed out', unknown: 'Outcome unknown' },
    scopes: { statutes: 'Published statutes and regulations', cihr: 'CIHR funding opportunities', compliance: 'Health Canada notices of compliance',
      tenders: 'CanadaBuys new and open notices', consultations: 'Federal consultations catalogue', outcomes: 'Consultation outcomes',
      nserc: 'NSERC funding', esdc: 'ESDC funding', house: 'House committee calls' },
    shown: 'families shown', clear: 'Clear filters', empty: 'No matching pipelines', tryAgain: 'Change the search or filters to find a publication family.',
    namesLanguage: '', unknown: 'Unknown',
    statuses: {
      scheduled: 'Scheduled', scheduled_pending: 'Awaiting run evidence', local: 'Local', blocked: 'Blocked',
      manual: 'Manual', derived: 'Derived', missing: 'Missing collector', discovery: 'Discovery',
    },
  },
  fr: {
    title: 'Pipelines', description: 'Acquisition et vérification des familles de publications répertoriées.',
    asOf: 'Inventaire au', search: 'Rechercher des pipelines', placeholder: 'Saisir un identifiant ou un nom', name: 'Famille de publications',
    priority: 'Priorité', status: 'État dans l’inventaire', allPriorities: 'Toutes les priorités', allStatuses: 'Tous les états',
    freshness: 'Fraîcheur', allFreshness: 'Tous les états de fraîcheur', verified: 'Dernières données vérifiées · Dernier résultat',
    partialScope: 'Portée partielle', noDate: 'Aucune date vérifiée', retained: 'Dernières données vérifiées conservées', staging: 'Préproduction', production: 'Production',
    outcomes: { complete: 'Terminé', published: 'Publié', degraded: 'Dégradé', failed: 'Échec', running: 'En cours', 'timed-out': 'Délai dépassé', unknown: 'Résultat inconnu' },
    scopes: { statutes: 'Lois et règlements publiés', cihr: 'Possibilités de financement des IRSC', compliance: 'Avis de conformité de Santé Canada',
      tenders: 'Avis nouveaux et ouverts d’AchatsCanada', consultations: 'Catalogue des consultations fédérales', outcomes: 'Résultats des consultations',
      nserc: 'Financement du CRSNG', esdc: 'Financement d’EDSC', house: 'Appels des comités de la Chambre' },
    shown: 'familles affichées', clear: 'Effacer les filtres', empty: 'Aucun pipeline correspondant', tryAgain: 'Modifiez la recherche ou les filtres pour trouver une famille de publications.',
    namesLanguage: 'Les noms des familles sont en anglais dans le registre.', unknown: 'Inconnu',
    statuses: {
      scheduled: 'Planifié', scheduled_pending: 'Exécution à vérifier', local: 'Local', blocked: 'Bloqué',
      manual: 'Manuel', derived: 'Dérivé', missing: 'Collecteur manquant', discovery: 'Repérage',
    },
  },
};

const tones: Record<InventoryStatus, StatusTone> = {
  scheduled: 'ok', scheduled_pending: 'warn', local: 'muted', blocked: 'danger',
  manual: 'action', derived: 'action', missing: 'warn', discovery: 'muted',
};
const freshnessTones: Record<RegistryFreshness, StatusTone> = {
  current: 'ok', stale: 'warn', partial: 'warn', unknown: 'muted', unmonitored: 'muted',
};

const statuses = Object.keys(inventory.byStatus).filter(isInventoryStatus);
const priorities = Object.keys(inventory.byPriority);

function isInventoryStatus(status: string): status is InventoryStatus {
  return Object.hasOwn(tones, status);
}

export async function loader({ context, request, url }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  const { headers } = await createAppAuth(env).requireStaff(request, url);
  const language = url.searchParams.get('lang') === 'fr' ? 'fr' : 'en';
  const { overview, serving, daily } = await readAdminData(env);
  return data({ language, asOf: inventory.asOf, pipelines: inventory.pipelines, evidence: inventoryEvidence(overview, serving, daily) } as const, { headers });
}

export function headers({ loaderHeaders }: Route.HeadersArgs) {
  return loaderHeaders;
}

export function shouldRevalidate({ currentUrl, nextUrl, formMethod, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  const current = new URLSearchParams(currentUrl.search);
  const next = new URLSearchParams(nextUrl.search);
  if (!formMethod && currentUrl.pathname === nextUrl.pathname && current.get('freshness') !== next.get('freshness')) {
    current.delete('freshness');
    next.delete('freshness');
    if (current.toString() === next.toString()) return false;
  }
  return defaultShouldRevalidate;
}

export function meta() {
  return [{ title: 'Pipelines · CivicSignal' }];
}

export default function AdminPipelines({ loaderData: { language, asOf, pipelines, evidence } }: Route.ComponentProps) {
  const t = strings[language];
  const locale = language === 'fr' ? 'fr-CA' : 'en-CA';
  const [params, setParams] = useSearchParams();
  const number = new Intl.NumberFormat(locale);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' });
  const time = new Intl.DateTimeFormat(locale, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Toronto', timeZoneName: 'short',
  });
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [priority, setPriority] = useState('');
  const [status, setStatus] = useState('');
  const freshness = registryFreshnessStates.find(state => state === params.get('freshness')) ?? '';
  const needle = query.trim().toLocaleLowerCase(locale);
  const rows = pipelines.filter(row => (!priority || row.priority === priority) && (!status || row.status === status) &&
    (!freshness || freshness === (evidence[row.id]?.status ?? 'unmonitored')) &&
    `${row.id} ${row.name}`.toLocaleLowerCase(locale).includes(needle));

  function setFreshness(value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set('freshness', value);
    else next.delete('freshness');
    setParams(next, { replace: true, preventScrollReset: true });
  }

  function clearFilters() {
    setQuery('');
    setPriority('');
    setStatus('');
    setFreshness('');
    searchInput.current?.focus();
  }

  return (
    <section aria-labelledby="catalogue-title" data-catalogue="screen">
      <header className="page-head" data-catalogue="heading">
        <div>
          <h1 id="catalogue-title">{t.title}</h1>
          <p>{t.description}</p>
          {t.namesLanguage && <p>{t.namesLanguage}</p>}
        </div>
        <p>{t.asOf} <time dateTime={asOf}>{date.format(new Date(asOf))}</time></p>
      </header>
      <div data-catalogue="panel">
        <div className="toolbar" data-catalogue="toolbar">
          <label data-catalogue="search">
            <span>{t.search}</span>
            <Input ref={searchInput} type="search" placeholder={t.placeholder} size="touch" value={query}
              onChange={event => setQuery(event.currentTarget.value)} />
          </label>
          <label>
            <span id="catalogue-priority-label">{t.priority}</span>
            <NativeSelect aria-labelledby="catalogue-priority-label" size="touch" value={priority} onChange={event => setPriority(event.currentTarget.value)}>
              <option value="">{t.allPriorities}</option>
              {priorities.map(value => <option key={value} value={value}>{value}</option>)}
            </NativeSelect>
          </label>
          <label>
            <span id="catalogue-status-label">{t.status}</span>
            <NativeSelect aria-labelledby="catalogue-status-label" size="touch" value={status} onChange={event => setStatus(event.currentTarget.value)}>
              <option value="">{t.allStatuses}</option>
              {statuses.map(value => <option key={value} value={value}>{t.statuses[value]}</option>)}
            </NativeSelect>
          </label>
          <label>
            <span id="catalogue-freshness-label">{t.freshness}</span>
            <NativeSelect aria-labelledby="catalogue-freshness-label" size="touch" value={freshness}
              onChange={event => setFreshness(event.target.value)}>
              <option value="">{t.allFreshness}</option>
              {registryFreshnessStates.map(value => <option key={value} value={value}>{registryFreshnessLabels[language][value]}</option>)}
            </NativeSelect>
          </label>
          {rows.length > 0 && (query || priority || status || freshness) &&
            <Button variant="outline" size="touch" onPress={clearFilters}>{t.clear}</Button>}
        </div>
        <p role="status" data-catalogue="count">{number.format(rows.length)} / {number.format(pipelines.length)} {t.shown}</p>
        {rows.length > 0 ? (
          <Table data-catalogue="table" aria-labelledby="catalogue-title">
            <colgroup><col data-catalogue="family" /><col data-catalogue="freshness" /><col />
              <col data-catalogue="priority" /><col data-catalogue="status" /></colgroup>
            <TableHeader><TableRow>
              <TableHead scope="col">{t.name}</TableHead><TableHead scope="col">{t.freshness}</TableHead>
              <TableHead scope="col">{t.verified}</TableHead><TableHead scope="col">{t.priority}</TableHead>
              <TableHead scope="col">{t.status}</TableHead>
            </TableRow></TableHeader>
            <TableBody>{rows.map(row => {
              const observed = evidence[row.id];
              const state = observed?.status ?? 'unmonitored';
              return (
                <TableRow key={row.id}>
                  <TableHead scope="row"><span lang={language === 'fr' ? 'en' : undefined}>{row.name}</span><code>{row.id}</code></TableHead>
                  <TableCell>
                    <StatusBadge tone={freshnessTones[state]} status={state}>{registryFreshnessLabels[language][state]}</StatusBadge>
                    {observed && <span data-catalogue="scope">{t[observed.environment]}
                      {observed.partial && state !== 'partial' && ` · ${t.partialScope}`}</span>}
                  </TableCell>
                  <TableCell>{observed?.checks.map(check => <div key={check.scope} data-catalogue="check">
                    <strong>{t.scopes[check.scope]}</strong>
                    <span>{check.verifiedAt ? <time dateTime={check.verifiedAt}>{time.format(new Date(check.verifiedAt))}</time> : t.noDate}</span>
                    {check.outcome && <span>{t.outcomes[check.outcome]}{check.publisherStatus && ` · HTTP ${check.publisherStatus}`}
                      {check.attemptedAt && <> · <time dateTime={check.attemptedAt}>{time.format(new Date(check.attemptedAt))}</time></>}
                      {check.retained && ` · ${t.retained}`}</span>}
                  </div>)}</TableCell>
                  <TableCell>{row.priority}</TableCell>
                  <TableCell>{isInventoryStatus(row.status)
                    ? <StatusBadge tone={tones[row.status]} status={row.status}>{t.statuses[row.status]}</StatusBadge>
                    : <StatusBadge tone="muted">{t.unknown}</StatusBadge>}</TableCell>
                </TableRow>
              );
            })}</TableBody>
          </Table>
        ) : (
          <Empty>
            <EmptyHeader><EmptyTitle>{t.empty}</EmptyTitle><EmptyDescription>{t.tryAgain}</EmptyDescription></EmptyHeader>
            <Button variant="outline" size="touch" onPress={clearFilters}>{t.clear}</Button>
          </Empty>
        )}
      </div>
    </section>
  );
}
