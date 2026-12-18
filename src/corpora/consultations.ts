import { z } from 'zod';
import { parseCsvText } from '../csv';
import { normalizeForSearch } from '../text';

export const CONSULTATION_SOURCE = 'canada';
export const CONSULTATION_LICENCE = 'Open Government Licence – Canada';
export const CONSULTATION_LICENCE_URL = 'https://open.canada.ca/en/open-government-licence-canada';
export const CONSULTATION_DATASET_URL = 'https://open.canada.ca/data/en/dataset/7c03f039-3753-4093-af60-74b0f7b2385d';

/** D-08 required OGL – Canada attribution statement, shared by the feed and saved evidence. */
export const CONSULTATION_ATTRIBUTIONS = {
  en: `Contains information licensed under the Open Government Licence – Canada. Source: Government of Canada Open Dialogue – Consultations catalogue (Open Government Portal, Privy Council Office). Metadata only; not the official version and not endorsed by the Government of Canada. Licence: ${CONSULTATION_LICENCE_URL}; dataset: ${CONSULTATION_DATASET_URL}. Publisher-stated title, issuer, status, dates where published (day precision) and official profile link; descriptions, outcome reports, participation notices and submissions are not included; consult the official notice for full details.`,
  fr: `Contains information licensed under the Open Government Licence – Canada. Source : Gouvernement du Canada, catalogue Dialogue ouvert – Consultations (Portail du gouvernement ouvert, Bureau du Conseil privé). Métadonnées seulement; version non officielle et non approuvée par le gouvernement du Canada. Licence : ${CONSULTATION_LICENCE_URL}; ensemble de données : ${CONSULTATION_DATASET_URL}. Titre, émetteur, état, dates publiées (précision au jour) et lien officiel du profil indiqués par la source; les descriptions, rapports de résultats, avis de participation et mémoires ne sont pas inclus; consultez l’avis officiel pour tous les détails.`,
} as const;

export function consultationAttribution(language: 'en' | 'fr'): string {
  return CONSULTATION_ATTRIBUTIONS[language];
}

export function consultationLicenceMetadata(language: 'en' | 'fr') {
  return {
    attribution: consultationAttribution(language),
    licence: CONSULTATION_LICENCE,
    licenceUrl: CONSULTATION_LICENCE_URL,
    datasetUrl: CONSULTATION_DATASET_URL,
  };
}

export const ConsultationLanguageSchema = z.enum(['en', 'fr']);
export const ConsultationStateSchema = z.enum(['open', 'planned', 'closed', 'unknown']);
export const ConsultationStatusCodeSchema = z.string().regex(/^[A-Z]{1,3}$/);
export const ConsultationLabelSchema = z.strictObject({ en: z.string(), fr: z.string() });

const consultationUrl = z.url({ protocol: /^https?$/ });
export const ConsultationLinkSchema = z.strictObject({
  published: z.string(),
  url: consultationUrl.nullable(),
  kind: z.enum(['official', 'third-party-wrapper', 'missing', 'unparsable']),
  unwrapped: consultationUrl.nullable(),
});

export const ConsultationEditionSchema = z.strictObject({
  language: ConsultationLanguageSchema,
  title: z.string().min(1),
  description: z.string().nullable(),
  profile: ConsultationLinkSchema,
  reportUrl: ConsultationLinkSchema.nullable(),
});

const ConsultationCodeLabelSchema = z.strictObject({
  code: ConsultationStatusCodeSchema,
  label: ConsultationLabelSchema,
  inferred: z.boolean(),
});

const ConsultationDateRangeSchema = z.strictObject({
  start: z.iso.date().nullable(),
  end: z.iso.date().nullable(),
});

const ConsultationCodeEntrySchema = z.strictObject({
  code: z.string(),
  label: ConsultationLabelSchema.nullable(),
});

export const ConsultationFactsSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9.-]+_[A-Za-z0-9.-]+$/),
  source: z.literal(CONSULTATION_SOURCE),
  registrationNumber: z.string(),
  ownerOrg: z.string(),
  institution: ConsultationLabelSchema,
  statusCode: ConsultationStatusCodeSchema,
  status: ConsultationCodeLabelSchema,
  editions: z.strictObject({
    en: ConsultationEditionSchema,
    fr: ConsultationEditionSchema,
  }),
  dates: ConsultationDateRangeSchema,
  stateAtObservation: ConsultationStateSchema,
  statusAgreesWithDates: z.boolean().nullable(),
  subjects: z.array(ConsultationCodeEntrySchema),
  partnerDepartments: z.array(ConsultationCodeEntrySchema),
  reportAvailableOnline: z.boolean().nullable(),
});

export const ConsultationRecordSchema = ConsultationFactsSchema.extend({
  firstObservedAt: z.iso.datetime({ offset: true }),
  lastObservedAt: z.iso.datetime({ offset: true }),
  revision: z.number().int().nonnegative(),
  removedAt: z.iso.datetime({ offset: true }).nullable()
    .describe('When a later full catalogue no longer listed this consultation.'),
});

/**
 * D-08 metadata-only fields. Descriptions, report links, participation notices
 * and submissions are deliberately absent from every public response schema.
 */
const metadataHttpsUrl = z.url({ protocol: /^https$/ });
export const ConsultationRightsSchema = z.strictObject({
  attribution: z.string().trim().min(1),
  licence: z.string().trim().min(1),
  licenceUrl: metadataHttpsUrl,
  datasetUrl: metadataHttpsUrl,
  conditions: z.array(z.string().trim().min(1)).min(1),
  metadataOnly: z.literal(true),
});
export const ConsultationMetadataEditionSchema = z.strictObject({
  language: ConsultationLanguageSchema,
  title: z.string().min(1),
  officialUrl: metadataHttpsUrl,
  sourceLinkKind: z.enum(['official', 'third-party-wrapper', 'missing', 'unparsable']),
  sourceLinkGap: z.boolean(),
});
export const consultationMetadataIdPattern = /^[a-z0-9.-]+_[A-Za-z0-9.-]+$/u;
export const consultationSourceLinkKinds = ['official', 'third-party-wrapper', 'missing', 'unparsable'] as const;
export type ConsultationSourceLinkKind = typeof consultationSourceLinkKinds[number];

export function isSafeConsultationHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 1500) return false;
  if (!/^https:\/\/[^/?#@]+(?:[/?#]|$)/iu.test(value) || /[\s\p{Cc}\p{Cf}\\]/u.test(value)) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
  } catch { return false; }
}

export function consultationSourceLinkIsValid(link: {
  officialUrl: string; sourceLinkKind: string; sourceLinkGap: boolean;
}): boolean {
  if (!isSafeConsultationHttpsUrl(link.officialUrl)) return false;
  if (link.sourceLinkKind === 'official') return link.sourceLinkGap === false;
  return link.sourceLinkGap === true
    && (consultationSourceLinkKinds as readonly string[]).includes(link.sourceLinkKind)
    && link.officialUrl === CONSULTATION_DATASET_URL;
}

/** Strict metadata-only consultation fields carried on workspace feed records. */
export const ConsultationFeedMetadataSchema = z.strictObject({
  id: z.string().min(1).max(500).regex(consultationMetadataIdPattern),
  ownerOrg: z.string().min(1).max(200),
  registrationNumber: z.string().min(1).max(100),
  language: ConsultationLanguageSchema,
  title: z.string().min(1).max(500),
  issuer: z.string().min(1).max(300),
  statusCode: ConsultationStatusCodeSchema,
  status: z.string().min(1).max(200),
  startDate: z.iso.date().nullable(),
  endDate: z.iso.date().nullable(),
  officialUrl: z.string().min(1).max(1500).refine(isSafeConsultationHttpsUrl),
  sourceLinkKind: z.enum(consultationSourceLinkKinds),
  sourceLinkGap: z.boolean(),
  observedAt: z.iso.datetime({ offset: true }),
  revision: z.number().int().nonnegative(),
  firstObservedAt: z.iso.datetime({ offset: true }),
}).superRefine((metadata, context) => {
  if (!consultationSourceLinkIsValid(metadata)) {
    context.addIssue({ code: 'custom', path: ['officialUrl'],
      message: 'Consultation metadata requires an official HTTPS profile link or the gap-flagged portal dataset fallback.' });
  }
});

export type ConsultationFeedMetadata = z.infer<typeof ConsultationFeedMetadataSchema>;

export const ConsultationMetadataRecordSchema = z.strictObject({
  id: ConsultationFactsSchema.shape.id,
  source: z.literal(CONSULTATION_SOURCE),
  registrationNumber: z.string(),
  ownerOrg: z.string(),
  institution: ConsultationLabelSchema,
  statusCode: ConsultationStatusCodeSchema,
  status: ConsultationCodeLabelSchema,
  editions: z.strictObject({
    en: ConsultationMetadataEditionSchema,
    fr: ConsultationMetadataEditionSchema,
  }),
  dates: ConsultationDateRangeSchema,
  stateAtObservation: ConsultationStateSchema,
  statusAgreesWithDates: z.boolean().nullable(),
  subjects: z.array(ConsultationCodeEntrySchema),
  partnerDepartments: z.array(ConsultationCodeEntrySchema),
  firstObservedAt: z.iso.datetime({ offset: true }),
  lastObservedAt: z.iso.datetime({ offset: true }),
  revision: z.number().int().nonnegative(),
  removedAt: z.iso.datetime({ offset: true }).nullable(),
});

export const ConsultationRevisionSchema = z.strictObject({
  observedAt: z.iso.datetime({ offset: true }),
  revision: z.number().int().nonnegative(),
  event: z.enum(['added', 'changed', 'removed']),
  changedFields: z.array(z.string()),
});

export const ConsultationSearchItemSchema = z.strictObject({
  id: ConsultationFactsSchema.shape.id,
  registrationNumber: z.string(),
  ownerOrg: z.string(),
  institution: ConsultationLabelSchema,
  language: ConsultationLanguageSchema,
  title: z.string().min(1),
  officialUrl: metadataHttpsUrl,
  sourceLinkKind: z.enum(['official', 'third-party-wrapper', 'missing', 'unparsable']),
  sourceLinkGap: z.boolean(),
  dates: ConsultationDateRangeSchema,
  state: ConsultationStateSchema,
  statusCode: ConsultationStatusCodeSchema,
  status: ConsultationCodeLabelSchema,
  editions: z.array(ConsultationLanguageSchema),
});

export const ConsultationSearchResponseSchema = z.strictObject({
  source: z.literal(CONSULTATION_SOURCE),
  observedAt: z.iso.datetime({ offset: true }),
  asOf: z.iso.datetime({ offset: true }),
  rights: ConsultationRightsSchema,
  items: z.array(ConsultationSearchItemSchema),
  nextOffset: z.number().int().nonnegative().nullable(),
});

export const ConsultationLookupResponseSchema = z.strictObject({
  source: z.literal(CONSULTATION_SOURCE),
  observedAt: z.iso.datetime({ offset: true }),
  asOf: z.iso.datetime({ offset: true }),
  rights: ConsultationRightsSchema,
  item: ConsultationMetadataRecordSchema.nullable(),
  revisions: z.array(ConsultationRevisionSchema),
});

export const ConsultationCoverageSchema = z.strictObject({
  source: z.literal(CONSULTATION_SOURCE),
  observedAt: z.iso.datetime({ offset: true }),
  rights: ConsultationRightsSchema,
  csvSha256: z.string(),
  schemaSha256: z.string(),
  counts: z.strictObject({
    total: z.number().int().nonnegative(),
    byState: z.strictObject({
      open: z.number().int().nonnegative(),
      planned: z.number().int().nonnegative(),
      closed: z.number().int().nonnegative(),
      unknown: z.number().int().nonnegative(),
    }),
    statusCodes: z.record(z.string(), z.number().int().nonnegative()),
    removed: z.number().int().nonnegative()
      .describe('Records absent from the latest full catalogue; still retrievable with their history.'),
    stale: z.number().int().nonnegative()
      .describe('Records last observed before the current catalogue observation.'),
  }),
  editions: z.strictObject({
    missingDescriptionFr: z.number().int().nonnegative(),
    missingTitleFr: z.number().int().nonnegative(),
    profileLinkKinds: z.strictObject({
      official: z.number().int().nonnegative(),
      'third-party-wrapper': z.number().int().nonnegative(),
      missing: z.number().int().nonnegative(),
      unparsable: z.number().int().nonnegative(),
    }),
  }),
  reports: z.strictObject({ available: z.number().int().nonnegative() }),
  revisions: z.strictObject({ total: z.number().int().nonnegative() }),
});

export type ConsultationLanguage = z.infer<typeof ConsultationLanguageSchema>;
export type ConsultationState = z.infer<typeof ConsultationStateSchema>;
export type ConsultationLabel = z.infer<typeof ConsultationLabelSchema>;
export type ConsultationLink = z.infer<typeof ConsultationLinkSchema>;
export type ConsultationEdition = z.infer<typeof ConsultationEditionSchema>;
export type ConsultationFacts = z.infer<typeof ConsultationFactsSchema>;
export type ConsultationRecord = z.infer<typeof ConsultationRecordSchema>;
export type ConsultationRevision = z.infer<typeof ConsultationRevisionSchema>;
export type ConsultationSearchItem = z.infer<typeof ConsultationSearchItemSchema>;
export type ConsultationSearchResponse = z.infer<typeof ConsultationSearchResponseSchema>;
export type ConsultationLookupResponse = z.infer<typeof ConsultationLookupResponseSchema>;
export type ConsultationMetadataEdition = z.infer<typeof ConsultationMetadataEditionSchema>;
export type ConsultationMetadataRecord = z.infer<typeof ConsultationMetadataRecordSchema>;
export type ConsultationRights = z.infer<typeof ConsultationRightsSchema>;
export type ConsultationCoverage = z.infer<typeof ConsultationCoverageSchema>;

export interface ConsultationDictionary {
  subjects: Map<string, ConsultationLabel>;
  partnerDepartments: Map<string, ConsultationLabel>;
  statusLabels: Map<string, ConsultationLabel>;
}

/**
 * The composite identity, with the publisher's case kept in the registration.
 *
 * The source repeats numbers across departments, and one department published
 * `c-ISC0016` and `c-isc0016` as separate consultations. Lowercasing the
 * registration merged them, so only the owner is normalised here.
 */
export function consultationId(ownerOrg: string, registrationNumber: string): string {
  const owner = ownerOrg.toLowerCase().replace(/[^a-z0-9.-]/g, '-');
  const registration = registrationNumber.replace(/[^A-Za-z0-9.-]/g, '-');
  return `${owner}_${registration}`;
}

export function parseConsultationCsv(text: string): { header: string[]; rows: Record<string, string>[] } {
  const [header = [], ...values] = parseCsvText(text);
  const names = header.map((name) => name.trim());
  const rows = values.map((fields) => Object.fromEntries(
    names.map((name, index) => [name, fields[index] ?? '']),
  ));
  return { header: names, rows };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function choicesFor(schema: unknown, fieldId: string): Map<string, ConsultationLabel> {
  if (!isObject(schema) || !Array.isArray(schema.resources)) return new Map();
  for (const resource of schema.resources) {
    if (!isObject(resource) || resource.resource_name !== 'consultations' || !Array.isArray(resource.fields)) continue;
    for (const field of resource.fields) {
      if (!isObject(field) || field.id !== fieldId || !isObject(field.choices)) continue;
      const labels = new Map<string, ConsultationLabel>();
      for (const [code, choice] of Object.entries(field.choices)) {
        if (isObject(choice) && typeof choice.en === 'string' && typeof choice.fr === 'string') {
          labels.set(code, { en: choice.en, fr: choice.fr });
        }
      }
      return labels;
    }
  }
  return new Map();
}

export function readConsultationDictionary(schema: unknown): ConsultationDictionary {
  return {
    subjects: choicesFor(schema, 'subjects'),
    partnerDepartments: choicesFor(schema, 'partner_departments'),
    statusLabels: choicesFor(schema, 'status'),
  };
}

function normalizedHttpUrl(value: string): string | null {
  let candidate = value.trim();
  if (!/^[a-z][a-z\d+.-]*:/i.test(candidate)) {
    if (!/^[a-z\d.-]+(?::\d+)?(?:\/|$)/i.test(candidate)) return null;
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function consultationLink(raw: string | undefined): ConsultationLink {
  const published = (raw ?? '').trim();
  if (!published || /^(?:n\/?a)$/i.test(published)) {
    return { published, url: null, kind: 'missing', unwrapped: null };
  }
  const normalized = normalizedHttpUrl(published);
  if (!normalized) return { published, url: null, kind: 'unparsable', unwrapped: null };

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return { published, url: null, kind: 'unparsable', unwrapped: null };
  }
  if (parsed.hostname.toLowerCase().endsWith('.safelinks.protection.outlook.com')) {
    const target = parsed.searchParams.get('url');
    const unwrapped = target ? normalizedHttpUrl(target) : null;
    return { published, url: unwrapped, kind: 'third-party-wrapper', unwrapped };
  }
  return { published, url: normalized, kind: 'official', unwrapped: null };
}

function rowDate(value: string | undefined): string | null {
  const date = (value ?? '').trim();
  return z.iso.date().safeParse(date).success ? date : null;
}

function codeList(value: string | undefined, labels: Map<string, ConsultationLabel>) {
  return (value ?? '').split(',').map((code) => code.trim()).filter(Boolean)
    .map((code) => ({ code, label: labels.get(code) ?? null }));
}

function statusLabel(code: string, dictionary: ConsultationDictionary): { label: ConsultationLabel; inferred: boolean } {
  const found = dictionary.statusLabels.get(code);
  if (found) return { label: found, inferred: false };
  if (code === 'C') return { label: { en: 'Closed', fr: 'Fermée' }, inferred: true };
  return { label: { en: code, fr: code }, inferred: true };
}

function splitInstitution(value: string): ConsultationLabel {
  const separator = value.indexOf(' | ');
  if (separator < 0) return { en: value.trim(), fr: value.trim() };
  return {
    en: value.slice(0, separator).trim(),
    fr: value.slice(separator + 3).trim(),
  };
}

export function stateAsOf(
  dates: { start: string | null; end: string | null },
  asOf: string,
): { state: ConsultationState; basis: 'dates' | 'missing-dates' } {
  if (!dates.start || !dates.end) return { state: 'unknown', basis: 'missing-dates' };
  const instant = Date.parse(asOf);
  const start = Date.parse(`${dates.start}T00:00:00.000Z`);
  const end = Date.parse(`${dates.end}T23:59:59.999Z`);
  if (instant < start) return { state: 'planned', basis: 'dates' };
  if (instant > end) return { state: 'closed', basis: 'dates' };
  return { state: 'open', basis: 'dates' };
}

export function statusAgrees(code: string, state: ConsultationState): boolean | null {
  const expected: Record<string, ConsultationState> = { O: 'open', P: 'planned', C: 'closed' };
  return Object.hasOwn(expected, code) ? expected[code] === state : null;
}

function reportOnline(value: string | undefined): boolean | null {
  const flag = (value ?? '').trim();
  if (flag === 'Y') return true;
  if (flag === 'N') return false;
  return null;
}

function reportLink(value: string | undefined): ConsultationLink | null {
  const published = (value ?? '').trim();
  return published ? consultationLink(published) : null;
}

function editionFor(
  language: ConsultationLanguage,
  title: string,
  description: string | null,
  profile: ConsultationLink,
  reportUrl: ConsultationLink | null,
): ConsultationEdition {
  return { language, title, description, profile, reportUrl };
}

function searchable(title: string, description: string | null): string {
  return normalizeForSearch(`${title} ${description ?? ''}`);
}

export function consultationFromRow(
  row: Record<string, string>,
  dictionary: ConsultationDictionary,
  observedAt: string,
): { facts: ConsultationFacts; searchText: { en: string; fr: string } } {
  const registrationNumber = row.registration_number?.trim() ?? '';
  const ownerOrg = row.owner_org?.trim() ?? '';
  const statusCode = row.status?.trim() ?? '';
  const englishTitle = row.title_en?.trim() ?? '';
  const frenchTitle = row.title_fr?.trim() ?? '';
  const englishDescription = row.description_en?.trim() || null;
  const frenchDescription = row.description_fr?.trim() || null;
  const dates = { start: rowDate(row.start_date), end: rowDate(row.end_date) };
  const atObservation = stateAsOf(dates, observedAt);
  const facts = ConsultationFactsSchema.parse({
    id: consultationId(ownerOrg, registrationNumber),
    source: CONSULTATION_SOURCE,
    registrationNumber,
    ownerOrg,
    institution: splitInstitution(row.owner_org_title ?? ''),
    statusCode,
    status: { code: statusCode, ...statusLabel(statusCode, dictionary) },
    editions: {
      en: editionFor('en', englishTitle, englishDescription,
        consultationLink(row.profile_page_en), reportLink(row.report_link_en)),
      fr: editionFor('fr', frenchTitle, frenchDescription,
        consultationLink(row.profile_page_fr), reportLink(row.report_link_fr)),
    },
    dates,
    stateAtObservation: atObservation.state,
    statusAgreesWithDates: statusAgrees(statusCode, atObservation.state),
    subjects: codeList(row.subjects, dictionary.subjects),
    partnerDepartments: codeList(row.partner_departments, dictionary.partnerDepartments),
    reportAvailableOnline: reportOnline(row.report_available_online),
  });
  return {
    facts,
    searchText: {
      en: searchable(englishTitle, englishDescription),
      fr: searchable(frenchTitle, frenchDescription),
    },
  };
}

export function consultationMetadataLink(profile: ConsultationLink): {
  officialUrl: string; sourceLinkKind: ConsultationLink['kind']; sourceLinkGap: boolean;
} {
  if (profile.kind === 'official' && profile.url) {
    try {
      const parsed = new URL(profile.url);
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
        return { officialUrl: profile.url, sourceLinkKind: profile.kind, sourceLinkGap: false };
      }
    } catch { /* Fall through to the portal citation with a visible gap flag. */ }
  }
  return { officialUrl: CONSULTATION_DATASET_URL, sourceLinkKind: profile.kind, sourceLinkGap: true };
}

export function consultationMetadataEdition(
  language: ConsultationLanguage,
  edition: ConsultationEdition,
): ConsultationMetadataEdition {
  return ConsultationMetadataEditionSchema.parse({
    language,
    title: edition.title,
    ...consultationMetadataLink(edition.profile),
  });
}

export function consultationMetadataRecord(
  facts: ConsultationFacts,
  record: {
    firstObservedAt: string; lastObservedAt: string; revision: number; removedAt: string | null;
  },
): ConsultationMetadataRecord {
  return ConsultationMetadataRecordSchema.parse({
    id: facts.id,
    source: facts.source,
    registrationNumber: facts.registrationNumber,
    ownerOrg: facts.ownerOrg,
    institution: facts.institution,
    statusCode: facts.statusCode,
    status: facts.status,
    editions: {
      en: consultationMetadataEdition('en', facts.editions.en),
      fr: consultationMetadataEdition('fr', facts.editions.fr),
    },
    dates: facts.dates,
    stateAtObservation: facts.stateAtObservation,
    statusAgreesWithDates: facts.statusAgreesWithDates,
    subjects: facts.subjects,
    partnerDepartments: facts.partnerDepartments,
    firstObservedAt: record.firstObservedAt,
    lastObservedAt: record.lastObservedAt,
    revision: record.revision,
    removedAt: record.removedAt,
  });
}

export interface ConsultationSearchMetadata {
  id: string;
  registrationNumber: string;
  ownerOrg: string;
  institution: ConsultationLabel;
  status: { label: ConsultationLabel };
  statusCode: string;
  editions: { en: { title: string }; fr: { title: string } };
  subjects: Array<{ code: string; label: ConsultationLabel | null }>;
  partnerDepartments: Array<{ code: string; label: ConsultationLabel | null }>;
}

/** Search only allowed metadata; descriptions are never part of the haystack. */
export function consultationMetadataSearchText(facts: ConsultationSearchMetadata, language: ConsultationLanguage): string {
  const edition = facts.editions[language];
  const subjectText = facts.subjects.flatMap(subject => [subject.code, subject.label?.[language] ?? '']);
  const partnerText = facts.partnerDepartments.flatMap(entry => [entry.code, entry.label?.[language] ?? '']);
  return normalizeForSearch([
    facts.id,
    facts.registrationNumber,
    facts.ownerOrg,
    edition.title,
    facts.institution[language],
    facts.status.label[language],
    facts.statusCode,
    ...subjectText,
    ...partnerText,
  ].filter(Boolean).join(' '));
}

const metadataChangedField = /^(?:id|registrationNumber|ownerOrg|institution(?:\.(?:en|fr))?|statusCode|status\.(?:code|inferred)|status\.label\.(?:en|fr)|dates\.(?:start|end)|subjects|partnerDepartments|editions\.(?:en|fr)\.(?:title|profile\.(?:kind|url)))$/;

export function isMetadataChangedField(field: string): boolean {
  return metadataChangedField.test(field);
}

export function filterMetadataChangedFields(fields: string[]): string[] {
  return fields.filter(isMetadataChangedField);
}
