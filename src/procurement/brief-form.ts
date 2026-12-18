import { getIntParam, getStringParam } from '@chester-hill-solutions/search-params';
import { normalizeForSearch } from '../text';
import type { ProcurementLang } from './format';
import { safeProcurementReturnTo } from './gate';

/**
 * The cited-brief form's rules, kept out of the route so they can be tested
 * without a router and shared by the client form and the server action.
 *
 * A brief names between three and ten chains: fewer than three is not a brief
 * of a market, and more than ten is a list nobody reads. The same function
 * decides the inline message and the action's rejection, so the two cannot
 * disagree about the boundary.
 */
export const briefChainLimits = { min: 3, max: 10 } as const;

export type BriefChainCountState = 'too-few' | 'ok' | 'too-many';

export function briefChainCountState(count: number): BriefChainCountState {
  if (count < briefChainLimits.min) return 'too-few';
  if (count > briefChainLimits.max) return 'too-many';
  return 'ok';
}

export function briefChainCountMessage(count: number, lang: ProcurementLang): string {
  const state = briefChainCountState(count);
  if (state === 'too-few') return lang === 'fr' ? 'Sélectionnez au moins 3 chaînes.' : 'Select at least 3 chains.';
  if (state === 'too-many') return lang === 'fr' ? 'Sélectionnez au plus 10 chaînes.' : 'Select at most 10 chains.';
  return lang === 'fr'
    ? `${count} chaînes sélectionnées`
    : `${count} ${count === 1 ? 'chain' : 'chains'} selected`;
}

export const seatLabels = {
  en: { capture: 'Capture', 'bd-gr': 'BD / GR' },
  fr: { capture: 'Capture (soumission)', 'bd-gr': 'BD / GR' },
} as const;

export function seatLabel(seat: 'capture' | 'bd-gr', lang: ProcurementLang): string {
  return seatLabels[lang][seat];
}

/**
 * Chain ids selected in the form but hidden by the current search filter.
 *
 * The checkboxes of hidden chains are not in the DOM, so the browser would not
 * submit them. The route renders these as hidden inputs; a selection survives
 * a filter change and the brief still contains what the reader picked.
 */
export function hiddenBriefChainIds(selected: readonly string[], visible: readonly { chainId: string }[]): string[] {
  const shown = new Set(visible.map(chain => chain.chainId));
  return [...new Set(selected)].filter(chainId => !shown.has(chainId));
}

/** What a submission really means: trimmed, blank-free and deduplicated chain ids. */
export function normalizeBriefChainIds(values: readonly string[]): string[] {
  return [...new Set(values.map(value => value.trim()).filter(Boolean))];
}

/** The bounded page and query shape the server-side brief search accepts. */
export const briefSearchMaxLength = 100;
export const briefPageSize = 20;
export const briefMaxPage = 1000;
export const briefSelectionMax = 20;
export const briefChainIdMaxLength = 160;

export type BriefChainOption = {
  chainId: string;
  title: { en: string; fr?: string | null };
  action: { label: { en: string; fr: string } };
};

type SearchableChain = BriefChainOption;

/** A single bounded chain id from a query param, or null when it is malformed or oversized. */
export function briefChainIdValue(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > briefChainIdMaxLength) return null;
  return /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(trimmed) ? trimmed : null;
}

/** Deduplicate and bound a list of chain ids, dropping malformed values. */
export function parseBriefChainIdList(values: readonly string[], max = briefSelectionMax): string[] {
  const unique: string[] = [];
  for (const value of values) {
    const id = briefChainIdValue(value);
    if (id && !unique.includes(id)) unique.push(id);
    if (unique.length >= max) break;
  }
  return unique;
}

/** The server-side search text from a brief-builder URL, bounded in length. */
export function briefSearchQuery(searchParams: URLSearchParams): string {
  return getStringParam(searchParams, 'q').slice(0, briefSearchMaxLength);
}

/** The one-based page from a brief-builder URL; junk falls back to 1 and huge values are capped. */
export function briefPageNumber(searchParams: URLSearchParams): number {
  return getIntParam(searchParams, 'page', { min: 1, max: briefMaxPage }) ?? 1;
}

/** The single explicitly added chain from Add-to-brief links, if it is a bounded id. */
export function briefAddChainParam(searchParams: URLSearchParams): string | null {
  return briefChainIdValue(searchParams.get('add'));
}

/** Selected chain ids carried through server search and pagination links. */
export function briefSelectionParam(searchParams: URLSearchParams): string[] {
  return parseBriefChainIdList(searchParams.getAll('selected'));
}

/** Keep a selection unique and reflect the checkbox state in the selection list. */
export function toggleBriefChainId(selected: readonly string[], chainId: string, checked: boolean): string[] {
  const id = briefChainIdValue(chainId);
  const current = new Set(selected);
  if (id) {
    if (checked) current.add(id);
    else current.delete(id);
  }
  return [...current];
}

/** Remove duplicate chain rows while preserving the order the sections rendered them. */
export function dedupeBriefChains<T extends { chainId: string }>(chains: readonly T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const chain of chains) {
    if (seen.has(chain.chainId)) continue;
    seen.add(chain.chainId);
    result.push(chain);
  }
  return result;
}

/**
 * Watched and explicitly added chains stay visible outside the current search
 * page without duplicating a row that is already on the page.
 */
export function pinnedBriefChains<T extends { chainId: string }>(input: {
  watched: readonly T[];
  added: T | null;
  page: readonly T[];
}): { watched: T[]; added: T | null } {
  const pageIds = new Set(input.page.map(chain => chain.chainId));
  const watched = dedupeBriefChains(input.watched).filter(chain => !pageIds.has(chain.chainId));
  const watchedIds = new Set(watched.map(chain => chain.chainId));
  const added = input.added && !pageIds.has(input.added.chainId) && !watchedIds.has(input.added.chainId)
    ? input.added : null;
  return { watched, added };
}

export type BriefBuilderHrefState = {
  path: string;
  lang: ProcurementLang;
  query?: string;
  page?: number;
  returnTo?: string | null;
  selected?: readonly string[];
};

/** The brief-builder URL for the current search, page, language and selection. */
export function briefBuilderHref(state: BriefBuilderHrefState): string {
  const params = new URLSearchParams();
  if (state.lang === 'fr') params.set('lang', 'fr');
  const returnTo = safeProcurementReturnTo(state.returnTo);
  if (returnTo) params.set('returnTo', returnTo);
  const query = (state.query ?? '').trim().slice(0, briefSearchMaxLength);
  if (query) params.set('q', query);
  const requestedPage = state.page ?? 1;
  const page = Number.isFinite(requestedPage)
    ? Math.min(Math.max(Math.trunc(requestedPage), 1), briefMaxPage) : 1;
  if (page > 1) params.set('page', String(page));
  for (const chainId of parseBriefChainIdList(state.selected ?? [])) params.append('selected', chainId);
  const search = params.toString();
  return state.path + (search ? '?' + search : '');
}

/** Filter chains by anything a reader would type: title, action or chain id, in either language. */
export function filterBriefChains<T extends SearchableChain>(chains: readonly T[], query: string): T[] {
  const needle = normalizeForSearch(query).trim();
  if (!needle) return [...chains];
  return chains.filter(chain => normalizeForSearch([
    chain.chainId, chain.title.en, chain.title.fr ?? '', chain.action.label.en, chain.action.label.fr,
  ].join(' ')).includes(needle));
}
