/**
 * Hosted consolidation for the daily procurement refresh: CanadaBuys CSV
 * sources -> ChainInput rows. Mirrors scripts/canadabuys-procurement-links.py
 * field maps and scripts/build-procurement-dnd-fixture.py DND filters.
 * Publisher date strings are retained verbatim after validation, exactly
 * as the Python lane does.
 */
import type {
  AwardNoticeInput, OrganizationIdentity, OrganizationResolver, ProactiveRowInput, TenderNoticeInput,
} from '../../src/procurement/chain';

export const ORIGIN = 'https://canadabuys.canada.ca/opendata/pub';
export const PROACTIVE_URL = 'https://open.canada.ca/data/dataset/d8f85d91-7dec-4fd1-8055-483b77225d8b/resource/fac950c0-00d5-4ec1-a4d3-9cbebf98a305/download/contracts.csv';

const TENDER_FIELDS = {
  referenceNumber: 'referenceNumber-numeroReference',
  amendmentNumber: 'amendmentNumber-numeroModification',
  solicitationNumber: 'solicitationNumber-numeroSollicitation',
  titleEn: 'title-titre-eng',
  titleFr: 'title-titre-fra',
  publishedAt: 'publicationDate-datePublication',
  closingAt: 'tenderClosingDate-appelOffresDateCloture',
  amendedAt: 'amendmentDate-dateModification',
  statusEn: 'tenderStatus-appelOffresStatut-eng',
  statusFr: 'tenderStatus-appelOffresStatut-fra',
  authorityNameEn: 'contractingEntityName-nomEntitContractante-eng',
  authorityNameFr: 'contractingEntityName-nomEntitContractante-fra',
  noticeTypeEn: 'noticeType-avisType-eng',
  noticeTypeFr: 'noticeType-avisType-fra',
  noticeUrlEn: 'noticeURL-URLavis-eng',
  noticeUrlFr: 'noticeURL-URLavis-fra',
} as const;

const AWARD_FIELDS = {
  referenceNumber: 'referenceNumber-numeroReference',
  amendmentNumber: 'amendmentNumber-numeroModification',
  solicitationNumber: 'solicitationNumber-numeroSollicitation',
  titleEn: 'title-titre-eng',
  titleFr: 'title-titre-fra',
  publishedAt: 'publicationDate-datePublication',
  authorityNameEn: 'contractingEntityName-nomEntitContractante-eng',
  authorityNameFr: 'contractingEntityName-nomEntitContractante-fra',
  awardedAt: 'contractAwardDate-dateAttributionContrat',
  contractNumber: 'contractNumber-numeroContrat',
  totalValue: 'totalContractValue-valeurTotaleContrat',
  amount: 'contractAmount-montantContrat',
  currency: 'contractCurrency-contratMonnaie',
} as const;

export const END_USER_EN = 'endUserEntitiesName-nomEntitesUtilisateurFinal-eng';
export const END_USER_FR = 'endUserEntitiesName-nomEntitesUtilisateurFinal-fra';
export const ISSUING_EN = TENDER_FIELDS.authorityNameEn;

export function isDnd(name: string | null | undefined): boolean {
  return Boolean(name) && (name as string).includes('National Defence') || Boolean(name?.includes('Défense nationale'));
}

/**
 * Organizations this refresh builds chains for. The CROSSWALK carries more
 * organizations, but accepting one is a product decision
 * (docs/product/procurement/DECISIONS.md), not a side effect of a name being
 * resolvable. DND first, PSPC second.
 */
export const ACCEPTED_ORG_IDS = ['org:dnd', 'org:pspc'] as const;
export type AcceptedOrgId = (typeof ACCEPTED_ORG_IDS)[number];
const ACCEPTED: ReadonlySet<string> = new Set(ACCEPTED_ORG_IDS);

/**
 * Resolve a published organization name to an accepted organization id.
 * DND keeps its legacy substring match first, so the DND selection does not
 * change; every other name goes through the CROSSWALK resolver, which is the
 * source of truth for organization names.
 */
export function acceptedOrg(
  name: { en: string | null; fr: string | null },
  resolver: OrganizationResolver,
): AcceptedOrgId | null {
  if (isDnd(name.en) || isDnd(name.fr)) return 'org:dnd';
  const identity = resolver(name);
  if (!identity || !ACCEPTED.has(identity.id)) return null;
  return identity.id as AcceptedOrgId;
}

export function splitNames(value: string | null | undefined): string[] {
  if (!value) return [];
  return value.split('/').map(part => part.trim()).filter(part => part.length > 0);
}

function cell(row: Record<string, string>, column: string): string | null {
  const value = row[column]?.trim();
  return value ? value : null;
}

const TIME_PATTERN = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

export function validateTime(value: string | null, field: string): string | null {
  if (value === null) return null;
  if (!TIME_PATTERN.test(value) || Number.isNaN(Date.parse(value))) {
    throw new Error('Invalid CanadaBuys date ' + field + ': ' + value);
  }
  return value;
}

export function assertIdentity(referenceNumber: string | null, amendmentNumber: string | null, seen: Set<string>, sourceUrl: string): void {
  if (!referenceNumber || !amendmentNumber) throw new Error('Missing CanadaBuys notice identity in ' + sourceUrl);
  const key = referenceNumber + '\n' + amendmentNumber;
  if (seen.has(key)) throw new Error('Duplicate CanadaBuys identity ' + referenceNumber + '/' + amendmentNumber + ' in ' + sourceUrl);
  seen.add(key);
}

type EndUsers = { en: string[]; fr: string[] };

export function endUsersOf(row: Record<string, string>): EndUsers {
  return { en: splitNames(cell(row, END_USER_EN)), fr: splitNames(cell(row, END_USER_FR)) };
}

export function mapTenderRow(row: Record<string, string>, sourceUrl: string, endUsers: EndUsers): TenderNoticeInput {
  return {
    referenceNumber: cell(row, TENDER_FIELDS.referenceNumber) ?? '',
    amendmentNumber: cell(row, TENDER_FIELDS.amendmentNumber) ?? '',
    solicitationNumber: cell(row, TENDER_FIELDS.solicitationNumber),
    titleEn: cell(row, TENDER_FIELDS.titleEn),
    titleFr: cell(row, TENDER_FIELDS.titleFr),
    publishedAt: validateTime(cell(row, TENDER_FIELDS.publishedAt), 'publishedAt'),
    closingAt: validateTime(cell(row, TENDER_FIELDS.closingAt), 'closingAt'),
    amendedAt: validateTime(cell(row, TENDER_FIELDS.amendedAt), 'amendedAt'),
    statusEn: cell(row, TENDER_FIELDS.statusEn),
    statusFr: cell(row, TENDER_FIELDS.statusFr),
    authorityNameEn: cell(row, TENDER_FIELDS.authorityNameEn),
    authorityNameFr: cell(row, TENDER_FIELDS.authorityNameFr),
    noticeTypeEn: cell(row, TENDER_FIELDS.noticeTypeEn),
    noticeTypeFr: cell(row, TENDER_FIELDS.noticeTypeFr),
    noticeUrlEn: cell(row, TENDER_FIELDS.noticeUrlEn),
    noticeUrlFr: cell(row, TENDER_FIELDS.noticeUrlFr),
    sourceUrl,
    endUserNamesEn: endUsers.en,
    endUserNamesFr: endUsers.fr,
  };
}

export function mapAwardRow(row: Record<string, string>, sourceUrl: string): AwardNoticeInput {
  return {
    referenceNumber: cell(row, AWARD_FIELDS.referenceNumber) ?? '',
    amendmentNumber: cell(row, AWARD_FIELDS.amendmentNumber) ?? '',
    solicitationNumber: cell(row, AWARD_FIELDS.solicitationNumber),
    titleEn: cell(row, AWARD_FIELDS.titleEn),
    titleFr: cell(row, AWARD_FIELDS.titleFr),
    publishedAt: validateTime(cell(row, AWARD_FIELDS.publishedAt), 'publishedAt'),
    awardedAt: validateTime(cell(row, AWARD_FIELDS.awardedAt), 'awardedAt'),
    contractNumber: cell(row, AWARD_FIELDS.contractNumber),
    totalValue: cell(row, AWARD_FIELDS.totalValue),
    amount: cell(row, AWARD_FIELDS.amount),
    currency: cell(row, AWARD_FIELDS.currency),
    authorityNameEn: cell(row, AWARD_FIELDS.authorityNameEn),
    authorityNameFr: cell(row, AWARD_FIELDS.authorityNameFr),
    sourceUrl,
  };
}

export function mapProactiveRow(row: Record<string, string>): ProactiveRowInput {
  return {
    referenceNumber: cell(row, 'reference_number') ?? '',
    procurementId: cell(row, 'procurement_id'),
    vendorName: cell(row, 'vendor_name'),
    contractValue: cell(row, 'contract_value'),
    originalValue: cell(row, 'original_value'),
    amendmentValue: cell(row, 'amendment_value'),
    contractDate: cell(row, 'contract_date'),
    reportingPeriod: cell(row, 'reporting_period'),
    descriptionEn: cell(row, 'description_en'),
    descriptionFr: cell(row, 'description_fr'),
    sourceUrl: PROACTIVE_URL,
  };
}

export function keepTender(
  row: Record<string, string>, endUsers: EndUsers, awardSolicitations: ReadonlySet<string>,
  resolver: OrganizationResolver,
): boolean {
  if (acceptedOrg({ en: cell(row, ISSUING_EN), fr: cell(row, TENDER_FIELDS.authorityNameFr) }, resolver)) return true;
  if (endUsers.en.some(name => acceptedOrg({ en: name, fr: null }, resolver))
    || endUsers.fr.some(name => acceptedOrg({ en: null, fr: name }, resolver))) return true;
  const solicitation = cell(row, TENDER_FIELDS.solicitationNumber);
  return solicitation !== null && awardSolicitations.has(solicitation);
}

export function keepAward(row: Record<string, string>, resolver: OrganizationResolver): boolean {
  return acceptedOrg({ en: cell(row, AWARD_FIELDS.authorityNameEn), fr: cell(row, AWARD_FIELDS.authorityNameFr) }, resolver) !== null;
}

/**
 * Proactive owner_org codes observed in the live contracts CSV on 2026-12-09
 * (curl the PROACTIVE_URL, then parse owner_org/owner_org_title):
 *   dnd-mdn     -> "National Defence | Défense nationale"
 *   pwgsc-tpsgc -> "Public Services and Procurement Canada | Services publics et Approvisionnement Canada"
 * PSPC publishes under that single code. ssc-spc is Shared Services Canada
 * (org:ssc in the CROSSWALK) and is deliberately not accepted.
 */
export const PROACTIVE_OWNER_ORGS: Readonly<Record<string, AcceptedOrgId>> = {
  'dnd-mdn': 'org:dnd',
  'pwgsc-tpsgc': 'org:pspc',
};

export function keepProactive(row: Record<string, string>, wantedSolicitations: ReadonlySet<string>): boolean {
  const org = PROACTIVE_OWNER_ORGS[row['owner_org'] ?? ''];
  if (!org || !ACCEPTED.has(org)) return false;
  const procurementId = cell(row, 'procurement_id');
  return procurementId !== null && wantedSolicitations.has(procurementId);
}

/** Streaming CSV reader: quoted fields, escaped quotes, CRLF, embedded
 * newlines. Yields header-keyed records; skips blank lines. */
export async function* csvRows(stream: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, string>> {
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8');
  let headers: string[] | null = null;
  let field = '';
  let row: string[] = [];
  let inQuotes = false;
  let afterQuote = false;
  const emit = (): Record<string, string> | null => {
    row.push(field);
    field = '';
    const cells = row;
    row = [];
    if (cells.length === 1 && cells[0] === '') return null;
    if (!headers) {
      headers = cells.map((name, index) => index === 0 ? name.replace(/^\uFEFF/, '') : name);
      return null;
    }
    const record: Record<string, string> = {};
    headers.forEach((header, index) => { record[header] = cells[index] ?? ''; });
    return record;
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const text = decoder.decode(value, { stream: true });
    for (const ch of text) {
      if (afterQuote) {
        afterQuote = false;
        if (ch === '"') { field += '"'; continue; }
        inQuotes = false;
        // fall through: ch is a delimiter handled below
      }
      if (inQuotes) {
        if (ch === '"') { afterQuote = true; continue; }
        field += ch;
        continue;
      }
      if (ch === '"' && field.length === 0) { inQuotes = true; continue; }
      if (ch === ',') { row.push(field); field = ''; continue; }
      if (ch === '\n') { const rec = emit(); if (rec) yield rec; continue; }
      if (ch === '\r') continue;
      field += ch;
    }
  }
  const tail = decoder.decode();
  if (tail.length > 0) {
    for (const ch of tail) {
      if (ch === '\n') { const rec = emit(); if (rec) yield rec; }
      else if (ch !== '\r') field += ch;
    }
  }
  const last = emit();
  if (last) yield last;
}

export type CrosswalkEntry = { id: string; nameEn: string; nameFr: string | null; names: string[] };

export const CROSSWALK: CrosswalkEntry[] = [
  { id: 'org:dnd', nameEn: 'Department of National Defence', nameFr: 'Ministère de la Défense nationale',
    names: ['Department of National Defence (DND)', 'Department of National Defence', 'National Defence',
      'National Defence Canada', 'Department of National Defence Headquarters', 'National Defence Headquarters',
      'Department of National Defense', 'Department Of National Defence',
      'Ministère de la Défense nationale (MDN)', 'Ministère de la Défense nationale'] },
  { id: 'org:pspc', nameEn: 'Department of Public Works and Government Services', nameFr: 'Ministère des Travaux publics et des Services gouvernementaux',
    names: ['Department of Public Works and Government Services (PSPC)', 'Public Works and Government Services Canada',
      'Department of Public Works and Government Services', 'Ministère des Travaux publics et des Services gouvernementaux (SPAC)'] },
  { id: 'org:dfo', nameEn: 'Department of Fisheries and Oceans', nameFr: 'Ministère des Pêches et des Océans',
    names: ['Department of Fisheries and Oceans (DFO)', 'Fisheries and Oceans Canada', 'Fisheries and Oceans Canada, Canadian Coast Guard',
      'Ministère des Pêches et des Océans (MPO)'] },
  { id: 'org:ccg', nameEn: 'Canadian Coast Guard', nameFr: 'Garde côtière canadienne',
    names: ['Canadian Coast Guard (CCG)', 'Canadian Coast Guard', 'Garde côtière canadienne (GCC)'] },
  { id: 'org:ssc', nameEn: 'Shared Services Canada', nameFr: 'Services partagés Canada',
    names: ['Shared Services Canada', 'Services partagés Canada'] },
];

function orgKey(value: string | null | undefined): string {
  return value ? value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') : '';
}

export function resolverFrom(crosswalk: CrosswalkEntry[]): OrganizationResolver {
  const index = new Map<string, OrganizationIdentity>();
  for (const org of crosswalk) {
    const identity = { id: org.id, nameEn: org.nameEn, nameFr: org.nameFr };
    for (const name of [org.nameEn, org.nameFr, ...org.names]) {
      const k = orgKey(name);
      if (k) index.set(k, identity);
    }
  }
  return (name) => index.get(orgKey(name.en)) ?? index.get(orgKey(name.fr)) ?? null;
}

export function fiscalYearLabel(date: Date): string {
  const year = date.getUTCFullYear();
  return date.getUTCMonth() >= 3 ? year + '-' + (year + 1) : (year - 1) + '-' + year;
}

export function tenderSourceUrls(now: Date): string[] {
  const currentStart = Number(fiscalYearLabel(now).split('-')[0]);
  const urls: string[] = [];
  for (let year = 2022; year <= currentStart; year += 1) {
    urls.push(ORIGIN + '/' + year + '-' + (year + 1) + '-TenderNotice-AvisAppelOffres.csv');
  }
  urls.push(ORIGIN + '/newTenderNotice-nouvelAvisAppelOffres.csv');
  urls.push(ORIGIN + '/openTenderNotice-ouvertAvisAppelOffres.csv');
  return urls;
}

export function awardSourceUrl(now: Date): string {
  return ORIGIN + '/' + fiscalYearLabel(now) + '-awardNotice-avisAttribution.csv';
}

export type SourceMeta = { sourceUrl: string; sha256: string; bytes: number; rowsKept: number; origin?: string };

export interface InventoryRecordLike {
  referenceNumber?: string | null;
  amendmentNumber?: string | null;
  solicitationNumber?: string | null;
  titleEn?: string | null;
  titleFr?: string | null;
  publishedAt?: string | null;
  closingAt?: string | null;
  amendedAt?: string | null;
  statusEn?: string | null;
  statusFr?: string | null;
  issuingOrganizationEn?: string | null;
  issuingOrganizationFr?: string | null;
  noticeTypeEn?: string | null;
  noticeTypeFr?: string | null;
  noticeUrlEn?: string | null;
  noticeUrlFr?: string | null;
  sourceUrl?: string | null;
}

function textOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function keepInventoryRecord(
  record: InventoryRecordLike, endUsers: EndUsers, awardSolicitations: ReadonlySet<string>,
  resolver: OrganizationResolver,
): boolean {
  if (acceptedOrg({ en: textOrNull(record.issuingOrganizationEn), fr: textOrNull(record.issuingOrganizationFr) }, resolver)) return true;
  if (endUsers.en.some(name => acceptedOrg({ en: name, fr: null }, resolver))
    || endUsers.fr.some(name => acceptedOrg({ en: null, fr: name }, resolver))) return true;
  const solicitation = textOrNull(record.solicitationNumber);
  return solicitation !== null && awardSolicitations.has(solicitation);
}

export function mapInventoryRecord(record: InventoryRecordLike, endUsers: EndUsers): TenderNoticeInput {
  if (!record.sourceUrl) throw new Error('Inventory record missing sourceUrl');
  return {
    referenceNumber: textOrNull(record.referenceNumber) ?? '',
    amendmentNumber: textOrNull(record.amendmentNumber) ?? '',
    solicitationNumber: textOrNull(record.solicitationNumber),
    titleEn: textOrNull(record.titleEn),
    titleFr: textOrNull(record.titleFr),
    publishedAt: validateTime(textOrNull(record.publishedAt), 'publishedAt'),
    closingAt: validateTime(textOrNull(record.closingAt), 'closingAt'),
    amendedAt: validateTime(textOrNull(record.amendedAt), 'amendedAt'),
    statusEn: textOrNull(record.statusEn),
    statusFr: textOrNull(record.statusFr),
    authorityNameEn: textOrNull(record.issuingOrganizationEn),
    authorityNameFr: textOrNull(record.issuingOrganizationFr),
    noticeTypeEn: textOrNull(record.noticeTypeEn),
    noticeTypeFr: textOrNull(record.noticeTypeFr),
    noticeUrlEn: textOrNull(record.noticeUrlEn),
    noticeUrlFr: textOrNull(record.noticeUrlFr),
    sourceUrl: record.sourceUrl,
    endUserNamesEn: endUsers.en,
    endUserNamesFr: endUsers.fr,
  };
}