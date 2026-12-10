import type { PolicyWatchStateKind } from '../../../src/web/policy-watch-state';

export type WatchLanguage = 'en' | 'fr';

/**
 * The one vocabulary for the four watch states. Every surface that renders a
 * state badge reads these labels; no surface keeps its own table.
 *
 * This lives beside watch-presentation.tsx in a plain .ts module so the shared
 * test program (which has no JSX setting) can import it without pulling in TSX.
 */
export const watchStateLabels: Record<WatchLanguage, Record<PolicyWatchStateKind, string>> = {
  en: {
    watching: 'Watching',
    'saved-not-watching': 'Saved, not watching',
    'not-watching-exclusions': 'Not watching — exclusions',
    'watching-with-exclusions': 'Watching with exclusions',
  },
  fr: {
    watching: 'En veille',
    'saved-not-watching': 'Enregistré, pas en veille',
    'not-watching-exclusions': 'Pas en veille — exclusions',
    'watching-with-exclusions': 'En veille avec exclusions',
  },
};

/**
 * Why a state is or is not watching. The Gazette tab and the Watchlist used to
 * carry overlapping copies of these; the richer wording wins where the two
 * described the same fact.
 */
export const watchStateReasons: Record<WatchLanguage, Record<PolicyWatchStateKind, string>> = {
  en: {
    watching: 'Gazette checks use this term.',
    'saved-not-watching': 'Gazette checks are unavailable, so this term is saved but not watched.',
    'not-watching-exclusions': 'Gazette terms cannot use exclusions, so this term is not watched.',
    'watching-with-exclusions': 'This term includes exclusions. Edit the terms before checking; the existing lane is kept.',
  },
  fr: {
    watching: 'Les vérifications de la Gazette utilisent ce terme.',
    'saved-not-watching': 'Les vérifications de la Gazette sont indisponibles; ce terme est enregistré, mais pas en veille.',
    'not-watching-exclusions': 'Les termes de la Gazette ne peuvent pas utiliser d’exclusions; ce terme n’est donc pas en veille.',
    'watching-with-exclusions': 'Ce terme contient des exclusions. Modifiez les termes avant de vérifier; la voie existante est conservée.',
  },
};

/**
 * The check-result vocabulary: no completed check, a saved result that cannot
 * be read, a completed check with no matching changes, and a publication older
 * than the checked window. The Watchlist, the Canada Gazette tab and a policy
 * file's Followed provisions tab all describe these same four facts, so they
 * render this table instead of keeping their own wording.
 */
export type WatchResultKind = 'never' | 'unavailable' | 'quiet' | 'predates';

export const watchResultCopy: Record<WatchLanguage, Record<WatchResultKind, string>> = {
  en: {
    never: 'Watching — no completed check yet',
    unavailable: 'Saved result unavailable',
    quiet: 'No matching changes in the checked window',
    predates: 'Publication predates the checked window',
  },
  fr: {
    never: 'En veille — aucune vérification complète',
    unavailable: 'Résultat enregistré indisponible',
    quiet: 'Aucun changement correspondant dans la période vérifiée',
    predates: 'La publication est antérieure à la période vérifiée',
  },
};

/** The one way a surface renders a result state. */
export function watchResultMessage(language: WatchLanguage, kind: WatchResultKind): string {
  return watchResultCopy[language][kind];
}

/**
 * The one way a watch surface displays a time. Display only: it formats a
 * value the surface already has and never changes a stored value, an API
 * payload or a submitted form field.
 *
 * Toronto is the product's display zone (the Watchlist's hill-climbed
 * format). Date-only strings are calendar dates, not instants: Intl parses
 * '2026-12-09' as UTC midnight, so formatting it in Toronto would shift it back
 * a day (December 9 would render as December 8). A date-only value therefore
 * keeps its calendar date by formatting in UTC with date-only options.
 * Timestamps (full ISO strings or epoch milliseconds) are real instants and
 * convert to Toronto.
 */
export function watchTime(value: string | number, language: WatchLanguage): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return typeof value === 'string' ? value : '';
  const dateOnly = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  return new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', dateOnly
    ? { dateStyle: 'medium', timeZone: 'UTC' }
    : { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto' }).format(date);
}
