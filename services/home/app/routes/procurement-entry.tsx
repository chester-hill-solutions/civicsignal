import { Suspense } from 'react';
import { Await } from 'react-router';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { WorkspaceEmpty } from '../../components/ui/workspace-empty';
import { CivicSignalShell, languageFromParams } from '../root';
import { formatProcurementDateTime, formatProcurementObserved } from '../../../../src/procurement/format';
import { procurementLabels } from '../../../../src/procurement/labels';
import { recordCopy } from '../../../../src/procurement/record-view';
import type { ChainListItem } from '../../../../src/procurement/chain';
import type { ProcurementChainSort } from '../../../../src/procurement/store';
import type { ProcurementOrganizationChoice } from '../../../../src/procurement/workspace';
import { procurementLangHref } from '../../../../src/procurement/gate';
import { loadProcurementEntry } from './procurement-entry.server';
import '../procurement.css';
import type { Route } from './+types/procurement-entry';

const copy = {
  en: {
    title: 'Procurement',
    description: 'Browse federal procurement records. Every record is public; watching one needs an account.',
    records: 'Records',
    showing: (from: number, to: number, total: number) => 'Showing ' + from + '–' + to + ' of ' + total,
    clearFilters: 'Clear search and filters',
    emptyCatalogue: 'No procurement records are published yet.',
    emptyCatalogueNote: 'Records appear here once the federal catalogue has been materialised.',
    noMatchesTitle: 'No records match these filters.',
    noMatchesNote: 'Try a broader search, another organization, or clear the filters.',
    noPageTitle: 'There are no records on this page.',
    noPageNote: 'The catalogue has fewer pages than this. Return to the first page to keep browsing.',
    firstPage: 'Back to page 1',
    paginationLabel: 'Record pages',
    search: 'Search', searchPlaceholder: 'Title or solicitation number',
    organization: 'Organization', allOrganizations: 'All organizations',
    sort: 'Sort',
    sorts: { active: 'Active first', closing: 'Closing soonest', changed: 'Recently changed' },
    apply: 'Apply',
    results: (n: number) => n === 1 ? '1 record' : n + ' records',
    pageOf: (page: number, pages: number) => 'Page ' + page + ' of ' + pages,
    previous: 'Previous', next: 'Next',
    empty: 'No procurement records match this search.',
    loadingOrganizations: 'Loading organizations…',
    organizationsUnavailable: 'Organizations could not load. Search still works without the filter.',
    reload: 'Reload',
    lookupTitle: 'Look up by solicitation number',
    lookupDescription: 'Have a solicitation number? Go straight to its record.',
    lookupLabel: 'Solicitation number', lookupPlaceholder: 'e.g. W0107-275641', lookupSubmit: 'Look up',
    notFound: (query: string) => 'No notice matches solicitation number “' + query + '”.',
    closing: 'Closing', changed: 'Changed',
    editions: 'editions', changes: 'changes',
    backToWatch: 'Back to workspace procurement watch',
  },
  fr: {
    title: 'Approvisionnement',
    description: 'Parcourez les dossiers d’approvisionnement fédéraux. Chaque dossier est public; le suivre exige un compte.',
    records: 'Dossiers',
    showing: (from: number, to: number, total: number) => 'Affichage de ' + from + ' à ' + to + ' sur ' + total,
    clearFilters: 'Effacer la recherche et les filtres',
    emptyCatalogue: 'Aucun dossier d’approvisionnement n’est publié pour le moment.',
    emptyCatalogueNote: 'Les dossiers apparaissent ici une fois le catalogue fédéral matérialisé.',
    noMatchesTitle: 'Aucun dossier ne correspond à ces filtres.',
    noMatchesNote: 'Essayez une recherche plus large, une autre organisation ou effacez les filtres.',
    noPageTitle: 'Cette page ne contient aucun dossier.',
    noPageNote: 'Le catalogue compte moins de pages que celle-ci. Revenez à la première page pour continuer.',
    firstPage: 'Retour à la page 1',
    paginationLabel: 'Pages des dossiers',
    search: 'Rechercher', searchPlaceholder: 'Titre ou numéro de sollicitation',
    organization: 'Organisation', allOrganizations: 'Toutes les organisations',
    sort: 'Trier',
    sorts: { active: 'Actifs en premier', closing: 'Clôture la plus proche', changed: 'Modifiés récemment' },
    apply: 'Appliquer',
    results: (n: number) => n === 1 ? '1 dossier' : n + ' dossiers',
    pageOf: (page: number, pages: number) => 'Page ' + page + ' sur ' + pages,
    previous: 'Précédent', next: 'Suivant',
    empty: 'Aucun dossier d’approvisionnement ne correspond à cette recherche.',
    loadingOrganizations: 'Chargement des organisations…',
    organizationsUnavailable: 'Les organisations n’ont pas pu être chargées. La recherche fonctionne sans le filtre.',
    reload: 'Recharger',
    lookupTitle: 'Rechercher par numéro de sollicitation',
    lookupDescription: 'Vous avez un numéro de sollicitation? Accédez directement à son dossier.',
    lookupLabel: 'Numéro de sollicitation', lookupPlaceholder: 'p. ex. W0107-275641', lookupSubmit: 'Rechercher',
    notFound: (query: string) => 'Aucun avis ne correspond au numéro de sollicitation « ' + query + ' ».',
    closing: 'Clôture', changed: 'Modifié',
    editions: 'éditions', changes: 'changements',
    backToWatch: 'Retour à la veille des approvisionnements de l’espace',
  },
} as const;

type FrontDoorState = {
  lang: 'en' | 'fr';
  query: string;
  organization: string | null;
  sort: ProcurementChainSort;
  page: number;
  from: string | null;
};

/** One URL for every front-door state; the default sort and page 1 stay out of it. */
function frontDoorHref(state: FrontDoorState, patch: Partial<FrontDoorState> = {}): string {
  const next = { ...state, ...patch };
  const params = new URLSearchParams();
  if (next.lang === 'fr') params.set('lang', 'fr');
  if (next.query) params.set('q', next.query);
  if (next.organization) params.set('organization', next.organization);
  if (next.sort !== 'active') params.set('sort', next.sort);
  if (next.page > 1) params.set('page', String(next.page));
  if (next.from) params.set('from', next.from);
  const search = params.toString();
  return '/procurement' + (search ? '?' + search : '');
}

function recordHref(lang: 'en' | 'fr', chainId: string, from: string | null = null): string {
  const base = '/' + lang + '/record/' + encodeURIComponent(chainId);
  return from ? base + '?from=' + encodeURIComponent(from) : base;
}

function organizationNames(item: ChainListItem, lang: 'en' | 'fr'): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const org of item.organizations) {
    if (org.role === 'buyer' || org.id.startsWith('unresolved:') || seen.has(org.id)) continue;
    seen.add(org.id);
    const name = lang === 'fr' ? org.nameFr ?? org.nameEn : org.nameEn;
    if (name) names.push(name);
  }
  return names;
}

function organizationLabel(organization: ProcurementOrganizationChoice, lang: 'en' | 'fr'): string {
  const name = lang === 'fr' ? organization.nameFr ?? organization.nameEn : organization.nameEn;
  return name + ' (' + organization.chainCount + ')';
}

function OrganizationFilterField({ lang, value, organizations }: {
  lang: 'en' | 'fr'; value: string | null; organizations: ProcurementOrganizationChoice[];
}) {
  const t = copy[lang];
  return <label className="grid gap-1 text-sm">{t.organization}
    <NativeSelect name="organization" defaultValue={value ?? ''} size="touch">
      <option value="">{t.allOrganizations}</option>
      {organizations.map(organization => <option key={organization.id} value={organization.id}>
        {organizationLabel(organization, lang)}
      </option>)}
      {value && !organizations.some(organization => organization.id === value)
        && <option value={value}>{value}</option>}
    </NativeSelect>
  </label>;
}

function OrganizationFilterFallback({ lang, value }: { lang: 'en' | 'fr'; value: string | null }) {
  const t = copy[lang];
  return <div className="grid gap-1 text-sm">
    <label htmlFor="organization-loading">{t.organization}</label>
    <NativeSelect id="organization-loading" disabled size="touch" aria-busy="true">
      <option>{t.loadingOrganizations}</option>
    </NativeSelect>
    {value && <input type="hidden" name="organization" value={value} />}
  </div>;
}

export function OrganizationFilterError({ lang, value, retryHref }: {
  lang: 'en' | 'fr'; value: string | null; retryHref: string;
}) {
  const t = copy[lang];
  return <div className="grid gap-1 text-sm" role="alert">
    <span>{t.organization}</span>
    <span>{t.organizationsUnavailable}</span>
    {value && <input type="hidden" name="organization" value={value} />}
    <a className="inline-flex min-h-11 items-center underline underline-offset-4" href={retryHref}>{t.reload}</a>
  </div>;
}

export async function loader(args: Route.LoaderArgs) {
  return loadProcurementEntry(args);
}

export function meta({ location }: Route.MetaArgs) {
  const french = languageFromParams(new URLSearchParams(location.search)) === 'fr';
  return [{ title: (french ? 'Approvisionnement' : 'Procurement') + ' · CivicSignal' }];
}

export function ProcurementCatalogueResults({ lang, query, organization, sort, page, from, limit, total, nextOffset, items }: {
  lang: 'en' | 'fr'; query: string; organization: string | null; sort: ProcurementChainSort;
  page: number; from: string | null; limit: number; total: number; nextOffset: number | null; items: ChainListItem[];
}) {
  const t = copy[lang];
  const labels = procurementLabels[lang];
  const stages = recordCopy[lang].stages;
  const state: FrontDoorState = { lang, query, organization, sort, page, from };
  const pageCount = Math.max(1, Math.ceil(total / limit));
  const firstResult = items.length === 0 ? 0 : (page - 1) * limit + 1;
  const lastResult = firstResult === 0 ? 0 : firstResult + items.length - 1;
  const filtered = Boolean(query || organization);
  const clearHref = frontDoorHref(state, { query: '', organization: null, page: 1 });
  const pageEmpty = total > 0 && items.length === 0 && page > 1;
  return <>
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
      <p className="workspace-editorial-meta" role="status" aria-live="polite">
        {items.length > 0 ? t.showing(firstResult, lastResult, total) : t.results(total)}
        {' · '}{t.pageOf(page, pageCount)}
      </p>
      {filtered && <a className="inline-flex min-h-11 items-center text-xs font-semibold" data-proc-clear-filters href={clearHref}>{t.clearFilters}</a>}
    </div>

    {items.length === 0
      ? pageEmpty
        ? <WorkspaceEmpty title={t.noPageTitle} description={t.noPageNote}
            action={<a href={frontDoorHref(state, { page: 1 })}>{t.firstPage}</a>} />
        : filtered
          ? <WorkspaceEmpty title={t.noMatchesTitle} description={t.noMatchesNote}
              action={<a href={clearHref}>{t.clearFilters}</a>} />
          : <WorkspaceEmpty title={t.emptyCatalogue} description={t.emptyCatalogueNote} />
      : <ul className="workspace-editorial-list">
        {items.map(item => {
          const closing = formatProcurementDateTime(item.closingAt, lang);
          const changed = item.latestChange ? formatProcurementObserved(item.latestChange.changedAt, lang) : null;
          const organizations = organizationNames(item, lang);
          const verdict = item.actionVerdict;
          const verdictTone = verdict.verdict === 'yes' ? 'bg-success'
            : verdict.verdict === 'caution' ? 'bg-warning'
              : verdict.verdict === 'no' ? 'bg-destructive' : 'bg-muted-foreground';
          return <li className="workspace-editorial-row" key={item.chainId}>
            <h3 className="workspace-editorial-title">
              <a className="text-left" href={recordHref(lang, item.chainId, from)}>{item.title[lang] ?? item.title.en}</a>
            </h3>
            <p className="workspace-editorial-meta flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                <span className={`mt-px inline-block size-1.5 shrink-0 rounded-full ${verdictTone}`} aria-hidden="true" />
                {verdict.label[lang] ?? verdict.label.en}
              </span>
              <span className="text-muted-foreground" aria-hidden="true">·</span>
              {stages[item.stage]}
              {closing && <><span className="text-muted-foreground" aria-hidden="true">·</span>{t.closing} {closing}</>}
              {changed && <><span className="text-muted-foreground" aria-hidden="true">·</span>{t.changed} {changed}</>}
              <span className="text-muted-foreground" aria-hidden="true">·</span>
              {labels.states[item.coverageState]}
            </p>
            {organizations.length > 0 && <p className="workspace-editorial-meta">{organizations.join(' · ')}</p>}
            <p className="workspace-editorial-meta">
              {item.editionCount} {t.editions}
              {' · '}{item.changeCount} {t.changes}
            </p>
          </li>;
        })}
      </ul>}

    {(page > 1 || nextOffset !== null || page > pageCount) && <nav className="mt-2.5 flex flex-wrap items-center gap-x-3.5 gap-y-1" aria-label={t.paginationLabel}>
      {page > pageCount && <a className="inline-flex min-h-11 items-center text-sm font-semibold" href={frontDoorHref(state, { page: 1 })}>← {t.firstPage}</a>}
      {page > 1 && <a className="inline-flex min-h-11 items-center text-sm font-semibold" rel="prev" href={frontDoorHref(state, { page: page - 1 })}>← {t.previous}</a>}
      {nextOffset !== null && <a className="inline-flex min-h-11 items-center text-sm font-semibold" rel="next" href={frontDoorHref(state, { page: page + 1 })}>{t.next} →</a>}
    </nav>}
  </>;
}

export default function ProcurementEntry({ loaderData }: Route.ComponentProps) {
  const { lang, lookup, query, organization, sort, page, from, limit, total, nextOffset, items, deferred } = loaderData;
  const t = copy[lang];
  const state: FrontDoorState = { lang, query, organization, sort, page, from };
  return <CivicSignalShell>
    <div className="workspace-surface">
      <header className="workspace-surface-header">
        <div>
          <h1>{t.title}</h1>
          <p className="workspace-surface-description">{t.description}</p>
          {from && <p className="workspace-editorial-meta">
            <a className="inline-flex min-h-11 items-center underline underline-offset-4" href={procurementLangHref(from, lang)}>← {t.backToWatch}</a>
          </p>}
        </div>
      </header>

      <section className="workspace-section" aria-labelledby="procurement-lookup-title">
        <h2 id="procurement-lookup-title">{t.lookupTitle}</h2>
        <p className="workspace-surface-description">{t.lookupDescription}</p>
        <form method="get" className="flex flex-wrap items-end gap-3">
          {lang === 'fr' && <input type="hidden" name="lang" value="fr" />}
          {from && <input type="hidden" name="from" value={from} />}
          <label className="grid gap-1 text-sm" htmlFor="solicitation">{t.lookupLabel}
            <Input id="solicitation" name="solicitation" defaultValue={lookup.query} placeholder={t.lookupPlaceholder} size="touch" />
          </label>
          <Button type="submit" size="touch">{t.lookupSubmit}</Button>
        </form>
        {lookup.notFound && <p role="alert">{t.notFound(lookup.query)}</p>}
      </section>

      <section className="workspace-section" aria-labelledby="procurement-records-title">
        <h2 id="procurement-records-title">{t.records}</h2>
        <form method="get" role="search" className="grid gap-3">
          {lang === 'fr' && <input type="hidden" name="lang" value="fr" />}
          {from && <input type="hidden" name="from" value={from} />}
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid min-w-48 flex-1 gap-1 text-sm" htmlFor="q">{t.search}
              <Input id="q" name="q" type="search" defaultValue={query} placeholder={t.searchPlaceholder} size="touch" />
            </label>
            <Suspense fallback={<OrganizationFilterFallback lang={lang} value={organization} />}>
              <Await resolve={deferred.organizations} errorElement={<OrganizationFilterError lang={lang} value={organization} retryHref={frontDoorHref(state, { page: 1 })} />}>
                {(organizations) => <OrganizationFilterField lang={lang} value={organization} organizations={organizations} />}
              </Await>
            </Suspense>
            <label className="grid gap-1 text-sm">{t.sort}
              <NativeSelect name="sort" defaultValue={sort} size="touch">
                <option value="active">{t.sorts.active}</option>
                <option value="closing">{t.sorts.closing}</option>
                <option value="changed">{t.sorts.changed}</option>
              </NativeSelect>
            </label>
            <Button type="submit" size="touch">{t.apply}</Button>
          </div>
        </form>

        <ProcurementCatalogueResults lang={lang} query={query} organization={organization} sort={sort}
          page={page} from={from} limit={limit} total={total} nextOffset={nextOffset} items={items} />
      </section>
    </div>
  </CivicSignalShell>;
}
