import { z } from 'zod';
import { normalizeForSearch } from '../text';
import { PROCUREMENT_STALE_AFTER_HOURS, isProcurementStale, procurementAgeHours } from './stale';

export { PROCUREMENT_STALE_AFTER_HOURS };

/**
 * The procurement chain read model — milestone 1.
 *
 * A chain is one solicitation and everything published about it: every tender
 * edition, every award notice, and the contract disclosures that name the same
 * procurement. The chain is the stable object; the notice is an edition of it.
 *
 * Milestone 1 rules:
 *
 * 1. Buyer, contracting authority and end user are separate. One department
 *    contracts for another; the department that needs the thing is not the
 *    department that signs. They are never collapsed into one "issuer".
 * 2. Money is never summed across award notices, contract history and
 *    proactive disclosure. A chain shows one value per source, with the rule
 *    and the citation beside it. There is no portfolio total.
 * 3. A change is a field-level difference between two published editions,
 *    with the date, the from/to edition and the citation. "Updated" is not a
 *    change. When an edition arrived but no field diff can be derived, the
 *    chain says so and does not invent one.
 * 4. The page opens on the action verdict and the latest change. The reason
 *    block is M2.
 * 5. The record is public and free to read. Watch, alerts, saved pursuits,
 *    organization watch and brief creation are gated. A published brief is
 *    public.
 */

const text = z.string().trim().min(1);
const optionalText = z.preprocess(
  value => typeof value === 'string' && value.trim() === '' ? null : value,
  z.string().trim().min(1).nullable(),
);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const isoDateTime = z.iso.datetime({ offset: true });
const sourceDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/);
const actionDeadline = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(?::\d{2})?)?$/);
const language = z.enum(['en', 'fr']);
const sourceName = z.enum([
  'canadabuys-tender',
  'canadabuys-award',
  'canadabuys-contract-history',
  'proactive-disclosure',
  'fixture',
]);

export const procurementStages = [
  'open', 'closing-soon', 'closed', 'awarded', 'cancelled', 'planned', 'unknown',
] as const;
export type ProcurementStage = typeof procurementStages[number];

export const procurementChangeKinds = [
  'published', 'closing-date', 'requirement', 'notice-type', 'status', 'cancellation', 're-tender', 'award',
] as const;
export type ProcurementChangeKind = typeof procurementChangeKinds[number];

export const procurementRoles = ['buyer', 'contracting-authority', 'end-user'] as const;
export type ProcurementRole = typeof procurementRoles[number];

export const procurementDiffStates = ['first-edition', 'available', 'amendment-arrived-diff-unavailable'] as const;
export type ProcurementDiffState = typeof procurementDiffStates[number];

export const procurementVerdicts = ['yes', 'no', 'not-yet', 'caution'] as const;
export type ProcurementVerdict = typeof procurementVerdicts[number];

export const procurementObservationStates = ['observed', 'not-observed-in-import'] as const;
export type ProcurementObservationState = typeof procurementObservationStates[number];

export const procurementActions = ['bid', 'challenge', 'respond', 'recompete', 'none'] as const;
export type ProcurementAction = typeof procurementActions[number];

export const sourceReceiptSchema = z.strictObject({
  collection: text,
  sourceUrl: z.url(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().nonnegative(),
  observedAt: isoDateTime,
  cadence: z.enum(['daily', 'weekly', 'quarterly', 'unknown']),
});
export type SourceReceipt = z.infer<typeof sourceReceiptSchema>;

export const citationSchema = z.strictObject({
  source: sourceName,
  recordId: text,
  url: z.url().nullable(),
  publishedAt: isoDate.nullable(),
  language,
  receipt: z.strictObject({
    sourceUrl: z.url(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    observedAt: isoDateTime,
  }),
});
export type Citation = z.infer<typeof citationSchema>;

export const organizationRefSchema = z.strictObject({
  id: text,
  nameEn: text,
  nameFr: optionalText,
  role: z.enum(procurementRoles),
  resolved: z.boolean(),
  basis: z.enum(['published-contracting-entity', 'published-end-user', 'derived-buyer', 'unresolved']),
  citation: citationSchema,
});
export type OrganizationRef = z.infer<typeof organizationRefSchema>;

export const editionSchema = z.strictObject({
  referenceNumber: text,
  amendmentNumber: text,
  publishedAt: isoDate,
  amendedAt: isoDate.nullable(),
  titleEn: text,
  titleFr: optionalText,
  closingAt: sourceDateTime.nullable(),
  statusEn: optionalText,
  noticeTypeEn: optionalText,
  noticeTypeFr: optionalText,
  noticeUrl: z.url().nullable(),
  citation: citationSchema,
});
export type Edition = z.infer<typeof editionSchema>;

const localizedTextSchema = z.strictObject({ en: optionalText, fr: optionalText });

export const changeSchema = z.strictObject({
  changeId: text,
  kind: z.enum(procurementChangeKinds),
  field: z.enum(['edition', 'closingAt', 'title', 'status', 'noticeType', 'noticeUrl']),
  before: localizedTextSchema.nullable(),
  after: localizedTextSchema.nullable(),
  changedAt: isoDate,
  from: z.strictObject({ referenceNumber: text, amendmentNumber: text }).nullable(),
  to: z.strictObject({ referenceNumber: text, amendmentNumber: text }),
  significance: z.enum(['high', 'medium', 'low']),
  deltaDays: z.number().int().nullable(),
  provenance: z.enum(['buyer', 'publisher', 'our-record']),
  summary: z.strictObject({ en: text, fr: text }),
  citation: citationSchema,
});
export type ProcurementChange = z.infer<typeof changeSchema>;

export const moneyValueSchema = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/),
  amount: z.number().nonnegative(),
  contractCount: z.number().int().positive(),
  sharedContractRows: z.number().int().nonnegative(),
  citation: citationSchema,
});
export type MoneyValue = z.infer<typeof moneyValueSchema>;

export const moneySummarySchema = z.strictObject({
  rule: z.literal('award-notice-total-contract-value-per-contract-max'),
  values: z.array(moneyValueSchema),
  unpricedContractCount: z.number().int().nonnegative(),
  note: z.strictObject({ en: text, fr: text }),
});
export type MoneySummary = z.infer<typeof moneySummarySchema>;

export const awardSchema = z.strictObject({
  contractNumber: text,
  referenceNumber: text,
  amendmentNumber: text,
  awardedAt: isoDate.nullable(),
  dateAnomaly: z.boolean(),
  amount: z.number().nonnegative().nullable(),
  currency: optionalText,
  citation: citationSchema,
});
export type Award = z.infer<typeof awardSchema>;

export const proactiveContractSchema = z.strictObject({
  referenceNumber: text,
  procurementId: text,
  vendorName: text,
  contractValue: z.number().nonnegative().nullable(),
  originalValue: z.number().nonnegative().nullable(),
  amendmentValue: z.number().nullable(),
  contractDate: isoDate.nullable(),
  reportingPeriod: text,
  descriptionEn: optionalText,
  descriptionFr: optionalText,
  citation: citationSchema,
});
export type ProactiveContract = z.infer<typeof proactiveContractSchema>;

export const actionVerdictSchema = z.strictObject({
  verdict: z.enum(procurementVerdicts),
  action: z.enum(procurementActions),
  deadlineKind: z.enum(['closing', 'acan-challenge', 'recompete']).nullable(),
  deadline: actionDeadline.nullable(),
  daysLeft: z.number().int().nullable(),
  label: z.strictObject({ en: text, fr: text }),
  caveats: z.array(z.strictObject({ en: text, fr: text })),
  citation: citationSchema,
  basedOn: z.strictObject({ referenceNumber: text, amendmentNumber: text }).nullable(),
});
export type ActionVerdict = z.infer<typeof actionVerdictSchema>;

export const fieldCoverageSchema = z.strictObject({
  field: z.enum(['end-user', 'proactive-disclosure']),
  covered: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  note: z.strictObject({ en: text, fr: text }),
});
export type FieldCoverage = z.infer<typeof fieldCoverageSchema>;

/**
 * What a coverage block's `sources` array is: the receipt set of the whole
 * materialization, not the sources this chain's own records cite. A receipt
 * cannot be attributed to one organization (a CanadaBuys CSV is
 * whole-of-government), so the scope is stated instead of guessed.
 */
export const materializationSourcesProvenanceSchema = z.strictObject({
  scope: z.literal('materialization'),
  label: z.strictObject({ en: text, fr: text }),
});
export type MaterializationSourcesProvenance = z.infer<typeof materializationSourcesProvenanceSchema>;

export const materializationSourcesLabel = {
  en: 'Materialization-wide source receipts: every source observed by this import, not this chain’s own sources.',
  fr: 'Reçus de source à l’échelle de la matérialisation : toutes les sources observées par cette importation, et non les sources propres à cette chaîne.',
} as const;

export const chainCoverageSchema = z.strictObject({
  asOf: isoDateTime,
  ageHours: z.number().nonnegative(),
  staleAfterHours: z.number().int().positive(),
  state: z.enum(['current', 'stale', 'partial']),
  cadence: z.enum(['daily', 'weekly', 'quarterly', 'unknown']),
  /** The materialization-wide receipt set. Never this chain's own sources. */
  sources: z.array(sourceReceiptSchema).nonempty(),
  /**
   * The receipts this chain's own editions, awards and proactive rows cite.
   * Optional: coverage stored before this field existed has none, and readers
   * fall back to `sources` (which was the only list then).
   */
  usedSources: z.array(sourceReceiptSchema).optional(),
  /** Says `sources` is materialization-wide, in both languages. */
  sourcesProvenance: materializationSourcesProvenanceSchema.optional(),
  fields: z.array(fieldCoverageSchema),
  notes: z.array(z.strictObject({ en: text, fr: text })).nonempty(),
});
export type ChainCoverage = z.infer<typeof chainCoverageSchema>;

export const contractHistorySchema = z.strictObject({
  state: z.enum(['available', 'partial', 'outside-inventory', 'not-acquired']),
  awardNoticeCount: z.number().int().nonnegative(),
  consolidatedHistoryState: z.enum(['available', 'outside-inventory', 'not-acquired']),
  proactive: z.array(proactiveContractSchema),
  note: z.strictObject({ en: text, fr: text }),
});
export type ContractHistory = z.infer<typeof contractHistorySchema>;

export const procurementChainSchema = z.strictObject({
  chainId: text,
  solicitationNumber: text.nullable(),
  title: z.strictObject({ en: text, fr: optionalText }),
  stage: z.enum(procurementStages),
  closingAt: sourceDateTime.nullable(),
  daysToClose: z.number().int().nullable(),
  organizations: z.array(organizationRefSchema).nonempty(),
  editions: z.array(editionSchema),
  changes: z.array(changeSchema),
  latestChange: changeSchema.nullable(),
  diffState: z.enum(procurementDiffStates),
  editionOrderAnomaly: z.boolean(),
  observationState: z.enum(procurementObservationStates),
  observationNote: localizedTextSchema.nullable(),
  actionVerdict: actionVerdictSchema,
  awards: z.array(awardSchema),
  money: moneySummarySchema.nullable(),
  contractHistory: contractHistorySchema,
  coverage: chainCoverageSchema,
});
export type ProcurementChain = z.infer<typeof procurementChainSchema>;

export const chainListItemSchema = z.strictObject({
  chainId: text,
  title: z.strictObject({ en: text, fr: optionalText }),
  stage: z.enum(procurementStages),
  closingAt: sourceDateTime.nullable(),
  daysToClose: z.number().int().nullable(),
  matchedRoles: z.array(z.enum(procurementRoles)).nonempty(),
  organizations: z.array(organizationRefSchema).nonempty(),
  editionCount: z.number().int().nonnegative(),
  changeCount: z.number().int().nonnegative(),
  diffState: z.enum(procurementDiffStates),
  latestChange: changeSchema.nullable(),
  actionVerdict: actionVerdictSchema,
  money: moneySummarySchema.nullable(),
  coverageState: z.enum(['current', 'stale', 'partial']),
});
export type ChainListItem = z.infer<typeof chainListItemSchema>;

export const dataAccessSchema = z.strictObject({
  record: z.literal('public'),
  metering: z.literal('none'),
  watch: z.literal('gated'),
  alerts: z.literal('gated'),
  organizationWatch: z.literal('gated'),
  briefCreation: z.literal('gated'),
  signInPath: z.literal('/sign-in'),
});
export type DataAccess = z.infer<typeof dataAccessSchema>;

export const alertLineSchema = z.strictObject({
  access: z.literal('gated'),
  chainId: text,
  title: z.strictObject({ en: text, fr: optionalText }),
  buyer: z.strictObject({ en: text, fr: optionalText }),
  line: z.strictObject({ en: text, fr: text }),
  action: actionVerdictSchema,
  url: text,
});
export type AlertLine = z.infer<typeof alertLineSchema>;

export const canonicalCitationSchema = z.strictObject({
  path: text,
  citationAnchors: z.array(z.strictObject({
    anchor: text,
    referenceNumber: text,
    amendmentNumber: text,
    publishedAt: isoDate,
  })),
});
export type CanonicalCitation = z.infer<typeof canonicalCitationSchema>;

export const chainPageSchema = z.strictObject({
  contract: z.literal('civicsignal.procurement.chain.v1'),
  opening: z.literal('changes'),
  headline: z.strictObject({ en: text, fr: text }),
  actionVerdict: actionVerdictSchema,
  chain: procurementChainSchema,
  changePanel: z.strictObject({
    asOf: isoDateTime,
    state: z.enum(procurementDiffStates),
    latest: changeSchema.nullable(),
    changes: z.array(changeSchema),
    empty: z.strictObject({ en: text, fr: text }),
  }),
  timeline: z.array(editionSchema),
  money: moneySummarySchema.nullable(),
  contractHistory: contractHistorySchema,
  coverage: chainCoverageSchema,
  access: dataAccessSchema,
  canonical: canonicalCitationSchema,
  alert: alertLineSchema,
  citations: z.array(citationSchema).nonempty(),
});
export type ChainPage = z.infer<typeof chainPageSchema>;

export const organizationWatchEventSchema = z.strictObject({
  eventId: text,
  chainId: text,
  event: z.enum(['new', 'changed', 'planned', 'acan', 'awarded']),
  changedAt: isoDate,
  title: z.strictObject({ en: text, fr: optionalText }),
  action: actionVerdictSchema,
  citation: citationSchema,
  url: text,
});
export type OrganizationWatchEvent = z.infer<typeof organizationWatchEventSchema>;

export const organizationWatchFeedSchema = z.strictObject({
  contract: z.literal('civicsignal.procurement.organization-watch.v1'),
  access: z.literal('gated'),
  scope: z.strictObject({
    kind: z.enum(['organization', 'branch']),
    organizationId: text,
    label: z.strictObject({ en: text, fr: optionalText }),
    branchName: optionalText,
  }),
  asOf: isoDateTime,
  since: isoDate,
  events: z.array(organizationWatchEventSchema),
  counts: z.record(z.string(), z.number().int().nonnegative()),
});
export type OrganizationWatchFeed = z.infer<typeof organizationWatchFeedSchema>;

export const briefSelectionSchema = z.strictObject({
  briefId: z.string().regex(/^[a-z0-9][a-z0-9-]{1,80}$/),
  title: text,
  chainIds: z.array(text).min(3).max(10),
  preparedBy: z.strictObject({ seat: z.enum(['capture', 'bd-gr']), name: text }),
});
export type BriefSelection = z.infer<typeof briefSelectionSchema>;

export const briefOrganizationSchema = z.strictObject({
  id: text,
  nameEn: text,
  nameFr: optionalText,
});
export const citedBriefSchema = z.strictObject({
  contract: z.literal('civicsignal.procurement.brief.v1'),
  briefId: text,
  title: text,
  preparedBy: z.strictObject({ seat: z.enum(['capture', 'bd-gr']), name: text }),
  preparedAt: isoDateTime,
  asOf: isoDateTime,
  access: z.literal('public'),
  url: text,
  chains: z.array(z.strictObject({
    chainId: text,
    title: z.strictObject({ en: text, fr: optionalText }),
    /**
     * The organization this chain is read as, carried on the brief so the
     * public page can label it without re-reading the chain. Optional so a
     * brief stored before this field still parses.
     */
    organization: briefOrganizationSchema.nullable().optional(),
    action: actionVerdictSchema,
    latestChange: changeSchema.nullable(),
    citations: z.array(citationSchema).nonempty(),
    url: text,
    coverage: chainCoverageSchema,
  })).min(3).max(10),
  sources: z.array(sourceReceiptSchema).nonempty(),
});
export type CitedBrief = z.infer<typeof citedBriefSchema>;

/* -------------------------------------------------------------------------- */
/* Inputs                                                                      */
/* -------------------------------------------------------------------------- */

export type OrganizationIdentity = { id: string; nameEn: string; nameFr: string | null };
export type OrganizationResolver = (name: { en: string | null; fr: string | null }) => OrganizationIdentity | null;

export type TenderNoticeInput = {
  referenceNumber: string;
  amendmentNumber: string;
  solicitationNumber: string | null;
  titleEn: string | null;
  titleFr: string | null;
  publishedAt: string | null;
  closingAt: string | null;
  amendedAt: string | null;
  statusEn: string | null;
  statusFr: string | null;
  authorityNameEn: string | null;
  authorityNameFr: string | null;
  noticeTypeEn: string | null;
  noticeTypeFr: string | null;
  noticeUrlEn: string | null;
  noticeUrlFr: string | null;
  sourceUrl: string;
  endUserNamesEn: string[];
  endUserNamesFr: string[];
};

export type AwardNoticeInput = {
  referenceNumber: string;
  amendmentNumber: string;
  solicitationNumber: string | null;
  titleEn: string | null;
  titleFr: string | null;
  publishedAt: string | null;
  awardedAt: string | null;
  contractNumber: string | null;
  totalValue: string | null;
  amount: string | null;
  currency: string | null;
  authorityNameEn: string | null;
  authorityNameFr: string | null;
  sourceUrl: string;
};

export type ProactiveRowInput = {
  referenceNumber: string;
  procurementId: string | null;
  vendorName: string | null;
  contractValue: string | null;
  originalValue: string | null;
  amendmentValue: string | null;
  contractDate: string | null;
  reportingPeriod: string | null;
  descriptionEn: string | null;
  descriptionFr: string | null;
  sourceUrl: string;
};

export type ObservationInput = {
  state: ProcurementObservationState;
  note?: { en: string; fr: string };
};

export type CorrectionInput = {
  chainId: string;
  change: ProcurementChange;
};

export type ChainInput = {
  observedAt: string;
  receipts: SourceReceipt[];
  tenderNotices: TenderNoticeInput[];
  awardNotices: AwardNoticeInput[];
  proactiveContracts: ProactiveRowInput[];
  contractHistoryState: 'available' | 'partial' | 'outside-inventory' | 'not-acquired';
  observations?: Record<string, ObservationInput>;
  corrections?: CorrectionInput[];
};

export type BuildOptions = {
  asOf: string;
  staleAfterHours?: number;
  resolver?: OrganizationResolver;
};

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

const PLACEHOLDER = /^(n\/?a|s\/?o|not applicable|sans objet|-|x|unknown)$/i;

export function normalizeSolicitation(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || PLACEHOLDER.test(trimmed)) return null;
  return normalizeForSearch(trimmed).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export function normalizeReference(value: string | null | undefined): string | null {
  return normalizeSolicitation(value);
}

export function chainIdFor(solicitationNumber: string | null, referenceNumber: string | null): string {
  const solicitation = normalizeSolicitation(solicitationNumber);
  if (solicitation) return 'pchain:' + solicitation;
  const reference = normalizeReference(referenceNumber);
  if (reference) return 'pref:' + reference;
  throw new Error('A procurement chain needs a solicitation or reference number.');
}

function dateOnly(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^\d{4}-\d{2}-\d{2}/.exec(value);
  return match ? match[0] : null;
}

function sourceTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?)/.exec(value.trim());
  return match ? match[1] : null;
}

function numberOrNull(value: string | null): number | null {
  if (value == null || value.trim() === '') return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function signedNumberOrNull(value: string | null): number | null {
  if (value == null || value.trim() === '') return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

function normalizeCurrency(value: string | null): string | null {
  const currency = value?.trim().toUpperCase();
  return currency && /^[A-Z]{3}$/.test(currency) ? currency : null;
}

function calendarDays(from: string, to: string): number | null {
  const a = Date.parse(from.slice(0, 10) + 'T00:00:00Z');
  const b = Date.parse(to.slice(0, 10) + 'T00:00:00Z');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

function addDays(date: string, days: number): string {
  const at = Date.parse(date.slice(0, 10) + 'T00:00:00Z');
  return new Date(at + days * 86_400_000).toISOString().slice(0, 10);
}

function amendmentOrder(value: string): number {
  const parsed = Number.parseInt(value.replace(/\D+/g, ''), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function receiptFor(receipts: SourceReceipt[], sourceUrl: string): SourceReceipt {
  const receipt = receipts.find(item => item.sourceUrl === sourceUrl);
  if (!receipt) throw new Error('No acquisition receipt for ' + sourceUrl);
  return receipt;
}

function citation(source: z.infer<typeof sourceName>, recordId: string, url: string | null,
  publishedAt: string | null, languageValue: 'en' | 'fr', receipt: SourceReceipt): Citation {
  return citationSchema.parse({
    source, recordId, url, publishedAt: dateOnly(publishedAt), language: languageValue,
    receipt: { sourceUrl: receipt.sourceUrl, sha256: receipt.sha256, observedAt: receipt.observedAt },
  });
}

function splitNames(value: string | null | undefined): string[] {
  if (!value) return [];
  return value.split(/\s*\/\s*/u).map(part => part.trim()).filter(Boolean);
}

function resolveOrg(name: { en: string | null; fr: string | null }, role: ProcurementRole,
  basis: OrganizationRef['basis'], cite: Citation, resolver?: OrganizationResolver): OrganizationRef {
  const fallback = name.en ?? name.fr ?? 'Unresolved organization';
  const identity = resolver?.({ en: name.en, fr: name.fr }) ?? null;
  return organizationRefSchema.parse({
    id: identity?.id ?? 'unresolved:' + normalizeForSearch(fallback).replace(/[^a-z0-9]+/g, '-'),
    nameEn: identity?.nameEn ?? fallback,
    nameFr: identity?.nameFr ?? name.fr,
    role, resolved: Boolean(identity), basis: identity ? basis : 'unresolved', citation: cite,
  });
}

function jaccard(left: string, right: string): number {
  const words = (value: string) => new Set(normalizeForSearch(value).split(/[^a-z0-9]+/u).filter(Boolean));
  const a = words(left);
  const b = words(right);
  if (!a.size && !b.size) return 1;
  let intersection = 0;
  for (const word of a) if (b.has(word)) intersection += 1;
  return intersection / Math.max(1, new Set([...a, ...b]).size);
}

const months = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  fr: ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'],
};

function formatDate(value: string, lang: 'en' | 'fr'): string {
  const date = value.slice(0, 10);
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return date;
  return day + ' ' + months[lang][month - 1] + ' ' + year;
}

/* -------------------------------------------------------------------------- */
/* Builder                                                                     */
/* -------------------------------------------------------------------------- */

type Group = { solicitationNumber: string | null; referenceNumber: string | null; tenders: TenderNoticeInput[]; awards: AwardNoticeInput[] };

function groupRows(input: ChainInput): Group[] {
  const groups = new Map<string, Group>();
  const keyFor = (solicitation: string | null, reference: string | null) => chainIdFor(solicitation, reference);
  const uniqueSourceRows = <T extends { referenceNumber: string; amendmentNumber: string; solicitationNumber: string | null }>(
    source: 'tender' | 'award', rows: T[],
  ): T[] => {
    const seen = new Map<string, { chainId: string; row: T }>();
    const unique: T[] = [];
    for (const row of rows) {
      if (!normalizeSolicitation(row.solicitationNumber) && !normalizeReference(row.referenceNumber)) continue;
      const sourceRecordId = row.referenceNumber + '~' + row.amendmentNumber;
      const chainId = keyFor(row.solicitationNumber, row.referenceNumber);
      const previous = seen.get(sourceRecordId);
      if (!previous) {
        seen.set(sourceRecordId, { chainId, row });
        unique.push(row);
        continue;
      }
      if (previous.chainId !== chainId) {
        throw new Error(`Unresolved procurement chain identity collision for ${source}:${sourceRecordId}.`);
      }
      if (JSON.stringify(previous.row) !== JSON.stringify(row)) {
        throw new Error(`Conflicting duplicate procurement source record for ${source}:${sourceRecordId}.`);
      }
      // Repeated identical rows in one acquisition must not mint duplicate editions/awards.
    }
    return unique;
  };
  const group = (solicitation: string | null, reference: string | null): Group => {
    const key = keyFor(solicitation, reference);
    const existing = groups.get(key);
    if (existing) return existing;
    const created = { solicitationNumber: solicitation, referenceNumber: reference, tenders: [], awards: [] };
    groups.set(key, created);
    return created;
  };
  for (const row of uniqueSourceRows('tender', input.tenderNotices)) {
    group(row.solicitationNumber, row.referenceNumber).tenders.push(row);
  }
  for (const row of uniqueSourceRows('award', input.awardNotices)) {
    const key = keyFor(row.solicitationNumber, row.referenceNumber);
    const existing = groups.get(key);
    if (existing) existing.awards.push(row);
    else group(row.solicitationNumber, row.referenceNumber).awards.push(row);
  }
  return [...groups.values()];
}

function toEdition(row: TenderNoticeInput, receipts: SourceReceipt[]): Edition {
  const receipt = receiptFor(receipts, row.sourceUrl);
  return editionSchema.parse({
    referenceNumber: row.referenceNumber,
    amendmentNumber: row.amendmentNumber,
    publishedAt: dateOnly(row.publishedAt) ?? dateOnly(row.amendedAt) ?? '1970-01-01',
    amendedAt: dateOnly(row.amendedAt),
    titleEn: row.titleEn ?? row.titleFr ?? '(untitled)',
    titleFr: row.titleFr,
    closingAt: sourceTime(row.closingAt),
    statusEn: row.statusEn,
    noticeTypeEn: row.noticeTypeEn,
    noticeTypeFr: row.noticeTypeFr,
    noticeUrl: row.noticeUrlEn ?? row.noticeUrlFr ?? null,
    citation: citation('canadabuys-tender', row.referenceNumber + '~' + row.amendmentNumber,
      row.noticeUrlEn ?? row.noticeUrlFr ?? row.sourceUrl, row.publishedAt, 'en', receipt),
  });
}

function sortEditions(editions: Edition[]): { sorted: Edition[]; anomaly: boolean } {
  const sorted = [...editions].sort((a, b) => {
    const byDate = a.publishedAt.localeCompare(b.publishedAt);
    return byDate !== 0 ? byDate : amendmentOrder(a.amendmentNumber) - amendmentOrder(b.amendmentNumber);
  });
  let anomaly = false;
  for (let index = 1; index < sorted.length; index += 1) {
    if (amendmentOrder(sorted[index].amendmentNumber) < amendmentOrder(sorted[index - 1].amendmentNumber)) anomaly = true;
  }
  return { sorted, anomaly };
}

function changeId(chainId: string, kind: string, to: Edition, field: string): string {
  return chainId + ':' + kind + ':' + to.referenceNumber + ':' + to.amendmentNumber + ':' + field;
}

function localized(en: string | null, fr: string | null): { en: string | null; fr: string | null } {
  return { en, fr };
}

function diffEditions(chainId: string, from: Edition, to: Edition): ProcurementChange[] {
  const changes: ProcurementChange[] = [];
  const add = (kind: ProcurementChangeKind, field: ProcurementChange['field'], before: { en: string | null; fr: string | null } | null,
    after: { en: string | null; fr: string | null } | null, significance: ProcurementChange['significance'],
    summary: { en: string; fr: string }, deltaDays: number | null) => {
    changes.push(changeSchema.parse({
      changeId: changeId(chainId, kind, to, field),
      kind, field, before, after,
      changedAt: to.publishedAt,
      from: { referenceNumber: from.referenceNumber, amendmentNumber: from.amendmentNumber },
      to: { referenceNumber: to.referenceNumber, amendmentNumber: to.amendmentNumber },
      significance, deltaDays, provenance: 'publisher', summary, citation: to.citation,
    }));
  };

  if (from.closingAt !== to.closingAt) {
    const delta = from.closingAt && to.closingAt ? calendarDays(from.closingAt, to.closingAt) : null;
    const extended = delta != null && delta > 0;
    const shortened = delta != null && delta < 0;
    add('closing-date', 'closingAt', localized(from.closingAt, from.closingAt), localized(to.closingAt, to.closingAt),
      shortened ? 'high' : 'medium',
      extended
        ? { en: 'Closing date extended by ' + Math.abs(delta) + ' days', fr: 'Date de clôture reportée de ' + Math.abs(delta) + ' jours' }
        : shortened
          ? { en: 'Closing date moved earlier by ' + Math.abs(delta) + ' days', fr: 'Date de clôture avancée de ' + Math.abs(delta) + ' jours' }
          : { en: 'Closing date changed', fr: 'Date de clôture modifiée' },
      delta);
  }

  if (from.titleEn !== to.titleEn || from.titleFr !== to.titleFr) {
    const similarity = jaccard(from.titleEn, to.titleEn);
    const reTender = /re[- ]?tender|nouvelle sollicitation/i.test(to.titleEn + ' ' + (to.titleFr ?? ''));
    add(reTender ? 're-tender' : 'requirement', 'title', localized(from.titleEn, from.titleFr), localized(to.titleEn, to.titleFr),
      reTender || similarity < 0.6 ? 'high' : 'medium',
      reTender
        ? { en: 'Re-tendered under a new notice', fr: 'Nouvelle sollicitation publiée' }
        : { en: 'Requirement title changed', fr: 'Titre de l’exigence modifié' },
      null);
  }

  if (from.noticeTypeEn !== to.noticeTypeEn) {
    const toAcan = /advance contract award/i.test(to.noticeTypeEn ?? '');
    add('notice-type', 'noticeType', localized(from.noticeTypeEn, from.noticeTypeFr), localized(to.noticeTypeEn, to.noticeTypeFr),
      'high',
      toAcan
        ? { en: 'Notice reclassified as an advance contract award notice', fr: 'Avis reclassé en préavis d’adjudication de contrat' }
        : { en: 'Notice type changed', fr: 'Type d’avis modifié' },
      null);
  }

  if (from.statusEn !== to.statusEn) {
    const cancelled = /cancel/i.test(to.statusEn ?? '');
    add(cancelled ? 'cancellation' : 'status', 'status', localized(from.statusEn, null), localized(to.statusEn, null),
      cancelled ? 'high' : 'medium',
      cancelled
        ? { en: 'Notice cancelled', fr: 'Avis annulé' }
        : { en: 'Notice status changed', fr: 'Statut de l’avis modifié' },
      null);
  }

  if (from.noticeUrl !== to.noticeUrl) {
    add('status', 'noticeUrl', localized(from.noticeUrl, from.noticeUrl), localized(to.noticeUrl, to.noticeUrl), 'low',
      { en: 'Notice link changed', fr: 'Lien de l’avis modifié' }, null);
  }

  return changes;
}

function moneyFor(awards: AwardNoticeInput[], receipts: SourceReceipt[]): MoneySummary | null {
  if (!awards.length) return null;
  const contracts = new Map<string, { currency: string | null; amount: number; citation: Citation; rows: number }>();
  let unpriced = 0;
  for (const award of awards) {
    const contract = award.contractNumber?.trim();
    const value = numberOrNull(award.totalValue);
    const currency = normalizeCurrency(award.currency);
    if (!contract || value == null || !currency) { unpriced += 1; continue; }
    const receipt = receiptFor(receipts, award.sourceUrl);
    const key = contract + '|' + currency;
    const current = contracts.get(key);
    const cite = citation('canadabuys-award', award.referenceNumber + '~' + award.amendmentNumber,
      award.sourceUrl, award.publishedAt, 'en', receipt);
    if (!current) contracts.set(key, { currency, amount: value, citation: cite, rows: 1 });
    else {
      current.rows += 1;
      if (value > current.amount) { current.amount = value; current.citation = cite; }
    }
  }
  if (!contracts.size) {
    return moneySummarySchema.parse({
      rule: 'award-notice-total-contract-value-per-contract-max', values: [],
      unpricedContractCount: unpriced,
      note: { en: 'No priced award notice is available for this chain.', fr: 'Aucun avis d’attribution chiffré n’est disponible pour cette chaîne.' },
    });
  }
  const byCurrency = new Map<string, { amount: number; contractCount: number; shared: number; citation: Citation }>();
  for (const contract of contracts.values()) {
    const currency = contract.currency ?? 'CAD';
    const current = byCurrency.get(currency);
    const shared = contract.rows > 1 ? 1 : 0;
    if (!current) byCurrency.set(currency, { amount: contract.amount, contractCount: 1, shared, citation: contract.citation });
    else {
      current.amount += contract.amount;
      current.contractCount += 1;
      current.shared += shared;
    }
  }
  return moneySummarySchema.parse({
    rule: 'award-notice-total-contract-value-per-contract-max',
    values: [...byCurrency.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, value]) => ({
      currency, amount: Math.round(value.amount * 100) / 100, contractCount: value.contractCount,
      sharedContractRows: value.shared, citation: value.citation,
    })),
    unpricedContractCount: unpriced,
    note: {
      en: 'Award-notice value: the highest cumulative total published for each contract number, added across distinct contracts in this chain. Contract history and proactive disclosure are shown separately and are never added to this figure. Non-CAD values are not converted.',
      fr: 'Valeur des avis d’attribution : le total cumulatif le plus élevé publié pour chaque numéro de contrat, additionné pour les contrats distincts de cette chaîne. L’historique des contrats et la divulgation proactive sont présentés séparément et ne sont jamais additionnés à ce montant. Les valeurs en devises autres que le dollar canadien ne sont pas converties.',
    },
  });
}

function stageFor(latest: Edition | null, hasAward: boolean, asOf: string): ProcurementStage {
  if (!latest) return hasAward ? 'awarded' : 'unknown';
  if (/cancel/i.test(latest.statusEn ?? '')) return 'cancelled';
  const open = /^open$/i.test(latest.statusEn ?? '');
  const days = latest.closingAt ? calendarDays(asOf, latest.closingAt) : null;
  if (hasAward && !open) return 'awarded';
  if (days != null && days < 0) return hasAward ? 'awarded' : 'closed';
  if (/request for information/i.test(latest.noticeTypeEn ?? '')) return 'planned';
  if (open && days != null && days >= 0) return days <= 7 ? 'closing-soon' : 'open';
  if (hasAward) return 'awarded';
  return open ? 'open' : 'closed';
}

function isAcan(edition: Edition | null): boolean {
  return /advance contract award/i.test(edition?.noticeTypeEn ?? '');
}

function roleConflict(organizations: OrganizationRef[]): boolean {
  const authorities = new Set(organizations.filter(org => org.role === 'contracting-authority').map(org => org.id));
  return authorities.size > 1;
}

function actionVerdictFor(chain: {
  stage: ProcurementStage; editions: Edition[]; awards: Award[]; organizations: OrganizationRef[];
  diffState: ProcurementDiffState; observationState: ProcurementObservationState;
  coverage: { state: 'current' | 'stale' | 'partial'; asOf: string; notes: Array<{ en: string; fr: string }> };
}, asOf: string): ActionVerdict {
  const latest = chain.editions[0] ?? null;
  const award = [...chain.awards].sort((a, b) => (a.awardedAt ?? '').localeCompare(b.awardedAt ?? '')).at(-1) ?? null;
  const cite = latest?.citation ?? award?.citation;
  if (!cite) throw new Error('A chain without a citation cannot have an action verdict.');
  const basedOn = latest ? { referenceNumber: latest.referenceNumber, amendmentNumber: latest.amendmentNumber } : null;
  const caveats: Array<{ en: string; fr: string }> = [];

  if (chain.coverage.state === 'stale') {
    const observed = chain.coverage.asOf.slice(0, 10);
    caveats.push({
      en: 'The date below is from the ' + formatDate(observed, 'en') + ' snapshot; check the official notice before acting.',
      fr: 'La date ci-dessous provient de l’instantané du ' + formatDate(observed, 'fr') + '; vérifiez l’avis officiel avant d’agir.',
    });
  }
  if (roleConflict(chain.organizations)) {
    caveats.push({
      en: 'The contracting authority is disputed in the published records. Verify it before you submit.',
      fr: 'L’autorité contractante est contestée dans les documents publiés. Vérifiez-la avant de soumettre.',
    });
  }
  if (chain.observationState === 'not-observed-in-import') {
    caveats.push({
      en: 'This record was not observed in the latest import. That does not mean the buyer removed it; check the official notice.',
      fr: 'Ce document n’a pas été observé dans la dernière importation. Cela ne signifie pas que l’acheteur l’a retiré; vérifiez l’avis officiel.',
    });
  }

  if (chain.stage === 'cancelled') {
    const date = latest?.amendedAt ?? latest?.publishedAt ?? award?.awardedAt ?? asOf.slice(0, 10);
    return actionVerdictSchema.parse({
      verdict: 'no', action: 'none', deadlineKind: null, deadline: null, daysLeft: null,
      label: {
        en: 'No — cancelled ' + formatDate(date, 'en') + '. Don’t rely on it for a bid.',
        fr: 'Non — annulé le ' + formatDate(date, 'fr') + '. Ne vous en servez pas pour une soumission.',
      },
      caveats, citation: cite, basedOn,
    });
  }

  if (chain.stage === 'awarded') {
    const rawDate = award?.awardedAt ?? latest?.amendedAt ?? asOf.slice(0, 10);
    const future = Boolean(award?.awardedAt && award.awardedAt > asOf.slice(0, 10));
    const date = future ? (award?.citation.publishedAt ?? asOf.slice(0, 10)) : rawDate;
    if (future) {
      caveats.push({
        en: 'The published award date is after the snapshot date. The date below is the notice publication date; verify the award record.',
        fr: 'La date d’attribution publiée est postérieure à la date de l’instantané. La date ci-dessous est celle de la publication de l’avis; vérifiez le dossier d’attribution.',
      });
    }
    return actionVerdictSchema.parse({
      verdict: 'no', action: 'none', deadlineKind: null, deadline: null, daysLeft: null,
      label: {
        en: 'No action — awarded ' + formatDate(date, 'en') + '.',
        fr: 'Aucune action — attribué le ' + formatDate(date, 'fr') + '.',
      },
      caveats, citation: award?.citation ?? cite, basedOn,
    });
  }

  if (chain.stage === 'closed') {
    const date = latest?.closingAt ?? latest?.amendedAt ?? latest?.publishedAt ?? asOf.slice(0, 10);
    return actionVerdictSchema.parse({
      verdict: 'no', action: 'none', deadlineKind: 'closing', deadline: latest?.closingAt ?? null, daysLeft: null,
      label: {
        en: 'No — closed ' + formatDate(date, 'en') + '. This notice is no longer accepting bids.',
        fr: 'Non — fermé le ' + formatDate(date, 'fr') + '. Cet avis n’accepte plus de soumissions.',
      },
      caveats, citation: cite, basedOn,
    });
  }

  if (latest && isAcan(latest)) {
    const challenge = addDays(latest.publishedAt, 7);
    const days = calendarDays(asOf, challenge);
    if (days != null && days >= 0) {
      return actionVerdictSchema.parse({
        verdict: 'yes', action: 'challenge', deadlineKind: 'acan-challenge', deadline: challenge, daysLeft: days,
        label: {
          en: 'Yes — challenge by ' + formatDate(challenge, 'en') + '. ' + days + ' days left.',
          fr: 'Oui — contestation jusqu’au ' + formatDate(challenge, 'fr') + '. ' + days + ' jours restants.',
        },
        caveats, citation: cite, basedOn,
      });
    }
    return actionVerdictSchema.parse({
      verdict: 'no', action: 'none', deadlineKind: 'acan-challenge', deadline: challenge, daysLeft: days,
      label: {
        en: 'No — challenge window closed ' + formatDate(challenge, 'en') + '.',
        fr: 'Non — le délai de contestation a pris fin le ' + formatDate(challenge, 'fr') + '.',
      },
      caveats, citation: cite, basedOn,
    });
  }

  const openStage = chain.stage === 'open' || chain.stage === 'closing-soon' || chain.stage === 'planned';
  if (openStage && latest?.closingAt) {
    const days = calendarDays(asOf, latest.closingAt);
    const action: ProcurementAction = chain.stage === 'planned' ? 'respond' : 'bid';
    if (days != null && days >= 0) {
      if (chain.diffState === 'amendment-arrived-diff-unavailable') {
        caveats.unshift({
          en: 'An amendment arrived but a field-level diff is unavailable. Read the official amendment before you act.',
          fr: 'Une modification est arrivée, mais aucune différence par champ n’est disponible. Lisez la modification officielle avant d’agir.',
        });
        return actionVerdictSchema.parse({
          verdict: 'caution', action, deadlineKind: 'closing', deadline: latest.closingAt, daysLeft: days,
          label: {
            en: 'Act with caution — closes ' + formatDate(latest.closingAt, 'en') + '. ' + days + ' days left; diff unavailable.',
            fr: 'Agissez avec prudence — clôture le ' + formatDate(latest.closingAt, 'fr') + '. ' + days + ' jours restants; différence indisponible.',
          },
          caveats, citation: cite, basedOn,
        });
      }
      return actionVerdictSchema.parse({
        verdict: 'yes', action, deadlineKind: 'closing', deadline: latest.closingAt, daysLeft: days,
        label: {
          en: (action === 'respond' ? 'Yes — respond by ' : 'Yes — closes ') + formatDate(latest.closingAt, 'en') + '. ' + days + ' days left.',
          fr: (action === 'respond' ? 'Oui — répondez d’ici le ' : 'Oui — clôture le ') + formatDate(latest.closingAt, 'fr') + '. ' + days + ' jours restants.',
        },
        caveats, citation: cite, basedOn,
      });
    }
    return actionVerdictSchema.parse({
      verdict: 'no', action: 'none', deadlineKind: 'closing', deadline: latest.closingAt, daysLeft: days,
      label: {
        en: 'No — closed ' + formatDate(latest.closingAt, 'en') + '. This notice is no longer accepting bids.',
        fr: 'Non — fermé le ' + formatDate(latest.closingAt, 'fr') + '. Cet avis n’accepte plus de soumissions.',
      },
      caveats, citation: cite, basedOn,
    });
  }

  return actionVerdictSchema.parse({
    verdict: 'caution', action: 'none', deadlineKind: null, deadline: null, daysLeft: null,
    label: {
      en: 'Act with caution — no published deadline is available for this record.',
      fr: 'Agissez avec prudence — aucune échéance publiée n’est disponible pour cette fiche.',
    },
    caveats, citation: cite, basedOn,
  });
}

function diffStateFor(editions: Edition[], changes: ProcurementChange[]): ProcurementDiffState {
  if (editions.length <= 1) return 'first-edition';
  return changes.some(change => change.kind !== 'published' && change.kind !== 'award')
    ? 'available'
    : 'amendment-arrived-diff-unavailable';
}

function buildOne(group: Group, input: ChainInput, options: BuildOptions): ProcurementChain {
  const chainId = chainIdFor(group.solicitationNumber, group.referenceNumber);
  const editionsRaw = group.tenders.map(row => toEdition(row, input.receipts));
  const { sorted: chronological, anomaly } = sortEditions(editionsRaw);
  const latest = chronological.at(-1) ?? null;
  const editions = [...chronological].reverse();
  const changes: ProcurementChange[] = [];
  if (chronological.length) {
    const first = chronological[0];
    changes.push(changeSchema.parse({
      changeId: changeId(chainId, 'published', first, 'edition'),
      kind: 'published', field: 'edition', before: null, after: localized(first.titleEn, first.titleFr),
      changedAt: first.publishedAt, from: null,
      to: { referenceNumber: first.referenceNumber, amendmentNumber: first.amendmentNumber },
      significance: 'low', deltaDays: null, provenance: 'publisher',
      summary: { en: 'First published edition', fr: 'Première édition publiée' },
      citation: first.citation,
    }));
    for (let index = 1; index < chronological.length; index += 1) {
      changes.push(...diffEditions(chainId, chronological[index - 1], chronological[index]));
    }
  }

  const awards: Award[] = [];
  for (const row of group.awards) {
    const receipt = receiptFor(input.receipts, row.sourceUrl);
    awards.push(awardSchema.parse({
      contractNumber: row.contractNumber ?? row.referenceNumber,
      referenceNumber: row.referenceNumber,
      amendmentNumber: row.amendmentNumber,
      awardedAt: dateOnly(row.awardedAt),
      dateAnomaly: Boolean(dateOnly(row.awardedAt) && (dateOnly(row.awardedAt) ?? '') > options.asOf.slice(0, 10)),
      amount: numberOrNull(row.totalValue) ?? numberOrNull(row.amount),
      currency: normalizeCurrency(row.currency),
      citation: citation('canadabuys-award', row.referenceNumber + '~' + row.amendmentNumber,
        row.sourceUrl, row.publishedAt, 'en', receipt),
    }));
  }
  if (awards.length) {
    const latestAward = [...awards].sort((a, b) => (a.awardedAt ?? '').localeCompare(b.awardedAt ?? '')).at(-1);
    if (latestAward) {
      const awardedAt = latestAward.awardedAt ?? latestAward.citation.publishedAt ?? '1970-01-01';
      const changedAt = awardedAt > options.asOf.slice(0, 10)
        ? (latestAward.citation.publishedAt ?? options.asOf.slice(0, 10))
        : awardedAt;
      changes.push(changeSchema.parse({
        changeId: chainId + ':award:' + latestAward.contractNumber,
        kind: 'award', field: 'edition', before: null, after: localized(String(awards.length), String(awards.length)),
        changedAt,
        from: null, to: { referenceNumber: latestAward.referenceNumber, amendmentNumber: latestAward.amendmentNumber },
        significance: 'high', deltaDays: null, provenance: 'publisher',
        summary: {
          en: 'Award published for ' + awards.length + (awards.length === 1 ? ' contract' : ' contracts'),
          fr: 'Attribution publiée pour ' + awards.length + (awards.length === 1 ? ' contrat' : ' contrats'),
        },
        citation: latestAward.citation,
      }));
    }
  }

  const observation = input.observations?.[chainId] ?? { state: 'observed' as const };
  const observationNote = observation.note ?? (observation.state === 'not-observed-in-import' ? {
    en: 'This record was not observed in the latest import. That does not mean the buyer removed it.',
    fr: 'Ce document n’a pas été observé dans la dernière importation. Cela ne signifie pas que l’acheteur l’a retiré.',
  } : null);
  for (const correction of input.corrections ?? []) {
    if (correction.chainId === chainId) changes.push(changeSchema.parse({ ...correction.change, provenance: 'our-record' }));
  }

  changes.sort((a, b) => b.changedAt.localeCompare(a.changedAt) || a.changeId.localeCompare(b.changeId));
  const latestChange = changes.find(item => item.kind !== 'published' && item.provenance !== 'our-record')
    ?? changes.find(item => item.kind !== 'published')
    ?? changes[0] ?? null;
  const diffState = diffStateFor(chronological, changes.filter(change => change.provenance !== 'our-record'));

  const authorityCites = new Map<string, Citation>();
  for (const row of group.tenders) {
    const receipt = receiptFor(input.receipts, row.sourceUrl);
    authorityCites.set([row.authorityNameEn, row.authorityNameFr].join('|'),
      citation('canadabuys-tender', row.referenceNumber + '~' + row.amendmentNumber, row.sourceUrl, row.publishedAt, 'en', receipt));
  }
  for (const row of group.awards) {
    const receipt = receiptFor(input.receipts, row.sourceUrl);
    authorityCites.set([row.authorityNameEn, row.authorityNameFr].join('|'),
      citation('canadabuys-award', row.referenceNumber + '~' + row.amendmentNumber, row.sourceUrl, row.publishedAt, 'en', receipt));
  }

  const organizations: OrganizationRef[] = [];
  const addOrg = (ref: OrganizationRef | null) => {
    if (!ref) return;
    if (!organizations.some(item => item.role === ref.role && item.id === ref.id)) organizations.push(ref);
  };
  for (const [key, cite] of authorityCites) {
    const [en, fr] = key.split('|');
    addOrg(resolveOrg({ en: en || null, fr: fr || null }, 'contracting-authority', 'published-contracting-entity', cite, options.resolver));
  }
  const endUserCites = new Map<string, Citation>();
  for (const row of group.tenders) {
    const receipt = receiptFor(input.receipts, row.sourceUrl);
    const cite = citation('canadabuys-tender', row.referenceNumber + '~' + row.amendmentNumber, row.sourceUrl, row.publishedAt, 'en', receipt);
    for (let index = 0; index < Math.max(row.endUserNamesEn.length, row.endUserNamesFr.length); index += 1) {
      const en = row.endUserNamesEn[index] ?? row.endUserNamesFr[index] ?? '';
      const fr = row.endUserNamesFr[index] ?? null;
      if (en || fr) endUserCites.set([en, fr ?? ''].join('|'), cite);
    }
  }
  for (const [key, cite] of endUserCites) {
    const [en, fr] = key.split('|');
    const ref = resolveOrg({ en: en || null, fr: fr || null }, 'end-user', 'published-end-user', cite, options.resolver);
    addOrg(ref);
    addOrg({ ...ref, role: 'buyer', basis: 'derived-buyer' });
  }
  if (!organizations.length) {
    const cite = latest?.citation ?? awards[0]?.citation;
    if (cite) addOrg(resolveOrg({ en: null, fr: null }, 'contracting-authority', 'unresolved', cite, options.resolver));
  }

  const solicitationKey = normalizeSolicitation(group.solicitationNumber);
  const proactive = input.proactiveContracts
    .filter(row => {
      // A placeholder procurement id normalises to null. It must never match a
      // reference-only chain whose solicitation is also null: that is null === null,
      // not a published procurement identifier.
      if (!row.procurementId || !solicitationKey) return false;
      return normalizeSolicitation(row.procurementId) === solicitationKey;
    })
    .map(row => {
      const receipt = receiptFor(input.receipts, row.sourceUrl);
      return proactiveContractSchema.parse({
        referenceNumber: row.referenceNumber.trim() || 'unidentified-disclosure',
        procurementId: row.procurementId,
        vendorName: row.vendorName?.trim() || 'Unknown vendor',
        contractValue: numberOrNull(row.contractValue),
        originalValue: numberOrNull(row.originalValue),
        amendmentValue: signedNumberOrNull(row.amendmentValue),
        contractDate: dateOnly(row.contractDate),
        reportingPeriod: row.reportingPeriod?.trim() || 'Unknown period',
        descriptionEn: row.descriptionEn,
        descriptionFr: row.descriptionFr,
        citation: citation('proactive-disclosure', row.referenceNumber, row.sourceUrl, row.contractDate, 'en', receipt),
      });
    });

  const endUserTotal = group.tenders.length;
  const endUserCovered = group.tenders.filter(row => row.endUserNamesEn.some(Boolean) || row.endUserNamesFr.some(Boolean)).length;
  const observedAt = input.observedAt;
  // One threshold, one source (./stale). A divergent override is refused
  // rather than stored, so materialized coverage cannot drift from the
  // refresh receipt or the record copy.
  if (options.staleAfterHours !== undefined && options.staleAfterHours !== PROCUREMENT_STALE_AFTER_HOURS) {
    throw new Error('Procurement stale threshold must be the shared PROCUREMENT_STALE_AFTER_HOURS (' + PROCUREMENT_STALE_AFTER_HOURS + '), not ' + options.staleAfterHours + '.');
  }
  const staleAfterHours = PROCUREMENT_STALE_AFTER_HOURS;
  const age = procurementAgeHours(observedAt, options.asOf);
  // Stale iff age > 24h on the unrounded delta; exactly 24h is fresh.
  const state: ChainCoverage['state'] = isProcurementStale(observedAt, options.asOf) ? 'stale'
    : endUserCovered < endUserTotal || proactive.length < awards.length ? 'partial' : 'current';

  // The receipts this chain's own records cite. A materialization receipt set
  // is whole-of-government, so it cannot say which organization a chain is
  // about; this subset can.
  const usedSourceUrls = new Set<string>([
    ...editions.map(edition => edition.citation.receipt.sourceUrl),
    ...awards.map(award => award.citation.receipt.sourceUrl),
    ...proactive.map(row => row.citation.receipt.sourceUrl),
  ]);
  const usedSources = input.receipts.filter(receipt => usedSourceUrls.has(receipt.sourceUrl));

  const coverage = chainCoverageSchema.parse({
    asOf: options.asOf,
    ageHours: age,
    staleAfterHours,
    state,
    cadence: 'daily',
    sources: input.receipts,
    usedSources,
    sourcesProvenance: { scope: 'materialization', label: materializationSourcesLabel },
    fields: [
      {
        field: 'end-user', covered: endUserCovered, total: endUserTotal,
        note: {
          en: 'Published end-user organization is present on ' + endUserCovered + ' of ' + endUserTotal + ' tender editions in this chain.',
          fr: 'L’entité utilisatrice finale est publiée pour ' + endUserCovered + ' des ' + endUserTotal + ' éditions de cette chaîne.',
        },
      },
      {
        field: 'proactive-disclosure', covered: proactive.length, total: awards.length,
        note: {
          en: 'Proactive disclosure rows match ' + proactive.length + ' contract record(s) in this chain by procurement identifier. They are a separate view and are not added to award value.',
          fr: 'Les lignes de divulgation proactive correspondent à ' + proactive.length + ' contrat(s) de cette chaîne par identifiant d’approvisionnement. Elles constituent une vue distincte et ne sont pas additionnées à la valeur de l’attribution.',
        },
      },
    ],
    notes: [
      {
        en: 'Chain observed ' + observedAt + '. CanadaBuys publishes tender notices daily; the age shown is the age of this snapshot, not a live refresh.',
        fr: 'Chaîne observée le ' + observedAt + '. AchatsCanada publie les avis d’appel d’offres quotidiennement; l’âge indiqué est celui de cet instantané, et non d’une actualisation en direct.',
      },
      {
        en: 'Contract history from the consolidated CanadaBuys export is ' + input.contractHistoryState + ' for this chain. Award notices are the chain’s award record.',
        fr: 'L’historique des contrats de l’export consolidé d’AchatsCanada est « ' + input.contractHistoryState + ' » pour cette chaîne. Les avis d’attribution constituent le dossier d’attribution de la chaîne.',
      },
      {
        en: 'Closing times are shown exactly as published. The CanadaBuys export does not state a time zone, so the page does not convert them.',
        fr: 'Les heures de clôture sont affichées telles que publiées. L’export d’AchatsCanada n’indique pas de fuseau horaire; la page ne les convertit pas.',
      },
    ],
  });

  const money = moneyFor(group.awards, input.receipts);
  // The contract-history note names the organization carried by this chain
  // (authority first, then buyer), never a fixed department.
  const historyOrganization = organizations.find(org => org.role === 'contracting-authority')
    ?? organizations.find(org => org.role === 'buyer') ?? organizations[0] ?? null;
  const historyOrganizationEn = historyOrganization?.nameEn ?? 'the contracting authority';
  const historyOrganizationFr = historyOrganization?.nameFr ?? historyOrganization?.nameEn ?? 'l’autorité contractante';
  const contractHistory = contractHistorySchema.parse({
    state: proactive.length ? 'partial' : input.contractHistoryState,
    awardNoticeCount: awards.length,
    consolidatedHistoryState: input.contractHistoryState,
    proactive,
    note: {
      en: 'Award notices are the canonical award value for this chain. Proactive disclosure is a separate contract-level view. The consolidated contract-history export currently contains no ' + historyOrganizationEn + ' contract for these award numbers.',
      fr: 'Les avis d’attribution constituent la valeur d’attribution canonique de cette chaîne. La divulgation proactive est une vue distincte au niveau du contrat. L’export consolidé de l’historique des contrats ne contient actuellement aucun contrat rattaché à ' + historyOrganizationFr + ' pour ces numéros d’attribution.',
    },
  });

  const stage = stageFor(latest, awards.length > 0, options.asOf);
  const base = {
    chainId,
    solicitationNumber: group.solicitationNumber,
    title: { en: latest?.titleEn ?? group.awards[0]?.titleEn ?? '(untitled)', fr: latest?.titleFr ?? group.awards[0]?.titleFr ?? null },
    stage,
    closingAt: latest?.closingAt ?? null,
    daysToClose: latest?.closingAt ? calendarDays(options.asOf, latest.closingAt) : null,
    organizations,
    editions,
    changes,
    latestChange,
    diffState,
    editionOrderAnomaly: anomaly,
    observationState: observation.state,
    observationNote,
    awards,
    money,
    contractHistory,
    coverage,
  };
  return procurementChainSchema.parse({ ...base, actionVerdict: actionVerdictFor(base, options.asOf) });
}

export function buildProcurementChains(input: ChainInput, options: BuildOptions): ProcurementChain[] {
  return groupRows(input)
    .map(group => buildOne(group, input, options))
    .sort((a, b) => (b.latestChange?.changedAt ?? '').localeCompare(a.latestChange?.changedAt ?? '')
      || a.chainId.localeCompare(b.chainId));
}

/* -------------------------------------------------------------------------- */
/* Public page, digest, organization watch, brief                              */
/* -------------------------------------------------------------------------- */

/**
 * The organization a chain is read as: the buyer, else the signing authority,
 * else the first published party. Display surfaces label with this identity
 * instead of assuming a department.
 */
export function primaryOrganization(chain: ProcurementChain): OrganizationRef | null {
  return chain.organizations.find(org => org.role === 'buyer')
    ?? chain.organizations.find(org => org.role === 'contracting-authority')
    ?? chain.organizations[0]
    ?? null;
}

function buyerFor(chain: ProcurementChain): OrganizationRef {
  const buyer = primaryOrganization(chain);
  if (!buyer) throw new Error('A procurement chain must have at least one organization.');
  return buyer;
}

function slugFor(value: string) {
  return normalizeForSearch(value).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'unknown';
}

export function canonicalPath(chain: ProcurementChain, lang: 'en' | 'fr' = 'en'): string {
  return '/' + lang + '/record/' + encodeURIComponent(chain.chainId);
}

export function canonicalCitation(chain: ProcurementChain, lang: 'en' | 'fr' = 'en'): CanonicalCitation {
  return {
    path: canonicalPath(chain, lang),
    citationAnchors: chain.editions.map((edition, index) => ({
      anchor: '#c' + (index + 1),
      referenceNumber: edition.referenceNumber,
      amendmentNumber: edition.amendmentNumber,
      publishedAt: edition.publishedAt,
    })),
  };
}

export function toAlertLine(chain: ProcurementChain): AlertLine {
  const buyer = buyerFor(chain);
  return alertLineSchema.parse({
    access: 'gated',
    chainId: chain.chainId,
    title: chain.title,
    buyer: { en: buyer.nameEn, fr: buyer.nameFr },
    line: {
      en: buyer.nameEn + ' · ' + chain.title.en + ' — ' + chain.actionVerdict.label.en,
      fr: (buyer.nameFr ?? buyer.nameEn) + ' · ' + (chain.title.fr ?? chain.title.en) + ' — ' + chain.actionVerdict.label.fr,
    },
    action: chain.actionVerdict,
    url: canonicalPath(chain, 'en'),
  });
}

function latestObservedAt(candidates: ChainCoverage['sources']): string | null {
  let latest: string | null = null;
  let latestMs = -Infinity;
  for (const source of candidates) {
    const ms = Date.parse(source.observedAt);
    if (Number.isFinite(ms) && ms > latestMs) { latestMs = ms; latest = source.observedAt; }
  }
  return latest;
}

/**
 * The newest source observation behind a coverage block: what the data is
 * actually current through. Falls back to the stored asOf when no source
 * timestamp is usable, so the result is always a date the page can show.
 */
export function coverageDataThrough(coverage: Pick<ChainCoverage, 'sources' | 'usedSources' | 'asOf'>): string {
  // The chain's own evidence dates the page; the materialization set is only a
  // fallback for coverage stored before usedSources existed.
  return latestObservedAt(coverage.usedSources ?? coverage.sources)
    ?? latestObservedAt(coverage.sources)
    ?? coverage.asOf;
}

/** The oldest of several data-through dates: a set is only as current as its stalest member. */
export function oldestDataThrough(values: readonly string[]): string | null {
  let oldest: string | null = null;
  let oldestMs = Infinity;
  for (const value of values) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms) && ms < oldestMs) { oldestMs = ms; oldest = value; }
  }
  return oldest;
}

/**
 * Serve-time public coverage.
 *
 * Age and stale state are recomputed here from the stored source timestamps
 * (data-through = the latest public source observedAt, falling back to the
 * latest stored source, then the stored asOf) against serve-time `now`
 * (defaults to the current time). The stored ageHours/state/staleAfterHours
 * in coverage_json never override the recomputation, so a snapshot that was
 * fresh at materialization correctly turns stale as it ages, and an old
 * stored 36h/48h threshold cannot stick. Partial coverage is kept as a
 * separate signal: it is derived from the stored fields/state exactly as
 * recorded, so stale masks the *state* word but never the partial fields
 * (callers still list them), and a freshly-recomputed-fresh chain that was
 * partially covered at build surfaces as 'partial', not 'current'.
 */
export function publicCoverageFor(coverage: ChainCoverage, now: string | Date = new Date()): ChainCoverage {
  // FIN-16 applies to both lists: proactive disclosure is private validation
  // and is never public, whichever list carries it.
  const sources = coverage.sources.filter(source => source.collection !== 'federal-proactive-contracts');
  // A receipt is identified by its source URL, and the materialization list
  // carries the current observation of each. Reconcile the used subset against
  // it so a stored chain cannot claim fresher evidence than the receipts it
  // actually used (and a refreshed receipt refreshes both lists).
  const sourceByUrl = new Map(coverage.sources.map(source => [source.sourceUrl, source]));
  const usedSources = (coverage.usedSources ?? coverage.sources)
    .map(source => sourceByUrl.get(source.sourceUrl) ?? source)
    .filter(source => source.collection !== 'federal-proactive-contracts');
  const fields = coverage.fields.filter(field => field.field !== 'proactive-disclosure');
  const dataThrough = latestObservedAt(usedSources) ?? latestObservedAt(sources) ?? coverage.asOf;
  const partiallyCovered = coverage.state === 'partial' || coverage.fields.some(field => field.covered < field.total);
  const state: ChainCoverage['state'] = isProcurementStale(dataThrough, now) ? 'stale'
    : partiallyCovered ? 'partial' : 'current';
  return chainCoverageSchema.parse({
    ...coverage,
    sources,
    usedSources,
    // Old coverage stored no provenance: the public boundary states what the
    // materialization set is rather than letting it read as this chain's own.
    sourcesProvenance: coverage.sourcesProvenance
      ?? { scope: 'materialization', label: materializationSourcesLabel },
    fields,
    staleAfterHours: PROCUREMENT_STALE_AFTER_HOURS,
    ageHours: procurementAgeHours(dataThrough, now),
    state,
  });
}

export function publicContractHistoryFor(chain: ProcurementChain): ContractHistory {
  return contractHistorySchema.parse({
    ...chain.contractHistory,
    state: chain.contractHistory.consolidatedHistoryState,
    proactive: [],
    note: {
      en: 'Award notices are the public award record in M1. Proactive disclosure is private validation only and is not emitted.',
      fr: 'Les avis d’attribution constituent le dossier public d’attribution de la M1. La divulgation proactive sert uniquement à la validation privée et n’est pas diffusée.',
    },
  });
}

export function toChainPage(chain: ProcurementChain): ChainPage {
  const high = chain.changes.find(change => change.significance === 'high') ?? chain.latestChange;
  const headline = high
    ? { en: high.summary.en, fr: high.summary.fr }
    : { en: 'No change is recorded for this chain.', fr: 'Aucun changement n’est enregistré pour cette chaîne.' };
  // FIN-16 proactive disclosure is private validation only. The public page,
  // its coverage, and its embedded chain omit it; award notices remain the
  // public award record.
  const publicContractHistory = publicContractHistoryFor(chain);
  const publicChain = procurementChainSchema.parse({
    ...chain,
    contractHistory: publicContractHistory,
    coverage: publicCoverageFor(chain.coverage),
  });
  const citations = new Map<string, Citation>();
  for (const citationValue of [
    ...publicChain.editions.map(item => item.citation),
    ...publicChain.awards.map(item => item.citation),
    ...publicChain.changes.map(item => item.citation),
    ...publicChain.organizations.map(item => item.citation),
    publicChain.actionVerdict.citation,
  ]) citations.set(citationValue.source + '|' + citationValue.recordId, citationValue);
  return chainPageSchema.parse({
    contract: 'civicsignal.procurement.chain.v1',
    opening: 'changes',
    headline,
    actionVerdict: publicChain.actionVerdict,
    chain: publicChain,
    changePanel: {
      asOf: publicChain.coverage.asOf,
      state: publicChain.diffState,
      latest: publicChain.latestChange,
      changes: publicChain.changes,
      empty: { en: 'This chain has one published edition and no recorded change.', fr: 'Cette chaîne compte une seule édition publiée et aucun changement enregistré.' },
    },
    timeline: publicChain.editions,
    money: publicChain.money,
    contractHistory: publicContractHistory,
    coverage: publicChain.coverage,
    access: { record: 'public', metering: 'none', watch: 'gated', alerts: 'gated', organizationWatch: 'gated', briefCreation: 'gated', signInPath: '/sign-in' },
    canonical: canonicalCitation(chain),
    alert: toAlertLine(publicChain),
    citations: [...citations.values()],
  });
}

export function toChainListItem(chain: ProcurementChain, matchedRoles?: ProcurementRole[]): ChainListItem {
  const roles = matchedRoles?.length ? matchedRoles : [...new Set(chain.organizations.filter(org => org.role !== 'buyer').map(org => org.role))];
  return chainListItemSchema.parse({
    chainId: chain.chainId,
    title: chain.title,
    stage: chain.stage,
    closingAt: chain.closingAt,
    daysToClose: chain.daysToClose,
    matchedRoles: roles,
    organizations: chain.organizations,
    editionCount: chain.editions.length,
    changeCount: chain.changes.filter(change => change.kind !== 'published').length,
    diffState: chain.diffState,
    latestChange: chain.latestChange,
    actionVerdict: chain.actionVerdict,
    money: chain.money,
    coverageState: publicCoverageFor(chain.coverage).state,
  });
}

export type ChainListCriteria = {
  organizationId?: string;
  stage?: ProcurementStage;
  closingWithinDays?: number;
  changedSince?: string;
  actionable?: boolean;
  limit?: number;
  offset?: number;
};

export type ChainListResult = {
  items: ChainListItem[];
  total: number;
  nextOffset: number | null;
  asOf: string;
};

export function selectChains(chains: ProcurementChain[], criteria: ChainListCriteria = {}): ChainListResult {
  const limit = Math.min(Math.max(criteria.limit ?? 25, 1), 100);
  const offset = Math.max(criteria.offset ?? 0, 0);
  const matched = chains.filter(chain => {
    if (criteria.stage && chain.stage !== criteria.stage) return false;
    if (criteria.organizationId && !chain.organizations.some(org => org.id === criteria.organizationId)) return false;
    if (criteria.closingWithinDays != null) {
      if (chain.daysToClose == null || chain.daysToClose < 0 || chain.daysToClose > criteria.closingWithinDays) return false;
    }
    if (criteria.changedSince && (chain.latestChange?.changedAt ?? '') < criteria.changedSince) return false;
    if (criteria.actionable && chain.actionVerdict.verdict !== 'yes' && chain.actionVerdict.verdict !== 'caution') return false;
    return true;
  });
  const rank = (stage: ProcurementStage) => stage === 'closing-soon' ? 0 : stage === 'open' ? 1 : stage === 'planned' ? 2 : 3;
  const ordered = [...matched].sort((a, b) => rank(a.stage) - rank(b.stage)
    || (a.closingAt ?? '9999').localeCompare(b.closingAt ?? '9999')
    || (b.latestChange?.changedAt ?? '').localeCompare(a.latestChange?.changedAt ?? '')
    || a.chainId.localeCompare(b.chainId));
  const page = ordered.slice(offset, offset + limit).map(chain => toChainListItem(chain,
    criteria.organizationId
      ? [...new Set(chain.organizations.filter(org => org.id === criteria.organizationId && org.role !== 'buyer').map(org => org.role))]
      : undefined));
  return {
    items: page,
    total: matched.length,
    nextOffset: offset + page.length < matched.length ? offset + page.length : null,
    asOf: chains[0]?.coverage.asOf ?? new Date(0).toISOString(),
  };
}

export type OrganizationWatchOptions = {
  organizationId: string;
  kind?: 'organization' | 'branch';
  branchName?: string;
  label?: { en: string; fr: string | null };
  since?: string;
  limit?: number;
};

export function toOrganizationWatch(chains: ProcurementChain[], options: OrganizationWatchOptions): OrganizationWatchFeed {
  const kind = options.kind ?? 'organization';
  const since = options.since ?? addDays(chains[0]?.coverage.asOf ?? new Date().toISOString(), -7);
  const matching = chains.filter(chain => {
    if (!chain.organizations.some(org => org.id === options.organizationId)) return false;
    const branchName = options.branchName;
    if (kind === 'branch' && branchName) {
      return chain.organizations.some(org => org.role === 'end-user' && normalizeForSearch(org.nameEn).includes(normalizeForSearch(branchName)));
    }
    return true;
  });
  const events: OrganizationWatchEvent[] = [];
  for (const chain of matching) {
    const latest = chain.latestChange;
    if (!latest || latest.changedAt < since) continue;
    const event = watchEventFor(chain);
    events.push(organizationWatchEventSchema.parse({
      eventId: chain.chainId + ':' + event + ':' + latest.changedAt,
      chainId: chain.chainId,
      event,
      changedAt: latest.changedAt,
      title: chain.title,
      action: chain.actionVerdict,
      citation: latest.citation,
      url: canonicalPath(chain, 'en'),
    }));
  }
  events.sort((a, b) => b.changedAt.localeCompare(a.changedAt) || a.chainId.localeCompare(b.chainId));
  const limited = options.limit ? events.slice(0, options.limit) : events;
  const counts: Record<string, number> = {};
  for (const event of events) counts[event.event] = (counts[event.event] ?? 0) + 1;
  // The label is the identity the chains carry. An id is not a name: with no
  // identity in the data, say "Organization" rather than derive an acronym.
  const identity = chains.flatMap(chain => chain.organizations).find(org => org.id === options.organizationId) ?? null;
  const label = options.label ?? (identity
    ? { en: identity.nameEn, fr: identity.nameFr }
    : { en: 'Organization', fr: 'Organisation' });
  return organizationWatchFeedSchema.parse({
    contract: 'civicsignal.procurement.organization-watch.v1',
    access: 'gated',
    scope: { kind, organizationId: options.organizationId, label, branchName: options.branchName ?? null },
    asOf: chains[0]?.coverage.asOf ?? new Date(0).toISOString(),
    since,
    events: limited,
    counts,
  });
}

export const watchScopes = ['pursuit', 'organization'] as const;
export type WatchScope = typeof watchScopes[number];

export const watchEventSchema = z.enum(['new', 'changed', 'planned', 'acan', 'awarded']);
export type WatchEvent = z.infer<typeof watchEventSchema>;

function watchEventFor(chain: ProcurementChain): WatchEvent {
  const latest = chain.latestChange;
  if (isAcan(chain.editions[0] ?? null)) return 'acan';
  if (chain.stage === 'planned') return 'planned';
  if (latest?.kind === 'award') return 'awarded';
  return chain.editions.length <= 1 ? 'new' : 'changed';
}

export const watchViewItemSchema = z.strictObject({
  chainId: text,
  title: z.strictObject({ en: text, fr: optionalText }),
  event: watchEventSchema,
  changedAt: isoDate,
  unread: z.boolean(),
  action: actionVerdictSchema,
  citation: citationSchema,
  url: text,
});
export type WatchViewItem = z.infer<typeof watchViewItemSchema>;

/**
 * The watch row's display action.
 *
 * A terminal row stays in the ledger so the reader can see what changed, but it
 * must not carry an Act-by date or a countdown next to a "no" verdict. The label
 * is normalised to "No action — ..." so the row and the verdict agree.
 */
export function watchActionDisplay(action: ActionVerdict, lang: 'en' | 'fr', noAction: string) {
  if (action.verdict !== 'no') {
    return { label: action.label[lang], deadline: action.deadline, daysLeft: action.daysLeft };
  }
  const first = action.label[lang].split('. ')[0].replace(/\.$/u, '');
  const prefix = lang === 'fr' ? /^Non — /u : /^No — /u;
  return { label: first.replace(prefix, noAction + ' — ') + '.', deadline: null, daysLeft: null };
}

export const watchViewSchema = z.strictObject({
  contract: z.literal('civicsignal.procurement.watch.v1'),
  access: z.literal('gated'),
  defaultHome: z.literal(true),
  scope: z.enum(watchScopes),
  organizationId: text.nullable(),
  /** Display identity from the data (GEDS nameEn/nameFr), never a hardcoded department name. */
  organizationLabel: z.strictObject({ en: text, fr: optionalText }).nullable(),
  /** Watched chains for pursuit; organization chains in the window for organization watch. */
  watchedCount: z.number().int().nonnegative(),
  since: isoDate,
  reviewedAt: z.union([isoDate, isoDateTime]).nullable(),
  unreadCount: z.number().int().nonnegative(),
  items: z.array(watchViewItemSchema),
  counts: z.record(z.string(), z.number().int().nonnegative()),
});
export type WatchView = z.infer<typeof watchViewSchema>;

export type WatchViewOptions = {
  scope: WatchScope;
  organizationId?: string;
  since?: string;
  reviewedAt?: string | null;
  now?: string;
  limit?: number;
  unreadOnly?: boolean;
  watchedCount?: number;
};

/**
 * The watch view is the default home after sign-in. It is a since-last-visit
 * ledger, not a firehose: "Reviewed" moves the baseline to reviewedAt, and the
 * next view starts from there. Pursuit watch sorts by what needs action today;
 * organization watch defaults to this week.
 */
export function buildWatchView(chains: ProcurementChain[], options: WatchViewOptions): WatchView {
  const now = options.now ?? chains[0]?.coverage.asOf ?? new Date().toISOString();
  const reviewedAt = options.reviewedAt ?? null;
  const since = options.since ?? (reviewedAt ? reviewedAt.slice(0, 10) : (options.scope === 'pursuit' ? '0000-01-01' : addDays(now, -7)));
  const matching = chains.filter(chain => {
    if (options.organizationId && !chain.organizations.some(org => org.id === options.organizationId)) return false;
    return Boolean(chain.latestChange && chain.latestChange.changedAt >= since);
  });
  const items: WatchViewItem[] = matching.flatMap(chain => {
    const latest = chain.latestChange;
    if (!latest) return [];
    return [{
      chainId: chain.chainId,
      title: chain.title,
      event: watchEventFor(chain),
      changedAt: latest.changedAt,
      unread: reviewedAt ? latest.changedAt > reviewedAt : true,
      action: chain.actionVerdict,
      citation: latest.citation,
      url: canonicalPath(chain, 'en'),
    }];
  });
  const urgency = (item: WatchViewItem) => item.action.verdict === 'yes' ? 0
    : item.action.verdict === 'caution' ? 1
      : item.action.verdict === 'not-yet' ? 2 : 3;
  const visible = options.unreadOnly ? items.filter(item => item.unread) : items;
  const ordered = options.scope === 'pursuit'
    ? [...visible].sort((a, b) => urgency(a) - urgency(b)
      || (a.action.deadline ?? '9999').localeCompare(b.action.deadline ?? '9999')
      || b.changedAt.localeCompare(a.changedAt))
    : [...visible].sort((a, b) => b.changedAt.localeCompare(a.changedAt) || a.chainId.localeCompare(b.chainId));
  const limited = options.limit ? ordered.slice(0, options.limit) : ordered;
  const counts: Record<string, number> = {};
  for (const item of items) counts[item.event] = (counts[item.event] ?? 0) + 1;
  const organization = options.organizationId
    ? chains.flatMap(chain => chain.organizations).find(org => org.id === options.organizationId) ?? null
    : null;
  return watchViewSchema.parse({
    contract: 'civicsignal.procurement.watch.v1',
    access: 'gated',
    defaultHome: true,
    scope: options.scope,
    organizationId: options.organizationId ?? null,
    // The label is the GEDS identity carried by the chains. With no chain
    // there is no name to show, so say "Organization" rather than invent one.
    organizationLabel: options.organizationId
      ? organization
        ? { en: organization.nameEn, fr: organization.nameFr }
        : { en: 'Organization', fr: 'Organisation' }
      : null,
    watchedCount: options.watchedCount ?? chains.length,
    since,
    reviewedAt,
    unreadCount: items.filter(item => item.unread).length,
    items: limited,
    counts,
  });
}

export function buildCitedBrief(chains: ProcurementChain[], selection: BriefSelection, preparedAt: string): CitedBrief {
  const chosen = selection.chainIds.map(id => {
    const chain = chains.find(item => item.chainId === id);
    if (!chain) throw new Error('Brief chain not found: ' + id);
    return chain;
  });
  const entries = chosen.map(chain => ({ chain, coverage: publicCoverageFor(chain.coverage, preparedAt) }));
  const sources = new Map<string, SourceReceipt>();
  // The brief's receipts are what its chains actually used, not the whole
  // materialization's set: a PSPC brief must not list the DND export.
  for (const { coverage } of entries) {
    for (const source of coverage.usedSources ?? coverage.sources) sources.set(source.sourceUrl, source);
  }
  // asOf is data-through, never the preparation clock: a brief about a stale
  // chain must say how old its evidence is, not imply it was checked now. The
  // oldest chain wins because the brief is only as current as its stalest part.
  const asOf = oldestDataThrough(entries.map(({ coverage }) => coverageDataThrough(coverage))) ?? preparedAt;
  const brief = citedBriefSchema.parse({
    contract: 'civicsignal.procurement.brief.v1',
    briefId: selection.briefId,
    title: selection.title,
    preparedBy: selection.preparedBy,
    preparedAt,
    asOf,
    access: 'public',
    url: '/en/brief/' + selection.briefId,
    chains: entries.map(({ chain, coverage }) => {
      const organization = primaryOrganization(chain);
      return {
        chainId: chain.chainId,
        title: chain.title,
        organization: organization ? { id: organization.id, nameEn: organization.nameEn, nameFr: organization.nameFr } : null,
        action: chain.actionVerdict,
        latestChange: chain.latestChange,
        citations: chain.editions.map(edition => edition.citation).concat(chain.awards.map(award => award.citation)),
        url: canonicalPath(chain, 'en'),
        coverage,
      };
    }),
    sources: [...sources.values()],
  });
  return brief;
}

export type ProcurementInput = ChainInput;
