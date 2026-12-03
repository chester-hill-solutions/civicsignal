import { useRef, useState } from 'react';
import { data } from 'react-router';
import inventory from '../../../../src/routes/pipeline-inventory.json';
import { createAppAuth } from '../../../../src/web/auth.server';
import { Button } from '../../components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../components/ui/empty';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { StatusBadge, type StatusTone } from '../../components/ui/status-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';
import { appEnv } from '../env.server';
import '../pipeline-catalogue.css';
import type { Route } from './+types/admin-pipelines';

type InventoryStatus = keyof typeof inventory.byStatus;

const strings = {
  en: {
    title: 'Pipelines', description: 'Acquisition and verification of registered publication families.',
    asOf: 'Inventory as of', search: 'Search pipelines', placeholder: 'Enter an ID or name', id: 'ID', name: 'Publication family',
    priority: 'Priority', status: 'Inventory status', allPriorities: 'All priorities', allStatuses: 'All statuses',
    shown: 'families shown', clear: 'Clear filters', empty: 'No matching pipelines', tryAgain: 'Change the search or filters to find a publication family.',
    namesLanguage: '', unknown: 'Unknown',
    statuses: {
      scheduled: 'Scheduled', scheduled_pending: 'Awaiting run evidence', local: 'Local', blocked: 'Blocked',
      manual: 'Manual', derived: 'Derived', missing: 'Missing collector', discovery: 'Discovery',
    },
  },
  fr: {
    title: 'Pipelines', description: 'Acquisition et vérification des familles de publications répertoriées.',
    asOf: 'Inventaire au', search: 'Rechercher des pipelines', placeholder: 'Saisir un identifiant ou un nom', id: 'ID', name: 'Famille de publications',
    priority: 'Priorité', status: 'État dans l’inventaire', allPriorities: 'Toutes les priorités', allStatuses: 'Tous les états',
    shown: 'familles affichées', clear: 'Effacer les filtres', empty: 'Aucun pipeline correspondant', tryAgain: 'Modifiez la recherche ou les filtres pour trouver une famille de publications.',
    namesLanguage: 'Les noms des familles sont en anglais dans le registre.', unknown: 'Inconnu',
    statuses: {
      scheduled: 'Planifié', scheduled_pending: 'Exécution à vérifier', local: 'Local', blocked: 'Bloqué',
      manual: 'Manuel', derived: 'Dérivé', missing: 'Collecteur manquant', discovery: 'Repérage',
    },
  },
} satisfies Record<'en' | 'fr', Record<string, string | Record<InventoryStatus, string>>>;

const tones: Record<InventoryStatus, StatusTone> = {
  scheduled: 'ok', scheduled_pending: 'warn', local: 'muted', blocked: 'danger',
  manual: 'action', derived: 'action', missing: 'warn', discovery: 'muted',
};

const statuses = Object.keys(inventory.byStatus).filter(isInventoryStatus);
const priorities = Object.keys(inventory.byPriority);

function isInventoryStatus(status: string): status is InventoryStatus {
  return Object.hasOwn(tones, status);
}

export async function loader({ context, request, url }: Route.LoaderArgs) {
  const { headers } = await createAppAuth(context.get(appEnv)).requireStaff(request, url);
  const language = url.searchParams.get('lang') === 'fr' ? 'fr' : 'en';
  return data({ language, asOf: inventory.asOf, pipelines: inventory.pipelines } as const, { headers });
}

export function headers({ loaderHeaders }: Route.HeadersArgs) {
  return loaderHeaders;
}

export function meta() {
  return [{ title: 'Pipelines · CivicSignal' }];
}

export default function AdminPipelines({ loaderData: { language, asOf, pipelines } }: Route.ComponentProps) {
  const t = strings[language];
  const locale = language === 'fr' ? 'fr-CA' : 'en-CA';
  const number = new Intl.NumberFormat(locale);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' });
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [priority, setPriority] = useState('');
  const [status, setStatus] = useState('');
  const needle = query.trim().toLocaleLowerCase(locale);
  const rows = pipelines.filter(row => (!priority || row.priority === priority) && (!status || row.status === status) &&
    `${row.id} ${row.name}`.toLocaleLowerCase(locale).includes(needle));

  function clearFilters() {
    setQuery('');
    setPriority('');
    setStatus('');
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
          {rows.length > 0 && (query || priority || status) &&
            <Button variant="outline" size="touch" onPress={clearFilters}>{t.clear}</Button>}
        </div>
        <p role="status" data-catalogue="count">{number.format(rows.length)} / {number.format(pipelines.length)} {t.shown}</p>
        {rows.length > 0 ? (
          <Table data-catalogue="table" aria-labelledby="catalogue-title">
            <colgroup><col data-catalogue="id" /><col /><col data-catalogue="priority" /><col data-catalogue="status" /></colgroup>
            <TableHeader><TableRow>
              <TableHead scope="col">{t.id}</TableHead><TableHead scope="col">{t.name}</TableHead>
              <TableHead scope="col">{t.priority}</TableHead><TableHead scope="col">{t.status}</TableHead>
            </TableRow></TableHeader>
            <TableBody>{rows.map(row => (
              <TableRow key={row.id}>
                <TableCell><code>{row.id}</code></TableCell>
                <TableHead scope="row" lang={language === 'fr' ? 'en' : undefined}>{row.name}</TableHead>
                <TableCell>{row.priority}</TableCell>
                <TableCell>{isInventoryStatus(row.status)
                  ? <StatusBadge tone={tones[row.status]} status={row.status}>{t.statuses[row.status]}</StatusBadge>
                  : <StatusBadge tone="muted">{t.unknown}</StatusBadge>}</TableCell>
              </TableRow>
            ))}</TableBody>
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
