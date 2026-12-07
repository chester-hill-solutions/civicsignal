import type { WorkspaceWatchResult } from '../../../src/web/workspace-watchlist.server';

export const workspaceWatchCopy = {
  en: {
    heading: 'Watchlist', description: 'Review the latest saved results for followed provisions and Gazette terms across your policy files.',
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
    never: 'Watching — no completed check yet', unavailable: 'Saved result unavailable', checked: 'Last checked', window: 'Checked window',
    states: { watching: 'Watching', 'saved-not-watching': 'Saved, not watching',
      'not-watching-exclusions': 'Not watching — exclusions', 'watching-with-exclusions': 'Watching with exclusions' },
    savedHeading: 'Saved, not watching', savedDescription: 'These terms are saved in setup but are not being watched. Open the file to review its terms.',
    capabilityUnavailable: 'Gazette checks are unavailable in this workspace. Gazette terms are not being watched; followed provisions are unaffected.',
    excluded: 'Excluded',
    savedReason: 'Gazette checks are unavailable, so this term is saved but not watched.',
    exclusionsReason: 'Gazette terms cannot use exclusions, so this term is not watched.',
    blockedReason: 'Exclusions block checks until the terms change.',
    nothingChecked: 'No watch entries are being checked yet.',
    quiet: 'No matching changes in the checked window', predates: 'Publication predates the checked window',
    baseline: 'Archive baseline', more: 'More pages available', noMatches: 'No matches in this saved page',
    changes: (count: number) => count === 1 ? '1 recorded change' : `${count} recorded changes`,
    matches: (count: number) => count === 1 ? '1 match in this saved page' : `${count} matches in this saved page`,
  },
  fr: {
    heading: 'Liste de veille', description: 'Consultez les derniers résultats enregistrés pour les dispositions suivies et les termes de la Gazette dans vos dossiers.',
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
    never: 'En veille — aucune vérification complète', unavailable: 'Résultat enregistré indisponible', checked: 'Dernière vérification', window: 'Période vérifiée',
    states: { watching: 'En veille', 'saved-not-watching': 'Enregistré, pas en veille',
      'not-watching-exclusions': 'Pas en veille — exclusions', 'watching-with-exclusions': 'En veille avec exclusions' },
    savedHeading: 'Enregistrés, pas en veille', savedDescription: 'Ces termes sont enregistrés dans la configuration, mais ne sont pas en veille. Ouvrez le dossier pour revoir ses termes.',
    capabilityUnavailable: 'Les vérifications de la Gazette sont indisponibles dans cet espace. Les termes de la Gazette ne sont pas en veille; les dispositions suivies ne sont pas touchées.',
    excluded: 'Exclu',
    savedReason: 'Les vérifications de la Gazette sont indisponibles; ce terme est enregistré, mais pas en veille.',
    exclusionsReason: 'Les termes de la Gazette ne peuvent pas utiliser d’exclusions; ce terme n’est donc pas en veille.',
    blockedReason: 'Les exclusions bloquent les vérifications jusqu’à la modification des termes.',
    nothingChecked: 'Aucune entrée de veille n’est vérifiée pour le moment.',
    quiet: 'Aucun changement correspondant dans la période vérifiée', predates: 'La publication est antérieure à la période vérifiée',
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
