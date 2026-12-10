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
