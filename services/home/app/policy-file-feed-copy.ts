import {
  feedCoverageCell, feedCoverageMatrixAllClear, feedSourceKeys,
  type FeedCoverage, type FeedCoverageCell, type FeedCoverageLanguage, type FeedCoverageMatrixState,
  type FeedCoverageReasonCode, type FeedObservation, type FeedRecord, type FeedSource, type FeedWeekChange,
} from '../../../src/web/policy-file-feed';
import type { PolicyFileEventKind, PolicyFileEventMatchReasonCode } from '../../../src/web/policy-file-events.server';

export type FeedLanguage = 'en' | 'fr';

const historyEventKindLabels: Record<FeedLanguage, Record<PolicyFileEventKind, string>> = {
  en: {
    added: 'Source feed reported added',
    corrected: 'Source feed reported corrected',
    removed: 'Source feed reported removed',
    published: 'Source-reported event: publication',
    changed: 'Source-reported event: change',
    withdrawn: 'Source-reported event: withdrawal',
    translated: 'Source-reported event: translation',
    'status-change': 'Source-reported event: status change',
  },
  fr: {
    added: 'Le fil source signale : ajouté',
    corrected: 'Le fil source signale : corrigé',
    removed: 'Le fil source signale : retiré',
    published: 'Événement déclaré par le fil source : publication',
    changed: 'Événement déclaré par le fil source : changement',
    withdrawn: 'Événement déclaré par le fil source : retrait',
    translated: 'Événement déclaré par le fil source : traduction',
    'status-change': 'Événement déclaré par le fil source : changement de statut',
  },
};

export function historyEventKindLabel(kind: PolicyFileEventKind, language: FeedLanguage) {
  return historyEventKindLabels[language][kind];
}

const historyMatchReasonLabels: Record<FeedLanguage, Record<PolicyFileEventMatchReasonCode, string>> = {
  en: {
    'watch-term-before': 'Source-reported match on previous metadata side',
    'watch-term-after': 'Source-reported match on current metadata side',
  },
  fr: {
    'watch-term-before': 'Correspondance déclarée par la source du côté des métadonnées précédentes',
    'watch-term-after': 'Correspondance déclarée par la source du côté des métadonnées actuelles',
  },
};

export function historyMatchReasonLabel(reason: PolicyFileEventMatchReasonCode, language: FeedLanguage) {
  return historyMatchReasonLabels[language][reason];
}

const historyPrecisionLabels: Record<FeedLanguage, Record<string, string>> = {
  en: { instant: 'instant (source-reported time)', day: 'day', month: 'month', year: 'year' },
  fr: { instant: 'instant (heure déclarée par la source)', day: 'jour', month: 'mois', year: 'année' },
};

export function historyPrecisionLabel(precision: string, language: FeedLanguage) {
  return historyPrecisionLabels[language][precision] ?? precision;
}

export function weekChangeVisible(hasCriteria: boolean, outcome: FeedObservation['outcome'] | null | undefined) {
  return hasCriteria && (outcome === 'success' || outcome === 'partial');
}

export function observationLine(observation: FeedObservation | null | undefined, language: FeedLanguage, count: number) {
  const fr = language === 'fr';
  const shown = fr ? `${count} document${count === 1 ? '' : 's'} affiché${count === 1 ? '' : 's'}`
    : `${count} ${count === 1 ? 'record' : 'records'} shown`;
  const preview = fr ? 'Aperçu en direct limité à 20 documents' : 'Live preview limited to 20 records';
  const notChecked = fr ? 'Non vérifié' : 'Not checked';
  if (!observation) return `${shown} · ${preview} · ${fr ? 'État de vérification inconnu' : 'Check status unknown'} · ${notChecked}`;
  const languages = observation.monitoredLanguages.map(item => item === 'fr' ? 'FR' : 'EN').join(', ') || (fr ? 'aucune langue' : 'no languages');
  const lastSuccess = observation.lastSuccessAt ? `${fr ? 'Dernière vérification réussie' : 'Last successful check'} ${formatDate(observation.lastSuccessAt, language)}` : notChecked;
  const status = observation.outcome === 'unknown'
    ? `${fr ? 'État de vérification inconnu' : 'Check status unknown'} · ${lastSuccess}`
    : observation.outcome === 'failed'
      ? `${fr ? 'Échec de la vérification' : 'Check failed'}${observation.attemptedAt ? ` ${formatDate(observation.attemptedAt, language)}` : ''} · ${lastSuccess}`
      : observation.outcome === 'partial'
        ? `${fr ? 'Vérification partielle — aucune confirmation d’absence de nouveautés' : 'Partial check — no all-clear'} · ${lastSuccess}`
        : lastSuccess;
  if (observation.outcome === 'unknown' || observation.outcome === 'failed') {
    return [shown, preview, status, `${fr ? 'Langues surveillées' : 'Monitored languages'}: ${languages}`].join(' · ');
  }
  const coverage = observation.coverageThrough ? `${fr ? 'Couverture jusqu’au' : 'Coverage through'} ${formatDate(observation.coverageThrough, language)}` : '';
  const latest = observation.latestDocumentAt ? `${fr ? 'Document le plus récent' : 'Latest document'} ${formatDate(observation.latestDocumentAt, language)}` : '';
  return [shown, preview, status, coverage, latest, `${fr ? 'Langues surveillées' : 'Monitored languages'}: ${languages}`].filter(Boolean).join(' · ');
}

export function languageCoveragePrompt(monitoredLanguages: FeedObservation['monitoredLanguages'] | null | undefined,
  language: FeedLanguage): { status: string; action: string } | null {
  if (monitoredLanguages == null) return null;
  const missing = (['en', 'fr'] as const).filter(item => !monitoredLanguages.includes(item));
  if (missing.length === 0) return null;

  const missingEnglish = missing.includes('en');
  const missingFrench = missing.includes('fr');
  if (language === 'fr') {
    const status = missingEnglish && missingFrench
      ? 'L’anglais et le français ne sont pas surveillés pour ce dossier.'
      : missingEnglish ? 'L’anglais n’est pas surveillé pour ce dossier.'
        : 'Le français n’est pas surveillé pour ce dossier.';
    const action = missingEnglish && missingFrench
      ? 'Ajouter des termes en anglais ou en français'
      : missingEnglish ? 'Ajouter des termes en anglais' : 'Ajouter des termes en français';
    return { status, action };
  }

  const status = missingEnglish && missingFrench
    ? 'English and French are not monitored for this file.'
    : missingEnglish ? 'English is not monitored for this file.'
      : 'French is not monitored for this file.';
  const action = missingEnglish && missingFrench
    ? 'Add English or French terms'
    : missingEnglish ? 'Add English terms' : 'Add French terms';
  return { status, action };
}

type CoverageMatrixCopy = {
  caption: string;
  source: string;
  english: string;
  french: string;
  states: Record<FeedCoverageMatrixState, string>;
  reasons: Record<FeedCoverageReasonCode, string>;
  coverageThrough: (date: string) => string;
};

export const coverageMatrixCopy: Record<FeedLanguage, CoverageMatrixCopy> = {
  en: {
    caption: 'Source and language coverage',
    source: 'Source',
    english: 'English',
    french: 'French',
    states: {
      checked: 'Checked',
      partial: 'Partial',
      failed: 'Failed',
      unavailable: 'Unavailable',
      'not-checked': 'Not checked',
      'not-configured': 'Not configured',
      'not-connected': 'Not connected',
      'not-retained': 'Not retained',
      unknown: 'Unknown',
    },
    reasons: {
      'configured-checked': 'Configured and checked',
      'partial-source-window': 'Partial source window',
      'failed-attempt': 'Check attempt failed',
      'metadata-only-gaps': 'Metadata only — known gaps',
      'missing-language-terms': 'Missing terms for this language',
      'no-observation': 'No stored observation',
      'producer-language-not-reported': 'Producer did not report this language',
      'staged-not-connected': 'Staged — not connected',
      'preview-disabled': 'Preview disabled',
      'no-retained-inventory': 'No retained inventory',
      'storage-unavailable': 'Storage unavailable',
      'truncated-read': 'Truncated read',
      unknown: 'Reason unknown',
    },
    coverageThrough: (date: string) => `Coverage through ${date}`,
  },
  fr: {
    caption: 'Couverture par source et langue',
    source: 'Source',
    english: 'Anglais',
    french: 'Français',
    states: {
      checked: 'Vérifié',
      partial: 'Partiel',
      failed: 'Échec',
      unavailable: 'Indisponible',
      'not-checked': 'Non vérifié',
      'not-configured': 'Non configuré',
      'not-connected': 'Non connecté',
      'not-retained': 'Non conservé',
      unknown: 'Inconnu',
    },
    reasons: {
      'configured-checked': 'Configuré et vérifié',
      'partial-source-window': 'Fenêtre source partielle',
      'failed-attempt': 'Tentative de vérification échouée',
      'metadata-only-gaps': 'Métadonnées seulement — lacunes connues',
      'missing-language-terms': 'Termes manquants pour cette langue',
      'no-observation': 'Aucune observation enregistrée',
      'producer-language-not-reported': 'Langue non déclarée par le producteur',
      'staged-not-connected': 'En attente — non connecté',
      'preview-disabled': 'Aperçu désactivé',
      'no-retained-inventory': 'Aucun inventaire conservé',
      'storage-unavailable': 'Stockage indisponible',
      'truncated-read': 'Lecture tronquée',
      unknown: 'Raison inconnue',
    },
    coverageThrough: (date: string) => `Couverture jusqu’au ${date}`,
  },
};

export type CoverageMatrixRow = {
  source: FeedSource;
  languages: Record<FeedCoverageLanguage, FeedCoverageCell>;
};

/** Full source × language matrix: every source row, both languages, missing items are unknown. */
export function coverageMatrixRows(coverage: readonly FeedCoverage[]): CoverageMatrixRow[] {
  return feedSourceKeys.map(source => {
    const item = coverage.find(entry => entry.source === source);
    return { source, languages: { en: feedCoverageCell(item, 'en'), fr: feedCoverageCell(item, 'fr') } };
  });
}

export function coverageMatrixCells(coverage: readonly FeedCoverage[]): FeedCoverageCell[] {
  return coverageMatrixRows(coverage).flatMap(row => [row.languages.en, row.languages.fr]);
}

/** Strict all-clear: every source row and both language cells must be checked. */
export function coverageMatrixAllClear(coverage: readonly FeedCoverage[]): boolean {
  return feedCoverageMatrixAllClear(coverageMatrixCells(coverage));
}

export const copy = {
  en: {
    heading: 'What’s new',
    newFileTitle: 'This file starts with a feed.',
    newFileDescription: 'Set watch terms once; matching bills, committee, Hansard and Gazette records collect here. Save what matters as evidence, then prepare a brief.',
    setupSteps: 'File steps', stepWatch: 'Set watch terms', stepEvidence: 'Save evidence', stepBrief: 'Prepare brief',
    setWatchTerms: 'Set watch terms', findProvision: 'Find a provision', writeNote: 'Write a note',
    briefHint: 'Add a source or a clip before preparing a brief.',
    ownerNeedsTerms: 'The file owner needs to set watch terms.',
    empty: 'No matches in the covered sources.', filtersOnly: 'No matches for these filters.',
    hidden: (count: number) => `${count} excluded ${count === 1 ? 'record' : 'records'}`,
    filters: 'Filters', clearFilters: 'Clear filters', include: 'Include excluded', allTypes: 'All types', allFlags: 'All flags', allLanguages: 'All languages',
    coverageSummary: 'Coverage summary', coverageList: 'Coverage by source and language',
    coverageBoundary: 'Coverage shows stored observations per source and language. Partial, failed, unavailable, not checked, not configured, not connected, not retained or unknown cells are never an all-clear.',
    coverageAllClear: (count: number) => `All ${count} source-language cells checked.`,
    coverageCellSummary: (checked: number, total: number, partial: number, other: number) => `${checked} of ${total} source-language cells checked · ${partial} partial · ${other} other or not checked — not an all-clear.`,
    coverageMatrix: coverageMatrixCopy.en,
    nothingNew: (count: number, date: string) => `Nothing new matched yet. We checked ${count} ${count === 1 ? 'source' : 'sources'} on ${date}.`,
    notChecked: 'Not all sources and languages are checked — no all-clear.',
    noMatches: (range: string) => `No records mention these terms${range}.`,
    from: 'From', to: 'To',
    saved: 'Saved / tracked', flagged: 'Flagged', comingUp: 'Coming up', allMatches: 'All matches',
    flag: 'Flag options', undo: 'Undo', savedMark: 'Saved', trackedMark: 'Tracked',
    likely: 'Likely related', passing: 'Mentioned in passing', dismissed: 'Dismissed', allMatchesAudit: 'All matches',
    showAll: (count: number) => `Show all ${count} likely`, mentions: (total: number, likely: number) => `${total} ${total === 1 ? 'mention' : 'mentions'} · ${likely} directly related`,
    status: (likely: number, passing: number, dismissed: number) => `${likely} likely, ${passing} passing, ${dismissed} dismissed`,
    passingRule: 'The term appears; the record is not about this file.', tagTermOnly: 'Term only', tagOneMention: 'One mention',
    passingWhy: 'The term appears in the text, but the record is not about this file.',
    noRelevant: (count: number, range: string) => `${count} ${count === 1 ? 'record mentions' : 'records mention'} these terms${range}. None appear to be about this file.`,
    previewEmpty: 'No matching records in this preview.',
    reviewPassing: 'Review passing mentions', adjustTerms: 'Adjust terms',
    dismiss: 'Irrelevant', dismissReason: 'Reason', dismissOffTopic: 'Off topic', dismissTermAmbiguity: 'Term ambiguity',
    dismissWrongSubject: 'Wrong subject', dismissedBy: (name: string) => `Dismissed by ${name}`,
    matchedTerm: (term: string) => `Matched “${term}”`, matchedQuestion: 'Matched the policy question',
    linkedToStudy: 'Linked to study', linkedToFile: 'Linked to this file', savedToFile: 'Saved to this file', due: 'Due',
    dueNotStated: 'Due: not stated',
    weekNewSince: (count: number, date: string) => `${count} new since ${date}`,
    weekQuietSince: (date: string) => `No new records in the live preview since ${date}; saved records are shown separately.`,
    weekNewLast7: (count: number, from: string, to: string) => `${count} new in the last 7 days (${from}–${to})`,
    weekQuietLast7: (from: string, to: string) => `No new records in the live preview in the last 7 days (${from}–${to}); saved records are shown separately.`,
    weekBaselineNote: 'Reviewed moves the baseline to now. It does not delete this week.',
    weekUnavailable: 'Week change unavailable — coverage was not checked.',
    weekUndated: (count: number) => `${count} records have no date and are not counted.`,
    reviewed: 'Reviewed', reviewError: 'Couldn’t move the baseline. Try again.',
    house: 'House of Commons', senate: 'Senate', sitting: 'Sitting', issue: 'Issue',
    bill: { type: 'Bill', attribution: 'Parliament of Canada (LEGISinfo)', status: 'Catalogue status', firstReading: 'First reading',
      notice: 'Metadata only — CivicSignal has not saved the bill text. Read the official bill on LEGISinfo.' },
    reader: { type: 'Type', committee: 'Committee', study: 'Study', witness: 'Witness', speaker: 'Speaker', chamber: 'Chamber', sitting: 'Sitting',
      date: 'Date', time: 'Time', deadline: 'Deadline', deadlineNotStated: 'Not stated in this record' },
    relatedTitle: 'Search related records', relatedHint: 'Semantic preview · untrusted · never merged into Likely related',
    relatedButton: 'Explore more matches', relatedSearching: 'Searching…',
    relatedEmpty: 'No semantic matches found.',
    relatedUnavailable: 'Semantic search is unavailable right now.',
    relatedNote: 'Semantic candidates, not structural links or trusted feed matches.',
    relatedSaveHint: 'Saving adds this to shared notes and the trusted feed.',
    relatedScore: (score: number) => `Similarity ${score.toFixed(2)}`,
    termMatch: 'Term match + semantic',
    relatedMatched: (query: string) => `Matched “${query}”`,
    saveRelated: 'Save as note', relatedSaved: 'Saved to shared notes.',
    relatedSaveInvalid: 'This result has no official HTTPS source to save.',
  },
  fr: {
    heading: 'Nouveautés',
    newFileTitle: 'Ce dossier commence par un fil.',
    newFileDescription: 'Définissez les termes de veille une fois; les projets de loi et les documents correspondants des comités, du hansard et de la Gazette s’y rassemblent. Enregistrez ce qui compte comme source, puis préparez une note de breffage.',
    setupSteps: 'Étapes du dossier', stepWatch: 'Définir les termes de veille', stepEvidence: 'Enregistrer des sources', stepBrief: 'Préparer une note de breffage',
    setWatchTerms: 'Définir les termes de veille', findProvision: 'Trouver une disposition', writeNote: 'Écrire une note',
    briefHint: 'Ajoutez une source ou un extrait avant de préparer une note de breffage.',
    ownerNeedsTerms: 'Le propriétaire du dossier doit définir les termes de veille.',
    empty: 'Aucun résultat dans les sources couvertes.', filtersOnly: 'Aucun résultat pour ces filtres.',
    hidden: (count: number) => `${count} ${count === 1 ? 'document exclu' : 'documents exclus'}`,
    filters: 'Filtres', clearFilters: 'Effacer les filtres', include: 'Inclure les exclus', allTypes: 'Tous les types', allFlags: 'Tous les drapeaux', allLanguages: 'Toutes les langues',
    coverageSummary: 'Résumé de la couverture', coverageList: 'Couverture par source et langue',
    coverageBoundary: 'La couverture repose sur les observations enregistrées par source et par langue. Les cellules partielles, échouées, indisponibles, non vérifiées, non configurées, non connectées, non conservées ou inconnues ne confirment jamais l’absence de changements.',
    coverageAllClear: (count: number) => `Toutes les ${count} cellules source-langue sont vérifiées.`,
    coverageCellSummary: (checked: number, total: number, partial: number, other: number) => `${checked} sur ${total} cellules source-langue vérifiées · ${partial} partielles · ${other} autres ou non vérifiées — aucune confirmation d’absence de nouveautés.`,
    coverageMatrix: coverageMatrixCopy.fr,
    nothingNew: (count: number, date: string) => `Rien de nouveau pour le moment. Nous avons vérifié ${count} source${count === 1 ? '' : 's'} le ${date}.`,
    notChecked: 'Toutes les sources et langues ne sont pas vérifiées — aucune confirmation d’absence de nouveautés.',
    noMatches: (range: string) => `Aucun document ne mentionne ces termes${range}.`,
    from: 'Du', to: 'Au',
    saved: 'Enregistré / suivi', flagged: 'Drapeaux', comingUp: 'À venir', allMatches: 'Tous les résultats',
    flag: 'Options de drapeau', undo: 'Annuler', savedMark: 'Enregistré', trackedMark: 'Suivi',
    likely: 'Probablement liés', passing: 'Mentionnés en passant', dismissed: 'Écartés', allMatchesAudit: 'Tous les résultats',
    showAll: (count: number) => `Afficher les ${count} résultats probables`, mentions: (total: number, likely: number) => `${total} ${total === 1 ? 'mention' : 'mentions'} · ${likely} directement liés`,
    status: (likely: number, passing: number, dismissed: number) => `${likely} probables, ${passing} en passant, ${dismissed} écartés`,
    passingRule: 'Le terme apparaît; le document ne porte pas sur ce dossier.', tagTermOnly: 'Terme seulement', tagOneMention: 'Une mention',
    passingWhy: 'Le terme apparaît dans le texte, mais le document ne porte pas sur ce dossier.',
    noRelevant: (count: number, range: string) => `${count} ${count === 1 ? 'document mentionne' : 'documents mentionnent'} ces termes${range}. Aucun ne semble porter sur ce dossier.`,
    previewEmpty: 'Aucun document correspondant dans cet aperçu.',
    reviewPassing: 'Examiner les mentions', adjustTerms: 'Ajuster les termes',
    dismiss: 'Non pertinent', dismissReason: 'Raison', dismissOffTopic: 'Hors sujet', dismissTermAmbiguity: 'Terme ambigu',
    dismissWrongSubject: 'Mauvais sujet', dismissedBy: (name: string) => `Écarté par ${name}`,
    matchedTerm: (term: string) => `Correspond à « ${term} »`, matchedQuestion: 'Correspond à la question du dossier',
    linkedToStudy: 'Lié à une étude', linkedToFile: 'Lié à ce dossier', savedToFile: 'Enregistré dans ce dossier', due: 'Échéance',
    dueNotStated: 'Échéance : non indiquée',
    weekNewSince: (count: number, date: string) => `${count} nouveaux depuis le ${date}`,
    weekQuietSince: (date: string) => `Aucun nouveau document dans l’aperçu en direct depuis le ${date}; les documents enregistrés sont affichés séparément.`,
    weekNewLast7: (count: number, from: string, to: string) => `${count} nouveaux dans les 7 derniers jours (${from}–${to})`,
    weekQuietLast7: (from: string, to: string) => `Aucun nouveau document dans l’aperçu en direct des 7 derniers jours (${from}–${to}); les documents enregistrés sont affichés séparément.`,
    weekBaselineNote: 'Examiné déplace la base à maintenant. Cela ne supprime pas cette semaine.',
    weekUnavailable: 'Changement de la semaine indisponible — la couverture n’a pas été vérifiée.',
    weekUndated: (count: number) => `${count} documents n’ont pas de date et ne sont pas comptés.`,
    reviewed: 'Examiné', reviewError: 'Impossible de déplacer la base. Réessayez.',
    house: 'Chambre des communes', senate: 'Sénat', sitting: 'Séance', issue: 'Numéro',
    bill: { type: 'Projet de loi', attribution: 'Parlement du Canada (LEGISinfo)', status: 'État au catalogue', firstReading: 'Première lecture',
      notice: 'Métadonnées seulement — CivicSignal n’a pas enregistré le texte du projet de loi. Consultez le projet de loi officiel sur LEGISinfo.' },
    reader: { type: 'Type', committee: 'Comité', study: 'Étude', witness: 'Témoin', speaker: 'Orateur', chamber: 'Chambre', sitting: 'Séance',
      date: 'Date', time: 'Heure', deadline: 'Échéance', deadlineNotStated: 'Non indiquée dans ce document' },
    relatedTitle: 'Rechercher des documents connexes', relatedHint: 'Aperçu sémantique · non fiable · jamais fusionné avec les résultats probables',
    relatedButton: 'Explorer d’autres correspondances', relatedSearching: 'Recherche…',
    relatedEmpty: 'Aucun résultat sémantique trouvé.',
    relatedUnavailable: 'La recherche sémantique est indisponible pour le moment.',
    relatedNote: 'Candidats sémantiques, et non des liens structurels ou des résultats fiables.',
    relatedSaveHint: 'L’enregistrement ajoute ce résultat aux notes partagées et aux résultats fiables.',
    relatedScore: (score: number) => `Similarité ${score.toFixed(2)}`,
    termMatch: 'Correspondance de terme + sémantique',
    relatedMatched: (query: string) => `Correspond à « ${query} »`,
    saveRelated: 'Enregistrer en note', relatedSaved: 'Enregistré dans les notes partagées.',
    relatedSaveInvalid: 'Ce résultat n’a pas de source HTTPS officielle à enregistrer.',
  },
};

/** Copy for the durable event history; intentionally separate from the bounded live preview. */
export const historyCopy = {
  en: {
    heading: 'Durable file-event history',
    previewBoundary: 'Separate from the live preview above, which is limited to 20 records.',
    sourceCoverage: 'Source coverage shown here is source-reported and has not been independently verified. An independent source head is required before completeness can be claimed.',
    noEvents: 'No timeline events yet. This file may not have a connected source.',
    emptyCaveat: 'An empty history does not confirm that no changes occurred.',
    loading: 'Loading earlier events…',
    unread: 'Unread for you',
    read: 'Read by you',
    eventKind: 'Source-reported event kind',
    noLegalEffect: 'This label is source-reported and is not an assessment of legal effect.',
    readingNotes: 'Reading notes',
    eventDetails: 'Event record details',
    source: 'Source',
    citation: 'Official source citation',
    nativeId: 'Source record ID',
    language: 'Source language',
    published: 'Source-reported publication date',
    effective: 'Source-reported effective date',
    eventDate: 'Source-reported event date',
    firstObserved: 'First observed by CivicSignal',
    observedTimeZone: 'America/Toronto time',
    precision: (value: string, timezone: string | null) => `Precision: ${value}${timezone ? ` · Time zone: ${timezone}` : ''}`,
    before: 'Source-reported previous value',
    after: 'Source-reported current value',
    unavailableSide: 'Not available in this event.',
    comparison: 'Source-reported before/after comparison',
    comparisonBoundary: 'Values are shown as source-reported event data. This comparison is not an assessment of legal effect.',
    comparisonUnavailable: 'Comparison unavailable: no previous value was captured for this event. Check the official source.',
    comparisonValueField: 'Value',
    removedValue: 'Removed — previous value',
    addedValue: 'Added — current value',
    noComparisonChanges: 'The source-reported previous and current values match.',
    viewOfficialSource: 'Open the official source',
    emptyValue: 'Empty value',
    nullValue: 'Not stated',
    yes: 'Yes',
    no: 'No',
    matchObservations: (count: number, truncated: boolean) => `Source-reported rule-match observations (${truncated ? `at least ${count}` : count})`,
    noMatchObservations: 'No rule-match observation is recorded for this event in the captured history snapshot.',
    matchExplanationBoundary: 'These source-provided reason codes identify a metadata side only; they are not a full explanation of matched content.',
    matchObservationsBound: 'The list shows the newest observation per rule revision and, when needed, is capped at the 20 most recent rule revisions for this event.',
    matchDetails: 'Match observation details',
    ruleRevision: 'Rule revision identifier',
    observationId: 'Source observation identifier',
    matchObservationEnded: 'Local observation end time',
    payload: 'Source-reported event details',
    provenance: 'Source provenance',
    pagination: 'File history pages',
    older: 'Load earlier events',
    refresh: 'Refresh history for newer events',
    fixedSnapshot: 'This page uses a fixed snapshot. Events recorded after it are not included; refresh history to start a newer snapshot.',
    markShownRead: (count: number) => `Mark ${count} shown ${count === 1 ? 'event' : 'events'} read for me`,
    marking: 'Marking shown events read…',
    marked: (count: number) => `Marked ${count} shown ${count === 1 ? 'event' : 'events'} read for you. This changes only your read state.`,
    markedSome: (newCount: number, existingCount: number) => `Marked ${newCount} shown ${newCount === 1 ? 'event' : 'events'} read for you; ${existingCount} ${existingCount === 1 ? 'was' : 'were'} already read. This changes only your read state.`,
    alreadyRead: 'The shown events were already read for you. This changes only your read state.',
    invalid: 'Couldn’t confirm the displayed history page. Nothing was changed. Reload this page and try again.',
    stale: 'This history snapshot is no longer available. Nothing was changed. Reload the page and try again.',
    unavailable: 'Couldn’t update your read state. Nothing was changed. Try again.',
    historyUnavailable: 'Durable history is unavailable right now. This does not confirm that no events occurred. Try again later.',
  },
  fr: {
    heading: 'Historique durable des événements du dossier',
    previewBoundary: 'Distinct de l’aperçu en direct ci-dessus, limité à 20 documents.',
    sourceCoverage: 'La couverture affichée ici est déclarée par les sources et n’a pas été vérifiée indépendamment. Une source de référence indépendante est nécessaire avant de pouvoir affirmer que la couverture est complète.',
    noEvents: 'Aucun événement dans la chronologie. Aucune source n’est peut-être reliée à ce dossier.',
    emptyCaveat: 'Un historique vide ne confirme pas qu’aucun changement n’a eu lieu.',
    loading: 'Chargement des événements antérieurs…',
    unread: 'Non lu pour vous',
    read: 'Lu par vous',
    eventKind: 'Type d’événement déclaré par la source',
    noLegalEffect: 'Cette étiquette est déclarée par la source et ne constitue pas une évaluation de son effet juridique.',
    readingNotes: 'Notes de lecture',
    eventDetails: 'Détails du registre de l’événement',
    source: 'Source',
    citation: 'Référence de la source officielle',
    nativeId: 'Identifiant du document source',
    language: 'Langue de la source',
    published: 'Date de publication déclarée par la source',
    effective: 'Date d’entrée en vigueur déclarée par la source',
    eventDate: 'Date de l’événement déclarée par la source',
    firstObserved: 'Première observation par CivicSignal',
    observedTimeZone: 'heure d’America/Toronto',
    precision: (value: string, timezone: string | null) => `Précision : ${value}${timezone ? ` · Fuseau horaire : ${timezone}` : ''}`,
    before: 'Valeur précédente déclarée par la source',
    after: 'Valeur actuelle déclarée par la source',
    unavailableSide: 'Non disponible pour cet événement.',
    comparison: 'Comparaison avant/après déclarée par la source',
    comparisonBoundary: 'Les valeurs sont présentées telles que déclarées par la source. Cette comparaison ne constitue pas une évaluation de l’effet juridique.',
    comparisonUnavailable: 'Comparaison indisponible : aucune valeur précédente n’a été saisie pour cet événement. Consultez la source officielle.',
    comparisonValueField: 'Valeur',
    removedValue: 'Retiré — valeur précédente',
    addedValue: 'Ajouté — valeur actuelle',
    noComparisonChanges: 'Les valeurs précédente et actuelle déclarées par la source correspondent.',
    viewOfficialSource: 'Ouvrir la source officielle',
    emptyValue: 'Valeur vide',
    nullValue: 'Non indiqué',
    yes: 'Oui',
    no: 'Non',
    matchObservations: (count: number, truncated: boolean) => `Correspondances de règle déclarées par la source (${truncated ? `au moins ${count}` : count})`,
    noMatchObservations: 'Aucune observation de correspondance de règle n’est enregistrée pour cet événement dans l’instantané affiché.',
    matchExplanationBoundary: 'Ces codes de motif fournis par la source indiquent seulement le côté des métadonnées; ils n’expliquent pas complètement le contenu correspondant.',
    matchObservationsBound: 'La liste montre la dernière observation par révision de règle et, au besoin, se limite aux 20 révisions les plus récentes pour cet événement.',
    matchDetails: 'Détails de l’observation de correspondance',
    ruleRevision: 'Identifiant de révision de règle',
    observationId: 'Identifiant de l’observation source',
    matchObservationEnded: 'Heure locale de fin de l’observation',
    payload: 'Détails de l’événement déclarés par la source',
    provenance: 'Provenance de la source',
    pagination: 'Pages de l’historique du dossier',
    older: 'Charger les événements antérieurs',
    refresh: 'Actualiser l’historique pour voir les nouveaux événements',
    fixedSnapshot: 'Cette page utilise un instantané fixe. Les événements enregistrés après celui-ci ne sont pas inclus; actualisez l’historique pour commencer un nouvel instantané.',
    markShownRead: (count: number) => `Marquer ${count} ${count === 1 ? 'événement affiché' : 'événements affichés'} comme lus pour moi`,
    marking: 'Marquage des événements affichés comme lus…',
    marked: (count: number) => `${count} ${count === 1 ? 'événement affiché marqué' : 'événements affichés marqués'} comme lus pour vous. Cela ne modifie que votre état de lecture.`,
    markedSome: (newCount: number, existingCount: number) => `${newCount} ${newCount === 1 ? 'événement affiché marqué' : 'événements affichés marqués'} comme lus pour vous; ${existingCount} ${existingCount === 1 ? 'était déjà lu' : 'étaient déjà lus'}. Cela ne modifie que votre état de lecture.`,
    alreadyRead: 'Les événements affichés étaient déjà lus pour vous. Cela ne modifie que votre état de lecture.',
    invalid: 'Impossible de confirmer la page d’historique affichée. Rien n’a été modifié. Rechargez la page et réessayez.',
    stale: 'Cet instantané d’historique n’est plus disponible. Rien n’a été modifié. Rechargez la page et réessayez.',
    unavailable: 'Impossible de mettre à jour votre état de lecture. Rien n’a été modifié. Réessayez.',
    historyUnavailable: 'L’historique durable est indisponible pour le moment. Cela ne confirme pas l’absence d’événements. Réessayez plus tard.',
  },
};

const frenchMonths: Record<string, number> = {
  janvier: 0, février: 1, mars: 2, avril: 3, mai: 4, juin: 5, juillet: 6, août: 7,
  septembre: 8, octobre: 9, novembre: 10, décembre: 11,
};

function parseFrenchDate(value: string) {
  const match = value.match(/(\d{1,2})\s+(janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\s+(\d{4})/iu);
  if (!match) return Number.NaN;
  return Date.UTC(Number(match[3]), frenchMonths[match[2].toLowerCase()], Number(match[1]));
}

export function formatDate(value: string, language: FeedLanguage) {
  const locale = language === 'fr' ? 'fr-CA' : 'en-CA';
  if (/T\d{2}:\d{2}/u.test(value)) {
    return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'America/Toronto' }).format(new Date(value));
  }
  const plain = value.replace(/^[A-Za-z]+,\s*/u, '');
  const parsed = Date.parse(`${plain} UTC`);
  if (!Number.isFinite(parsed)) {
    const french = parseFrenchDate(value);
    if (!Number.isFinite(french)) return value;
    return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(french);
  }
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(parsed);
}

export function formatDateTime(value: string, language: FeedLanguage, timeZone?: string | null) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return formatDate(value, language);
  const locale = language === 'fr' ? 'fr-CA' : 'en-CA';
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium', timeStyle: 'short', timeZone: timeZone || 'America/Toronto',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
    }).format(date);
  }
}

function deadlineDateValue(record: FeedRecord) {
  return record.meta.deadlineDateISO ?? record.meta.deadlineAt ?? record.meta.deadline;
}

/** Row deadline line for action-bearing records; null when deadlineState is absent. */
export function deadlineLineFor(record: FeedRecord, language: FeedLanguage): string | null {
  const t = copy[language];
  if (record.meta.deadlineState === 'not-stated') return t.dueNotStated;
  if (record.meta.deadlineState !== 'stated') return null;
  const value = deadlineDateValue(record);
  return value ? `${t.due} ${formatDate(value, language)}` : null;
}

/** Reader deadline row; null when deadlineState is absent (renders nothing). */
export function readerDeadlineFor(record: FeedRecord, language: FeedLanguage) {
  const t = copy[language].reader;
  if (record.meta.deadlineState === 'not-stated') return { label: t.deadline, value: t.deadlineNotStated };
  if (record.meta.deadlineState !== 'stated') return null;
  const value = deadlineDateValue(record);
  return value ? { label: t.deadline, value: formatDate(value, language) } : null;
}

export type WeekChangeStripView = { text: string; showReviewed: boolean; note?: string; undated?: string };

/**
 * Strip copy keyed on the backend week-change contract: unavailable gets
 * the unavailable line; every checked state gets count copy (quiet wording
 * iff count is 0) and the coverage line above carries partial state.
 */
export function weekChangeCopyFor(change: FeedWeekChange, language: FeedLanguage): WeekChangeStripView | null {
  const t = copy[language];
  if (change.state === 'no-criteria') return null;
  if (change.state === 'unavailable') return { text: t.weekUnavailable, showReviewed: false };
  const from = change.since ? formatDate(change.since, language) : '';
  const until = change.until ? formatDate(change.until, language) : '';
  const baseline = change.baseline ? formatDate(change.baseline, language) : '';
  if (change.state === 'partial-coverage' && change.count === 0) {
    return { text: language === 'fr' ? 'Vérification partielle — aucune confirmation d’absence de nouveautés.'
      : 'Partial check — no all-clear.', showReviewed: false };
  }
  const text = change.usingBaseline
    ? (change.count > 0 ? t.weekNewSince(change.count, baseline) : t.weekQuietSince(baseline))
    : (change.count > 0 ? t.weekNewLast7(change.count, from, until) : t.weekQuietLast7(from, until));
  return { text, showReviewed: true, note: t.weekBaselineNote,
    undated: change.count > 0 && change.undatedCount > 0 ? t.weekUndated(change.undatedCount) : undefined };
}

export function weekChangeStatusSegment(change: FeedWeekChange, language: FeedLanguage): string {
  const view = weekChangeCopyFor(change, language);
  return view && change.state !== 'unavailable' ? ` · ${view.text}` : '';
}
