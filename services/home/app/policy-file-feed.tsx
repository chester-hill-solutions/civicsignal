import { useEffect, useState } from 'react';
import { Form, useFetcher, useSearchParams } from 'react-router';
import { readFeedFilters, relevanceFor, type FeedCoverage, type FeedRecord, type FeedSource, type FeedFlag } from '../../../src/web/policy-file-feed';
import { normalizeForSearch } from '../../../src/text';
import type { ReaderRecord } from '../../../src/web/policy-reader';
import { PolicyReaderSheet } from './policy-reader-sheet';

type Language = 'en' | 'fr';
type Criteria = { question: string; termEn: string; termFr: string };
type Dismissal = { recordKey: string; term: string; reason: 'off-topic' | 'term-ambiguity' | 'wrong-subject';
  createdBy: string; createdAt: number };
type FeedData = { rows: FeedRecord[]; coverage: FeedCoverage[]; hiddenExclusionCount: number; hasCriteria: boolean;
  comingUpKeys: string[]; dismissals: Dismissal[]; checkedAt: string | null };
type FlagResult = { state: 'saved' | 'cleared' | 'invalid' | 'unavailable'; flag?: FeedFlag; recordKey?: string; reason?: string };

const sourceLabels: Record<Language, Record<FeedSource, string>> = {
  en: {
    committee: 'Committees', 'committee-report': 'Committee reports', hansard: 'Hansard', gazette: 'Gazette',
    evidence: 'Evidence', note: 'Notes', bill: 'Bills', consultation: 'Consultations', publication: 'Publications',
    funding: 'Funding', 'written-question': 'Written questions',
  },
  fr: {
    committee: 'Comités', 'committee-report': 'Rapports du comité', hansard: 'Hansard', gazette: 'Gazette',
    evidence: 'Preuves', note: 'Notes', bill: 'Projets de loi', consultation: 'Consultations', publication: 'Publications',
    funding: 'Financement', 'written-question': 'Questions écrites',
  },
};
const shortSourceLabels: Record<Language, Record<FeedSource, string>> = {
  en: {
    committee: 'Committees', 'committee-report': 'Reports', hansard: 'Hansard', gazette: 'Gazette',
    evidence: 'Evidence', note: 'Notes', bill: 'Bills', consultation: 'Consultations', publication: 'Publications',
    funding: 'Funding', 'written-question': 'Written questions',
  },
  fr: {
    committee: 'Comités', 'committee-report': 'Rapports', hansard: 'Hansard', gazette: 'Gazette',
    evidence: 'Preuves', note: 'Notes', bill: 'Projets de loi', consultation: 'Consultations', publication: 'Publications',
    funding: 'Financement', 'written-question': 'Questions écrites',
  },
};
const coverageLabels: Record<Language, Record<FeedCoverage['state'], string>> = {
  en: { covered: 'Covered', partial: 'Partial', 'not-covered': 'Not connected', unavailable: 'Unavailable' },
  fr: { covered: 'Couvert', partial: 'Partiel', 'not-covered': 'Non connecté', unavailable: 'Indisponible' },
};
const rowFlagKeys: FeedFlag[] = ['priority', 'review', 'follow-up'];
const flagLabels: Record<Language, Record<FeedFlag, string>> = {
  en: { priority: 'Priority', review: 'Review', 'follow-up': 'Follow-up', irrelevant: 'Irrelevant' },
  fr: { priority: 'Priorité', review: 'À revoir', 'follow-up': 'Relance', irrelevant: 'Non pertinent' },
};
const subtypeLabelsFr: Record<string, string> = {
  Evidence: 'Preuve', Meeting: 'Réunion', Study: 'Étude', 'Committee report': 'Rapport du comité',
  'Government response': 'Réponse du gouvernement', 'Order paper': 'Feuilleton', 'Call for briefs': 'Appel de mémoires',
  'Gazette watch': 'Veille de la Gazette', 'Gazette watch term': 'Terme de veille',
  'Saved Gazette reference': 'Référence enregistrée', 'Canada Gazette': 'Gazette du Canada',
  'Saved source': 'Source enregistrée', 'Followed provision': 'Disposition suivie', 'Shared note': 'Note partagée',
};

const copy = {
  en: {
    heading: 'Feed', scope: 'File scope', noCriteria: 'Add a question or watch term to build this feed.',
    empty: 'No matches in the covered sources.', filtersOnly: 'No matches for these filters.',
    hidden: (count: number) => `${count} excluded ${count === 1 ? 'record' : 'records'}`,
    filters: 'Filters', include: 'Include excluded', allTypes: 'All types', allFlags: 'All flags', allLanguages: 'All languages',
    from: 'From', to: 'To',
    saved: 'Saved / tracked', flagged: 'Flagged', comingUp: 'Coming up', allMatches: 'All matches',
    flag: 'Flag options', undo: 'Undo', savedMark: 'Saved', trackedMark: 'Tracked',
    likely: 'Likely related', passing: 'Mentioned in passing', dismissed: 'Dismissed', allMatchesAudit: 'All matches',
    showAll: (count: number) => `Show all ${count} likely`, mentions: (total: number, likely: number) => `${total} ${total === 1 ? 'mention' : 'mentions'} · ${likely} directly related`,
    status: (likely: number, passing: number, dismissed: number) => `${likely} likely, ${passing} passing, ${dismissed} dismissed`,
    passingRule: 'The term appears; the record is not about this file.', tagTermOnly: 'Term only', tagOneMention: 'One mention',
    passingWhy: 'The term appears in the text, but the record is not about this file.',
    noRelevant: (count: number, range: string) => `${count} ${count === 1 ? 'record mentions' : 'records mention'} these terms${range}. None appear to be about this file.`,
    noStructural: 'No structural link to a bill, study, report or response is recorded for this file.',
    noStructuralPrompt: 'No structural link is recorded for this file.',
    linkPromptHint: 'Choose a committee study, report or government response to connect directly to this file. Links are never inferred from watch terms.',
    noStructuralFiltered: 'No structural link appears in this view.',
    linkRecord: 'Link a record',
    noMatches: (range: string) => `No records mention these terms${range}.`,
    notChecked: 'Not checked — no covered source returned these terms.',
    reviewPassing: 'Review passing mentions', adjustTerms: 'Adjust terms',
    dismiss: 'Irrelevant', dismissReason: 'Reason', dismissOffTopic: 'Off topic', dismissTermAmbiguity: 'Term ambiguity',
    dismissWrongSubject: 'Wrong subject', dismissedBy: (name: string) => `Dismissed by ${name}`,
    partialLower: 'partial', notConnected: (count: number) => `${count} ${count === 1 ? 'source' : 'sources'} not connected`,
    partialCount: (count: number) => `${count} partial`, shortNotConnected: (count: number) => `${count} not connected`,
    matchedTerm: (term: string) => `Matched “${term}”`, matchedQuestion: 'Matched the policy question',
    linkedToStudy: 'Linked to study', linkedToFile: 'Linked to this file', savedToFile: 'Saved to this file', due: 'Due',
    house: 'House of Commons', senate: 'Senate', sitting: 'Sitting', issue: 'Issue',
    reader: { type: 'Type', committee: 'Committee', study: 'Study', witness: 'Witness', speaker: 'Speaker', chamber: 'Chamber', sitting: 'Sitting',
      date: 'Date', time: 'Time', deadline: 'Deadline' },
    relatedTitle: 'Search related', relatedHint: 'Semantic preview · untrusted · never merged into Likely related',
    relatedButton: 'Search related', relatedSearching: 'Searching…',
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
    heading: 'Fil', scope: 'Portée du dossier', noCriteria: 'Ajoutez une question ou un terme de veille pour construire ce fil.',
    empty: 'Aucun résultat dans les sources couvertes.', filtersOnly: 'Aucun résultat pour ces filtres.',
    hidden: (count: number) => `${count} ${count === 1 ? 'document exclu' : 'documents exclus'}`,
    filters: 'Filtres', include: 'Inclure les exclus', allTypes: 'Tous les types', allFlags: 'Tous les drapeaux', allLanguages: 'Toutes les langues',
    from: 'Du', to: 'Au',
    saved: 'Enregistré / suivi', flagged: 'Drapeaux', comingUp: 'À venir', allMatches: 'Tous les résultats',
    flag: 'Options de drapeau', undo: 'Annuler', savedMark: 'Enregistré', trackedMark: 'Suivi',
    likely: 'Probablement liés', passing: 'Mentionnés en passant', dismissed: 'Écartés', allMatchesAudit: 'Tous les résultats',
    showAll: (count: number) => `Afficher les ${count} résultats probables`, mentions: (total: number, likely: number) => `${total} ${total === 1 ? 'mention' : 'mentions'} · ${likely} directement liés`,
    status: (likely: number, passing: number, dismissed: number) => `${likely} probables, ${passing} en passant, ${dismissed} écartés`,
    passingRule: 'Le terme apparaît; le document ne porte pas sur ce dossier.', tagTermOnly: 'Terme seulement', tagOneMention: 'Une mention',
    passingWhy: 'Le terme apparaît dans le texte, mais le document ne porte pas sur ce dossier.',
    noRelevant: (count: number, range: string) => `${count} ${count === 1 ? 'document mentionne' : 'documents mentionnent'} ces termes${range}. Aucun ne semble porter sur ce dossier.`,
    noStructural: 'Aucun lien structurel à un projet de loi, une étude, un rapport ou une réponse n’est consigné pour ce dossier.',
    noStructuralPrompt: 'Aucun lien structurel n’est consigné pour ce dossier.',
    linkPromptHint: 'Choisissez une étude de comité, un rapport ou une réponse du gouvernement à relier directement à ce dossier. Les liens ne sont jamais déduits des termes de veille.',
    noStructuralFiltered: 'Aucun lien structurel n’apparaît dans cette vue.',
    linkRecord: 'Lier un document',
    noMatches: (range: string) => `Aucun document ne mentionne ces termes${range}.`,
    notChecked: 'Non vérifié — aucune source couverte ne fournit ces termes.',
    reviewPassing: 'Examiner les mentions', adjustTerms: 'Ajuster les termes',
    dismiss: 'Non pertinent', dismissReason: 'Raison', dismissOffTopic: 'Hors sujet', dismissTermAmbiguity: 'Terme ambigu',
    dismissWrongSubject: 'Mauvais sujet', dismissedBy: (name: string) => `Écarté par ${name}`,
    partialLower: 'partiels', notConnected: (count: number) => `${count} source${count === 1 ? '' : 's'} non connectée${count === 1 ? '' : 's'}`,
    partialCount: (count: number) => `${count} partiel${count === 1 ? '' : 's'}`, shortNotConnected: (count: number) => `${count} non connectée${count === 1 ? '' : 's'}`,
    matchedTerm: (term: string) => `Correspond à « ${term} »`, matchedQuestion: 'Correspond à la question du dossier',
    linkedToStudy: 'Lié à une étude', linkedToFile: 'Lié à ce dossier', savedToFile: 'Enregistré dans ce dossier', due: 'Échéance',
    house: 'Chambre des communes', senate: 'Sénat', sitting: 'Séance', issue: 'Numéro',
    reader: { type: 'Type', committee: 'Comité', study: 'Étude', witness: 'Témoin', speaker: 'Orateur', chamber: 'Chambre', sitting: 'Séance',
      date: 'Date', time: 'Heure', deadline: 'Échéance' },
    relatedTitle: 'Recherche connexe', relatedHint: 'Aperçu sémantique · non fiable · jamais fusionné avec les résultats probables',
    relatedButton: 'Lancer la recherche connexe', relatedSearching: 'Recherche…',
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

function formatDate(value: string, language: Language) {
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

function subtypeLabel(value: string, language: Language) {
  return language === 'fr' ? subtypeLabelsFr[value] ?? value : value;
}

function normalize(value: string) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').toLowerCase();
}

function hansardMeta(record: FeedRecord, language: Language) {
  const t = copy[language];
  const date = record.meta.date ? formatDate(record.meta.date, language) : undefined;
  const chamber = record.meta.chamber === 'house' ? t.house : record.meta.chamber === 'senate' ? t.senate : undefined;
  const sitting = record.meta.sitting ? `${record.meta.chamber === 'house' ? t.sitting : t.issue} ${record.meta.sitting}` : undefined;
  return [chamber, sitting, date].filter(Boolean);
}

function committeeMeta(record: FeedRecord, language: Language, subtype: string, code: string | undefined) {
  const t = copy[language];
  const date = record.meta.date ? formatDate(record.meta.date, language) : undefined;
  const due = record.meta.deadlineAt ? `${t.due} ${formatDate(record.meta.deadlineAt, language)}`
    : record.meta.deadline;
  switch (record.kind) {
    case 'evidence': return [subtype, code, date].filter(Boolean);
    case 'meeting': return [record.meta.study, date, record.meta.time].filter(Boolean);
    case 'study': return [subtype, code].filter(Boolean);
    case 'report': return record.meta.study && record.title === record.meta.study
      ? [subtype, code, date].filter(Boolean) : [date].filter(Boolean);
    case 'government-response': return record.meta.study && record.title !== record.meta.study
      ? [record.meta.study].filter(Boolean) : [date].filter(Boolean);
    case 'order-of-reference': return [date].filter(Boolean);
    case 'call': return [due].filter(Boolean);
    default: return [subtype, code].filter(Boolean);
  }
}

function metaSegments(record: FeedRecord, language: Language) {
  const subtype = subtypeLabel(record.meta.subtype ?? record.meta.type, language);
  if (record.source === 'hansard') return hansardMeta(record, language);
  if (record.source === 'committee' || record.source === 'committee-report') {
    return committeeMeta(record, language, subtype, record.meta.committeeCode);
  }
  const date = record.meta.date ? formatDate(record.meta.date, language) : undefined;
  return [subtype, record.meta.speaker, date].filter(Boolean);
}

function mobileMetaSegments(record: FeedRecord, language: Language) {
  const segments = metaSegments(record, language);
  if (record.source === 'hansard') return segments.length >= 3 ? [segments[0], segments[2]] : segments.slice(0, 2);
  if (record.kind === 'evidence' || record.kind === 'meeting') return segments.slice(-2);
  if (record.kind === 'report' && record.meta.study) return segments.slice(-2);
  return segments.slice(0, 2);
}

function metaParts(segments: Array<string | undefined>) {
  return segments.filter((part): part is string => Boolean(part)).map((part, index) => <span key={index}>{part}</span>);
}

function whyClause(record: FeedRecord, criteria: Criteria, language: Language, segments: Array<string | undefined>) {
  const t = copy[language];
  if (record.matchReasons.includes('structural-link')) return t.linkedToFile;
  if (record.matchReasons.includes('term')) {
    const term = record.meta.language === 'fr' ? criteria.termFr : criteria.termEn;
    if (!term) return t.matchedQuestion;
    const visible = normalize(`${record.title} ${segments.join(' ')}`);
    return visible.includes(normalize(term)) ? null : t.matchedTerm(term);
  }
  if (record.matchReasons.includes('question')) return t.matchedQuestion;
  if (record.kind === 'report' && record.matchReasons.includes('study-link')) return t.linkedToStudy;
  if (record.saved) return t.savedToFile;
  return null;
}

function rowState(record: FeedRecord, language: Language) {
  const t = copy[language];
  return [record.saved ? t.savedMark : '', record.tracked ? t.trackedMark : ''].filter(Boolean).join(' · ');
}

function gazetteSavedOnly(coverage: FeedCoverage[]) {
  const gazette = coverage.find(item => item.source === 'gazette');
  return Boolean(gazette && /Saved Gazette references only|références.*enregistrées seulement/iu.test(gazette.note ?? '')
    && !/checked \d{4}-\d{2}-\d{2}/iu.test(gazette.note ?? ''));
}

function coverageLine(coverage: FeedCoverage[], language: Language) {
  const t = copy[language];
  const savedOnly = gazetteSavedOnly(coverage);
  const partial = coverage.filter(item => item.state === 'partial' && !(savedOnly && item.source === 'gazette'))
    .map(item => shortSourceLabels[language][item.source]);
  const disconnected = coverage.filter(item => item.state === 'not-covered' || item.state === 'unavailable').length;
  const gazettePhrase = savedOnly
    ? (language === 'fr' ? 'Gazette : références enregistrées seulement — fil en direct non connecté' : 'Gazette: saved references only — live feed not connected')
    : '';
  return [gazettePhrase, partial.length ? `${partial.join(', ')} ${t.partialLower}` : '', disconnected ? t.notConnected(disconnected) : '']
    .filter(Boolean).join(' · ');
}


function inDateRange(record: FeedRecord, filters: ReturnType<typeof readFeedFilters>) {
  const date = record.meta.date?.slice(0, 10);
  if (filters.from && (!date || date < filters.from)) return false;
  if (filters.to && (!date || date > filters.to)) return false;
  return true;
}

function matchesScope(record: FeedRecord, filters: ReturnType<typeof readFeedFilters>) {
  if (!filters.includeExcluded && record.excludedBy) return false;
  if (filters.type !== 'all' && record.source !== filters.type) return false;
  if (filters.language !== 'all' && record.meta.language !== filters.language) return false;
  if (filters.flag !== 'all' && !record.flags.includes(filters.flag)) return false;
  if (filters.saved === 'saved' && !record.saved) return false;
  if (filters.saved === 'tracked' && !record.tracked) return false;
  if (filters.flag !== 'irrelevant' && record.flags.includes('irrelevant')) return false;
  return true;
}

function shownRows(rows: FeedRecord[], filters: ReturnType<typeof readFeedFilters>) {
  return rows.filter(record => matchesScope(record, filters) && inDateRange(record, filters));
}

function gazetteReaderMetadata(record: FeedRecord, language: Language,
  coverageNote?: string, checkedAt?: string | null) {
  const fr = language === 'fr';
  const t = copy[language].reader;
  const notShown = fr ? 'Non indiqué dans ce document de la Gazette' : 'Not shown in this Gazette record';
  const parts = record.meta.body?.split(' · ') ?? [];
  const registration = parts.length > 1 ? parts.slice(1).join(' · ') : undefined;
  const changeKindLabels: Record<string, string> = fr
    ? { added: 'Ajout', corrected: 'Correction', removed: 'Retrait' }
    : { added: 'Added', corrected: 'Corrected', removed: 'Removed' };
  const reasonLabels: Record<string, string> = fr ? {
    saved: 'Enregistré dans ce dossier', term: 'Correspondance exacte avec le terme de veille',
    question: 'Question de politique', 'study-link': 'Étude liée', 'structural-link': 'Lié à ce dossier', flagged: 'Signalé',
  } : {
    saved: 'Saved to this file', term: 'Exact watch-term match', question: 'Policy question',
    'study-link': 'Linked study', 'structural-link': 'Linked to this file', flagged: 'Flagged',
  };
  const labels = fr ? {
    change: 'Type de modification', language: 'Langue', match: 'Raison de la correspondance',
    checked: 'Vérifié le', coverage: 'Couverture vérifiée', registration: 'Numéro d’enregistrement', none: 'Aucune',
  } : {
    change: 'Change kind', language: 'Language', match: 'Match reason',
    checked: 'Checked', coverage: 'Checked coverage', registration: 'Registration number', none: 'None',
  };
  const languageName = { en: fr ? 'Anglais' : 'English', fr: fr ? 'Français' : 'French' };
  const rows: ReaderRecord['metadata'] = [];
  const changeLabel = changeKindLabels[record.kind];
  if (changeLabel) rows.push({ label: labels.change, value: changeLabel });
  rows.push({ label: labels.language, value: languageName[record.meta.language ?? 'en'] });
  const reasons = record.matchReasons.map(reason => reasonLabels[reason] ?? reason).join(' · ');
  rows.push({ label: labels.match, value: reasons || labels.none });
  if (checkedAt) rows.push({ label: labels.checked, value: formatDate(checkedAt, language) });
  if (coverageNote) rows.push({ label: labels.coverage, value: coverageNote });
  rows.push({ label: labels.registration, value: registration ?? notShown });
  rows.push({ label: t.deadline, value: record.meta.deadline ?? notShown });
  return rows;
}
function readerKindLabel(record: FeedRecord, language: Language) {
  if (language !== 'fr') return record.kind;
  const frKinds: Record<string, string> = { 'Gazette watch term': 'Terme de veille',
    added: 'Ajout', corrected: 'Correction', removed: 'Retrait' };
  return frKinds[record.kind] ?? record.kind;
}

function readerMetaLine(record: FeedRecord, language: Language) {
  const chamber = record.meta.chamber ? copy[language][record.meta.chamber] : undefined;
  const when = [record.meta.date ? formatDate(record.meta.date, language) : undefined, record.meta.time]
    .filter(Boolean).join(' ');
  return [record.meta.type, [record.meta.committeeCode, record.meta.committee].filter(Boolean).join(' '),
    chamber, record.meta.sitting, record.meta.meeting, when, record.meta.language?.toUpperCase()]
    .filter(Boolean).join(' · ');
}

function readerMetadata(record: FeedRecord, language: Language, gazetteMetadata: ReaderRecord['metadata']) {
  const t = copy[language].reader;
  const rows: ReaderRecord['metadata'] = [
    { label: t.type, value: subtypeLabel(record.meta.subtype ?? record.meta.type, language) }];
  if (record.meta.committee) rows.push({ label: t.committee,
    value: [record.meta.committeeCode, record.meta.committee].filter(Boolean).join(' ') });
  if (record.meta.study) rows.push({ label: t.study, value: record.meta.study });
  if (record.meta.speaker) rows.push({ label: record.source === 'hansard' ? t.speaker : t.witness,
    value: record.meta.speaker });
  if (record.meta.chamber) rows.push({ label: t.chamber, value: copy[language][record.meta.chamber] });
  if (record.meta.sitting) rows.push({ label: t.sitting, value: record.meta.sitting });
  if (record.meta.date) rows.push({ label: t.date, value: formatDate(record.meta.date, language) });
  if (record.meta.time) rows.push({ label: t.time, value: record.meta.time });
  if (record.meta.deadline && record.source !== 'gazette')
    rows.push({ label: t.deadline, value: record.meta.deadline });
  rows.push(...gazetteMetadata);
  return rows;
}
export function buildReader(record: FeedRecord, language: Language,
  coverage?: FeedCoverage[], checkedAt?: string | null): ReaderRecord {
  const fr = language === 'fr';
  const isGazette = record.source === 'gazette';
  const gazetteCoverageNote = coverage?.find(item => item.source === 'gazette')?.note;
  const gazetteMetadata = isGazette ? gazetteReaderMetadata(record, language, gazetteCoverageNote, checkedAt) : [];
  return {
    language,
    notice: isGazette
      ? (fr ? 'Métadonnées seulement — CivicSignal n’a pas enregistré le texte de la Gazette. Lisez l’avis officiel.'
           : 'Metadata only — CivicSignal has not saved the Gazette text. Read the official notice.')
      : undefined,
    recordKey: record.recordKey,
    caption: `${sourceLabels[language][record.source]} · ${readerKindLabel(record, language)}`,
    title: record.title,
    meta: readerMetaLine(record, language),
    contentState: record.reader.contentState,
    body: isGazette ? null : (record.excerpt ?? null),
    metadata: readerMetadata(record, language, gazetteMetadata),
    related: [], officialUrl: record.meta.officialUrl ?? null,
    primaryAction: record.source === 'gazette' && record.meta.officialUrl
      ? { label: language === 'fr' ? 'Ouvrir la Gazette officielle' : 'Open official Gazette', href: record.meta.officialUrl }
      : null,
  };
}


function recordTerm(record: FeedRecord, criteria: Criteria, language: Language) {
  const preferred = record.meta.language === 'fr' ? criteria.termFr : criteria.termEn;
  return preferred || (language === 'fr' ? criteria.termFr : criteria.termEn);
}

function rangeLabel(filters: ReturnType<typeof readFeedFilters>, language: Language) {
  if (!filters.from || !filters.to) return '';
  return ` ${language === 'fr' ? 'du' : 'for'} ${formatDate(filters.from, language)}–${formatDate(filters.to, language)}`;
}

const dismissalReasonLabels: Record<Language, Record<Dismissal['reason'], string>> = {
  en: { 'off-topic': 'Off topic', 'term-ambiguity': 'Term ambiguity', 'wrong-subject': 'Wrong subject' },
  fr: { 'off-topic': 'Hors sujet', 'term-ambiguity': 'Terme ambigu', 'wrong-subject': 'Mauvais sujet' },
};

function RowFlags({ record, language, enabled, term }: { record: FeedRecord; language: Language; enabled: boolean; term: string }) {
  const t = copy[language];
  const fetcher = useFetcher<FlagResult>();
  const [last, setLast] = useState<{ flag: FeedFlag; recordKey: string } | null>(null);
  useEffect(() => {
    if (fetcher.data?.state === 'saved' && fetcher.data.flag && fetcher.data.recordKey) {
      setLast({ flag: fetcher.data.flag, recordKey: fetcher.data.recordKey });
    }
  }, [fetcher.data]);
  if (!enabled) return null;
  return <details className="feed-flags">
    <summary aria-label={`${t.flag}: ${record.title.slice(0, 80)}`} title={t.flag}>⋯</summary>
    <div className="feed-flag-menu">
      {rowFlagKeys.map(flag => <fetcher.Form method="post" key={flag}>
        <input type="hidden" name="recordKey" value={record.recordKey} />
        <input type="hidden" name="intent" value={record.flags.includes(flag) ? 'unflag' : 'flag'} />
        <input type="hidden" name="flag" value={flag} />
        <button type="submit" className="feed-flag-option" aria-label={`${flagLabels[language][flag]}: ${record.title.slice(0, 80)}`} data-active={record.flags.includes(flag) || undefined}>{flagLabels[language][flag]}</button>
      </fetcher.Form>)}
      {term && <fetcher.Form method="post" className="feed-dismiss-form">
        <input type="hidden" name="recordKey" value={record.recordKey} />
        <input type="hidden" name="intent" value="dismiss" />
        <input type="hidden" name="term" value={term} />
        <label className="sr-only" htmlFor={`dismiss-reason-${record.recordKey}`}>{t.dismissReason}</label>
        <select id={`dismiss-reason-${record.recordKey}`} name="reason" className="feed-dismiss-reason" aria-label={`${t.dismissReason}: ${record.title.slice(0, 80)}`} defaultValue="off-topic">
          <option value="off-topic">{t.dismissOffTopic}</option>
          <option value="term-ambiguity">{t.dismissTermAmbiguity}</option>
          <option value="wrong-subject">{t.dismissWrongSubject}</option>
        </select>
        <button type="submit" className="feed-flag-option" aria-label={`${t.dismiss}: ${record.title.slice(0, 80)}`} onClick={() => sessionStorage.setItem('civicsignal.feed.focus', 'dismissed')}>{t.dismiss}</button>
      </fetcher.Form>}
      {last && <button type="button" className="feed-flag-option" onClick={() => {
        void fetcher.submit({ intent: 'unflag', recordKey: last.recordKey, flag: last.flag }, { method: 'post' });
      }}>{t.undo}</button>}
    </div>
  </details>;
}

type SemanticResult = {
  recordKey: string; source: FeedSource; kind: string; title: string; language?: 'en' | 'fr'; date?: string;
  citationUrl?: string; excerpt: string; chunkIndex?: number; score: number | null;
  method: 'semantic' | 'lexical'; label: string; matchedQuery?: string; contentState: 'excerpt';
};
type SemanticResponse = { state: 'ok'; data: { results: SemanticResult[]; queries: string[]; coverage?: FeedCoverage[]; note?: string } }
  | { state: 'invalid' | 'unavailable' };
type RelatedSave = { state: 'saved' | 'invalid' | 'unavailable' };

function SemanticStatus({ response, language, empty, unavailable, saveHint }: {
  response: SemanticResponse | undefined; language: Language; empty: string; unavailable: string; saveHint: string;
}) {
  const coverage = response?.state === 'ok' ? response.data.coverage : undefined;
  const coverageUnavailable = Boolean(coverage?.length && coverage.every(item => item.state === 'unavailable'));
  const coverageSummary = coverage ? coverageLine(coverage, language) : '';
  const resultsEmpty = response?.state === 'ok' && response.data.results.length === 0;
  const hasResults = response?.state === 'ok' && response.data.results.length > 0;
  return <>
    {response?.state === 'unavailable' && <p className="muted" role="alert">{unavailable}</p>}
    {resultsEmpty && (coverageUnavailable
      ? <p className="muted" role="alert">{unavailable}</p>
      : <p className="workspace-surface-empty">{empty}</p>)}
    {coverageSummary && <p className="muted">{coverageSummary}</p>}
    {hasResults && <p className="muted">{saveHint}</p>}
  </>;
}

function SemanticRelated({ criteria, language, readerEnabled }: {
  criteria: Criteria; language: Language; readerEnabled: boolean;
}) {
  const t = copy[language];
  const search = useFetcher<SemanticResponse>();
  const save = useFetcher<RelatedSave>();
  const [readerRecord, setReaderRecord] = useState<ReaderRecord | null>(null);
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null);
  const results = search.data?.state === 'ok' ? search.data.data.results : [];
  const term = language === 'fr' ? criteria.termFr : criteria.termEn;
  const open = (record: FeedRecord, element: HTMLButtonElement) => {
    if (!readerEnabled) return;
    setReturnFocus(element);
    setReaderRecord(buildReader(record, language));
  };
  const recordFor = (result: SemanticResult): FeedRecord => ({
    recordKey: result.recordKey, source: result.source, kind: result.kind, title: result.title,
    meta: { type: result.kind, date: result.date, language: result.language, officialUrl: result.citationUrl },
    matchReasons: [], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
    excerpt: result.excerpt, reader: { path: '?reader=' + encodeURIComponent(result.recordKey), contentState: 'excerpt' },
  });
  return <section className="workspace-section semantic-related" aria-labelledby="semantic-related-title">
    <header className="semantic-related-head">
      <div>
        <h3 id="semantic-related-title">{t.relatedTitle}</h3>
        <p className="muted">{t.relatedHint}</p>
      </div>
      <search.Form method="post">
        <input type="hidden" name="intent" value="related-search" />
        <input type="hidden" name="question" value={criteria.question} />
        <input type="hidden" name="termEn" value={criteria.termEn} />
        <input type="hidden" name="termFr" value={criteria.termFr} />
        <input type="hidden" name="language" value={language} />
        <button type="submit" className="feed-show-all" disabled={search.state !== 'idle' || (!criteria.question && !term)}>
          {search.state === 'idle' ? t.relatedButton : t.relatedSearching}
        </button>
      </search.Form>
    </header>
    <SemanticStatus response={search.data} language={language} empty={t.relatedEmpty} unavailable={t.relatedUnavailable} saveHint={t.relatedSaveHint} />
    {results.length > 0 && <ul className="workspace-list semantic-related-list">
      {results.map(result => {
        const record = recordFor(result);
        return <li key={result.recordKey}>
          <button type="button" className="feed-row-open" onClick={event => open(record, event.currentTarget)}>
            <strong>{result.title}</strong>
          </button>
          <p className="muted">{sourceLabels[language][result.source]} · {result.kind}
            {result.date ? ' · ' + result.date : ''} · {result.method === 'lexical' ? t.termMatch
              : result.score === null ? result.label : t.relatedScore(result.score)}</p>
          {result.matchedQuery && <p className="muted">{t.relatedMatched(result.matchedQuery)}</p>}
          <p>{result.excerpt}</p>
          <div className="semantic-related-actions">
            {result.citationUrl && <save.Form method="post">
              <input type="hidden" name="intent" value="related-save" />
              <input type="hidden" name="title" value={result.title} />
              <input type="hidden" name="citationUrl" value={result.citationUrl} />
              <input type="hidden" name="excerpt" value={result.excerpt} />
              <button type="submit" className="feed-show-all" disabled={save.state !== 'idle'}>{t.saveRelated}</button>
            </save.Form>}
          </div>
        </li>;
      })}
    </ul>}
    {search.data?.state === 'ok' && <p className="muted">{search.data.data.note ?? t.relatedNote}</p>}
    {save.data?.state === 'saved' && <p role="status">{t.relatedSaved}</p>}
    {save.data?.state === 'invalid' && <p role="alert">{t.relatedSaveInvalid}</p>}
    <PolicyReaderSheet open={Boolean(readerRecord)} record={readerRecord} onClose={() => setReaderRecord(null)} returnFocus={returnFocus} />
  </section>;
}

export function PolicyFileFeed({ feed, criteria, language, flagsEnabled, readerEnabled, canLink = false,
  linksUnavailable = false }: {
  feed: FeedData; criteria: Criteria; language: Language; flagsEnabled: boolean; readerEnabled: boolean;
  canLink?: boolean; linksUnavailable?: boolean;
}) {
  const t = copy[language];
  const [params, setParams] = useSearchParams();
  const filters = readFeedFilters(params);
  const readerKey = params.get('reader');
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (sessionStorage.getItem('civicsignal.feed.focus') !== 'dismissed') return;
    requestAnimationFrame(() => {
      const dismissed = document.querySelector<HTMLDetailsElement>('.feed-dismissed');
      if (!dismissed) return;
      dismissed.open = true;
      dismissed.querySelector('summary')?.focus();
      sessionStorage.removeItem('civicsignal.feed.focus');
    });
  }, [feed.dismissals.length]);

  const [showAllLikely, setShowAllLikely] = useState(false);
  const visible = shownRows(feed.rows, filters);
  const readerRecord = readerKey ? visible.find(record => record.recordKey === readerKey) : undefined;
  const activeFilters = [filters.flag !== 'all', filters.language !== 'all', filters.includeExcluded].filter(Boolean).length;
  const coverageSummary = coverageLine(feed.coverage, language);
  const range = rangeLabel(filters, language);
  const dismissedByKey = new Map(feed.dismissals.map(item => [`${item.recordKey}|${item.term}`, item]));
  const classified = visible.map(record => {
    const term = recordTerm(record, criteria, language);
    const dismissal = dismissedByKey.get(`${record.recordKey}|${normalizeForSearch(term)}`);
    return { record, term, dismissal, relevance: relevanceFor(record, term) };
  });
  const likelyAll = classified.filter(item => !item.dismissal && item.relevance === 'likely').map(item => item.record);
  const likely = showAllLikely ? likelyAll : likelyAll.slice(0, 8);
  const passing = classified.filter(item => !item.dismissal && item.relevance === 'passing');
  const dismissed = classified.filter((item): item is typeof item & { dismissal: Dismissal } => Boolean(item.dismissal));
  const covered = feed.coverage.some(item => item.state === 'covered' || item.state === 'partial');
  // Diagnosis over the unfiltered feed: a recorded link counts even when
  // current filters hide it (then the filtered-view sentence applies).
  const hasStructuralLink = feed.rows.some(record => record.matchReasons.includes('structural-link'));
  const unavailableNote = feed.coverage.find(item => item.state === 'not-covered' || item.state === 'unavailable')?.note;

  const setFilter = (key: keyof typeof filters, value: string | boolean) => {
    const next = new URLSearchParams(params);
    if (key === 'includeExcluded') {
      if (value) next.set('excluded', '1'); else next.delete('excluded');
    } else if (key === 'type' || key === 'language' || key === 'flag' || key === 'saved' || key === 'from' || key === 'to') {
      if (value === 'all' || value === '') next.delete(key); else next.set(key, String(value));
    }
    setParams(next, { replace: true });
  };
  const openReader = (record: FeedRecord, element: HTMLButtonElement) => {
    if (!readerEnabled) return;
    setReturnFocus(element);
    const next = new URLSearchParams(params);
    next.set('reader', record.recordKey);
    setParams(next);
  };
  const closeReader = () => {
    if (!readerKey) return;
    const next = new URLSearchParams(params);
    next.delete('reader');
    setParams(next, { replace: true });
  };
  const reader = readerRecord ? buildReader(readerRecord, language, feed.coverage, feed.checkedAt) : null;

  return <section className="workspace-section policy-file-feed" aria-labelledby="policy-file-feed-title">
    <header className="policy-file-feed-head">
      <div><h2 id="policy-file-feed-title">{t.heading}</h2><p className="muted">{t.scope}</p></div>
      <span className="policy-file-feed-count">{visible.length}</span>
      <p className="sr-only" role="status" aria-live="polite">{t.status(likelyAll.length, passing.length, dismissed.length)}</p>
    </header>
    <div className="feed-filter-bar">
      <label className="sr-only" htmlFor="feed-type">{t.allTypes}</label>
      <select id="feed-type" value={filters.type} onChange={event => setFilter('type', event.currentTarget.value)}>
        <option value="all">{t.allTypes}</option>
        {Object.entries(sourceLabels[language]).map(([source, label]) => <option value={source} key={source}>{label}</option>)}
      </select>
      <details className="feed-filters">
        <summary>{t.filters}{activeFilters ? ` · ${activeFilters}` : ''}</summary>
        <div className="feed-filters-panel">
          <select aria-label={t.allFlags} value={filters.flag} onChange={event => setFilter('flag', event.currentTarget.value)}>
            <option value="all">{t.allFlags}</option>
            {Object.entries(flagLabels[language]).map(([flag, label]) => <option value={flag} key={flag}>{label}</option>)}
          </select>
          <select aria-label={t.allLanguages} value={filters.language} onChange={event => setFilter('language', event.currentTarget.value)}>
            <option value="all">{t.allLanguages}</option><option value="en">English</option><option value="fr">Français</option>
          </select>
          <label className="feed-date-field"><span>{t.from}</span><input type="date" value={filters.from}
            onChange={event => setFilter('from', event.currentTarget.value)} /></label>
          <label className="feed-date-field"><span>{t.to}</span><input type="date" value={filters.to}
            onChange={event => setFilter('to', event.currentTarget.value)} /></label>
          <label className="feed-inline-check"><input type="checkbox" checked={filters.includeExcluded} onChange={event => setFilter('includeExcluded', event.currentTarget.checked)} />{t.include}</label>
          {feed.hiddenExclusionCount > 0 && <span className="muted">{t.hidden(feed.hiddenExclusionCount)}</span>}
        </div>
      </details>
    </div>
    {coverageSummary && <details className="feed-coverage">
      <summary aria-label={`${language === 'fr' ? 'Résumé de la couverture' : 'Coverage summary'}: ${coverageSummary}`}><span className="feed-coverage-full">{coverageSummary}</span></summary>
      <ul aria-label="Coverage">
        {feed.coverage.map(item => <li key={item.source} data-state={item.state}>
          <span>{sourceLabels[language][item.source]}</span><span>{coverageLabels[language][item.state]}</span>
          {item.note && <span className="muted">{item.note}</span>}
        </li>)}
      </ul>
    </details>}
    {!feed.hasCriteria ? <p className="workspace-surface-empty">{t.noCriteria}</p>
      : visible.length === 0 ? <div className="feed-relevance-empty">
        <p className="workspace-surface-empty">{filters.type !== 'all' || filters.flag !== 'all' || filters.language !== 'all'
          ? t.filtersOnly : covered ? t.noMatches(range) : t.notChecked}</p>
        {!covered && unavailableNote && <p className="muted">{unavailableNote}</p>}
        <div className="feed-empty-actions"><a href="#policy-file-feed-title">{t.adjustTerms}</a></div>
      </div>
        : <FeedResults likely={likely} likelyAll={likelyAll} passing={passing} dismissed={dismissed} visible={visible}
          showAllLikely={showAllLikely} onShowAll={() => setShowAllLikely(true)} criteria={criteria} language={language}
          readerKey={readerKey} flagsEnabled={flagsEnabled} range={range} onOpen={openReader}
          hasStructuralLink={hasStructuralLink} canLink={canLink} linksUnavailable={linksUnavailable} />}
    <SemanticRelated criteria={criteria} language={language} readerEnabled={readerEnabled} />
    <PolicyReaderSheet open={Boolean(reader)} record={reader} onClose={closeReader} returnFocus={returnFocus} />
  </section>;
}

function FeedResults({ likely, likelyAll, passing, dismissed, visible, showAllLikely, onShowAll, criteria, language,
  readerKey, flagsEnabled, range, onOpen, hasStructuralLink, canLink = false, linksUnavailable = false }: {
  likely: FeedRecord[]; likelyAll: FeedRecord[];
  passing: Array<{ record: FeedRecord; term: string; dismissal?: Dismissal; relevance: 'likely' | 'passing' }>;
  dismissed: Array<{ record: FeedRecord; term: string; dismissal: Dismissal; relevance: 'likely' | 'passing' }>;
  visible: FeedRecord[]; showAllLikely: boolean; onShowAll: () => void; criteria: Criteria; language: Language;
  readerKey: string | null; flagsEnabled: boolean; range: string; onOpen: (record: FeedRecord, element: HTMLButtonElement) => void;
  hasStructuralLink: boolean; canLink?: boolean; linksUnavailable?: boolean;
}) {
  const t = copy[language];
  return <>
    {likelyAll.length === 0 && <div className="feed-relevance-empty">
      <p className="workspace-surface-empty">{t.noRelevant(visible.length, range)}</p>
      {linksUnavailable ? null : hasStructuralLink ? <p className="muted">{t.noStructuralFiltered}</p>
        : canLink ? <>
          <p className="muted">{t.noStructuralPrompt}</p>
          <p className="muted">{t.linkPromptHint}</p>
        </> : <p className="muted">{t.noStructural}</p>}
      <div className="feed-empty-actions">
        {!linksUnavailable && !hasStructuralLink && canLink && <a className="feed-link-prompt"
          href="#structural-links-title"
          onClick={() => {
            sessionStorage.setItem('civicsignal.link.focus', '1');
            window.dispatchEvent(new Event('civicsignal:link-focus'));
          }}>{t.linkRecord}</a>}
        {passing.length > 0 && <a href="#feed-passing" onClick={() => {
          const details = document.getElementById('feed-passing');
          if (details instanceof HTMLDetailsElement) details.open = true;
        }}>{t.reviewPassing}</a>}
        <a href="#policy-file-feed-title">{t.adjustTerms}</a>
      </div>
    </div>}
    {likely.length > 0 && <section className="feed-group" aria-labelledby="feed-group-likely">
      <div className="feed-group-head">
        <h3 id="feed-group-likely">{t.likely}</h3>
        <span>{likelyAll.length}</span>
      </div>
      <ul>{likely.map(record => <FeedRow key={`likely-${record.recordKey}`} record={record} criteria={criteria}
        language={language} selected={readerKey === record.recordKey} flagsEnabled={flagsEnabled}
        term={recordTerm(record, criteria, language)} relevance="likely"
        onOpen={element => onOpen(record, element)} />)}</ul>
      {likelyAll.length > likely.length && <button type="button" className="feed-show-all" onClick={onShowAll}>
        {t.showAll(likelyAll.length)}
      </button>}
    </section>}
    {passing.length > 0 && <p className="feed-passing-note">{t.mentions(visible.length, likelyAll.length)}</p>}
    {passing.length > 0 && <details className="feed-passing" id="feed-passing">
      <summary>{t.passing} · {passing.length}</summary>
      <p className="feed-passing-note">{t.passingRule}</p>
      <ul>{passing.map(item => <FeedRow key={`passing-${item.record.recordKey}`} record={item.record} criteria={criteria}
        language={language} selected={readerKey === item.record.recordKey} flagsEnabled={flagsEnabled}
        term={item.term} relevance="passing" onOpen={element => onOpen(item.record, element)} />)}</ul>
    </details>}
    {dismissed.length > 0 && <details className="feed-dismissed">
      <summary>{t.dismissed} · {dismissed.length}</summary>
      <ul>{dismissed.map(item => <DismissedRow key={`dismissed-${item.record.recordKey}`} record={item.record}
        dismissal={item.dismissal} term={item.term} language={language} />)}</ul>
    </details>}
    <details className="feed-all">
      <summary>{t.allMatchesAudit} · {visible.length}</summary>
      <ul>{visible.map(record => <FeedRow key={`all-${record.recordKey}`} record={record} criteria={criteria}
        language={language} selected={readerKey === record.recordKey} flagsEnabled={flagsEnabled}
        term={recordTerm(record, criteria, language)} onOpen={element => onOpen(record, element)} />)}</ul>
    </details>
  </>;
}

function DismissedRow({ record, dismissal, term, language }: {
  record: FeedRecord; dismissal: Dismissal; term: string; language: Language;
}) {
  const t = copy[language];
  const segments = metaSegments(record, language);
  return <li className="feed-row feed-row-dismissed">
    <div className="feed-row-main">
      <span className="feed-row-title">{record.title}</span>
      <span className="feed-row-meta">{segments.join(' · ')}</span>
      <span className="feed-row-why">{dismissalReasonLabels[language][dismissal.reason]} · {t.dismissedBy(dismissal.createdBy)}</span>
    </div>
    <Form method="post">
      <input type="hidden" name="recordKey" value={record.recordKey} />
      <input type="hidden" name="term" value={term} />
      <input type="hidden" name="intent" value="undismiss" />
      <button type="submit" className="feed-undo">{t.undo}</button>
    </Form>
  </li>;
}

type GazetteSaveResult = { state: 'saved' | 'already-saved' | 'invalid' | 'unavailable' };

function gazettePartOf(record: FeedRecord): 'I' | 'II' | null {
  const match = /Part(?:ie)? (II|I)/u.exec(record.meta.subtype ?? '');
  return match?.[1] === 'II' || match?.[1] === 'I' ? match[1] : null;
}

function GazetteSaveControl({ record, language }: { record: FeedRecord; language: Language }) {
  const t = copy[language];
  const save = useFetcher<GazetteSaveResult>();
  const part = gazettePartOf(record);
  const recordId = record.recordKey.startsWith('gazette:') ? record.recordKey.slice('gazette:'.length) : '';
  const publicationDate = record.meta.date?.slice(0, 10) ?? '';
  if (record.saved || !part || !recordId || !record.meta.officialUrl || !publicationDate) return null;
  const label = language === 'fr' ? 'Enregistrer dans le dossier' : 'Save to file';
  return <save.Form method="post">
    <input type="hidden" name="intent" value="save-gazette-record" />
    <input type="hidden" name="recordId" value={recordId} />
    <input type="hidden" name="title" value={record.title} />
    <input type="hidden" name="citationUrl" value={record.meta.officialUrl} />
    <input type="hidden" name="part" value={part} />
    <input type="hidden" name="publicationDate" value={publicationDate} />
    <button type="submit" className="feed-flag-option" disabled={save.state !== 'idle'}>{label}</button>
    {(save.data?.state === 'saved' || save.data?.state === 'already-saved') ? <span role="status">{t.savedToFile}</span> : null}
  </save.Form>;
}

function FeedRow({ record, criteria, language, selected, flagsEnabled, term, relevance, onOpen }: {
  record: FeedRecord; criteria: Criteria; language: Language; selected: boolean; flagsEnabled: boolean;
  term: string; relevance?: 'likely' | 'passing'; onOpen: (element: HTMLButtonElement) => void;
}) {
  const t = copy[language];
  const segments = metaSegments(record, language);
  const mobileSegments = mobileMetaSegments(record, language);
  const why = whyClause(record, criteria, language, segments);
  const state = rowState(record, language);
  const marker = record.meta.language?.toUpperCase();
  const flagged = record.flags.length > 0;
  const tag = relevance === 'passing' ? (record.matchReasons.includes('term') ? t.tagTermOnly : t.tagOneMention) : null;
  return <li className="feed-row" data-selected={selected || undefined} data-flagged={flagged || undefined}>
    {flagged && <span className="feed-flag-dot" aria-hidden="true" />}
    <div className="feed-row-main">
      <button type="button" className="feed-row-open" onClick={event => onOpen(event.currentTarget)}>
        <span className="feed-row-title">{record.title}</span>
        <span className="feed-row-meta">
          <span className="feed-meta-full">{metaParts(segments)}</span>
          <span className="feed-meta-short">{metaParts(mobileSegments)}</span>
        </span>
      </button>
      {relevance === 'passing' ? <details className="feed-passing-why">
        <summary>{tag}</summary>
        <p>{t.passingWhy}</p>
      </details> : why && <span className="feed-row-why">{why}</span>}
    </div>
    <span className="feed-row-aside">
      {state && <span className="feed-row-state">{state}</span>}
      {marker && <span className="feed-row-lang">{marker}</span>}
      {record.source === 'gazette' && <GazetteSaveControl record={record} language={language} />}
      <RowFlags record={record} language={language} enabled={flagsEnabled} term={term} />
    </span>
  </li>;
}
