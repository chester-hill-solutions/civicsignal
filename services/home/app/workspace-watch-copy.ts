import type { WorkspaceWatchResult } from '../../../src/web/workspace-watchlist';
import { watchResultCopy, watchStateLabels, watchStateReasons } from './watch-state-copy';

export const workspaceWatchCopy = {
  en: {
    heading: 'Watchlist', description: 'Review the latest saved results for followed provisions and Gazette terms across your policy files.',
    loading: 'Loading watchlist…', unavailableTitle: 'Watchlist unavailable',
    loadError: 'The watchlist could not load. Your followed provisions, saved results and policy files are unchanged. Try again.',
    deniedTitle: 'Workspace unavailable', denied: 'This workspace or page is not available to your account.',
    backToWorkspaces: 'Your workspaces', retry: 'Retry',
    items: 'Watch entries', provision: 'Followed provision', gazette: 'Gazette term', en: 'English', fr: 'French',
    columns: { term: 'Term', file: 'File', type: 'Type', language: 'Language', state: 'State', checked: 'Checked', result: 'Result' },
    filterTitle: 'Filter watchlist', filterKind: 'Type', filterState: 'Check state', filterFile: 'Policy file',
    allKinds: 'All types', allStates: 'All check states', allFiles: 'All files', apply: 'Apply filters', reset: 'Clear filters',
    checkStates: { unchecked: 'Never checked', unavailable: 'Unavailable', completed: 'Completed' },
    emptyFiltered: 'No watch entries match these filters.',
    officialRecord: 'Official record', noSource: 'No official link',
    followed: 'Followed', followedUnknown: 'Followed date not recorded', notChecked: 'Not checked yet',
    empty: 'Nothing is being watched yet.', emptyPage: 'No watched items on this page.', files: 'Policy files', pages: 'Watchlist pages',
    addTitle: 'Add to watchlist', addDescription: 'Open a policy file to follow a saved provision or add Canada Gazette watch terms.',
    openFile: 'Open file', addGazette: 'Add Gazette terms',
    addNoFiles: 'Create a policy file first, then add a provision or Gazette term.', createFile: 'Create a policy file',
    first: 'First page', next: 'Next page',
    never: watchResultCopy.en.never, unavailable: watchResultCopy.en.unavailable, checked: 'Last checked', window: 'Checked window',
    states: watchStateLabels.en,
    savedHeading: 'Saved, not watching', savedDescription: 'These terms are saved in setup but are not being watched. Open the file to review its terms.',
    capabilityUnavailable: 'Gazette checks are unavailable in this workspace. Gazette terms are not being watched; followed provisions are unaffected.',
    excluded: 'Excluded',
    savedReason: watchStateReasons.en['saved-not-watching'],
    exclusionsReason: watchStateReasons.en['not-watching-exclusions'],
    blockedReason: watchStateReasons.en['watching-with-exclusions'],
    nothingChecked: 'No watch entries are being checked yet.',
    quiet: watchResultCopy.en.quiet, predates: watchResultCopy.en.predates,
    baseline: 'Archive baseline', more: 'More pages available', noMatches: 'No matches in this saved page',
    changes: (count: number) => count === 1 ? '1 recorded change' : `${count} recorded changes`,
    matches: (count: number) => count === 1 ? '1 match in this saved page' : `${count} matches in this saved page`,
  },
  fr: {
    heading: 'Liste de veille', description: 'Consultez les derniers résultats enregistrés pour les dispositions suivies et les termes de la Gazette dans vos dossiers.',
    loading: 'Chargement de la liste de veille…', unavailableTitle: 'Liste de veille indisponible',
    loadError: 'La liste de veille n’a pas pu être chargée. Vos dispositions suivies, résultats enregistrés et dossiers sont inchangés. Réessayez.',
    deniedTitle: 'Espace de travail inaccessible', denied: 'Cet espace de travail ou cette page n’est pas accessible avec votre compte.',
    backToWorkspaces: 'Vos espaces de travail', retry: 'Réessayer',
    items: 'Entrées de veille', provision: 'Disposition suivie', gazette: 'Terme de la Gazette', en: 'Anglais', fr: 'Français',
    columns: { term: 'Terme', file: 'Dossier', type: 'Type', language: 'Langue', state: 'État', checked: 'Vérifié', result: 'Résultat' },
    filterTitle: 'Filtrer la liste de veille', filterKind: 'Type', filterState: 'État de la vérification', filterFile: 'Dossier',
    allKinds: 'Tous les types', allStates: 'Tous les états de vérification', allFiles: 'Tous les dossiers', apply: 'Appliquer les filtres', reset: 'Effacer les filtres',
    checkStates: { unchecked: 'Jamais vérifié', unavailable: 'Indisponible', completed: 'Vérifié' },
    emptyFiltered: 'Aucune entrée de veille ne correspond à ces filtres.',
    officialRecord: 'Document officiel', noSource: 'Aucun lien officiel',
    followed: 'Suivi depuis', followedUnknown: 'Date de suivi non enregistrée', notChecked: 'Pas encore vérifié',
    empty: 'Aucun élément n’est suivi pour le moment.', emptyPage: 'Aucun élément suivi sur cette page.', files: 'Dossiers', pages: 'Pages de veille',
    addTitle: 'Ajouter à la liste de veille', addDescription: 'Ouvrez un dossier pour suivre une disposition enregistrée ou ajouter des termes de veille de la Gazette du Canada.',
    openFile: 'Ouvrir le dossier', addGazette: 'Ajouter des termes de la Gazette',
    addNoFiles: 'Créez d’abord un dossier, puis ajoutez une disposition ou un terme de la Gazette.', createFile: 'Créer un dossier',
    first: 'Première page', next: 'Page suivante',
    never: watchResultCopy.fr.never, unavailable: watchResultCopy.fr.unavailable, checked: 'Dernière vérification', window: 'Période vérifiée',
    states: watchStateLabels.fr,
    savedHeading: 'Enregistrés, pas en veille', savedDescription: 'Ces termes sont enregistrés dans la configuration, mais ne sont pas en veille. Ouvrez le dossier pour revoir ses termes.',
    capabilityUnavailable: 'Les vérifications de la Gazette sont indisponibles dans cet espace. Les termes de la Gazette ne sont pas en veille; les dispositions suivies ne sont pas touchées.',
    excluded: 'Exclu',
    savedReason: watchStateReasons.fr['saved-not-watching'],
    exclusionsReason: watchStateReasons.fr['not-watching-exclusions'],
    blockedReason: watchStateReasons.fr['watching-with-exclusions'],
    nothingChecked: 'Aucune entrée de veille n’est vérifiée pour le moment.',
    quiet: watchResultCopy.fr.quiet, predates: watchResultCopy.fr.predates,
    baseline: 'Relevé des archives', more: 'D’autres pages sont disponibles', noMatches: 'Aucun résultat dans cette page enregistrée',
    changes: (count: number) => count === 1 ? '1 changement enregistré' : `${count} changements enregistrés`,
    matches: (count: number) => count === 1 ? '1 résultat dans cette page enregistrée' : `${count} résultats dans cette page enregistrée`,
  },
};

type Language = keyof typeof workspaceWatchCopy;
type WatchState = keyof typeof workspaceWatchCopy[Language]['states'];

export function summarizeWorkspaceWatch(result: WorkspaceWatchResult, t: typeof workspaceWatchCopy[Language],
  { state, canCheck }: { state: WatchState; canCheck: boolean }) {
  switch (result.state) {
    case 'unchecked':
      if (state === 'not-watching-exclusions') return t.exclusionsReason;
      if (state === 'watching-with-exclusions') return t.blockedReason;
      if (state === 'saved-not-watching') return t.savedReason;
      return canCheck ? t.never : t.savedReason;
    case 'unavailable': return t.unavailable;
    case 'provision':
      if (result.matchCount > 0) return t.changes(result.matchCount);
      return result.publicationPredatesWindow ? t.predates : t.quiet;
    case 'gazette': {
      const matches = result.matchCount === 0 ? t.noMatches : t.matches(result.matchCount);
      return [result.baseline && t.baseline, matches, result.hasMore && t.more].filter(Boolean).join(' · ');
    }
  }
}
