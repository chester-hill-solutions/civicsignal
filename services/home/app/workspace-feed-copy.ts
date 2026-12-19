import type { FeedFlag, FeedMatchReason, FeedSource } from '../../../src/web/policy-file-feed';
import type { WorkspaceFeedMeta, WorkspaceFeedSourceSummaryState } from '../../../src/web/workspace-feed';
import { coverageMatrixCopy, formatDate } from './policy-file-feed-copy';

type Language = 'en' | 'fr';

const sourceLabelsEn: Record<FeedSource, string> = {
  committee: 'Committees', 'committee-report': 'Committee reports', hansard: 'Hansard', gazette: 'Gazette',
  evidence: 'Evidence', note: 'Notes', bill: 'Bills', consultation: 'Consultations', publication: 'Publications',
  funding: 'Funding', 'written-question': 'Written questions',
};
const sourceLabelsFr: Record<FeedSource, string> = {
  committee: 'Comités', 'committee-report': 'Rapports du comité', hansard: 'Hansard', gazette: 'Gazette',
  evidence: 'Preuves', note: 'Notes', bill: 'Projets de loi', consultation: 'Consultations', publication: 'Publications',
  funding: 'Financement', 'written-question': 'Questions écrites',
};

const flagLabelsEn: Record<FeedFlag, string> = {
  priority: 'Priority', review: 'Review', 'follow-up': 'Follow-up', irrelevant: 'Irrelevant',
};
const flagLabelsFr: Record<FeedFlag, string> = {
  priority: 'Priorité', review: 'À revoir', 'follow-up': 'Relance', irrelevant: 'Non pertinent',
};

const coverageLabels: Record<Language, Record<WorkspaceFeedSourceSummaryState, string>> = {
  en: { covered: 'Covered', partial: 'Partial', 'not-covered': 'Not covered', unavailable: 'Unavailable', mixed: 'Mixed' },
  fr: { covered: 'Couvert', partial: 'Partiel', 'not-covered': 'Non connecté', unavailable: 'Indisponible', mixed: 'Mixte' },
};

const fileStateLabels = {
  en: {
    available: 'Available', unavailable: 'Unavailable', success: 'Checked', partial: 'Partial',
    failed: 'Failed', unknown: 'Not checked',
  },
  fr: {
    available: 'Disponible', unavailable: 'Indisponible', success: 'Vérifié',
    partial: 'Partiel',
    failed: 'Échec', unknown: 'Non vérifié',
  },
};

export type WorkspaceFeedFileState = keyof typeof fileStateLabels.en;
export type WorkspaceFeedSourceState = WorkspaceFeedSourceSummaryState;

const en = {
  title: 'Feed',
  description: 'New developments across the policy files you follow.',
  heroSummary: (files: number, rows: number) => `${files} ${files === 1 ? 'file' : 'files'} · ${rows} ${rows === 1 ? 'record' : 'records'}`,
  lastChecked: (value: string | null) => value ? `Last stored check: ${value}` : 'No stored check yet',
  openInbox: 'Triage unread in Inbox',
  openFilesCta: 'Policy files',
  sourceChipsLabel: 'Filter by source',
  allUpdates: 'All updates',
  filtersToggle: 'Filters',
  filesTitle: 'Your files',
  railCoverageSummary: (checked: number, total: number, partial: number) =>
    `${checked} of ${total} source-language cells checked · ${partial} partial`,
  coverageLink: 'View full coverage and matrices',
  sourceSummaryLabel: 'Source coverage summary',
  fileChecked: (value: string) => `Last check: ${value}`,
  fileRowCount: (count: number) => `${count} ${count === 1 ? 'record' : 'records'}`,
  feedGenerated: (value: string) => `Preview assembled: ${value}`,
  rowActions: (title: string) => `Actions for ${title}`,
  excerptLabel: 'Excerpt from source',
  loading: 'Checking your authorized files…',
  retry: 'Try again',
  sortIndication: 'Newest first · source-reported date',
  boundary: 'Bounded live preview: this page reads up to 12 authorized policy files and shows at most 60 records (each file’s live preview is limited to 20 records; saved items appear alongside them). Coverage reflects stored source observations and configured file criteria — a quiet, partial, unavailable or not-connected view is never an all-clear.',
  filesBound: (shown: number, total: number) => `Showing ${shown} of ${total} readable policy files; other authorized files are outside this bounded preview.`,
  rowsBound: (shown: number, total: number) => `Showing the newest ${shown} of ${total} records collected in this bounded preview. Open a file for its full preview and history.`,
  fileRowsBound: 'More records exist in this file than are shown here.',
  resultCount: (shown: number, total: number) => shown === total
    ? `${shown} ${shown === 1 ? 'record' : 'records'}`
    : `${shown} of ${total} records`,
  filterTitle: 'Filter feed', filterFile: 'File', filterSource: 'Source', filterLanguage: 'Language',
  filterFlag: 'Flag', filterSaved: 'Saved / tracked', fromDate: 'From date', toDate: 'To date',
  allFiles: 'All files', allSources: 'All sources', allLanguages: 'All languages',
  allFlags: 'All flags', allSaved: 'All records', savedOption: 'Saved', trackedOption: 'Tracked',
  unconnectedSources: 'Not connected or mixed sources',
  clearFilters: 'Clear filters', filtersApplied: (count: number) => `${count} ${count === 1 ? 'filter' : 'filters'} applied`,
  filtersAppliedDetail: (count: number, names: string) => `${count} ${count === 1 ? 'filter' : 'filters'} applied: ${names}`,
  hiddenExclusions: (count: number) => `${count} ${count === 1 ? 'record' : 'records'} hidden by file exclusions`,
  dismissedRecords: (count: number) => `${count} dismissed ${count === 1 ? 'record' : 'records'} hidden`,
  sourceLabels: sourceLabelsEn,
  flags: flagLabelsEn,
  languages: { en: 'English', fr: 'French', unknown: 'Language not stated' },
  coverageTitle: 'Coverage and availability',
  coverageSummary: (files: number, checkedCells: number, totalCells: number, partialCells: number, unavailableFiles: number) => {
    const otherCells = totalCells - checkedCells - partialCells;
    return `${files} ${files === 1 ? 'file' : 'files'} in this preview · ${checkedCells} of ${totalCells} source-language cells checked · ${partialCells} partial · ${otherCells} other, unavailable or not checked · ${unavailableFiles} ${unavailableFiles === 1 ? 'file' : 'files'} unavailable`;
  },
  coverageNoGaps: 'Every source-language cell is checked for this file.',
  coverageIncomplete: 'Not every source-language cell is checked for this file; this is not an all-clear.',
  coverageCompleteShort: 'All source-language cells checked',
  coverageIncompleteShort: 'Not all source-language cells checked',
  coverageUnknown: 'Coverage is unknown for this file.',
  coverageEmpty: 'No stored coverage observations are available for this file.',
  coverageMatrix: coverageMatrixCopy.en,
  sourceStates: coverageLabels.en,
  fileStates: fileStateLabels.en,
  fileNoCriteria: 'No watch criteria are configured yet, so there is no live match.',
  fileUnavailable: 'This file’s feed could not be loaded. Other files remain available.',
  fileNoRows: 'No records in this bounded preview.',
  monitoredLanguages: (languages: string) => `Monitored languages: ${languages}`,
  missingLanguage: (language: 'en' | 'fr'): string => language === 'en' ? 'English not monitored' : 'French not monitored',
  noMonitoredTitle: 'No policy files yet',
  noMonitored: 'No files are being monitored yet. Set up a file to see matching changes here.',
  openFiles: 'Policy files',
  emptyTitle: 'Nothing in this bounded preview',
  empty: 'No records are available across your authorized policy files in this bounded preview. The coverage section below shows what was checked; this is not proof that nothing changed.',
  emptyFilteredTitle: 'No matching records',
  emptyFiltered: 'No items match these filters. Clear filters to check the full feed.',
  errorTitle: 'Feed unavailable',
  errorAll: 'We couldn’t load the feed across your authorized files. Your saved files and briefs are unchanged. Try again.',
  previewUnavailable: 'Preview unavailable',
  previewUnavailableLastCheck: (state: string, value: string) => `last check: ${state} at ${value}`,
  previewUnavailableNoCheck: (value: string | null) => value
    ? `no completed check yet; last attempt at ${value}` : 'no completed check yet',
  moreDetails: 'More details',
  fileDetails: 'File details',
  partialNotice: (shown: number, limitedFiles: number) =>
    `${shown} ${shown === 1 ? 'record is' : 'records are'} shown, but ${limitedFiles} ${limitedFiles === 1 ? 'source check or file is' : 'source checks or files are'} incomplete or unavailable; this is not an all-clear.`,
  recordsTitle: 'Latest records',
  groupCount: (shown: number, total: number) => `${shown} of ${total} ${total === 1 ? 'record' : 'records'} shown`,
  openInFile: 'Open in file',
  officialSource: 'Official source',
  noOfficialSource: 'No official link',
  attribution: 'Rights notice',
  sourceDate: 'Source-reported',
  deadline: 'Deadline',
  deadlineNotStated: 'Deadline: not stated in this record',
  saved: 'Saved',
  tracked: 'Tracked',
  whyLabel: 'Why it matched',
  whyReasons: {
    term: 'Matched a watch term',
    question: 'Matched the policy question',
    'study-link': 'Linked to a study',
    'structural-link': 'Linked to this file',
    saved: 'Saved to this file',
    flagged: 'Flagged',
  },
  readOnlyRecord: 'Read-only record — Save to file and Add to brief are not available for this source.',
  copyCitation: 'Copy citation',
  copied: 'Copied',
  copyFailed: 'Couldn’t copy the citation. Select the text manually.',
  openReader: 'Open reader',
  flagActions: 'Flag actions',
  flagSaved: (flag: string) => `Flag saved: ${flag}`,
  flagCleared: (flag: string) => `Flag cleared: ${flag}`,
  flagError: 'Couldn’t update the flag. Nothing changed. Try again.',
  dismiss: 'Dismiss',
  dismissReason: 'Reason',
  dismissReasons: {
    'off-topic': 'Off topic',
    'term-ambiguity': 'Term ambiguity',
    'wrong-subject': 'Wrong subject',
  },
  dismissedNotice: (title: string) => `Dismissed “${title}”.`,
  dismissError: 'Couldn’t dismiss this record. Nothing changed. Try again.',
  undoneNotice: 'Dismissal undone.',
  undismissError: 'Couldn’t undo the dismissal. Try again.',
  undo: 'Undo',
  saving: 'Saving…',
  chamber: { house: 'House of Commons', senate: 'Senate' },
};

export type WorkspaceFeedCopy = {
  [K in Exclude<keyof typeof en, 'sourceLabels' | 'sourceStates' | 'fileStates' | 'languages' | 'chamber' | 'flags'>]: typeof en[K];
} & {
  flags: Record<FeedFlag, string>;
  sourceLabels: Record<FeedSource, string>;
  sourceStates: Record<WorkspaceFeedSourceSummaryState, string>;
  fileStates: Record<WorkspaceFeedFileState, string>;
  languages: Record<'en' | 'fr' | 'unknown', string>;
  chamber: Record<'house' | 'senate', string>;
};

const fr: WorkspaceFeedCopy = {
  title: 'Fil',
  description: 'Les nouveautés dans les dossiers que vous suivez.',
  heroSummary: (files, rows) => `${files} ${files === 1 ? 'dossier' : 'dossiers'} · ${rows} ${rows === 1 ? 'document' : 'documents'}`,
  lastChecked: value => value ? `Dernière vérification enregistrée : ${value}` : 'Aucune vérification enregistrée',
  openInbox: 'Trier les non-lus dans la boîte de réception',
  openFilesCta: 'Dossiers',
  sourceChipsLabel: 'Filtrer par source',
  allUpdates: 'Toutes les mises à jour',
  filtersToggle: 'Filtres',
  filesTitle: 'Vos dossiers',
  railCoverageSummary: (checked, total, partial) =>
    `${checked} sur ${total} cellules source-langue vérifiées · ${partial} partielles`,
  coverageLink: 'Voir la couverture complète et les matrices',
  sourceSummaryLabel: 'Résumé de la couverture par source',
  fileChecked: value => `Dernière vérification : ${value}`,
  fileRowCount: count => `${count} ${count === 1 ? 'document' : 'documents'}`,
  feedGenerated: value => `Aperçu assemblé : ${value}`,
  rowActions: title => `Actions pour ${title}`,
  excerptLabel: 'Extrait de la source',
  loading: 'Vérification de vos dossiers autorisés…',
  retry: 'Réessayer',
  sortIndication: 'Plus récent d’abord · date déclarée par la source',
  boundary: 'Aperçu en direct limité : cette page lit jusqu’à 12 dossiers autorisés et affiche au plus 60 documents (l’aperçu en direct de chaque dossier est limité à 20 documents; les éléments enregistrés apparaissent à côté). La couverture repose sur les observations enregistrées des sources et les critères configurés des dossiers — un aperçu calme, partiel, indisponible ou non connecté ne confirme jamais l’absence de changements.',
  filesBound: (shown, total) => `Affichage de ${shown} des ${total} dossiers consultables; d’autres dossiers autorisés se trouvent hors de cet aperçu limité.`,
  rowsBound: (shown, total) => `Affichage des ${shown} documents les plus récents sur ${total} recueillis dans cet aperçu limité. Ouvrez un dossier pour son aperçu complet et son historique.`,
  fileRowsBound: 'D’autres documents existent dans ce dossier que ceux affichés ici.',
  resultCount: (shown, total) => shown === total
    ? `${shown} ${shown === 1 ? 'document' : 'documents'}`
    : `${shown} ${shown === 1 ? 'document' : 'documents'} sur ${total}`,
  filterTitle: 'Filtrer le fil', filterFile: 'Dossier', filterSource: 'Source', filterLanguage: 'Langue',
  filterFlag: 'Drapeau', filterSaved: 'Enregistré / suivi', fromDate: 'Date de début', toDate: 'Date de fin',
  allFiles: 'Tous les dossiers', allSources: 'Toutes les sources', allLanguages: 'Toutes les langues',
  allFlags: 'Tous les drapeaux', allSaved: 'Tous les documents', savedOption: 'Enregistré', trackedOption: 'Suivi',
  unconnectedSources: 'Sources non connectées ou mixtes',
  clearFilters: 'Effacer les filtres', filtersApplied: count => `${count} ${count === 1 ? 'filtre appliqué' : 'filtres appliqués'}`,
  filtersAppliedDetail: (count, names) => `${count} ${count === 1 ? 'filtre appliqué' : 'filtres appliqués'} : ${names}`,
  hiddenExclusions: count => `${count} ${count === 1 ? 'document masqué' : 'documents masqués'} par les exclusions du dossier`,
  dismissedRecords: count => `${count} ${count === 1 ? 'document écarté masqué' : 'documents écartés masqués'}`,
  sourceLabels: sourceLabelsFr,
  flags: flagLabelsFr,
  languages: { en: 'Anglais', fr: 'Français', unknown: 'Langue non indiquée' },
  coverageTitle: 'Couverture et disponibilité',
  coverageSummary: (files, checkedCells, totalCells, partialCells, unavailableFiles) => {
    const otherCells = totalCells - checkedCells - partialCells;
    return `${files} ${files === 1 ? 'dossier' : 'dossiers'} dans cet aperçu · ${checkedCells} sur ${totalCells} cellules source-langue vérifiées · ${partialCells} partielles · ${otherCells} autres, indisponibles ou non vérifiées · ${unavailableFiles} ${unavailableFiles === 1 ? 'dossier indisponible' : 'dossiers indisponibles'}`;
  },
  coverageNoGaps: 'Toutes les cellules source-langue sont vérifiées pour ce dossier.',
  coverageIncomplete: 'Toutes les cellules source-langue ne sont pas vérifiées pour ce dossier; ce n’est pas une confirmation d’absence de nouveautés.',
  coverageCompleteShort: 'Toutes les cellules source-langue vérifiées',
  coverageIncompleteShort: 'Toutes les cellules source-langue ne sont pas vérifiées',
  coverageUnknown: 'La couverture est inconnue pour ce dossier.',
  coverageEmpty: 'Aucune observation de couverture enregistrée n’est disponible pour ce dossier.',
  coverageMatrix: coverageMatrixCopy.fr,
  sourceStates: coverageLabels.fr,
  fileStates: fileStateLabels.fr,
  fileNoCriteria: 'Aucun critère de veille n’est configuré; aucune correspondance en direct n’est possible.',
  fileUnavailable: 'Le fil de ce dossier n’a pas pu être chargé. Les autres dossiers restent disponibles.',
  fileNoRows: 'Aucun document dans cet aperçu limité.',
  monitoredLanguages: languages => `Langues surveillées : ${languages}`,
  missingLanguage: language => language === 'en' ? 'L’anglais n’est pas surveillé' : 'Le français n’est pas surveillé',
  noMonitoredTitle: 'Aucun dossier pour le moment',
  noMonitored: 'Aucun dossier n’est encore surveillé. Configurez un dossier pour voir les changements correspondants ici.',
  openFiles: 'Dossiers',
  emptyTitle: 'Rien dans cet aperçu limité',
  empty: 'Aucun document n’est disponible dans vos dossiers autorisés pour cet aperçu limité. La section de couverture ci-dessous indique ce qui a été vérifié; cela ne prouve pas que rien n’a changé.',
  emptyFilteredTitle: 'Aucun document correspondant',
  emptyFiltered: 'Aucun élément ne correspond à ces filtres. Effacez-les pour consulter tout le fil.',
  errorTitle: 'Fil indisponible',
  errorAll: 'Impossible de charger le fil dans vos dossiers autorisés. Vos dossiers et notes enregistrés sont inchangés. Réessayez.',
  previewUnavailable: 'Aperçu indisponible',
  previewUnavailableLastCheck: (state, value) => `dernière vérification : ${state} à ${value}`,
  previewUnavailableNoCheck: value => value
    ? `aucune vérification terminée; dernière tentative à ${value}` : 'aucune vérification terminée',
  moreDetails: 'Plus de détails',
  fileDetails: 'Détails du dossier',
  partialNotice: (shown, limitedFiles) =>
    `${shown} ${shown === 1 ? 'document est affiché' : 'documents sont affichés'}, mais ${limitedFiles} ${limitedFiles === 1 ? 'vérification de source ou dossier est incomplet ou indisponible' : 'vérifications de sources ou dossiers sont incomplets ou indisponibles'}; ce n’est pas une confirmation d’absence de nouveautés.`,
  recordsTitle: 'Documents récents',
  groupCount: (shown, total) => `${shown} sur ${total} ${total === 1 ? 'document affiché' : 'documents affichés'}`,
  openInFile: 'Ouvrir dans le dossier',
  officialSource: 'Source officielle',
  noOfficialSource: 'Aucun lien officiel',
  attribution: 'Avis sur les droits',
  sourceDate: 'Déclarée par la source',
  deadline: 'Échéance',
  deadlineNotStated: 'Échéance : non indiquée dans ce document',
  saved: 'Enregistré',
  tracked: 'Suivi',
  whyLabel: 'Pourquoi cela correspond',
  whyReasons: {
    term: 'Correspond à un terme de veille',
    question: 'Correspond à la question de politique',
    'study-link': 'Lié à une étude',
    'structural-link': 'Lié à ce dossier',
    saved: 'Enregistré dans ce dossier',
    flagged: 'Signalé',
  },
  readOnlyRecord: 'Document en lecture seule — Enregistrer dans le dossier et Ajouter à la note de breffage ne sont pas disponibles pour cette source.',
  copyCitation: 'Copier la référence',
  copied: 'Copié',
  copyFailed: 'Impossible de copier la référence. Sélectionnez le texte manuellement.',
  openReader: 'Ouvrir le lecteur',
  flagActions: 'Actions de drapeau',
  flagSaved: flag => `Drapeau enregistré : ${flag}`,
  flagCleared: flag => `Drapeau retiré : ${flag}`,
  flagError: 'Impossible de mettre à jour le drapeau. Rien n’a changé. Réessayez.',
  dismiss: 'Écarter',
  dismissReason: 'Motif',
  dismissReasons: {
    'off-topic': 'Hors sujet',
    'term-ambiguity': 'Terme ambigu',
    'wrong-subject': 'Mauvais sujet',
  },
  dismissedNotice: title => `Document écarté : « ${title} ».`,
  dismissError: 'Impossible d’écarter ce document. Rien n’a changé. Réessayez.',
  undoneNotice: 'Exclusion annulée.',
  undismissError: 'Impossible d’annuler l’exclusion. Réessayez.',
  undo: 'Annuler',
  saving: 'Enregistrement…',
  chamber: { house: 'Chambre des communes', senate: 'Sénat' },
};

export const workspaceFeedCopy = { en, fr };

export function workspaceFeedDeadline(meta: WorkspaceFeedMeta, language: Language) {
  const t = workspaceFeedCopy[language];
  if (meta.deadlineState === 'not-stated') return t.deadlineNotStated;
  if (meta.deadlineState !== 'stated') return null;
  const value = meta.deadlineDateISO ?? meta.deadlineAt ?? meta.deadline;
  return value ? `${t.deadline} ${formatDate(value, language)}` : null;
}

export function workspaceFeedMetaDetails(meta: WorkspaceFeedMeta, language: Language) {
  const t = workspaceFeedCopy[language];
  const parts: string[] = [];
  if (meta.subtype ?? meta.type) parts.push(meta.subtype ?? meta.type);
  if (meta.committeeCode || meta.committee) parts.push([meta.committeeCode, meta.committee].filter(Boolean).join(' '));
  if (meta.study) parts.push(meta.study);
  if (meta.speaker) parts.push(meta.speaker);
  if (meta.chamber) parts.push(t.chamber[meta.chamber]);
  if (meta.sitting) parts.push(meta.sitting);
  if (meta.meeting) parts.push(meta.meeting);
  if (meta.time) parts.push(meta.time);
  if (meta.reportNumber) parts.push(meta.reportNumber);
  return parts;
}

export function workspaceFeedFileStateKey(file: {
  state: 'available' | 'unavailable';
  observation: { outcome: 'success' | 'partial' | 'failed' | 'unknown' } | null;
}): WorkspaceFeedFileState {
  if (file.state === 'unavailable') return 'unavailable';
  return file.observation?.outcome ?? 'unknown';
}

export function workspaceFeedWhyReasons(matchReasons: readonly FeedMatchReason[], language: Language): string[] {
  const reasons = workspaceFeedCopy[language].whyReasons as Record<string, string | undefined>;
  const labels: string[] = [];
  for (const reason of matchReasons) {
    if (reason === 'excluded') continue;
    const label = reasons[reason];
    if (!label || labels.includes(label)) continue;
    labels.push(label);
  }
  return labels;
}

export function workspaceFeedWhyText(matchReasons: readonly FeedMatchReason[], language: Language): string {
  return workspaceFeedWhyReasons(matchReasons, language).join(' · ');
}
