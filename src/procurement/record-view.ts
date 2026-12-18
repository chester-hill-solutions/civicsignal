import type { Citation, ProcurementChange } from './chain';
import { PROCUREMENT_STALE_AFTER_HOURS } from './stale';
import type { PublicProcurementChain } from './public';
import type { PublicTraceability, PublicTraceabilityFact } from './traceability';
import {
  procurementBriefAddHref, procurementGateHref, procurementWorkspaceViewHref, safeProcurementCatalogueFrom,
  type ProcurementGateIntent,
} from './gate';
import { formatProcurementDate, formatProcurementDateTime, formatProcurementObserved } from './format';
import { procurementLabels } from './labels';

type Lang = 'en' | 'fr';

/**
 * Localized presentation copy for the public procurement record.
 *
 * The read model owns facts and dates; this module owns the words the page uses
 * around them. Components must never read `.en` directly.
 *
 * M1 has no recompete window. Do not add a `recompete` label or date here:
 * contract end dates are shown as `Contract ends {date}` when retained, never
 * as a recompete window.
 */
export const recordCopy = {
  en: {
    publicRecord: 'Public record',
    backToProcurement: 'Procurement',
    dataThrough: procurementLabels.en.dataThrough,
    checked: 'Checked',
    noticePublished: 'Notice published',
    copied: 'Copied',
    source: 'Source',
    records: (n: number) => n === 1 ? '1 record' : `${n} records`,
    notObservedRule: 'If a later import omits this record, the page says “not observed”. That does not mean the organization removed it.',
    contracts: (n: number) => n === 1 ? '1 contract' : `${n} contracts`,
    actionHeading: 'Can I still act?',
    closing: 'Closing',
    challenge: 'Challenge by',
    actBy: 'Act by',
    timeZoneNote: 'Time zone not stated in the source.',
    timeZoneLong: 'Closing times are shown exactly as published. The source does not state a time zone, so the page does not convert them.',
    noDeadline: 'No published action date.',
    whatChanged: 'What changed',
    amendment: 'Amendment',
    amendments: 'Amendments',
    who: 'Who',
    awards: 'Award & contract history',
    coverage: 'Sources & coverage',
    citations: 'Citations',
    citation: 'Citation',
    sourceReceipts: 'Source receipts',
    noAwards: 'No award notice is published for this chain.',
    dateAnomaly: 'Award date is after the snapshot; verify the record.',
    privateNote: 'Proactive disclosure is private validation only and is not shown here.',
    conflict: 'The published records disagree on a role. Both claims are shown; verify the contracting authority before you submit.',
    conflictTag: 'Issuer conflict',
    notStated: 'Not stated in the notice',
    diffUnavailable: 'An amendment arrived; a field-level diff is unavailable. Check the official amendment.',
    noCitation: 'No citation',
    notRemoved: 'Not observed is not removed.',
    knownGap: 'M1 monitors and briefs. It does not explain why an organization is buying. The cited reason layer is M2.',
    moneyRule: 'Award-notice value only. We never add award notices, contract history and proactive disclosure.',
    connected: 'Connected',
    notConnected: 'Not connected',
    noContractHistory: 'No contract number matches exactly.',
    bidCritical: 'Bid-critical',
    otherChange: 'Other change',
    buyer: 'Buyer',
    publisher: 'Publisher',
    ourRecord: 'Our record',
    before: 'Before',
    after: 'After',
    viewAllChanges: (n: number) => n === 1 ? 'View all 1 amendment' : `View all ${n} amendments`,
    classify: 'How we classify changes',
    classifyBody: 'Bid-critical changes are grouped first: closing, challenge, submission, eligibility, security, scope, site visit, evaluation, value and withdrawal.',
    usedFor: 'Used for',
    language: 'Language',
    sourceFile: 'Receipt file',
    fieldLocatorUnavailable: 'Source field and row locator are not retained in this snapshot.',
    viewSource: 'View source',
    openOfficial: 'Open official notice',
    openSource: 'Open source',
    copyCitation: 'Copy citation',
    copyFailed: 'Copy failed — select the address from your browser.',
    evidence: 'Evidence',
    evidenceClose: 'Close',
    evidenceKicker: 'Evidence record',
    evidenceSource: 'Source',
    evidenceRecordId: 'Record ID',
    evidenceEdition: 'Edition / amendment',
    evidenceEditionValue: (reference: string, amendment: string) => `Notice ${reference} · amendment ${amendment}`,
    evidenceEditionNone: 'No edition context retained in this snapshot.',
    evidenceLanguage: 'Source language',
    languageEnglish: 'English',
    languageFrench: 'French',
    evidencePublished: 'Published',
    evidenceRetrieved: 'Retrieved',
    evidenceNotSupplied: 'Not stated in this snapshot',
    evidenceNotRetained: 'Not retained in this snapshot',
    evidenceSupportedFacts: 'Supported field / fact',
    evidenceNoFacts: 'No public fact is linked to this evidence.',
    evidenceDerivationBasis: 'Derivation basis',
    evidenceFieldLocator: 'Field and row locator',
    evidenceGaps: 'Gaps',
    evidenceAttribution: 'Attribution',
    evidenceLicence: 'Licence',
    evidenceReceiptFile: 'Receipt file',
    evidenceReceiptHash: 'SHA-256',
    evidenceReceiptBytes: 'Receipt size',
    evidenceReceiptCadence: 'Source cadence',
    evidenceOfficialUrl: 'Official source URL',
    openOfficialSource: 'Open official source',
    viewAllSources: 'View all sources',
    copyEvidenceCitation: 'Copy citation with anchor',
    knownGaps: 'Known evidence gaps',
    gapAppliesTo: 'Applies to',
    factKinds: {
      'chain-title': 'Title',
      'chain-identity': 'Record identity',
      solicitation: 'Solicitation number',
      stage: 'Stage',
      kicker: 'Record header',
      edition: 'Notice edition',
      change: 'Field change',
      role: 'Organization role',
      award: 'Award notice',
      money: 'Award value',
      action: 'Action verdict',
      'contract-history-state': 'Contract history connection',
      'contract-history-row': 'Contract history row',
    },
    watchThis: 'Watch this pursuit',
    watchShort: 'Watch',
    watchedTitle: 'Watching this chain',
    watchedNote: 'Saved to your procurement watch. Open the watch or add this chain to a cited brief.',
    watchedWorkspace: (name: string) => `Workspace: ${name}`,
    openWatch: 'Open your watch',
    addToBrief: 'Add to brief',
    addToBriefLabel: (title: string) => `Add “${title}” to a brief`,
    published: 'Published',
    changed: 'Changed',
    amendmentsCount: (n: number) => n === 1 ? '1 amendment' : `${n} amendments`,
    stale: 'Stale',
    age: procurementLabels.en.age,
    staleReason: `More than ${PROCUREMENT_STALE_AFTER_HOURS} hours old. Closing dates may have moved.`,
    staleCaveat: (date: string) => `The date below is from the ${date} snapshot; check the official notice before acting.`,
    observation: 'Observation',
    timeZone: 'Time zone',
    sourceDates: 'Source dates',
    notObserved: 'Not observed is not removed',
    partialFields: 'Partial fields',
    contractHistory: 'Contract history',
    contractEnds: 'Contract ends',
    closingMoved: (date: string, delta: string) => `Closing moved to ${date} (${delta}).`,
    noticeClosed: (date: string) => `The notice closed ${date}.`,
    noticeAwarded: (date: string) => `The notice was awarded ${date}.`,
    noticeCancelled: (date: string) => `The notice was cancelled ${date}.`,
    noticeNoLonger: 'The notice is no longer actionable.',
    daysMore: (n: number) => `You have ${n} more days to act.`,
    daysFewer: (n: number) => `You have ${n} fewer days to act.`,
    deadlineUnchanged: 'Your deadline is unchanged.',
    noChanges: 'No amendments recorded. Your action is unchanged.',
    states: procurementLabels.en.states,
    fields: procurementLabels.en.fields,
    cadences: procurementLabels.en.cadences,
    stages: { open: 'Open', 'closing-soon': 'Closing soon', closed: 'Closed', awarded: 'Awarded', cancelled: 'Cancelled', planned: 'Planned', unknown: 'Unknown' },
    changeFields: { edition: 'Edition', closingAt: 'Closing date', title: 'Title', status: 'Status', noticeType: 'Notice type', noticeUrl: 'Notice link', requirement: 'Requirement', award: 'Award' },
    deltas: { extended: 'Extended', shortened: 'Shortened', changed: 'Changed', rewritten: 'Rewritten' },
    sources: procurementLabels.en.sources,
  },
  fr: {
    publicRecord: 'Fiche publique',
    backToProcurement: 'Approvisionnement',
    dataThrough: procurementLabels.fr.dataThrough,
    checked: 'Vérifié',
    noticePublished: 'Avis publié',
    copied: 'Copié',
    source: 'Source',
    records: (n: number) => n === 1 ? '1 document' : `${n} documents`,
    notObservedRule: 'Si une importation ultérieure omet cette fiche, la page indique « non observé ». Cela ne signifie pas que l’organisation l’a retirée.',
    contracts: (n: number) => n === 1 ? '1 contrat' : `${n} contrats`,
    actionHeading: 'Puis-je encore agir ?',
    closing: 'Clôture',
    challenge: 'Contestation jusqu’au',
    actBy: 'Agir d’ici',
    timeZoneNote: 'Le fuseau horaire n’est pas indiqué dans la source.',
    timeZoneLong: 'Les heures de clôture sont affichées telles que publiées. La source n’indique pas de fuseau horaire; la page ne les convertit pas.',
    noDeadline: 'Aucune date d’action publiée.',
    whatChanged: 'Ce qui a changé',
    amendment: 'Modification',
    amendments: 'Modifications',
    who: 'Qui',
    awards: 'Attribution et historique du contrat',
    coverage: 'Sources et couverture',
    citations: 'Références',
    citation: 'Référence',
    sourceReceipts: 'Reçus de source',
    noAwards: 'Aucun avis d’attribution n’est publié pour cette chaîne.',
    dateAnomaly: 'La date d’attribution est postérieure à l’instantané; vérifiez le dossier.',
    privateNote: 'La divulgation proactive sert uniquement à la validation privée et n’est pas affichée ici.',
    conflict: 'Les documents publiés ne s’accordent pas sur un rôle. Les deux mentions sont affichées; vérifiez l’autorité contractante avant de soumettre.',
    conflictTag: 'Conflit d’émetteur',
    notStated: 'Non indiqué dans l’avis',
    diffUnavailable: 'Une modification est arrivée; aucune différence par champ n’est disponible. Consultez la modification officielle.',
    noCitation: 'Aucune référence',
    notRemoved: 'Non observé ne signifie pas retiré.',
    knownGap: 'La version M1 surveille et prépare des briefings. Elle n’explique pas pourquoi une organisation achète. La couche de raisons citées est la M2.',
    moneyRule: 'Valeur des avis d’attribution seulement. Nous n’additionnons jamais les avis d’attribution, l’historique des contrats et la divulgation proactive.',
    connected: 'Relié',
    notConnected: 'Non relié',
    noContractHistory: 'Aucun numéro de contrat ne correspond exactement.',
    bidCritical: 'Déterminant pour la soumission',
    otherChange: 'Autre changement',
    buyer: 'Acheteur',
    publisher: 'Éditeur',
    ourRecord: 'Notre fiche',
    before: 'Avant',
    after: 'Après',
    viewAllChanges: (n: number) => n === 1 ? 'Voir la modification' : `Voir les ${n} modifications`,
    classify: 'Comment nous classons les changements',
    classifyBody: 'Les changements déterminants pour la soumission sont classés en premier : clôture, contestation, soumission, admissibilité, sécurité, portée, visite des lieux, évaluation, valeur et retrait.',
    usedFor: 'Utilisé pour',
    language: 'Langue',
    sourceFile: 'Fichier du reçu',
    fieldLocatorUnavailable: 'Le champ source et le repère de ligne ne sont pas conservés dans cet instantané.',
    viewSource: 'Voir la source',
    openOfficial: 'Ouvrir l’avis officiel',
    openSource: 'Voir la source',
    copyCitation: 'Copier la citation',
    copyFailed: 'Copie impossible — sélectionnez l’adresse dans votre navigateur.',
    evidence: 'Preuves',
    evidenceClose: 'Fermer',
    evidenceKicker: 'Fiche de preuve',
    evidenceSource: 'Source',
    evidenceRecordId: 'Identifiant de la fiche',
    evidenceEdition: 'Édition / modification',
    evidenceEditionValue: (reference: string, amendment: string) => `Avis ${reference} · modification ${amendment}`,
    evidenceEditionNone: 'Aucun contexte d’édition n’est conservé dans cet instantané.',
    evidenceLanguage: 'Langue de la source',
    languageEnglish: 'Anglais',
    languageFrench: 'Français',
    evidencePublished: 'Publié',
    evidenceRetrieved: 'Consulté',
    evidenceNotSupplied: 'Non indiqué dans cet instantané',
    evidenceNotRetained: 'Non conservé dans cet instantané',
    evidenceSupportedFacts: 'Champ / fait soutenu',
    evidenceNoFacts: 'Aucun fait public n’est lié à cette preuve.',
    evidenceDerivationBasis: 'Fondement de la dérivation',
    evidenceFieldLocator: 'Champ et repère de ligne',
    evidenceGaps: 'Lacunes',
    evidenceAttribution: 'Attribution',
    evidenceLicence: 'Licence',
    evidenceReceiptFile: 'Fichier du reçu',
    evidenceReceiptHash: 'SHA-256',
    evidenceReceiptBytes: 'Taille du reçu',
    evidenceReceiptCadence: 'Cadence de la source',
    evidenceOfficialUrl: 'URL de la source officielle',
    openOfficialSource: 'Ouvrir la source officielle',
    viewAllSources: 'Voir toutes les sources',
    copyEvidenceCitation: 'Copier la citation avec l’ancre',
    knownGaps: 'Lacunes probantes connues',
    gapAppliesTo: 'S’applique à',
    factKinds: {
      'chain-title': 'Titre',
      'chain-identity': 'Identité de la fiche',
      solicitation: 'Numéro de sollicitation',
      stage: 'Étape',
      kicker: 'En-tête de la fiche',
      edition: 'Édition de l’avis',
      change: 'Changement de champ',
      role: 'Rôle d’organisation',
      award: 'Avis d’attribution',
      money: 'Valeur de l’attribution',
      action: 'Verdict d’action',
      'contract-history-state': 'Lien avec l’historique du contrat',
      'contract-history-row': 'Ligne d’historique du contrat',
    },
    watchThis: 'Suivre cette poursuite',
    watchShort: 'Suivre',
    watchedTitle: 'Vous suivez cette chaîne',
    watchedNote: 'Enregistrée dans votre veille des approvisionnements. Ouvrez la veille ou ajoutez cette chaîne à une note citée.',
    watchedWorkspace: (name: string) => `Espace de travail : ${name}`,
    openWatch: 'Ouvrir votre veille',
    addToBrief: 'Ajouter à la note',
    addToBriefLabel: (title: string) => `Ajouter « ${title} » à une note`,
    published: 'Publié',
    changed: 'Modifié',
    amendmentsCount: (n: number) => n === 1 ? '1 modification' : `${n} modifications`,
    stale: 'Périmé',
    age: procurementLabels.fr.age,
    staleReason: `Plus de ${PROCUREMENT_STALE_AFTER_HOURS} heures. Les dates de clôture peuvent avoir changé.`,
    staleCaveat: (date: string) => `La date ci-dessous provient de l’instantané du ${date}; vérifiez l’avis officiel avant d’agir.`,
    observation: 'Observation',
    timeZone: 'Fuseau horaire',
    sourceDates: 'Dates des sources',
    notObserved: 'Non observé ne signifie pas retiré',
    partialFields: 'Champs partiels',
    contractHistory: 'Historique du contrat',
    contractEnds: 'Fin du contrat',
    closingMoved: (date: string, delta: string) => `Clôture reportée au ${date} (${delta}).`,
    noticeClosed: (date: string) => `L’avis est fermé depuis le ${date}.`,
    noticeAwarded: (date: string) => `L’avis a été attribué le ${date}.`,
    noticeCancelled: (date: string) => `L’avis a été annulé le ${date}.`,
    noticeNoLonger: 'Aucune action n’est possible sur cet avis.',
    daysMore: (n: number) => `Vous avez ${n} jours de plus pour agir.`,
    daysFewer: (n: number) => `Vous avez ${n} jours de moins pour agir.`,
    deadlineUnchanged: 'Votre échéance est inchangée.',
    noChanges: 'Aucune modification consignée. Votre échéance est inchangée.',
    states: procurementLabels.fr.states,
    fields: procurementLabels.fr.fields,
    cadences: procurementLabels.fr.cadences,
    stages: { open: 'Ouvert', 'closing-soon': 'Clôture imminente', closed: 'Fermé', awarded: 'Attribué', cancelled: 'Annulé', planned: 'Prévu', unknown: 'Inconnu' },
    changeFields: { edition: 'Édition', closingAt: 'Date de clôture', title: 'Titre', status: 'État', noticeType: 'Type d’avis', noticeUrl: 'Lien de l’avis', requirement: 'Exigence', award: 'Attribution' },
    deltas: { extended: 'Prolongée', shortened: 'Devancée', changed: 'Modifiée', rewritten: 'Réécrite' },
    sources: procurementLabels.fr.sources,
  },
} as const;

export type RecordCitationView = {
  index: number; source: string; recordId: string; date: string; language: Lang; url: string;
  attribution?: string; licence?: string; retrievalDate?: string; receiptUrl?: string; receiptHash?: string;
  evidenceGap?: string; evidenceId?: string; factIds?: string[]; usedFor: string[];
};
export type RecordEvidenceGapView = {
  code: PublicTraceability['facts'][number]['gaps'][number];
  note: string;
};
export type RecordEvidenceFactView = {
  factId: string; kind: PublicTraceability['facts'][number]['kind']; label: string;
  derivationBasis: string | null; gaps: RecordEvidenceGapView[];
};
export type RecordEvidenceView = {
  evidenceId: string; citationIndex: number; source: string; sourceKey: PublicTraceability['evidence'][number]['citation']['source'];
  recordId: string; language: Lang; officialUrl: string;
  publishedAt: string | null; retrievedAt: string; retrievedIso: string;
  receiptUrl: string; receiptHash: string; receiptBytes: number; receiptCadence: string;
  attribution: string | null; licence: string | null;
  edition: { referenceNumber: string; amendmentNumber: string; publishedAt: string; publishedLabel: string } | null;
  fieldPath: null; locator: null;
  gaps: RecordEvidenceGapView[];
  supportedFacts: RecordEvidenceFactView[];
};
export type RecordFactGapGroupView = {
  code: PublicTraceability['facts'][number]['gaps'][number];
  note: string; factKinds: string[];
};
export type RecordChangeView = {
  id: string; field: string; fieldLabel: string; summary: string;
  before: string | null; after: string | null; delta: string | null; deltaLabel: string | null;
  critical: boolean; provenance: string; provenanceLabel: string; changedAt: string; citation: number | null;
};
export type RecordWhoRole = {
  role: string; label: string; stated: boolean; conflict: boolean;
  organizations: { id: string; name: string; citation: number | null }[];
};
export type RecordAward = {
  contractNumber: string; awardedAt: string | null; amount: string | null; dateAnomaly: boolean; citation: number | null;
};
export type RecordAwardValue = { currency: string; amount: string; contractCount: number; citation: number | null };
export type RecordContractRow = { contractNumber: string; title: string; url: string; retrievalDate: string; citation: number | null };
export type RecordFactGapView = {
  factId: string;
  kind: PublicTraceability['facts'][number]['kind'];
  gaps: { code: PublicTraceability['facts'][number]['gaps'][number]; note: string }[];
};
export type RecordCoverage = {
  state: string; stateKey: 'current' | 'stale' | 'partial'; asOf: string; checked: string; age: string; ageHours: number;
  sourceDates: string;
  partialFields: { field: string; source: string; covered: number; total: number; note: string }[];
  notes: string[]; observation: string; observationState: 'observed' | 'not-observed-in-import';
  timeZone: string; sourceHeading: string; sources: { url: string; observed: string; cadence: string; citation: number | null }[];
};
/** Per-user watch state the record route attaches only for an authenticated read. */
export type ProcurementRecordViewer = {
  watched: boolean;
  workspaceId: string | null;
  workspaceName: string | null;
};

export type ProcurementRecordWatcher = {
  workspaceId: string;
  workspaceName: string | null;
  watchHref: string;
  briefHref: string;
};

export type ProcurementRecordView = {
  lang: Lang; copy: typeof recordCopy[Lang]; chainId: string; backHref: string; title: string; kicker: string; stageLabel: string;
  publishedAt: string | null; changedAt: string | null; amendmentCount: number;
  action: {
    verdict: 'yes' | 'no' | 'not-yet' | 'caution';
    label: string; deadlineLabel: string | null; deadline: string | null; deadlineDisplay: string | null;
    timeZoneNote: string; caveats: string[]; citation: number | null;
    officialUrl: string | null; officialLabel: string; watchHref: string; canonicalPath: string;
  };
  latest: { summary: string; consequence: string; changedAt: string; before: string | null; after: string | null; citation: number | null; diffUnavailable: boolean } | null;
  changes: RecordChangeView[];
  timeline: { date: string; amendment: string; title: string; closingAt: string | null; citation: number | null }[];
  who: RecordWhoRole[];
  awards: RecordAward[]; awardValues: RecordAwardValue[]; awardNote: string;
  contractState: 'connected' | 'not-connected'; contractRows: RecordContractRow[]; moneyRule: string;
  factGaps: RecordFactGapView[];
  evidenceGaps: RecordFactGapGroupView[];
  evidence: RecordEvidenceView[];
  coverage: RecordCoverage;
  citations: RecordCitationView[];
  gate: Record<ProcurementGateIntent, string>;
  /** Present only when the signed-in reader watches this chain in a workspace. */
  watched: ProcurementRecordWatcher | null;
};

const traceabilityGapCopy: Record<'en' | 'fr', Record<PublicTraceability['facts'][number]['gaps'][number], string>> = {
  en: {
    'source-field-and-row-locator-not-retained': 'The source field and row locator are not retained in this snapshot.',
    'derivation-rule-version-not-retained': 'The derivation rule version is not retained in this snapshot.',
    'referenced-edition-not-found': 'The referenced edition is not present in this public snapshot.',
    'matching-award-not-found': 'No exact-matching award record is present in this public snapshot.',
    'contract-history-rows-not-provided': 'No contract-history rows were provided to this public view; this does not establish that none exist.',
    'citation-not-retained': 'No citation was retained for this fact.',
  },
  fr: {
    'source-field-and-row-locator-not-retained': 'Le champ source et le repère de ligne ne sont pas conservés dans cet instantané.',
    'derivation-rule-version-not-retained': 'La version de la règle de dérivation n’est pas conservée dans cet instantané.',
    'referenced-edition-not-found': 'L’édition référencée ne figure pas dans cet instantané public.',
    'matching-award-not-found': 'Aucun avis d’attribution correspondant exactement ne figure dans cet instantané public.',
    'contract-history-rows-not-provided': 'Aucune ligne d’historique des contrats n’a été fournie à cette vue publique; cela ne signifie pas qu’il n’en existe aucune.',
    'citation-not-retained': 'Aucune citation n’a été conservée pour ce fait.',
  },
};

function locale(lang: Lang) { return lang === 'fr' ? 'fr-CA' : 'en-CA'; }

function formatAmount(amount: number | null, currency: string | null, lang: Lang) {
  if (amount == null) return null;
  if (!currency) return new Intl.NumberFormat(locale(lang)).format(amount);
  try { return new Intl.NumberFormat(locale(lang), { style: 'currency', currency }).format(amount); }
  catch { return `${new Intl.NumberFormat(locale(lang)).format(amount)} ${currency}`; }
}

function signedDays(delta: number, lang: Lang) {
  const rounded = Math.round(delta);
  if (rounded === 0) return lang === 'fr' ? '0 jour' : '0 days';
  const abs = Math.abs(rounded);
  return lang === 'fr'
    ? `${rounded > 0 ? '+' : '−'}${abs} ${abs === 1 ? 'jour' : 'jours'}`
    : `${rounded > 0 ? '+' : '−'}${abs} ${abs === 1 ? 'day' : 'days'}`;
}

/**
 * The fixed bid-critical list is a page rule, not the read model's
 * significance score. A closing-date extension is often medium significance
 * in the diff but is always bid-critical to the reader. Requirement changes
 * arrive through the notice title for now; cancellation and re-tender are
 * terminal or scope changes. Keep this list aligned with UX §6.3.
 */
function isBidCritical(change: ProcurementChange): boolean {
  return change.field === 'closingAt'
    || change.kind === 'requirement'
    || change.kind === 'cancellation'
    || change.kind === 're-tender'
    || change.kind === 'award'
    || change.significance === 'high';
}

function dateOnly(value: string | null | undefined): string | null {
  if (!value) return null;
  return value.split(', ').slice(0, 2).join(', ');
}

function formatChangeValue(value: string | null | undefined, field: string, lang: Lang): string | null {
  if (!value) return null;
  return field === 'closingAt' ? formatProcurementDateTime(value, lang) : value;
}

export function toProcurementRecordView(data: PublicProcurementChain & {
  lang: Lang;
  viewer?: ProcurementRecordViewer | null;
  from?: string | null;
}): ProcurementRecordView {
  const { page, lang } = data;
  const copy = recordCopy[lang];
  const key = (citation: Citation) => `${citation.source}|${citation.recordId}|${citation.publishedAt ?? ''}|${citation.language}`;
  const traceabilityEvidence = data.traceability?.evidence ?? [];
  const evidenceByCitationKey = new Map<string, NonNullable<typeof data.traceability>['evidence'][number]>();
  for (const item of traceabilityEvidence) evidenceByCitationKey.set(key(item.citation), item);
  const action = page.actionVerdict;
  const latest = page.changePanel.latest;
  const latestEdition = page.chain.editions[0] ?? null;
  const diffUnavailable = page.changePanel.state === 'amendment-arrived-diff-unavailable';
  const showDeadline = action.deadline && action.deadlineKind !== 'recompete';
  const deadlineLabel = showDeadline
    ? action.deadlineKind === 'closing' ? copy.closing
      : action.deadlineKind === 'acan-challenge' ? copy.challenge
        : copy.actBy
    : null;

  // Number sources by first visible use, not by read-model array order, so #c1
  // is the citation a reader meets first and forwarded anchors stay stable.
  const ordered: Citation[] = [];
  const seen = new Set<string>();
  const register = (citation: Citation | null | undefined) => {
    if (!citation) return;
    const citationKey = key(citation);
    if (seen.has(citationKey)) return;
    seen.add(citationKey);
    ordered.push(citation);
  };
  register(action.citation);
  if (latest) register(latest.citation);
  for (const change of page.changePanel.changes) register(change.citation);
  for (const edition of page.timeline) register(edition.citation);
  for (const role of data.who.roles) for (const org of role.organizations) register(org.citation);
  for (const award of data.awardHistory.awards) register(award.citation);
  for (const value of data.awardHistory.values) register(value.citation);
  for (const row of data.awardHistory.contractHistory.matches) register(row.citation);
  for (const citation of page.citations) register(citation);

  const citationIndex = (citation: Citation | null | undefined) => {
    if (!citation) return null;
    const index = ordered.findIndex(item => key(item) === key(citation));
    return index >= 0 ? index + 1 : null;
  };

  const citations: RecordCitationView[] = ordered.map((citation, index) => {
    const licensedItem = data.licensedItems?.find(item => item.recordId === citation.recordId
      && item.citationUrl === (citation.url ?? citation.receipt.sourceUrl)
      && item.retrievalDate === citation.receipt.observedAt.slice(0, 10));
    const evidence = evidenceByCitationKey.get(key(citation));
    return {
      index: index + 1,
      source: copy.sources[citation.source],
      recordId: citation.recordId,
      date: formatProcurementDate(citation.publishedAt ?? citation.receipt.observedAt.slice(0, 10), lang) ?? '',
      language: citation.language,
      url: licensedItem?.citationUrl ?? citation.url ?? citation.receipt.sourceUrl,
      attribution: licensedItem?.attribution,
      licence: licensedItem?.licence,
      retrievalDate: licensedItem?.retrievalDate,
      receiptUrl: evidence?.receipt.sourceUrl ?? citation.receipt.sourceUrl,
      receiptHash: evidence?.receipt.sha256 ?? citation.receipt.sha256,
      evidenceGap: evidence ? copy.fieldLocatorUnavailable : undefined,
      evidenceId: evidence?.evidenceId,
      factIds: evidence?.factIds,
      usedFor: [],
    };
  });

  const addUsedFor = (citation: Citation | null | undefined, label: string) => {
    const index = citationIndex(citation);
    if (!index) return;
    if (!citations[index - 1].usedFor.includes(label)) citations[index - 1].usedFor.push(label);
  };

  const fieldLabels = copy.changeFields as Record<string, string>;
  const provenanceLabel = (provenance: string) => provenance === 'buyer' ? copy.buyer
    : provenance === 'publisher' ? copy.publisher : copy.ourRecord;
  const allChanges = page.changePanel.changes.filter(change => change.kind !== 'published');
  const sourceChanges = allChanges.length ? allChanges : page.changePanel.changes;
  const changes: RecordChangeView[] = sourceChanges.slice(0, 3).map(change => ({
    id: change.changeId,
    field: change.field,
    fieldLabel: fieldLabels[change.field] ?? fieldLabels.edition,
    summary: change.summary[lang],
    before: formatChangeValue(change.before?.[lang], change.field, lang),
    after: formatChangeValue(change.after?.[lang], change.field, lang),
    delta: change.deltaDays != null ? signedDays(change.deltaDays, lang) : null,
    deltaLabel: change.kind === 'closing-date'
      ? (change.deltaDays ?? 0) > 0 ? copy.deltas.extended : copy.deltas.shortened
      : change.kind === 'requirement' || change.kind === 're-tender' ? copy.deltas.rewritten
        : copy.deltas.changed,
    critical: isBidCritical(change),
    provenance: change.provenance,
    provenanceLabel: provenanceLabel(change.provenance),
    changedAt: formatProcurementDate(change.changedAt, lang) ?? change.changedAt,
    citation: citationIndex(change.citation),
  }));

  const consequence = (() => {
    if (!latest) return copy.noChanges;
    if (diffUnavailable) return copy.diffUnavailable;
    if (latest.kind === 'closing-date' && latest.deltaDays != null) {
      const openWindow = action.verdict === 'yes' || action.verdict === 'caution';
      if (openWindow) {
        return latest.deltaDays > 0 ? copy.daysMore(latest.deltaDays) : latest.deltaDays < 0 ? copy.daysFewer(Math.abs(latest.deltaDays)) : copy.deadlineUnchanged;
      }
      const changedDate = dateOnly(formatChangeValue(latest.after?.[lang], latest.field, lang)) ?? formatProcurementDate(latest.changedAt, lang) ?? '';
      const latestAwardDate = [...data.awardHistory.awards]
        .map(award => award.awardedAt)
        .filter((value): value is string => Boolean(value))
        .sort()
        .at(-1) ?? null;
      const actionDate = page.chain.stage === 'awarded' && latestAwardDate
        ? formatProcurementDate(latestAwardDate, lang) ?? changedDate
        : dateOnly(formatProcurementDateTime(showDeadline ? action.deadline : latest.changedAt, lang)) ?? changedDate;
      const past = page.chain.stage === 'closed' ? copy.noticeClosed(actionDate)
        : page.chain.stage === 'awarded' ? copy.noticeAwarded(actionDate)
          : page.chain.stage === 'cancelled' ? copy.noticeCancelled(actionDate)
            : copy.noticeNoLonger;
      return `${copy.closingMoved(changedDate, signedDays(latest.deltaDays, lang))} ${past}`;
    }
    return latest.summary[lang];
  })();

  const officialUrl = latestEdition?.noticeUrl
    ?? page.citations.find(citation => citation.source === 'canadabuys-tender')?.url
    ?? null;
  const officialLabel = latestEdition?.noticeUrl ? copy.openOfficial : copy.openSource;
  const returnTo = page.canonical.path + '#watch';
  const catalogueFrom = safeProcurementCatalogueFrom(data.from);
  const backParams = new URLSearchParams();
  if (lang === 'fr') backParams.set('lang', 'fr');
  if (catalogueFrom) backParams.set('from', catalogueFrom);
  const backHref = '/procurement' + (backParams.size ? '?' + backParams.toString() : '');
  const watchedWorkspace = data.viewer?.watched && data.viewer.workspaceId
    ? { workspaceId: data.viewer.workspaceId, workspaceName: data.viewer.workspaceName ?? null }
    : null;
  const watched: ProcurementRecordWatcher | null = watchedWorkspace ? {
    ...watchedWorkspace,
    watchHref: procurementWorkspaceViewHref(watchedWorkspace.workspaceId, 'watch', { lang, returnTo }),
    briefHref: procurementBriefAddHref(watchedWorkspace.workspaceId, page.chain.chainId, { lang, returnTo }),
  } : null;
  const buyer = page.chain.organizations.find(org => org.role === 'buyer') ?? page.chain.organizations[0] ?? null;
  const noticeType = latestEdition ? (lang === 'fr' ? latestEdition.noticeTypeFr ?? latestEdition.noticeTypeEn : latestEdition.noticeTypeEn) : null;
  const kicker = [buyer ? (lang === 'fr' ? buyer.nameFr ?? buyer.nameEn : buyer.nameEn) : null, noticeType, page.chain.solicitationNumber]
    .filter(Boolean).join(' · ');

  const citationsView = citations.map(citation => ({ ...citation }));
  addUsedFor(action.citation, copy.actionHeading);
  if (latest) addUsedFor(latest.citation, copy.whatChanged);
  for (const change of changes) addUsedFor(page.changePanel.changes.find(item => item.changeId === change.id)?.citation, copy.whatChanged);
  for (const edition of page.timeline) addUsedFor(edition.citation, copy.amendments);
  // Name the organization on the citation itself: a reader who follows [n]
  // should see which party it was used for, not only the generic "Who".
  for (const role of data.who.roles) for (const org of role.organizations) {
    const name = lang === 'fr' ? org.nameFr ?? org.nameEn : org.nameEn;
    addUsedFor(org.citation, `${copy.who}: ${name}`);
  }
  for (const award of data.awardHistory.awards) addUsedFor(award.citation, copy.awards);
  for (const row of data.awardHistory.contractHistory.matches) addUsedFor(row.citation, copy.contractHistory);

  const traceabilityFacts = data.traceability?.facts ?? [];
  const traceabilityFactsById = new Map(traceabilityFacts.map(fact => [fact.factId, fact]));
  const gapView = (code: PublicTraceabilityFact['gaps'][number]): RecordEvidenceGapView => ({
    code, note: traceabilityGapCopy[lang][code],
  });
  const factKindLabel = (kind: PublicTraceabilityFact['kind']) => copy.factKinds[kind] ?? kind;
  const evidence: RecordEvidenceView[] = [];
  for (const citation of ordered) {
    const item = evidenceByCitationKey.get(key(citation));
    const index = citationIndex(citation);
    if (!item || !index) continue;
    const citationView = citationsView[index - 1];
    if (!citationView) continue;
    const supportedFacts: RecordEvidenceFactView[] = item.factIds
      .map(factId => traceabilityFactsById.get(factId))
      .filter((fact): fact is PublicTraceabilityFact => Boolean(fact))
      .map(fact => ({
        factId: fact.factId,
        kind: fact.kind,
        label: factKindLabel(fact.kind),
        derivationBasis: fact.derivationBasis,
        gaps: fact.gaps.map(gapView),
      }));
    evidence.push({
      evidenceId: item.evidenceId,
      citationIndex: index,
      source: citationView.source,
      sourceKey: item.citation.source,
      recordId: item.sourceRecordId,
      language: item.citation.language,
      officialUrl: citationView.url,
      publishedAt: item.citation.publishedAt ? formatProcurementDate(item.citation.publishedAt, lang) ?? item.citation.publishedAt : null,
      retrievedAt: formatProcurementObserved(item.receipt.observedAt, lang),
      retrievedIso: item.receipt.observedAt,
      receiptUrl: item.receipt.sourceUrl,
      receiptHash: item.receipt.sha256,
      receiptBytes: item.receipt.bytes,
      receiptCadence: copy.cadences[item.receipt.cadence] ?? item.receipt.cadence,
      attribution: citationView.attribution ?? null,
      licence: citationView.licence ?? null,
      edition: item.edition ? {
        referenceNumber: item.edition.referenceNumber,
        amendmentNumber: item.edition.amendmentNumber,
        publishedAt: item.edition.publishedAt,
        publishedLabel: formatProcurementDate(item.edition.publishedAt, lang) ?? item.edition.publishedAt,
      } : null,
      fieldPath: item.fieldPath,
      locator: item.locator,
      gaps: [gapView(item.gap)],
      supportedFacts,
    });
  }
  const gapGroups = new Map<PublicTraceabilityFact['gaps'][number], Set<string>>();
  for (const fact of traceabilityFacts) {
    for (const code of fact.gaps) {
      const kinds = gapGroups.get(code) ?? new Set<string>();
      kinds.add(factKindLabel(fact.kind));
      gapGroups.set(code, kinds);
    }
  }
  const evidenceGaps: RecordFactGapGroupView[] = [...gapGroups.entries()].map(([code, kinds]) => ({
    code, note: traceabilityGapCopy[lang][code], factKinds: [...kinds],
  }));

  const observation = data.coverage.observation.note[lang];
  const observedAt = [...data.coverage.sourceDates].map(source => source.observedAt).sort().at(-1) ?? null;
  const dataThrough = formatProcurementObserved(observedAt ?? data.coverage.asOf, lang);
  const checked = formatProcurementObserved(data.coverage.asOf, lang);
  const distinctSourceDates = [...new Set(data.coverage.sourceDates.map(source => source.observedAt.slice(0, 10)))].sort();
  const sourceDates = distinctSourceDates.length === 0 ? ''
    : distinctSourceDates.length === 1
      ? formatProcurementDate(distinctSourceDates[0], lang) ?? distinctSourceDates[0]
      : `${formatProcurementDate(distinctSourceDates[0], lang) ?? distinctSourceDates[0]} – ${formatProcurementDate(distinctSourceDates.at(-1), lang) ?? distinctSourceDates.at(-1)}`;
  const staleCaveat = data.coverage.state === 'stale' && observedAt
    ? copy.staleCaveat(formatProcurementDate(observedAt.slice(0, 10), lang) ?? observedAt.slice(0, 10))
    : null;

  return {
    lang, copy, chainId: page.chain.chainId, backHref,
    title: lang === 'fr' ? page.chain.title.fr ?? page.chain.title.en : page.chain.title.en,
    kicker, stageLabel: copy.stages[page.chain.stage] ?? copy.stages.unknown,
    publishedAt: formatProcurementDate(latestEdition?.publishedAt, lang),
    changedAt: formatProcurementDate(latest?.changedAt, lang),
    amendmentCount: Math.max(0, page.timeline.length - 1),
    action: {
      verdict: action.verdict,
      label: action.label[lang],
      deadlineLabel,
      deadline: showDeadline ? action.deadline!.replace('T', ' ') : null,
      deadlineDisplay: showDeadline ? formatProcurementDateTime(action.deadline, lang) : null,
      timeZoneNote: copy.timeZoneNote,
      caveats: [
        ...(staleCaveat ? [staleCaveat] : []),
        ...action.caveats.map(caveat => caveat[lang]).filter(caveat => !/snapshot|instantané/i.test(caveat)),
      ],
      citation: citationIndex(action.citation),
      officialUrl, officialLabel,
      watchHref: procurementGateHref('watch', returnTo),
      canonicalPath: page.canonical.path,
    },
    latest: latest ? {
      summary: latest.summary[lang], consequence,
      changedAt: formatProcurementDate(latest.changedAt, lang) ?? latest.changedAt,
      // No field-level diff exists in this state: showing an orphan "after"
      // value beside a missing "before" would read as an invented diff.
      before: diffUnavailable ? null : latest.before?.[lang] ?? null,
      after: diffUnavailable ? null : latest.after?.[lang] ?? null,
      citation: citationIndex(latest.citation),
      diffUnavailable,
    } : null,
    changes,
    timeline: page.timeline.map(edition => ({
      date: formatProcurementDate(edition.publishedAt, lang) ?? edition.publishedAt,
      amendment: edition.amendmentNumber,
      title: lang === 'fr' ? edition.titleFr ?? edition.titleEn : edition.titleEn,
      closingAt: formatProcurementDateTime(edition.closingAt, lang),
      citation: citationIndex(edition.citation),
    })),
    who: data.who.roles.map(role => ({
      role: role.role, label: role.label[lang], stated: role.stated, conflict: role.conflict,
      organizations: role.organizations.map(org => ({
        id: org.id,
        name: lang === 'fr' ? org.nameFr ?? org.nameEn : org.nameEn,
        citation: citationIndex(org.citation),
      })),
    })),
    awards: data.awardHistory.awards.map(award => ({
      contractNumber: award.contractNumber, awardedAt: formatProcurementDate(award.awardedAt, lang),
      amount: formatAmount(award.amount, award.currency, lang), dateAnomaly: award.dateAnomaly,
      citation: citationIndex(award.citation),
    })),
    awardValues: data.awardHistory.values.map(value => ({
      currency: value.currency, amount: formatAmount(value.amount, value.currency, lang) ?? '',
      contractCount: value.contractCount, citation: citationIndex(value.citation),
    })),
    awardNote: data.awardHistory.contractHistory.note[lang],
    contractState: data.awardHistory.contractHistory.state,
    contractRows: data.awardHistory.contractHistory.matches.map(row => ({
      contractNumber: row.contractNumber, title: row.title, url: row.url, retrievalDate: row.retrievalDate,
      citation: citationIndex(row.citation),
    })),
    moneyRule: page.money?.note[lang] ?? copy.moneyRule,
    factGaps: traceabilityFacts.filter(fact => fact.evidenceIds.length === 0).map(fact => ({
      factId: fact.factId,
      kind: fact.kind,
      gaps: fact.gaps.map(code => ({ code, note: traceabilityGapCopy[lang][code] })),
    })),
    evidenceGaps,
    evidence,
    coverage: {
      state: copy.states[data.coverage.state],
      stateKey: data.coverage.state,
      asOf: dataThrough,
      checked,
      age: copy.age(data.coverage.ageHours),
      ageHours: data.coverage.ageHours,
      sourceDates,
      partialFields: data.coverage.partialFields.map(field => ({
        field: copy.fields[field.field as keyof typeof copy.fields] ?? field.field,
        source: copy.sources[field.source] ?? field.source,
        covered: field.covered, total: field.total,
        note: field.note[lang],
      })),
      notes: data.coverage.notes.map(note => note[lang]),
      observation,
      observationState: data.coverage.observation.state,
      timeZone: copy.timeZoneLong,
      sourceHeading: copy.sourceReceipts,
      sources: data.coverage.sourceDates.map(source => ({
        url: source.sourceUrl, observed: formatProcurementObserved(source.observedAt, lang), cadence: copy.cadences[source.cadence],
        citation: citationIndex(page.citations.find(citation => citation.receipt.sourceUrl === source.sourceUrl)),
      })),
    },
    citations: citationsView,
    gate: {
      watch: procurementGateHref('watch', returnTo),
      alerts: procurementGateHref('alerts', returnTo),
      'organization-watch': procurementGateHref('organization-watch', returnTo),
      'brief-create': procurementGateHref('brief-create', returnTo),
    },
    watched,
  };
}
