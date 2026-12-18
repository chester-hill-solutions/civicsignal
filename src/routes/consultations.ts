import { z } from 'zod';
import { AccessError } from '../access';
import {
  CONSULTATION_SOURCE, ConsultationCoverageSchema, ConsultationFactsSchema, ConsultationLanguageSchema,
  ConsultationLookupResponseSchema, ConsultationRevisionSchema, ConsultationSearchItemSchema,
  ConsultationSearchResponseSchema, ConsultationStateSchema, consultationMetadataLink, consultationMetadataRecord,
  consultationMetadataSearchText, filterMetadataChangedFields, stateAsOf,
} from '../corpora/consultations';
import { assertMetadataOnlyResponse, consultationRights } from '../corpora/metadata-scope';
import { CONSULTATIONS_CANADA } from '../corpora/policies';
import { RequestInputError } from '../http';
import { normalizeForSearch } from '../text';
import type { Env } from '../types';

export const CONSULTATIONS_API_PATH = '/api/consultations';
export const CONSULTATIONS_OPENAPI_PATH = `${CONSULTATIONS_API_PATH}/openapi.json`;

const pageNumber = z.string().regex(/^\d{1,9}$/).transform(Number);
const asOfValue = z.string().refine((value) =>
  z.iso.date().safeParse(value).success || z.iso.datetime({ offset: true }).safeParse(value).success,
  'Expected an ISO date or instant.',
);
const asOfField = asOfValue.optional();

export const ConsultationSearchQuery = z.strictObject({
  query: z.string().trim().min(1).max(256),
  language: ConsultationLanguageSchema,
  state: ConsultationStateSchema.optional(),
  institution: z.string().trim().min(1).max(100).optional(),
  subject: z.string().trim().min(1).max(100).optional(),
  asOf: asOfField,
  limit: pageNumber.pipe(z.number().int().min(1).max(100)).default(20),
  offset: pageNumber.default(0),
});
export const ConsultationLookupQuery = z.strictObject({ asOf: asOfField });
export const ConsultationCoverageQuery = z.strictObject({
  institution: z.string().trim().min(1).max(100).optional(),
  asOf: asOfField,
});

type SearchInput = z.output<typeof ConsultationSearchQuery>;
type Language = z.infer<typeof ConsultationLanguageSchema>;

function args<T>(params: URLSearchParams, schema: z.ZodType<T>, name: string): T {
  const raw = Object.fromEntries(params);
  if (Object.keys(raw).length !== params.size) throw new RequestInputError('Supply each parameter once.');
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new RequestInputError(`Invalid consultation ${name} parameters.`);
  return parsed.data;
}

function instant(value?: string): string {
  if (!value) return new Date().toISOString();
  const date = z.iso.date().safeParse(value).success ? `${value}T00:00:00.000Z` : value;
  const parsed = new Date(date);
  if (!Number.isFinite(parsed.getTime())) throw new RequestInputError('Expected an ISO date or instant.');
  return parsed.toISOString();
}

function json(value: unknown): unknown {
  return typeof value === 'string' ? JSON.parse(value) as unknown : value;
}

function nonNegativeInt(value: unknown, field: string): number {
  const parsed = z.number().int().nonnegative().safeParse(value);
  if (!parsed.success) throw new Error(`Consultation ${field} is missing or invalid.`);
  return parsed.data;
}

function catalogue(db: D1Database) {
  return db.prepare(`SELECT source, observed_at AS observedAt, revision, csv_sha256 AS csvSha256,
    schema_sha256 AS schemaSha256 FROM consultations_catalogues WHERE source=?`).bind(CONSULTATION_SOURCE);
}

function requireCatalogue(row: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!row) throw new AccessError('UNSUPPORTED_COVERAGE', 'No published consultation catalogue.', 501);
  return row;
}

const consultationCatalogueSchema = z.object({
  observedAt: z.iso.datetime({ offset: true }),
  revision: z.string().min(1),
  csvSha256: z.string().min(1),
  schemaSha256: z.string().min(1),
});
function catalogueMeta(row: Record<string, unknown> | undefined) {
  return consultationCatalogueSchema.parse(requireCatalogue(row));
}

/** Shared read of the catalogue head used by the consultations API and workspace feed. */
export async function readConsultationCatalogueMeta(db: D1Database) {
  return requireCatalogue((await catalogue(db).first<Record<string, unknown>>()) ?? undefined);
}

const profileKind = z.enum(['official', 'third-party-wrapper', 'missing', 'unparsable']);
const codeEntries = z.array(z.strictObject({
  code: z.string(),
  label: z.strictObject({ en: z.string(), fr: z.string() }).nullable(),
}));
const searchRowSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9.-]+_[A-Za-z0-9.-]+$/),
  ownerOrg: z.string().min(1),
  registrationNumber: z.string().min(1),
  statusCode: z.string().regex(/^[A-Z]{1,3}$/),
  statusLabelEn: z.string().min(1),
  statusLabelFr: z.string().min(1),
  statusInferred: z.union([z.boolean(), z.number().int().min(0).max(1)]).transform(Boolean),
  startDate: z.iso.date().nullable(),
  endDate: z.iso.date().nullable(),
  titleEn: z.string().min(1),
  titleFr: z.string().min(1),
  profileKindEn: profileKind,
  profileUrlEn: z.string().nullable(),
  profileKindFr: profileKind,
  profileUrlFr: z.string().nullable(),
  institutionEn: z.string().min(1),
  institutionFr: z.string().min(1),
  subjectsJson: z.string(),
  partnerDepartmentsJson: z.string(),
});

const stateSql = `CASE
    WHEN start_date IS NULL OR end_date IS NULL THEN 'unknown'
    WHEN ? < (start_date || 'T00:00:00.000Z') THEN 'planned'
    WHEN ? > (end_date || 'T23:59:59.999Z') THEN 'closed'
    ELSE 'open' END`;

async function search(db: D1Database, input: SearchInput, asOf: string) {
  const metaResult = await catalogue(db).first<Record<string, unknown>>();
  const meta = catalogueMeta(metaResult ?? undefined);
  const clauses = ['removed_at IS NULL'];
  const bindings: string[] = [];
  if (input.institution) { clauses.push('owner_org=?'); bindings.push(input.institution); }
  if (input.subject) {
    clauses.push(`EXISTS (SELECT 1 FROM json_each(facts_json, '$.subjects') subject
      WHERE json_extract(subject.value, '$.code')=?)`);
    bindings.push(input.subject);
  }
  const statement = db.prepare(`SELECT id, owner_org AS ownerOrg, registration_number AS registrationNumber,
      status_code AS statusCode,
      json_extract(facts_json, '$.status.label.en') AS statusLabelEn,
      json_extract(facts_json, '$.status.label.fr') AS statusLabelFr,
      json_extract(facts_json, '$.status.inferred') AS statusInferred,
      start_date AS startDate, end_date AS endDate,
      json_extract(facts_json, '$.editions.en.title') AS titleEn,
      json_extract(facts_json, '$.editions.fr.title') AS titleFr,
      json_extract(facts_json, '$.editions.en.profile.kind') AS profileKindEn,
      json_extract(facts_json, '$.editions.en.profile.url') AS profileUrlEn,
      json_extract(facts_json, '$.editions.fr.profile.kind') AS profileKindFr,
      json_extract(facts_json, '$.editions.fr.profile.url') AS profileUrlFr,
      json_extract(facts_json, '$.institution.en') AS institutionEn,
      json_extract(facts_json, '$.institution.fr') AS institutionFr,
      json_extract(facts_json, '$.subjects') AS subjectsJson,
      json_extract(facts_json, '$.partnerDepartments') AS partnerDepartmentsJson
    FROM consultations_records WHERE ${clauses.join(' AND ')}
    ORDER BY start_date DESC, id`);
  const rows = await (bindings.length ? statement.bind(...bindings) : statement)
    .all<Record<string, unknown>>();
  const needle = normalizeForSearch(input.query);
  const ranked = rows.results.map(raw => {
    const row = searchRowSchema.parse(raw);
    const subjects = codeEntries.parse(json(row.subjectsJson));
    const partnerDepartments = codeEntries.parse(json(row.partnerDepartmentsJson));
    const title = input.language === 'en' ? row.titleEn : row.titleFr;
    const titleMatch = normalizeForSearch(title).includes(needle);
    const haystack = consultationMetadataSearchText({
      id: row.id, registrationNumber: row.registrationNumber, ownerOrg: row.ownerOrg,
      institution: { en: row.institutionEn, fr: row.institutionFr },
      status: { label: { en: row.statusLabelEn, fr: row.statusLabelFr } },
      statusCode: row.statusCode,
      editions: { en: { title: row.titleEn }, fr: { title: row.titleFr } },
      subjects, partnerDepartments,
    }, input.language);
    if (!haystack.includes(needle)) return null;
    const dates = { start: row.startDate, end: row.endDate };
    const state = stateAsOf(dates, asOf).state;
    if (input.state && state !== input.state) return null;
    const link = consultationMetadataLink({
      published: '',
      url: (input.language === 'en' ? row.profileUrlEn : row.profileUrlFr) ?? null,
      kind: input.language === 'en' ? row.profileKindEn : row.profileKindFr,
      unwrapped: null,
    });
    const item = ConsultationSearchItemSchema.parse({
      id: row.id,
      registrationNumber: row.registrationNumber,
      ownerOrg: row.ownerOrg,
      institution: { en: row.institutionEn, fr: row.institutionFr },
      language: input.language,
      title,
      ...link,
      dates,
      state,
      statusCode: row.statusCode,
      status: { code: row.statusCode, label: { en: row.statusLabelEn, fr: row.statusLabelFr },
        inferred: row.statusInferred },
      editions: (['en', 'fr'] as const).filter(language => Boolean(language === 'en' ? row.titleEn : row.titleFr)),
    });
    return { titleMatch, item };
  }).filter((entry): entry is { titleMatch: boolean; item: z.infer<typeof ConsultationSearchItemSchema> } => entry !== null);
  ranked.sort((a, b) => Number(b.titleMatch) - Number(a.titleMatch)
    || String(b.item.dates.start ?? '').localeCompare(String(a.item.dates.start ?? ''))
    || a.item.id.localeCompare(b.item.id));
  const page = ranked.slice(input.offset, input.offset + input.limit + 1);
  const items = page.slice(0, input.limit).map(({ item }) => item);
  const response = ConsultationSearchResponseSchema.parse({
    source: CONSULTATION_SOURCE, observedAt: meta.observedAt, asOf, rights: consultationRights(), items,
    nextOffset: page.length > input.limit ? input.offset + input.limit : null,
  });
  assertMetadataOnlyResponse(CONSULTATIONS_CANADA.id, response);
  return response;
}

export async function lookupConsultation(db: D1Database, id: string, asOf: string) {
  const [metaResult, recordResult, revisionsResult] = await Promise.all([
    catalogue(db).first<Record<string, unknown>>(),
    db.prepare(`SELECT id, observed_at AS observedAt, first_observed_at AS firstObservedAt,
      revision, removed_at AS removedAt, facts_json
      FROM consultations_records WHERE id=?`).bind(id).first<Record<string, unknown>>(),
    db.prepare(`SELECT observed_at AS observedAt, revision, event, changed_fields_json AS changedFields
      FROM consultations_revisions WHERE id=? ORDER BY observed_at DESC, revision DESC`).bind(id)
      .all<Record<string, unknown>>(),
  ]);
  const meta = catalogueMeta(metaResult ?? undefined);
  let item = null;
  if (recordResult) {
    const facts = ConsultationFactsSchema.parse(json(recordResult.facts_json));
    if (recordResult.id !== facts.id) throw new Error('Consultation record identity mismatch.');
    item = consultationMetadataRecord(facts, {
      firstObservedAt: String(recordResult.firstObservedAt),
      lastObservedAt: String(recordResult.observedAt),
      revision: nonNegativeInt(recordResult.revision, 'revision'),
      removedAt: recordResult.removedAt === null || recordResult.removedAt === undefined
        ? null : String(recordResult.removedAt),
    });
  }
  const revisions = revisionsResult.results.map(row => {
    const parsed = ConsultationRevisionSchema.parse({
      observedAt: row.observedAt,
      revision: nonNegativeInt(row.revision, 'revision'),
      event: row.event,
      changedFields: json(row.changedFields),
    });
    return { ...parsed, changedFields: filterMetadataChangedFields(parsed.changedFields) };
  });
  const response = ConsultationLookupResponseSchema.parse({
    source: CONSULTATION_SOURCE, observedAt: meta.observedAt, asOf, rights: consultationRights(), item, revisions,
  });
  assertMetadataOnlyResponse(CONSULTATIONS_CANADA.id, response);
  return response;
}

/** Staging keeps current rows in consultation_items behind the consultations_records view. */
export async function consultationHasBaseItemsTable(db: D1Database) {
  try {
    const row = await db.prepare(`SELECT 1 AS present FROM sqlite_master
      WHERE type='table' AND name='consultation_items' LIMIT 1`).first<{ present: number }>();
    return Boolean(row);
  } catch { return false; }
}

export async function readConsultationCoverage(db: D1Database, institution: string | undefined, asOf: string) {
  const meta = catalogueMeta(await readConsultationCatalogueMeta(db));
  const useBase = await consultationHasBaseItemsTable(db);
  const ownerFilter = institution ? 'AND owner_org=?' : '';
  const ownerBindings = institution ? [institution, institution, institution] : [];
  // Keep descriptions and search indexes inside D1. Materialize only the fields
  // needed by the status histogram and the catalogue-wide totals.
  const row = useBase
    ? await db.prepare(`WITH current AS MATERIALIZED (
        SELECT json_extract(i.facts_json,'$.statusCode') AS status_code,
          CASE WHEN i.start_date IS NULL OR i.end_date IS NULL THEN 'unknown'
            WHEN ? < (i.start_date || 'T00:00:00.000Z') THEN 'planned'
            WHEN ? > (i.end_date || 'T23:59:59.999Z') THEN 'closed'
            ELSE 'open' END AS state,
          julianday(COALESCE(i.last_seen_before_removal, ?)) < julianday(?) AS stale,
          json_extract(i.facts_json,'$.reportAvailableOnline') AS report_available,
          json_extract(i.facts_json,'$.editions.en.profile.kind') AS profile,
          coalesce(json_extract(i.facts_json,'$.editions.fr.title'),'')='' AS missing_title,
          coalesce(json_extract(i.facts_json,'$.editions.fr.description'),'')='' AS missing_description
        FROM consultation_items i WHERE i.removed_at IS NULL ${institution ? 'AND i.owner_org=?' : ''}
      )
      SELECT count(*) AS total,
        count(*) FILTER (WHERE state='open') AS open, count(*) FILTER (WHERE state='planned') AS planned,
        count(*) FILTER (WHERE state='closed') AS closed, count(*) FILTER (WHERE state='unknown') AS unknown,
        count(*) FILTER (WHERE stale) AS stale, count(*) FILTER (WHERE report_available=1) AS available,
        count(*) FILTER (WHERE missing_title) AS missingTitleFr,
        count(*) FILTER (WHERE missing_description) AS missingDescriptionFr,
        count(*) FILTER (WHERE profile='official') AS official,
        count(*) FILTER (WHERE profile='third-party-wrapper') AS wrapped,
        count(*) FILTER (WHERE profile='missing') AS missing, count(*) FILTER (WHERE profile='unparsable') AS unparsable,
        (SELECT json_group_object(status_code, n) FROM (SELECT status_code, count(*) AS n FROM current GROUP BY status_code)) AS statuses,
        (SELECT count(*) FROM consultation_items WHERE removed_at IS NOT NULL ${ownerFilter}) AS removed,
        (SELECT count(*) FROM consultations_revisions r ${institution
          ? 'JOIN consultation_items c ON c.id=r.id WHERE c.owner_org=?' : ''}) AS revisions
      FROM current`).bind(asOf, asOf, meta.observedAt, meta.observedAt, ...ownerBindings)
        .first<Record<string, unknown>>()
    : await db.prepare(`WITH current AS MATERIALIZED (
        SELECT status_code, ${stateSql} AS state, julianday(observed_at) < julianday(?) AS stale,
          report_available, json_extract(facts_json,'$.editions.en.profile.kind') AS profile,
          coalesce(json_extract(facts_json,'$.editions.fr.title'),'')='' AS missing_title,
          coalesce(json_extract(facts_json,'$.editions.fr.description'),'')='' AS missing_description
        FROM consultations_records WHERE removed_at IS NULL ${ownerFilter}
      )
      SELECT count(*) AS total,
        count(*) FILTER (WHERE state='open') AS open, count(*) FILTER (WHERE state='planned') AS planned,
        count(*) FILTER (WHERE state='closed') AS closed, count(*) FILTER (WHERE state='unknown') AS unknown,
        count(*) FILTER (WHERE stale) AS stale, count(*) FILTER (WHERE report_available=1) AS available,
        count(*) FILTER (WHERE missing_title) AS missingTitleFr,
        count(*) FILTER (WHERE missing_description) AS missingDescriptionFr,
        count(*) FILTER (WHERE profile='official') AS official,
        count(*) FILTER (WHERE profile='third-party-wrapper') AS wrapped,
        count(*) FILTER (WHERE profile='missing') AS missing, count(*) FILTER (WHERE profile='unparsable') AS unparsable,
        (SELECT json_group_object(status_code, n) FROM (SELECT status_code, count(*) AS n FROM current GROUP BY status_code)) AS statuses,
        (SELECT count(*) FROM consultations_records WHERE removed_at IS NOT NULL ${ownerFilter}) AS removed,
        (SELECT count(*) FROM consultations_revisions r ${institution
          ? 'JOIN consultations_records c ON c.id=r.id WHERE c.owner_org=?' : ''}) AS revisions
      FROM current`).bind(asOf, asOf, meta.observedAt, ...ownerBindings)
        .first<Record<string, unknown>>();
  if (!row) throw new Error('Consultation coverage totals are unavailable.');
  const response = ConsultationCoverageSchema.parse({
    source: CONSULTATION_SOURCE, observedAt: meta.observedAt, rights: consultationRights(),
    csvSha256: meta.csvSha256, schemaSha256: meta.schemaSha256,
    counts: { total: row.total, byState: { open: row.open, planned: row.planned, closed: row.closed, unknown: row.unknown },
      statusCodes: row.statuses === null || row.statuses === undefined ? {} : json(row.statuses),
      removed: row.removed, stale: row.stale },
    editions: { missingDescriptionFr: row.missingDescriptionFr, missingTitleFr: row.missingTitleFr,
      profileLinkKinds: { official: row.official, 'third-party-wrapper': row.wrapped, missing: row.missing, unparsable: row.unparsable } },
    reports: { available: row.available }, revisions: { total: row.revisions },
  });
  assertMetadataOnlyResponse(CONSULTATIONS_CANADA.id, response);
  return response;
}

async function readPublished<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); }
  catch (error) {
    if (error instanceof AccessError || error instanceof RequestInputError) throw error;
    throw new AccessError('RETRIEVAL_UNAVAILABLE', 'Unable to read the consultation catalogue.', 503);
  }
}

export function prepareConsultations(url: URL) {
  if (url.pathname === CONSULTATIONS_OPENAPI_PATH) return undefined;
  if (url.pathname === `${CONSULTATIONS_API_PATH}/coverage`) {
    return (env: Env) => {
      if (env.CONSULTATIONS_PREVIEW !== 'on') throw new AccessError('UNSUPPORTED_COVERAGE', 'The consultations preview is disabled.', 501);
      const db = env.CONSULTATIONS_DB ?? env.CIVIC_DB;
      if (!db) throw new AccessError('RETRIEVAL_UNAVAILABLE', 'Consultation storage is unavailable.', 503);
      const input = args(url.searchParams, ConsultationCoverageQuery, 'coverage');
      const asOf = instant(input.asOf);
      return () => readPublished(() => readConsultationCoverage(db, input.institution, asOf));
    };
  }
  if (url.pathname === CONSULTATIONS_API_PATH) {
    return (env: Env) => {
      if (env.CONSULTATIONS_PREVIEW !== 'on') throw new AccessError('UNSUPPORTED_COVERAGE', 'The consultations preview is disabled.', 501);
      const db = env.CONSULTATIONS_DB ?? env.CIVIC_DB;
      if (!db) throw new AccessError('RETRIEVAL_UNAVAILABLE', 'Consultation storage is unavailable.', 503);
      const input = args(url.searchParams, ConsultationSearchQuery, 'search');
      const asOf = instant(input.asOf);
      return () => readPublished(() => search(db, input, asOf));
    };
  }
  const match = new RegExp(`^${CONSULTATIONS_API_PATH}/([^/]+)$`).exec(url.pathname);
  if (!match || match[1] === 'openapi.json') return undefined;
  return (env: Env) => {
    if (env.CONSULTATIONS_PREVIEW !== 'on') throw new AccessError('UNSUPPORTED_COVERAGE', 'The consultations preview is disabled.', 501);
    const db = env.CONSULTATIONS_DB ?? env.CIVIC_DB;
    if (!db) throw new AccessError('RETRIEVAL_UNAVAILABLE', 'Consultation storage is unavailable.', 503);
    const id = match[1] ?? '';
    // The registration keeps the publisher's case: `c-ISC0016` and `c-isc0016` are different consultations.
    if (!/^[a-z0-9.-]+_[A-Za-z0-9.-]+$/.test(id)) throw new RequestInputError('Invalid consultation identifier.');
    const input = args(url.searchParams, ConsultationLookupQuery, 'lookup');
    const asOf = instant(input.asOf);
    return () => readPublished(() => lookupConsultation(db, id, asOf));
  };
}
