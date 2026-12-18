import { useContext, useEffect, useState } from 'react';
import { data, Form, Link, redirect, UNSAFE_DataRouterNavigationContext, useActionData, useLoaderData, useLocation } from 'react-router';
import { languageFromParams } from '../root';
import { workspaceGate } from '../middleware.server';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import {
  briefAddChainParam, briefBuilderHref, briefChainCountMessage, briefChainCountState, briefChainIdValue,
  briefChainLimits, briefPageNumber, briefPageSize, briefSearchMaxLength, briefSearchQuery, briefSelectionParam,
  dedupeBriefChains, hiddenBriefChainIds, normalizeBriefChainIds, pinnedBriefChains, seatLabel,
  toggleBriefChainId, type BriefChainOption,
} from '../../../../src/procurement/brief-form';
import type { ProcurementLang } from '../../../../src/procurement/format';
import { listChainOptionsByIds, listChains } from '../../../../src/procurement/store';
import { createCitedBrief, listWatchedChainIds } from '../../../../src/procurement/workspace';
import { safeProcurementReturnTo } from '../../../../src/procurement/gate';
import { readWorkspaceForm } from '../workspace.server';
import { ProcurementRouteErrorBoundary } from '../workspace-procurement';
import { withProcurementStore } from '../procurement-env.server';
import type { Route } from './+types/workspace-procurement-brief';

const copy = {
  en: {
    title: 'Create a cited brief', description: 'Select 3–10 chains. The artifact is public and dated.',
    chain: 'Chains', submit: 'Create public brief', titleLabel: 'Brief title', seat: 'Prepared by', name: 'Name',
    search: 'Search chains', searchPlaceholder: 'Title, action or solicitation number',
    searchSubmit: 'Search', clearSearch: 'Clear search',
    results: 'Matching chains', watched: 'Watched chains', added: 'Added chain',
    watchedNote: 'Your watched chains stay selectable on every page.',
    addedNote: 'Added from the record you came from and selected automatically.',
    selectionFull: 'Maximum of 10 chains selected. Deselect one to add another.',
    hiddenSelection: (n: number) => n === 1
      ? '1 selected chain is not on this page; it stays selected.'
      : n + ' selected chains are not on this page; they stay selected.',
    noMatchesFor: (query: string) => 'No chains match “' + query + '”.',
    showing: (from: number, to: number, total: number) => total === 0 ? '0 chains' : from + '–' + to + ' of ' + total + ' chains',
    pageOf: (page: number, pages: number) => 'Page ' + page + ' of ' + pages,
    previous: 'Previous', next: 'Next', pagesLabel: 'Chain pages',
    noMatches: 'No chains match this search.', noPage: 'There are no chains on this page.',
    loading: 'Loading chains…', titleRequired: 'Enter a brief title.', chainsInvalid: 'Select 3–10 chains.',
  },
  fr: {
    title: 'Créer une note citée', description: 'Sélectionnez 3 à 10 chaînes. L’artefact est public et daté.',
    chain: 'Chaînes', submit: 'Créer la note publique', titleLabel: 'Titre de la note', seat: 'Préparée par', name: 'Nom',
    search: 'Rechercher des chaînes', searchPlaceholder: 'Titre, action ou numéro de sollicitation',
    searchSubmit: 'Rechercher', clearSearch: 'Effacer la recherche',
    results: 'Chaînes correspondantes', watched: 'Chaînes suivies', added: 'Chaîne ajoutée',
    watchedNote: 'Vos chaînes suivies restent sélectionnables sur chaque page.',
    addedNote: 'Ajoutée depuis la fiche d’où vous venez et sélectionnée automatiquement.',
    selectionFull: 'Maximum de 10 chaînes sélectionnées. Désélectionnez-en une pour en ajouter une autre.',
    hiddenSelection: (n: number) => n === 1
      ? '1 chaîne sélectionnée n’est pas sur cette page; elle reste sélectionnée.'
      : n + ' chaînes sélectionnées ne sont pas sur cette page; elles restent sélectionnées.',
    noMatchesFor: (query: string) => 'Aucune chaîne ne correspond à « ' + query + ' ».',
    showing: (from: number, to: number, total: number) => total === 0 ? '0 chaîne' : from + '–' + to + ' sur ' + total + ' chaînes',
    pageOf: (page: number, pages: number) => 'Page ' + page + ' sur ' + pages,
    previous: 'Précédent', next: 'Suivant', pagesLabel: 'Pages des chaînes',
    noMatches: 'Aucune chaîne ne correspond à cette recherche.', noPage: 'Cette page ne contient aucune chaîne.',
    loading: 'Chargement des chaînes…', titleRequired: 'Entrez un titre de note.', chainsInvalid: 'Sélectionnez 3 à 10 chaînes.',
  },
} as const;

type Copy = (typeof copy)[ProcurementLang];
type BriefFormError = 'title' | 'chains';

export type BriefBuilderLoaderData = {
  chains: BriefChainOption[];
  watchedChains: BriefChainOption[];
  addedChain: BriefChainOption | null;
  selected: string[];
  query: string;
  page: number;
  pageSize: number;
  total: number;
  pageCount: number;
  lang: ProcurementLang;
  workspaceId: string;
  returnTo: string | null;
  path: string;
};

function optionFromListItem(item: Awaited<ReturnType<typeof listChains>>['items'][number]): BriefChainOption {
  return { chainId: item.chainId, title: item.title, action: { label: item.actionVerdict.label } };
}

export async function loader({ context, request }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const url = new URL(request.url);
  const lang = languageFromParams(url.searchParams) as ProcurementLang;
  const returnTo = safeProcurementReturnTo(url.searchParams.get('returnTo'));
  const query = briefSearchQuery(url.searchParams);
  const requestedPage = briefPageNumber(url.searchParams);
  const addId = briefAddChainParam(url.searchParams);
  const selectedParam = briefSelectionParam(url.searchParams);

  const loaded = await withProcurementStore(context, async db => {
    const watchedIds = normalizeBriefChainIds((await listWatchedChainIds(db, {
      workspaceId: gate.workspaceId, userId: gate.userId,
    })).map(value => briefChainIdValue(value)).filter((id): id is string => id !== null));
    const lookupIds = normalizeBriefChainIds([
      ...watchedIds,
      ...(addId ? [addId] : []),
      ...selectedParam,
    ]);
    const options = await listChainOptionsByIds(db, lookupIds);
    const byId = new Map(options.map(option => [option.chainId, option]));
    // Keep only options that exist in the currently published generation.
    const watchedChains = watchedIds
      .map(id => byId.get(id))
      .filter((option): option is BriefChainOption => option !== undefined);
    const addedChain = addId ? byId.get(addId) ?? null : null;
    const selected = normalizeBriefChainIds([
      ...selectedParam.filter(id => byId.has(id)),
      ...(addedChain ? [addedChain.chainId] : []),
    ]);

    let result = await listChains(db, {
      query: query || undefined, limit: briefPageSize, offset: (requestedPage - 1) * briefPageSize,
    });
    let page = requestedPage;
    if (result.total === 0) {
      page = 1;
    } else {
      const pageCount = Math.max(1, Math.ceil(result.total / briefPageSize));
      if (page > pageCount) {
        page = pageCount;
        result = await listChains(db, {
          query: query || undefined, limit: briefPageSize, offset: (page - 1) * briefPageSize,
        });
      }
    }
    const pageCount = Math.max(1, Math.ceil(result.total / briefPageSize));
    return {
      chains: result.items.map(optionFromListItem),
      watchedChains, addedChain, selected, query, page,
      pageSize: briefPageSize, total: result.total, pageCount,
    };
  });

  return data<BriefBuilderLoaderData>({
    ...loaded, lang, workspaceId: gate.workspaceId, returnTo, path: url.pathname,
  }, { headers: gate.headers });
}

export async function action({ context, request }: Route.ActionArgs) {
  const gate = workspaceGate(context);
  const form = await readWorkspaceForm(request);
  const url = new URL(request.url);
  const lang = languageFromParams(url.searchParams) as ProcurementLang;
  const chainIds = normalizeBriefChainIds(form.getAll('chainIds').map(String));
  const title = String(form.get('title') ?? '').trim();
  const seat = form.get('seat') === 'bd-gr' ? 'bd-gr' : 'capture';
  const name = String(form.get('name') ?? '').trim() || (lang === 'fr' ? 'Utilisateur de l’espace' : 'Workspace user');
  // Inline validation: a bad selection re-renders the form with a message
  // instead of throwing a bare 400 into the outage page.
  if (!title) return data<{ error: BriefFormError }>({ error: 'title' }, { status: 400, headers: gate.headers });
  if (!chainIds.length || briefChainCountState(chainIds.length) !== 'ok') {
    return data<{ error: BriefFormError }>({ error: 'chains' }, { status: 400, headers: gate.headers });
  }
  const brief = await withProcurementStore(context, db =>
    createCitedBrief(db, { workspaceId: gate.workspaceId, userId: gate.userId }, { title, chainIds, seat, name }));
  throw redirect('/' + lang + '/brief/' + encodeURIComponent(brief.briefId), { headers: gate.headers });
}

export function headers({ loaderHeaders }: Route.HeadersArgs) { return loaderHeaders; }

export function meta({ location }: Route.MetaArgs) {
  const lang = languageFromParams(new URLSearchParams(location.search)) as ProcurementLang;
  return [{ title: copy[lang].title + ' · CivicSignal' }];
}

function titleErrorMessage(t: Copy, actionData: { error?: BriefFormError } | null | undefined): string | null {
  return actionData?.error === 'title' ? t.titleRequired : null;
}

function chainsErrorMessage(
  t: Copy, actionData: { error?: BriefFormError } | null | undefined,
  countState: ReturnType<typeof briefChainCountState>, selectedCount: number, lang: ProcurementLang,
): string | null {
  if (actionData?.error !== 'chains') return null;
  return countState !== 'ok' ? briefChainCountMessage(selectedCount, lang) : t.chainsInvalid;
}

function ChainCheckbox({ chain, lang, checked, disabled, onToggle, describedBy }: {
  chain: BriefChainOption; lang: ProcurementLang; checked: boolean; disabled: boolean;
  onToggle: (chainId: string, checked: boolean) => void; describedBy?: string;
}) {
  return <label className="flex min-h-11 cursor-pointer items-start gap-2 py-2">
    <input type="checkbox" name="chainIds" value={chain.chainId} checked={checked} disabled={disabled}
      aria-describedby={describedBy}
      className="mt-0.5 size-5 shrink-0" onChange={event => onToggle(chain.chainId, event.currentTarget.checked)} />
    <span className="min-w-0 break-words">{chain.title[lang] ?? chain.title.en} · {chain.action.label[lang]}</span>
  </label>;
}

function ChainList({ chains, lang, selectedIds, selectionFull, onToggle, disabledDescription }: {
  chains: readonly BriefChainOption[]; lang: ProcurementLang; selectedIds: ReadonlySet<string>;
  selectionFull: boolean; onToggle: (chainId: string, checked: boolean) => void; disabledDescription?: string;
}) {
  return <ul className="workspace-editorial-list">
    {chains.map(chain => {
      const disabled = !selectedIds.has(chain.chainId) && selectionFull;
      return <li key={chain.chainId}>
        <ChainCheckbox chain={chain} lang={lang} checked={selectedIds.has(chain.chainId)}
          disabled={disabled} onToggle={onToggle}
          describedBy={disabled ? disabledDescription : undefined} />
      </li>;
    })}
  </ul>;
}

function ChainSearchForm({ t, lang, path, query, returnTo, selected, resetHref }: {
  t: Copy; lang: ProcurementLang; path: string; query: string; returnTo: string | null;
  selected: readonly string[]; resetHref: string;
}) {
  return <Form method="get" action={path} role="search" className="flex flex-wrap items-end gap-3">
    {lang === 'fr' && <input type="hidden" name="lang" value="fr" />}
    {returnTo && <input type="hidden" name="returnTo" value={returnTo} />}
    {selected.map(chainId => <input key={chainId} type="hidden" name="selected" value={chainId} />)}
    <label className="grid min-w-48 flex-1 gap-1 text-sm" htmlFor="brief-chain-search">{t.search}
      <Input key={query} id="brief-chain-search" name="q" type="search" defaultValue={query}
        placeholder={t.searchPlaceholder} maxLength={briefSearchMaxLength} size="touch"
        enterKeyHint="search" autoCorrect="off" autoCapitalize="none" spellCheck={false}
        aria-describedby="brief-chain-status" />
    </label>
    <Button type="submit" size="touch" variant="outline">{t.searchSubmit}</Button>
    {query && <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to={resetHref}>{t.clearSearch}</Link>}
  </Form>;
}

function PinnedChainSections({ t, lang, pinned, selectedIds, selectionFull, onToggle }: {
  t: Copy; lang: ProcurementLang; pinned: ReturnType<typeof pinnedBriefChains<BriefChainOption>>;
  selectedIds: ReadonlySet<string>; selectionFull: boolean;
  onToggle: (chainId: string, checked: boolean) => void;
}) {
  const added = pinned.added;
  const addedDisabled = added ? !selectedIds.has(added.chainId) && selectionFull : false;
  return <>
    {pinned.watched.length > 0 && <section className="grid min-w-0 gap-1" aria-labelledby="brief-watched-title">
      <h2 id="brief-watched-title">{t.watched}</h2>
      <p className="muted">{t.watchedNote}</p>
      <ChainList chains={pinned.watched} lang={lang} selectedIds={selectedIds}
        selectionFull={selectionFull} onToggle={onToggle} disabledDescription="brief-selection-limit" />
    </section>}
    {added && <section className="grid min-w-0 gap-1" aria-labelledby="brief-added-title">
      <h2 id="brief-added-title">{t.added}</h2>
      <p className="muted">{t.addedNote}</p>
      <ul className="workspace-editorial-list"><li>
        <ChainCheckbox chain={added} lang={lang} checked={selectedIds.has(added.chainId)}
          disabled={addedDisabled} onToggle={onToggle}
          describedBy={addedDisabled ? 'brief-selection-limit' : undefined} />
      </li></ul>
    </section>}
  </>;
}

function ChainPickerFieldset({
  t, lang, loading, pinned, chains, selected, query, page, total, pageCount,
  actionError, previousHref, nextHref, onToggle,
}: {
  t: Copy; lang: ProcurementLang; loading: boolean;
  pinned: ReturnType<typeof pinnedBriefChains<BriefChainOption>>; chains: readonly BriefChainOption[];
  selected: readonly string[]; query: string; page: number; total: number; pageCount: number; actionError: string | null;
  previousHref: string | null; nextHref: string | null; onToggle: (chainId: string, checked: boolean) => void;
}) {
  const selectedIds = new Set(selected);
  const selectionFull = selected.length >= briefChainLimits.max;
  const visibleChains = dedupeBriefChains([
    ...pinned.watched, ...(pinned.added ? [pinned.added] : []), ...chains,
  ]);
  const hiddenIds = hiddenBriefChainIds(selected, visibleChains);
  const from = total === 0 || chains.length === 0 ? 0 : (page - 1) * briefPageSize + 1;
  const to = from === 0 ? 0 : from + chains.length - 1;
  return <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
    <legend className="text-base font-semibold">{t.chain}</legend>
    <p id="brief-chain-status" className="muted" aria-live="polite">
      {t.showing(from, to, total)} · {briefChainCountMessage(selected.length, lang)}
      {hiddenIds.length > 0 && <> · {t.hiddenSelection(hiddenIds.length)}</>}
    </p>
    {actionError && <p id="brief-chains-error" className="workspace-notice" role="alert">{actionError}</p>}
    {selectionFull && <p id="brief-selection-limit" className="muted">{t.selectionFull}</p>}
    {loading && <p className="muted" role="status" aria-live="polite">{t.loading}</p>}
    <PinnedChainSections t={t} lang={lang} pinned={pinned} selectedIds={selectedIds}
      selectionFull={selectionFull} onToggle={onToggle} />
    <section className="grid min-w-0 gap-1" aria-labelledby="brief-results-title">
      <h2 id="brief-results-title">{t.results}</h2>
      {chains.length > 0
        ? <ChainList chains={chains} lang={lang} selectedIds={selectedIds}
            selectionFull={selectionFull} onToggle={onToggle} disabledDescription="brief-selection-limit" />
        : <p className="muted" role="status">{total === 0 ? (query ? t.noMatchesFor(query) : t.noMatches) : t.noPage}</p>}
      <p className="muted">{t.pageOf(page, pageCount)}</p>
      {(previousHref || nextHref) && <nav className="flex flex-wrap items-center gap-4" aria-label={t.pagesLabel}>
        {previousHref && <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to={previousHref} rel="prev">{t.previous}</Link>}
        {nextHref && <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to={nextHref} rel="next">{t.next}</Link>}
      </nav>}
    </section>
    {/* A selected chain with no checkbox on the current page or pinned
        section has no DOM control of its own; the hidden input keeps it in
        the submission so it still counts toward 3–10. */}
    {hiddenIds.map(chainId => <input key={chainId} type="hidden" name="chainIds" value={chainId} />)}
  </fieldset>;
}

export function BriefBuilderPage({ loaderData, actionData }: {
  loaderData: BriefBuilderLoaderData; actionData?: { error?: BriefFormError } | null;
}) {
  const {
    chains, watchedChains, addedChain, selected: initialSelected, query, page, total, pageCount,
    lang, returnTo, path,
  } = loaderData;
  const t = copy[lang];
  const location = useLocation();
  const navigation = useContext(UNSAFE_DataRouterNavigationContext)?.navigation;
  const loading = navigation?.state !== undefined && navigation.state !== 'idle';
  const [selected, setSelected] = useState<string[]>(initialSelected);
  const [title, setTitle] = useState('');
  // Server search and pagination are GET navigations; reset the client copy of
  // the selection from the URL (which carries every selected id) when the query
  // string changes, but keep local edits across an inline action error.
  useEffect(() => { setSelected(initialSelected); }, [location.search]);
  const pinned = pinnedBriefChains({ watched: watchedChains, added: addedChain, page: chains });
  const countState = briefChainCountState(selected.length);
  const canSubmit = title.trim().length > 0 && countState === 'ok';
  const titleError = titleErrorMessage(t, actionData);
  const actionError = chainsErrorMessage(t, actionData, countState, selected.length, lang);
  const stateHref = briefBuilderHref({ path, lang, query, page, returnTo, selected });
  const searchResetHref = briefBuilderHref({ path, lang, returnTo, selected });
  const previousHref = page > 1
    ? briefBuilderHref({ path, lang, query, page: page - 1, returnTo, selected }) : null;
  const nextHref = page < pageCount
    ? briefBuilderHref({ path, lang, query, page: page + 1, returnTo, selected }) : null;

  function toggle(chainId: string, checked: boolean) {
    setSelected(current => toggleBriefChainId(current, chainId, checked));
  }

  return <section className="workspace-surface" aria-labelledby="procurement-brief-create-title" aria-busy={loading || undefined}>
    <h1 id="procurement-brief-create-title">{t.title}</h1>
    <p>{t.description}</p>
    <ChainSearchForm t={t} lang={lang} path={path} query={query} returnTo={returnTo}
      selected={selected} resetHref={searchResetHref} />
    <Form method="post" action={stateHref} className="mt-4 grid gap-3">
      <label className="grid gap-1 text-sm" htmlFor="brief-title">{t.titleLabel}
        <Input id="brief-title" name="title" required maxLength={240} value={title}
          aria-invalid={titleError ? true : undefined}
          aria-describedby={titleError ? 'brief-title-error' : undefined}
          onChange={event => setTitle(event.currentTarget.value)} size="touch" />
        {titleError && <span id="brief-title-error" className="workspace-notice" role="alert">{titleError}</span>}
      </label>
      <label className="grid gap-1 text-sm" htmlFor="brief-name">{t.name}
        <Input id="brief-name" name="name" maxLength={160} size="touch" />
      </label>
      <label className="grid gap-1 text-sm" htmlFor="brief-seat">{t.seat}
        <NativeSelect id="brief-seat" name="seat" defaultValue="capture" size="touch">
          <option value="capture">{seatLabel('capture', lang)}</option>
          <option value="bd-gr">{seatLabel('bd-gr', lang)}</option>
        </NativeSelect>
      </label>
      <ChainPickerFieldset t={t} lang={lang} loading={loading} pinned={pinned} chains={chains}
        selected={selected} query={query} page={page} total={total} pageCount={pageCount} actionError={actionError}
        previousHref={previousHref} nextHref={nextHref} onToggle={toggle} />
      <div>
        <Button type="submit" size="touch" isDisabled={!canSubmit || loading}>{t.submit}</Button>
      </div>
    </Form>
  </section>;
}

export default function CreateBrief() {
  const loaderData = useLoaderData<typeof loader>() as BriefBuilderLoaderData;
  const actionData = useActionData<typeof action>() as { error?: BriefFormError } | undefined;
  return <BriefBuilderPage loaderData={loaderData} actionData={actionData} />;
}

export function ErrorBoundary() {
  return <ProcurementRouteErrorBoundary />;
}
