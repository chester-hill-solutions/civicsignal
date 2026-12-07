import type { FeedRecord, FeedWeekChange } from '../../../src/web/policy-file-feed';

export type FeedLanguage = 'en' | 'fr';

export const copy = {
  en: {
    heading: 'What’s new',
    statusLine: (count: number, date: string) => `${count} ${count === 1 ? 'record' : 'records'} · last checked ${date}`,
    statusUnchecked: (count: number) => `${count} ${count === 1 ? 'record' : 'records'} · not checked yet`,
    newFileTitle: 'This file starts with a feed.',
    newFileDescription: 'Set watch terms once; matching committee, Hansard and Gazette records collect here. Save what matters as evidence, then prepare a brief.',
    setupSteps: 'File steps', stepWatch: 'Set watch terms', stepEvidence: 'Save evidence', stepBrief: 'Prepare brief',
    setWatchTerms: 'Set watch terms', findProvision: 'Find a provision', writeNote: 'Write a note',
    briefHint: 'Add a source before preparing a brief.',
    ownerNeedsTerms: 'The file owner needs to set watch terms.',
    empty: 'No matches in the covered sources.', filtersOnly: 'No matches for these filters.',
    hidden: (count: number) => `${count} excluded ${count === 1 ? 'record' : 'records'}`,
    filters: 'Filters', include: 'Include excluded', allTypes: 'All types', allFlags: 'All flags', allLanguages: 'All languages',
    coverageSummary: 'Coverage summary', coverageList: 'Coverage',
    nothingNew: (count: number, date: string) => `Nothing new matched yet. We checked ${count} ${count === 1 ? 'source' : 'sources'} on ${date}.`,
    from: 'From', to: 'To',
    saved: 'Saved / tracked', flagged: 'Flagged', comingUp: 'Coming up', allMatches: 'All matches',
    flag: 'Flag options', undo: 'Undo', savedMark: 'Saved', trackedMark: 'Tracked',
    likely: 'Likely related', passing: 'Mentioned in passing', dismissed: 'Dismissed', allMatchesAudit: 'All matches',
    showAll: (count: number) => `Show all ${count} likely`, mentions: (total: number, likely: number) => `${total} ${total === 1 ? 'mention' : 'mentions'} · ${likely} directly related`,
    status: (likely: number, passing: number, dismissed: number) => `${likely} likely, ${passing} passing, ${dismissed} dismissed`,
    passingRule: 'The term appears; the record is not about this file.', tagTermOnly: 'Term only', tagOneMention: 'One mention',
    passingWhy: 'The term appears in the text, but the record is not about this file.',
    noRelevant: (count: number, range: string) => `${count} ${count === 1 ? 'record mentions' : 'records mention'} these terms${range}. None appear to be about this file.`,
    noMatches: (range: string) => `No records mention these terms${range}.`,
    notChecked: 'Not checked — no covered source returned these terms.',
    reviewPassing: 'Review passing mentions', adjustTerms: 'Adjust terms',
    dismiss: 'Irrelevant', dismissReason: 'Reason', dismissOffTopic: 'Off topic', dismissTermAmbiguity: 'Term ambiguity',
    dismissWrongSubject: 'Wrong subject', dismissedBy: (name: string) => `Dismissed by ${name}`,
    partialLower: 'partial', notConnected: (count: number) => `${count} ${count === 1 ? 'source' : 'sources'} not connected`,
    partialCount: (count: number) => `${count} partial`, shortNotConnected: (count: number) => `${count} not connected`,
    matchedTerm: (term: string) => `Matched “${term}”`, matchedQuestion: 'Matched the policy question',
    linkedToStudy: 'Linked to study', linkedToFile: 'Linked to this file', savedToFile: 'Saved to this file', due: 'Due',
    dueNotStated: 'Due: not stated',
    weekNewSince: (count: number, date: string) => `${count} new since ${date}`,
    weekQuietSince: (date: string) => `No new records since ${date}.`,
    weekNewLast7: (count: number, from: string, to: string) => `${count} new in the last 7 days (${from}–${to})`,
    weekQuietLast7: (from: string, to: string) => `No new records in the last 7 days (${from}–${to}).`,
    weekBaselineNote: 'Reviewed moves the baseline to now. It does not delete this week.',
    weekUnavailable: 'Week change unavailable — coverage was not checked.',
    weekUndated: (count: number) => `${count} records have no date and are not counted.`,
    reviewed: 'Reviewed', reviewError: 'Couldn’t move the baseline. Try again.',
    house: 'House of Commons', senate: 'Senate', sitting: 'Sitting', issue: 'Issue',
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
    statusLine: (count: number, date: string) => `${count} document${count === 1 ? '' : 's'} · dernière vérification le ${date}`,
    statusUnchecked: (count: number) => `${count} document${count === 1 ? '' : 's'} · pas encore vérifié`,
    newFileTitle: 'Ce dossier commence par un fil.',
    newFileDescription: 'Définissez les termes de veille une fois; les documents correspondants des comités, du hansard et de la Gazette s’y rassemblent. Enregistrez ce qui compte comme source, puis préparez une note de breffage.',
    setupSteps: 'Étapes du dossier', stepWatch: 'Définir les termes de veille', stepEvidence: 'Enregistrer des sources', stepBrief: 'Préparer une note de breffage',
    setWatchTerms: 'Définir les termes de veille', findProvision: 'Trouver une disposition', writeNote: 'Écrire une note',
    briefHint: 'Ajoutez une source avant de préparer une note de breffage.',
    ownerNeedsTerms: 'Le propriétaire du dossier doit définir les termes de veille.',
    empty: 'Aucun résultat dans les sources couvertes.', filtersOnly: 'Aucun résultat pour ces filtres.',
    hidden: (count: number) => `${count} ${count === 1 ? 'document exclu' : 'documents exclus'}`,
    filters: 'Filtres', include: 'Inclure les exclus', allTypes: 'Tous les types', allFlags: 'Tous les drapeaux', allLanguages: 'Toutes les langues',
    coverageSummary: 'Résumé de la couverture', coverageList: 'Couverture',
    nothingNew: (count: number, date: string) => `Rien de nouveau pour le moment. Nous avons vérifié ${count} source${count === 1 ? '' : 's'} le ${date}.`,
    from: 'Du', to: 'Au',
    saved: 'Enregistré / suivi', flagged: 'Drapeaux', comingUp: 'À venir', allMatches: 'Tous les résultats',
    flag: 'Options de drapeau', undo: 'Annuler', savedMark: 'Enregistré', trackedMark: 'Suivi',
    likely: 'Probablement liés', passing: 'Mentionnés en passant', dismissed: 'Écartés', allMatchesAudit: 'Tous les résultats',
    showAll: (count: number) => `Afficher les ${count} résultats probables`, mentions: (total: number, likely: number) => `${total} ${total === 1 ? 'mention' : 'mentions'} · ${likely} directement liés`,
    status: (likely: number, passing: number, dismissed: number) => `${likely} probables, ${passing} en passant, ${dismissed} écartés`,
    passingRule: 'Le terme apparaît; le document ne porte pas sur ce dossier.', tagTermOnly: 'Terme seulement', tagOneMention: 'Une mention',
    passingWhy: 'Le terme apparaît dans le texte, mais le document ne porte pas sur ce dossier.',
    noRelevant: (count: number, range: string) => `${count} ${count === 1 ? 'document mentionne' : 'documents mentionnent'} ces termes${range}. Aucun ne semble porter sur ce dossier.`,
    noMatches: (range: string) => `Aucun document ne mentionne ces termes${range}.`,
    notChecked: 'Non vérifié — aucune source couverte ne fournit ces termes.',
    reviewPassing: 'Examiner les mentions', adjustTerms: 'Ajuster les termes',
    dismiss: 'Non pertinent', dismissReason: 'Raison', dismissOffTopic: 'Hors sujet', dismissTermAmbiguity: 'Terme ambigu',
    dismissWrongSubject: 'Mauvais sujet', dismissedBy: (name: string) => `Écarté par ${name}`,
    partialLower: 'partiels', notConnected: (count: number) => `${count} source${count === 1 ? '' : 's'} non connectée${count === 1 ? '' : 's'}`,
    partialCount: (count: number) => `${count} partiel${count === 1 ? '' : 's'}`, shortNotConnected: (count: number) => `${count} non connectée${count === 1 ? '' : 's'}`,
    matchedTerm: (term: string) => `Correspond à « ${term} »`, matchedQuestion: 'Correspond à la question du dossier',
    linkedToStudy: 'Lié à une étude', linkedToFile: 'Lié à ce dossier', savedToFile: 'Enregistré dans ce dossier', due: 'Échéance',
    dueNotStated: 'Échéance : non indiquée',
    weekNewSince: (count: number, date: string) => `${count} nouveaux depuis le ${date}`,
    weekQuietSince: (date: string) => `Aucun nouveau document depuis le ${date}.`,
    weekNewLast7: (count: number, from: string, to: string) => `${count} nouveaux dans les 7 derniers jours (${from}–${to})`,
    weekQuietLast7: (from: string, to: string) => `Aucun nouveau document dans les 7 derniers jours (${from}–${to}).`,
    weekBaselineNote: 'Examiné déplace la base à maintenant. Cela ne supprime pas cette semaine.',
    weekUnavailable: 'Changement de la semaine indisponible — la couverture n’a pas été vérifiée.',
    weekUndated: (count: number) => `${count} documents n’ont pas de date et ne sont pas comptés.`,
    reviewed: 'Examiné', reviewError: 'Impossible de déplacer la base. Réessayez.',
    house: 'Chambre des communes', senate: 'Sénat', sitting: 'Séance', issue: 'Numéro',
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
