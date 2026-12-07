import { normalizeForSearch } from '../text';
import type { ProcurementLang } from './format';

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

type SearchableChain = {
  chainId: string;
  title: { en: string; fr?: string | null };
  action: { label: { en: string; fr: string } };
};

/** Filter chains by anything a reader would type: title, action or chain id, in either language. */
export function filterBriefChains<T extends SearchableChain>(chains: readonly T[], query: string): T[] {
  const needle = normalizeForSearch(query).trim();
  if (!needle) return [...chains];
  return chains.filter(chain => normalizeForSearch([
    chain.chainId, chain.title.en, chain.title.fr ?? '', chain.action.label.en, chain.action.label.fr,
  ].join(' ')).includes(needle));
}
