import type { Citation } from './chain';
import type { PublicProcurementChain } from './public';
import { procurementGateHref, type ProcurementGateIntent } from './gate';

type Lang = 'en' | 'fr';

export const recordCopy = {
  en: {
    publicRecord: 'Public record', actionHeading: 'Can I still act?', closing: 'Closing', challenge: 'Challenge by',
    recompete: 'Recompete', actBy: 'Act by', timeZoneNote: 'Time zone not stated in the source.',
    noDeadline: 'No published action date.', whatChanged: 'What changed', amendments: 'Amendments', who: 'Who',
    awards: 'Award history', coverage: 'Sources and coverage', citations: 'Citations', noAwards: 'No award notice is published for this chain.',
    sourceReceipts: 'Source receipts', dateAnomaly: 'Award date is after the snapshot; verify the record.', privateNote: 'Proactive disclosure is private validation only and is not shown here.', conflict: 'The published records disagree on a role. Both claims are shown; verify the contracting authority before you submit.',
    notStated: 'Not stated in the notice', diffUnavailable: 'An amendment arrived; a field-level diff is unavailable. Check the official amendment.',
    noCitation: 'No citation', notRemoved: 'Not observed is not removed.', age: (hours: number) => `${hours} hours old`,
    states: { current: 'Current', stale: 'Stale', partial: 'Partial' },
    fields: { 'end-user': 'End user', 'proactive-disclosure': 'Proactive disclosure' },
    cadences: { daily: 'Daily', weekly: 'Weekly', quarterly: 'Quarterly', unknown: 'Unknown' },
    sources: { 'canadabuys-tender': 'CanadaBuys tender', 'canadabuys-award': 'CanadaBuys award', 'canadabuys-contract-history': 'CanadaBuys contract history', 'proactive-disclosure': 'Proactive disclosure', fixture: 'Fixture' } as Record<Citation['source'], string>,
  },
  fr: {
    publicRecord: 'Fiche publique', actionHeading: 'Puis-je encore agir ?', closing: 'Clôture', challenge: 'Contestation jusqu’au',
    recompete: 'Renouvellement', actBy: 'Agir d’ici', timeZoneNote: 'Le fuseau horaire n’est pas indiqué dans la source.',
    noDeadline: 'Aucune date d’action publiée.', whatChanged: 'Ce qui a changé', amendments: 'Modifications', who: 'Qui',
    awards: 'Attribution et historique', coverage: 'Sources et couverture', citations: 'Références', noAwards: 'Aucun avis d’attribution n’est publié pour cette chaîne.',
    sourceReceipts: 'Reçus de source', dateAnomaly: 'La date d’attribution est postérieure à l’instantané; vérifiez le dossier.', privateNote: 'La divulgation proactive sert uniquement à la validation privée et n’est pas affichée ici.', conflict: 'Les documents publiés ne s’accordent pas sur un rôle. Les deux mentions sont affichées; vérifiez l’autorité contractante avant de soumettre.',
    notStated: 'Non indiqué dans l’avis', diffUnavailable: 'Une modification est arrivée; aucune différence par champ n’est disponible. Consultez la modification officielle.',
    noCitation: 'Aucune référence', notRemoved: 'Non observé ne signifie pas retiré.', age: (hours: number) => `${hours} heures`,
    states: { current: 'À jour', stale: 'Obsolète', partial: 'Partielle' },
    fields: { 'end-user': 'Utilisateur final', 'proactive-disclosure': 'Divulgation proactive' },
    cadences: { daily: 'Quotidien', weekly: 'Hebdomadaire', quarterly: 'Trimestriel', unknown: 'Inconnu' },
    sources: { 'canadabuys-tender': 'Avis d’appel d’offres CanadaBuys', 'canadabuys-award': 'Avis d’attribution CanadaBuys', 'canadabuys-contract-history': 'Historique des contrats CanadaBuys', 'proactive-disclosure': 'Divulgation proactive', fixture: 'Données de test' } as Record<Citation['source'], string>,
  },
} as const;

export type RecordCitationView = {
  index: number; source: string; recordId: string; date: string; language: Lang; url: string;
};
export type RecordWhoRole = {
  role: string; label: string; stated: boolean; conflict: boolean;
  organizations: { name: string; citation: number | null }[];
};
export type RecordAward = {
  contractNumber: string; awardedAt: string | null; amount: string | null; dateAnomaly: boolean; citation: number | null;
};
export type RecordAwardValue = { currency: string; amount: string; citation: number | null };
export type RecordCoverage = {
  state: string; asOf: string; age: string; partialFields: string[]; notes: string[]; observation: string;
  timeZone: string; sourceHeading: string; sources: { url: string; observed: string; cadence: string }[];
};
export type ProcurementRecordView = {
  lang: Lang; copy: typeof recordCopy[Lang]; chainId: string; title: string; kicker: string;
  action: { label: string; deadlineLabel: string | null; deadline: string | null; timeZoneNote: string; citation: number | null };
  latest: { summary: string; changedAt: string; before: string | null; after: string | null; citation: number | null; diffUnavailable: boolean } | null;
  timeline: { date: string; amendment: string; title: string; citation: number | null }[];
  who: RecordWhoRole[]; awards: RecordAward[]; awardValues: RecordAwardValue[]; awardNote: string;
  coverage: RecordCoverage; citations: RecordCitationView[];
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

export function toProcurementRecordView(data: PublicProcurementChain & { lang: Lang }): ProcurementRecordView {
  const { page, lang } = data;
  const copy = recordCopy[lang];
  const key = (citation: Citation) => `${citation.source}|${citation.recordId}|${citation.publishedAt ?? ''}|${citation.language}`;
  const citationIndex = (citation: Citation | null | undefined) => {
    if (!citation) return null;
    const index = page.citations.findIndex(item => key(item) === key(citation));
    return index >= 0 ? index + 1 : null;
  };
  const action = page.actionVerdict;
  const deadlineLabel = action.deadline
    ? action.deadlineKind === 'closing' ? copy.closing
      : action.deadlineKind === 'acan-challenge' ? copy.challenge
        : action.deadlineKind === 'recompete' ? copy.recompete : copy.actBy
    : null;
  const latest = page.changePanel.latest;
  const citations = page.citations.map((citation, index) => ({
    index: index + 1,
    source: copy.sources[citation.source],
    recordId: citation.recordId,
    date: formatDate(citation.publishedAt ?? citation.receipt.observedAt.slice(0, 10), lang) ?? '',
    language: citation.language,
    url: citation.url ?? citation.receipt.sourceUrl,
  }));
  const returnTo = page.canonical.path + '#watch';
  return {
    lang, copy, chainId: page.chain.chainId,
    title: lang === 'fr' ? page.chain.title.fr ?? page.chain.title.en : page.chain.title.en,
    kicker: [page.chain.solicitationNumber, page.chain.stage].filter(Boolean).join(' · '),
    action: {
      label: action.label[lang],
      deadlineLabel,
      deadline: action.deadline ? action.deadline.replace('T', ' ') : null,
      timeZoneNote: copy.timeZoneNote,
      citation: citationIndex(action.citation),
    },
    latest: latest ? {
      summary: latest.summary[lang], changedAt: formatDate(latest.changedAt, lang) ?? latest.changedAt,
      before: latest.before?.[lang] ?? null, after: latest.after?.[lang] ?? null,
      citation: citationIndex(latest.citation),
      diffUnavailable: page.changePanel.state === 'amendment-arrived-diff-unavailable',
    } : null,
    timeline: page.timeline.map(edition => ({
      date: formatDate(edition.publishedAt, lang) ?? edition.publishedAt,
      amendment: edition.amendmentNumber,
      title: lang === 'fr' ? edition.titleFr ?? edition.titleEn : edition.titleEn,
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
      citation: citationIndex(value.citation),
    })),
    awardNote: data.awardHistory.contractHistory.note[lang],
    coverage: {
      state: copy.states[data.coverage.state],
      asOf: formatObserved(data.coverage.asOf, lang),
      age: copy.age(data.coverage.ageHours),
      partialFields: data.coverage.partialFields.map(field => copy.fields[field as keyof typeof copy.fields] ?? field),
      notes: data.coverage.notes.map(note => note[lang]),
      observation: data.coverage.observation.note[lang] + (data.coverage.observation.state === 'not-observed-in-import' ? ' ' + copy.notRemoved : ''),
      timeZone: data.coverage.closingTimeZone === 'not-stated' ? copy.timeZoneNote : copy.timeZoneNote,
      sourceHeading: copy.sourceReceipts,
      sources: data.coverage.sourceDates.map(source => ({
        url: source.sourceUrl, observed: formatObserved(source.observedAt, lang), cadence: copy.cadences[source.cadence],
      })),
    },
    citations,
    gate: {
      watch: procurementGateHref('watch', returnTo),
      alerts: procurementGateHref('alerts', returnTo),
      'organization-watch': procurementGateHref('organization-watch', returnTo),
      'brief-create': procurementGateHref('brief-create', returnTo),
    },
  };
}