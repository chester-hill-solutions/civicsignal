import { coverageDataThrough, oldestDataThrough, publicCoverageFor, type ChainCoverage, type Citation } from './chain';
import { formatProcurementDate, formatProcurementObserved, type ProcurementLang } from './format';
import { procurementLabels } from './labels';

/**
 * The cited brief's presentation copy and derived facts.
 *
 * Everything shown here comes from the frozen brief artifact plus the
 * serve-time clock: coverage state is recomputed from the stored source
 * timestamps, so a brief prepared last week cannot keep claiming "current".
 */
export const briefCopy = {
  en: {
    heading: 'Cited procurement brief',
    prepared: 'Prepared',
    by: 'Prepared by',
    organization: 'Organization',
    chains: 'Chains',
    citations: 'Citations',
    sources: 'Source receipts',
    coverage: 'Coverage',
    fields: 'Field coverage',
    noChange: 'No recorded change.',
  },
  fr: {
    heading: 'Note d’approvisionnement citée',
    prepared: 'Préparée le',
    by: 'Préparée par',
    organization: 'Organisation',
    chains: 'Chaînes',
    citations: 'Références',
    sources: 'Reçus de source',
    coverage: 'Couverture',
    fields: 'Couverture des champs',
    noChange: 'Aucune modification consignée.',
  },
} as const;

export type BriefCoverageView = {
  dataThrough: string;
  state: string;
  age: string;
  cadence: string;
  sourceCount: string;
  fields: string[];
  caveat: string | null;
};

export function briefCoverageView(coverage: ChainCoverage, lang: ProcurementLang, now: string | Date = new Date()): BriefCoverageView {
  const current = publicCoverageFor(coverage, now);
  const labels = procurementLabels[lang];
  return {
    dataThrough: formatProcurementObserved(coverageDataThrough(current), lang),
    state: labels.states[current.state],
    age: labels.age(current.ageHours),
    cadence: labels.cadences[current.cadence],
    sourceCount: labels.sourceCount((current.usedSources ?? current.sources).length),
    fields: current.fields.map(field => `${labels.fields[field.field]} ${field.covered}/${field.total}`),
    caveat: current.state === 'current' ? null : current.notes[0]?.[lang] ?? null,
  };
}

/**
 * The brief's data-through date, derived from its chains.
 *
 * A brief saved before the asOf fix carries the preparation clock in asOf.
 * Taking the oldest of the stored date and every chain's observed date keeps
 * that legacy artifact from claiming it is fresher than its evidence.
 */
export function citedBriefDataThrough(brief: { asOf: string; chains: readonly { coverage: ChainCoverage }[] }): string {
  // publicCoverageFor drops FIN-16 receipts from both lists and dates the
  // chain by its own used sources, so a brief is never dated by another
  // organization's export.
  return oldestDataThrough([brief.asOf, ...brief.chains.map(chain => coverageDataThrough(publicCoverageFor(chain.coverage)))]) ?? brief.asOf;
}

/**
 * The organization label a brief chain shows, in the reader's language.
 *
 * A brief stored before the organization field existed has none; the page
 * then shows no label rather than a guessed department.
 */
export function briefOrganizationName(
  organization: { nameEn: string; nameFr?: string | null } | null | undefined,
  lang: ProcurementLang,
): string | null {
  if (!organization) return null;
  const name = lang === 'fr' ? organization.nameFr ?? organization.nameEn : organization.nameEn;
  return name?.trim() || null;
}

/** A citation a reader can recognize without opening the link: source, record, date. */
export function readableCitation(citation: Citation, lang: ProcurementLang): string {
  return [
    procurementLabels[lang].sources[citation.source],
    citation.recordId,
    formatProcurementDate(citation.publishedAt ?? citation.receipt.observedAt.slice(0, 10), lang),
  ].filter(Boolean).join(' · ');
}

/** A source URL as a short readable name: host and file, never a bare opaque link. */
export function sourceReceiptName(url: string): string {
  try {
    const parsed = new URL(url);
    const file = parsed.pathname.split('/').filter(Boolean).at(-1);
    return file ? `${parsed.hostname} · ${file}` : parsed.hostname;
  } catch {
    return url;
  }
}
