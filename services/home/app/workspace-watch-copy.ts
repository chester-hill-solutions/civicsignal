import type { WorkspaceWatchResult } from '../../../src/web/workspace-watchlist.server';

export const workspaceWatchCopy = {
  en: {
    heading: 'Watchlist', description: 'Review the latest saved results for followed provisions and Gazette terms across your policy files.',
    items: 'Watched items', provision: 'Followed provision', gazette: 'Gazette term', en: 'English', fr: 'French',
    empty: 'Nothing is being watched yet.', emptyPage: 'No watched items on this page.', files: 'Policy files', pages: 'Watchlist pages',
    first: 'First page', next: 'Next page',
    never: 'No completed check yet', unavailable: 'Saved result unavailable', checked: 'Last checked', window: 'Checked window',
    quiet: 'No matching changes in the checked window', predates: 'Publication predates the checked window',
    baseline: 'Archive baseline', more: 'More pages available', noMatches: 'No matches in this saved page',
    changes: (count: number) => count === 1 ? '1 recorded change' : `${count} recorded changes`,
    matches: (count: number) => count === 1 ? '1 match in this saved page' : `${count} matches in this saved page`,
  },
  fr: {
    heading: 'Liste de veille', description: 'Consultez les derniers résultats enregistrés pour les dispositions suivies et les termes de la Gazette dans vos dossiers.',
    items: 'Éléments suivis', provision: 'Disposition suivie', gazette: 'Terme de la Gazette', en: 'Anglais', fr: 'Français',
    empty: 'Aucun élément n’est suivi pour le moment.', emptyPage: 'Aucun élément suivi sur cette page.', files: 'Dossiers', pages: 'Pages de veille',
    first: 'Première page', next: 'Page suivante',
    never: 'Aucune vérification complète', unavailable: 'Résultat enregistré indisponible', checked: 'Dernière vérification', window: 'Période vérifiée',
    quiet: 'Aucun changement correspondant dans la période vérifiée', predates: 'La publication est antérieure à la période vérifiée',
    baseline: 'Relevé des archives', more: 'D’autres pages sont disponibles', noMatches: 'Aucun résultat dans cette page enregistrée',
    changes: (count: number) => count === 1 ? '1 changement enregistré' : `${count} changements enregistrés`,
    matches: (count: number) => count === 1 ? '1 résultat dans cette page enregistrée' : `${count} résultats dans cette page enregistrée`,
  },
};

type Language = keyof typeof workspaceWatchCopy;

export function summarizeWorkspaceWatch(result: WorkspaceWatchResult, t: typeof workspaceWatchCopy[Language]) {
  switch (result.state) {
    case 'unchecked': return t.never;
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
