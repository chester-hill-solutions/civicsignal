import type { Citation, ProcurementChange } from './chain';
import { PROCUREMENT_STALE_AFTER_HOURS } from './stale';
import type { PublicProcurementChain } from './public';
import { procurementGateHref, type ProcurementGateIntent } from './gate';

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
    backToAll: 'All DND notices',
    dataThrough: 'Data through',
    checked: 'Checked',
    noticePublished: 'Notice published',
    copied: 'Copied',
    source: 'Source',
    records: (n: number) => n === 1 ? '1 record' : `${n} records`,
    notObservedRule: 'If a later import omits this record, the page says “not observed”. That does not mean DND removed it.',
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
    knownGap: 'M1 monitors and briefs. It does not explain why DND is buying. The cited reason layer is M2.',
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
    viewSource: 'View source',
    openOfficial: 'Open official notice',
    openSource: 'Open source',
    copyCitation: 'Copy citation',
    watchThis: 'Watch this pursuit',
    watchShort: 'Watch',
    published: 'Published',
    changed: 'Changed',
    amendmentsCount: (n: number) => n === 1 ? '1 amendment' : `${n} amendments`,
    stale: 'Stale',
    age: (hours: number) => `${hours} hours old`,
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
    states: { current: 'Current', stale: 'Stale', partial: 'Partial' },
    fields: { 'end-user': 'End user', 'proactive-disclosure': 'Proactive disclosure' },
    cadences: { daily: 'Daily', weekly: 'Weekly', quarterly: 'Quarterly', unknown: 'Unknown' },
    stages: { open: 'Open', 'closing-soon': 'Closing soon', closed: 'Closed', awarded: 'Awarded', cancelled: 'Cancelled', planned: 'Planned', unknown: 'Unknown' },
    changeFields: { edition: 'Edition', closingAt: 'Closing date', title: 'Title', status: 'Status', noticeType: 'Notice type', noticeUrl: 'Notice link', requirement: 'Requirement', award: 'Award' },
    deltas: { extended: 'Extended', shortened: 'Shortened', changed: 'Changed', rewritten: 'Rewritten' },
    sources: { 'canadabuys-tender': 'CanadaBuys tender', 'canadabuys-award': 'CanadaBuys award', 'canadabuys-contract-history': 'CanadaBuys contract history', 'proactive-disclosure': 'Proactive disclosure', fixture: 'Fixture' } as Record<Citation['source'], string>,
  },
  fr: {
    publicRecord: 'Fiche publique',
    backToAll: 'Tous les avis du MDN',
    dataThrough: 'Données au',
    checked: 'Vérifié',
    noticePublished: 'Avis publié',
    copied: 'Copié',
    source: 'Source',
    records: (n: number) => n === 1 ? '1 document' : `${n} documents`,
    notObservedRule: 'Si une importation ultérieure omet cette fiche, la page indique « non observé ». Cela ne signifie pas que le MDN l’a retirée.',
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
    knownGap: 'La version M1 surveille et prépare des briefings. Elle n’explique pas pourquoi le MDN achète. La couche de raisons citées est la M2.',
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
    viewSource: 'Voir la source',
    openOfficial: 'Ouvrir l’avis officiel',
    openSource: 'Voir la source',
    copyCitation: 'Copier la citation',
    watchThis: 'Suivre cette poursuite',
    watchShort: 'Suivre',
    published: 'Publié',
    changed: 'Modifié',
    amendmentsCount: (n: number) => n === 1 ? '1 modification' : `${n} modifications`,
    stale: 'Périmé',
    age: (hours: number) => `${hours} heures`,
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
    states: { current: 'À jour', stale: 'Périmé', partial: 'Partiel' },
    fields: { 'end-user': 'Utilisateur final', 'proactive-disclosure': 'Divulgation proactive' },
    cadences: { daily: 'Quotidien', weekly: 'Hebdomadaire', quarterly: 'Trimestriel', unknown: 'Inconnu' },
    stages: { open: 'Ouvert', 'closing-soon': 'Clôture imminente', closed: 'Fermé', awarded: 'Attribué', cancelled: 'Annulé', planned: 'Prévu', unknown: 'Inconnu' },
    changeFields: { edition: 'Édition', closingAt: 'Date de clôture', title: 'Titre', status: 'État', noticeType: 'Type d’avis', noticeUrl: 'Lien de l’avis', requirement: 'Exigence', award: 'Attribution' },
    deltas: { extended: 'Prolongée', shortened: 'Devancée', changed: 'Modifiée', rewritten: 'Réécrite' },
    sources: { 'canadabuys-tender': 'Avis d’appel d’offres CanadaBuys', 'canadabuys-award': 'Avis d’attribution CanadaBuys', 'canadabuys-contract-history': 'Historique des contrats CanadaBuys', 'proactive-disclosure': 'Divulgation proactive', fixture: 'Données de test' } as Record<Citation['source'], string>,
  },
} as const;

export type RecordCitationView = {
  index: number; source: string; recordId: string; date: string; language: Lang; url: string; usedFor: string[];
};
export type RecordChangeView = {
  id: string; field: string; fieldLabel: string; summary: string;
  before: string | null; after: string | null; delta: string | null; deltaLabel: string | null;
  critical: boolean; provenance: string; provenanceLabel: string; changedAt: string; citation: number | null;
};
export type RecordWhoRole = {
  role: string; label: string; stated: boolean; conflict: boolean;
  organizations: { name: string; citation: number | null }[];
};
export type RecordAward = {
  contractNumber: string; awardedAt: string | null; amount: string | null; dateAnomaly: boolean; citation: number | null;
};
export type RecordAwardValue = { currency: string; amount: string; contractCount: number; citation: number | null };
export type RecordContractRow = { contractNumber: string; title: string; url: string; retrievalDate: string; citation: number | null };
export type RecordCoverage = {
  state: string; stateKey: 'current' | 'stale' | 'partial'; asOf: string; checked: string; age: string; ageHours: number;
  sourceDates: string;
  partialFields: { field: string; source: string; covered: number; total: number; note: string }[];
  notes: string[]; observation: string; observationState: 'observed' | 'not-observed-in-import';
  timeZone: string; sourceHeading: string; sources: { url: string; observed: string; cadence: string; citation: number | null }[];
};
export type ProcurementRecordView = {
  lang: Lang; copy: typeof recordCopy[Lang]; chainId: string; title: string; kicker: string; stageLabel: string;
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
  coverage: RecordCoverage;
  citations: RecordCitationView[];
  gate: Record<ProcurementGateIntent, string>;
};

function locale(lang: Lang) { return lang === 'fr' ? 'fr-CA' : 'en-CA'; }

function formatDate(value: string | null | undefined, lang: Lang): string | null {
  if (!value) return null;
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return value;
  return new Intl.DateTimeFormat(locale(lang), { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, day)));
}

function formatDateTime(value: string | null | undefined, lang: Lang): string | null {
  if (!value) return null;
  const [dayPart, timePart] = value.split(/[T ]/);
  const date = formatDate(dayPart, lang);
  if (!date || !timePart) return date;
  return `${date}, ${timePart.slice(0, 5)}`;
}

function formatObserved(value: string, lang: Lang) {
  const at = new Date(value);
  return Number.isFinite(at.getTime())
    ? new Intl.DateTimeFormat(locale(lang), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(at) + ' UTC'
    : value;
}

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
  return field === 'closingAt' ? formatDateTime(value, lang) : value;
}

export function toProcurementRecordView(data: PublicProcurementChain & { lang: Lang }): ProcurementRecordView {
  const { page, lang } = data;
  const copy = recordCopy[lang];
  const key = (citation: Citation) => `${citation.source}|${citation.recordId}|${citation.publishedAt ?? ''}|${citation.language}`;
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
  for (const citation of page.citations) register(citation);

  const citationIndex = (citation: Citation | null | undefined) => {
    if (!citation) return null;
    const index = ordered.findIndex(item => key(item) === key(citation));
    return index >= 0 ? index + 1 : null;
  };

  const citations: RecordCitationView[] = ordered.map((citation, index) => ({
    index: index + 1,
    source: copy.sources[citation.source],
    recordId: citation.recordId,
    date: formatDate(citation.publishedAt ?? citation.receipt.observedAt.slice(0, 10), lang) ?? '',
    language: citation.language,
    url: citation.url ?? citation.receipt.sourceUrl,
    usedFor: [],
  }));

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
    changedAt: formatDate(change.changedAt, lang) ?? change.changedAt,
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
      const changedDate = dateOnly(formatChangeValue(latest.after?.[lang], latest.field, lang)) ?? formatDate(latest.changedAt, lang) ?? '';
      const latestAwardDate = [...data.awardHistory.awards]
        .map(award => award.awardedAt)
        .filter((value): value is string => Boolean(value))
        .sort()
        .at(-1) ?? null;
      const actionDate = page.chain.stage === 'awarded' && latestAwardDate
        ? formatDate(latestAwardDate, lang) ?? changedDate
        : dateOnly(formatDateTime(showDeadline ? action.deadline : latest.changedAt, lang)) ?? changedDate;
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
  const buyer = page.chain.organizations.find(org => org.role === 'buyer') ?? page.chain.organizations[0] ?? null;
  const noticeType = latestEdition ? (lang === 'fr' ? latestEdition.noticeTypeFr ?? latestEdition.noticeTypeEn : latestEdition.noticeTypeEn) : null;
  const kicker = [buyer ? (lang === 'fr' ? buyer.nameFr ?? buyer.nameEn : buyer.nameEn) : null, noticeType, page.chain.solicitationNumber]
    .filter(Boolean).join(' · ');

  const citationsView = citations.map(citation => ({ ...citation }));
  addUsedFor(action.citation, copy.actionHeading);
  if (latest) addUsedFor(latest.citation, copy.whatChanged);
  for (const change of changes) addUsedFor(page.changePanel.changes.find(item => item.changeId === change.id)?.citation, copy.whatChanged);
  for (const edition of page.timeline) addUsedFor(edition.citation, copy.amendments);
  for (const role of data.who.roles) for (const org of role.organizations) addUsedFor(org.citation, copy.who);
  for (const award of data.awardHistory.awards) addUsedFor(award.citation, copy.awards);

  const observation = data.coverage.observation.note[lang];
  const observedAt = [...data.coverage.sourceDates].map(source => source.observedAt).sort().at(-1) ?? null;
  const dataThrough = formatObserved(observedAt ?? data.coverage.asOf, lang);
  const checked = formatObserved(data.coverage.asOf, lang);
  const distinctSourceDates = [...new Set(data.coverage.sourceDates.map(source => source.observedAt.slice(0, 10)))].sort();
  const sourceDates = distinctSourceDates.length === 0 ? ''
    : distinctSourceDates.length === 1
      ? formatDate(distinctSourceDates[0], lang) ?? distinctSourceDates[0]
      : `${formatDate(distinctSourceDates[0], lang) ?? distinctSourceDates[0]} – ${formatDate(distinctSourceDates.at(-1), lang) ?? distinctSourceDates.at(-1)}`;
  const staleCaveat = data.coverage.state === 'stale' && observedAt
    ? copy.staleCaveat(formatDate(observedAt.slice(0, 10), lang) ?? observedAt.slice(0, 10))
    : null;

  return {
    lang, copy, chainId: page.chain.chainId,
    title: lang === 'fr' ? page.chain.title.fr ?? page.chain.title.en : page.chain.title.en,
    kicker, stageLabel: copy.stages[page.chain.stage] ?? copy.stages.unknown,
    publishedAt: formatDate(latestEdition?.publishedAt, lang),
    changedAt: formatDate(latest?.changedAt, lang),
    amendmentCount: Math.max(0, page.timeline.length - 1),
    action: {
      verdict: action.verdict,
      label: action.label[lang],
      deadlineLabel,
      deadline: showDeadline ? action.deadline!.replace('T', ' ') : null,
      deadlineDisplay: showDeadline ? formatDateTime(action.deadline, lang) : null,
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
      changedAt: formatDate(latest.changedAt, lang) ?? latest.changedAt,
      // No field-level diff exists in this state: showing an orphan "after"
      // value beside a missing "before" would read as an invented diff.
      before: diffUnavailable ? null : latest.before?.[lang] ?? null,
      after: diffUnavailable ? null : latest.after?.[lang] ?? null,
      citation: citationIndex(latest.citation),
      diffUnavailable,
    } : null,
    changes,
    timeline: page.timeline.map(edition => ({
      date: formatDate(edition.publishedAt, lang) ?? edition.publishedAt,
      amendment: edition.amendmentNumber,
      title: lang === 'fr' ? edition.titleFr ?? edition.titleEn : edition.titleEn,
      closingAt: formatDateTime(edition.closingAt, lang),
      citation: citationIndex(edition.citation),
    })),
    who: data.who.roles.map(role => ({
      role: role.role, label: role.label[lang], stated: role.stated, conflict: role.conflict,
      organizations: role.organizations.map(org => ({
        name: lang === 'fr' ? org.nameFr ?? org.nameEn : org.nameEn,
        citation: citationIndex(org.citation),
      })),
    })),
    awards: data.awardHistory.awards.map(award => ({
      contractNumber: award.contractNumber, awardedAt: formatDate(award.awardedAt, lang),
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
        url: source.sourceUrl, observed: formatObserved(source.observedAt, lang), cadence: copy.cadences[source.cadence],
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
  };
}