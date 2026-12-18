import { z } from 'zod';
import { AccessError } from '../access';
import { FundingCatalogueCoverage, FundingEdition, FundingLanguage, FundingLookupResponse,
  FundingMetadataEdition, FundingSearchHit, FundingSearchResponse, FundingSource, FundingStatus,
  FundingVersionsResponse } from '../corpora/funding';
import { fundingMetadataSearchText } from '../corpora/funding-publication';
import { assertMetadataOnlyResponse, fundingRights } from '../corpora/metadata-scope';
import { FUNDING_CANADA } from '../corpora/policies';
import { RequestInputError } from '../http';
import { normalizeForSearch } from '../text';
import type { Env } from '../types';

export const FUNDING_API_PATH = '/api/funding-programs';
export const FUNDING_OPENAPI_PATH = `${FUNDING_API_PATH}/openapi.json`;
const pageNumber = z.string().regex(/^\d{1,9}$/).transform(Number);
export const FundingCoverageQuery = z.strictObject({ source: FundingSource });
export const FundingLookupQuery = z.strictObject({ language: FundingLanguage });
export const FundingListQuery = z.strictObject({
  source: FundingSource,
  language: FundingLanguage,
  query: z.string().trim().min(1).max(300).optional(),
  status: FundingStatus.optional(),
  offset: pageNumber.default(0),
  limit: pageNumber.pipe(z.number().int().min(1).max(100)).default(25),
  revision: z.string().min(1).max(200).optional(),
});
export const FundingVersionsQuery = z.strictObject({
  language: FundingLanguage,
  offset: pageNumber.default(0),
  limit: pageNumber.pipe(z.number().int().min(1).max(100)).default(25),
  revision: z.string().min(1).max(200).optional(),
});

function args<T>(params: URLSearchParams, schema: z.ZodType<T>, name: string): T {
  const raw = Object.fromEntries(params);
  if (Object.keys(raw).length !== params.size) throw new RequestInputError('Supply each parameter once.');
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new RequestInputError(`Invalid funding ${name} parameters.`);
  return parsed.data;
}

function json(value: unknown) { return typeof value === 'string' ? JSON.parse(value) as unknown : value; }
const catalogueHeadSchema = z.object({
  observedAt: z.iso.datetime({ offset: true }),
  revision: z.string().min(1),
});
function catalogueHead(row: unknown) {
  return catalogueHeadSchema.parse(z.record(z.string(), z.unknown()).parse(row));
}
function readFullEdition(row: Record<string, unknown>) {
  const { sections_json, ...edition } = row;
  return FundingEdition.parse({ ...edition, sections: json(sections_json) });
}
function catalogue(db: D1Database, source: z.infer<typeof FundingSource>) {
  return db.prepare(`SELECT source, observed_at AS observedAt, revision, indexes_json, gaps_json
    FROM funding_catalogues WHERE source=?`).bind(source);
}
type CoverageTotals = { records: number; en: { total: number; searchable: number; metadataOnly: number };
  fr: { total: number; searchable: number; metadataOnly: number } };
function coverage(source: z.infer<typeof FundingSource>, rows: unknown[], totals: CoverageTotals) {
  if (!rows.length) throw new AccessError('UNSUPPORTED_COVERAGE', 'No published funding inventory for this source.', 501);
  const row = z.record(z.string(), z.unknown()).parse(rows[0]);
  const { indexes_json, gaps_json, ...catalogueRow } = row;
  const response = FundingCatalogueCoverage.parse({ ...catalogueRow, rights: fundingRights(),
    indexes: json(indexes_json), gaps: json(gaps_json), records: totals.records,
    recordsPerLanguage: { en: totals.en, fr: totals.fr } });
  assertMetadataOnlyResponse(FUNDING_CANADA.id, response);
  return response;
}

export async function listFundingPrograms(db: D1Database, input: z.output<typeof FundingListQuery>) {
  const statusClause = input.status ? ' AND f.status=?' : '';
  const statement = db.prepare(`SELECT f.id, f.revision, f.language, f.title, f.url, f.status,
    f.status_text AS statusText, f.availability
    FROM funding_editions AS f WHERE f.source=? AND f.language=?${statusClause}
    ORDER BY f.title COLLATE NOCASE, f.id`)
    .bind(input.source, input.language, ...(input.status ? [input.status] : []));
  const [inventory, rows] = await db.batch<Record<string, unknown>>([catalogue(db, input.source), statement]);
  if (!inventory.results.length) throw new AccessError('UNSUPPORTED_COVERAGE', 'No published funding inventory for this source.', 501);
  const head = catalogueHead(inventory.results[0]);
  if (input.revision && input.revision !== head.revision) throw new RequestInputError('The funding inventory revision changed. Restart pagination.');
  const editions = rows.results.map(row => FundingSearchHit.parse(row));
  const needle = input.query ? normalizeForSearch(input.query) : '';
  const matched = editions.filter(item => !needle || fundingMetadataSearchText(item).includes(needle));
  const page = matched.slice(input.offset, input.offset + input.limit + 1);
  const items = page.slice(0, input.limit);
  const response = FundingSearchResponse.parse({ source: input.source, observedAt: head.observedAt,
    revision: head.revision, rights: fundingRights(), items,
    nextOffset: page.length > input.limit ? input.offset + input.limit : null });
  assertMetadataOnlyResponse(FUNDING_CANADA.id, response);
  return response;
}

/** Private serving verification: reads full terms only for the internal service binding, never a public route. */
export async function readFundingEditionContent(db: D1Database, source: z.infer<typeof FundingSource>,
  id: string, language: z.infer<typeof FundingLanguage>) {
  const [inventory, row] = await db.batch<Record<string, unknown>>([
    catalogue(db, source),
    db.prepare(`SELECT id, revision, language, title, url, status, status_text AS statusText, availability, sections_json
      FROM funding_editions WHERE source=? AND id=? AND language=?`).bind(source, id, language),
  ]);
  if (!inventory.results.length) throw new AccessError('UNSUPPORTED_COVERAGE', 'No published funding inventory for this source.', 501);
  const head = catalogueHead(inventory.results[0]);
  const rowData = row.results[0] ? z.record(z.string(), z.unknown()).parse(row.results[0]) : undefined;
  return { source, observedAt: head.observedAt, revision: head.revision,
    item: rowData ? readFullEdition(rowData) : null };
}

export async function lookupFundingEdition(db: D1Database, source: z.infer<typeof FundingSource>, id: string,
  language: z.infer<typeof FundingLanguage>) {
  const [inventory, row] = await db.batch<Record<string, unknown>>([
    catalogue(db, source),
    db.prepare(`SELECT id, revision, language, title, url, status, status_text AS statusText, availability
      FROM funding_editions WHERE source=? AND id=? AND language=?`).bind(source, id, language),
  ]);
  if (!inventory.results.length) throw new AccessError('UNSUPPORTED_COVERAGE', 'No published funding inventory for this source.', 501);
  const head = catalogueHead(inventory.results[0]);
  const item = row.results[0] ? FundingMetadataEdition.parse(row.results[0]) : null;
  const response = FundingLookupResponse.parse({ source, observedAt: head.observedAt,
    revision: head.revision, rights: fundingRights(), item });
  assertMetadataOnlyResponse(FUNDING_CANADA.id, response);
  return response;
}

async function versions(db: D1Database, source: z.infer<typeof FundingSource>, id: string,
  input: z.output<typeof FundingVersionsQuery>) {
  const inventory = await catalogue(db, source).all<Record<string, unknown>>();
  if (!inventory.results.length) throw new AccessError('UNSUPPORTED_COVERAGE', 'No published funding inventory for this source.', 501);
  const snapshot = catalogueHead(inventory.results[0]);
  if (input.revision && input.revision !== snapshot.revision) throw new RequestInputError('The funding inventory revision changed. Restart version pagination.');
  const versionRows = await db.prepare(`SELECT observed_at AS observedAt, revision, event, edition_json
    FROM funding_versions WHERE source=? AND id=? AND language=? AND observed_at<=?
    ORDER BY observed_at DESC, revision DESC LIMIT ? OFFSET ?`)
    .bind(source, id, input.language, snapshot.observedAt, input.limit + 1, input.offset)
    .all<Record<string, unknown>>();
  const items = versionRows.results.slice(0, input.limit).map(({ edition_json, ...row }) => {
    const record = z.record(z.string(), z.unknown()).parse(json(edition_json));
    const edition = FundingMetadataEdition.parse({
      id: record.id,
      ...(record.revision === undefined ? {} : { revision: record.revision }),
      language: record.language,
      title: record.title,
      url: record.url,
      status: record.status,
      statusText: record.statusText,
      availability: record.availability,
    });
    return { ...row, edition };
  });
  const response = FundingVersionsResponse.parse({ source, id, language: input.language,
    observedAt: snapshot.observedAt, revision: snapshot.revision, rights: fundingRights(), items,
    nextOffset: versionRows.results.length > input.limit ? input.offset + input.limit : null });
  assertMetadataOnlyResponse(FUNDING_CANADA.id, response);
  return response;
}

export async function readFundingCoverage(db: D1Database, source: z.infer<typeof FundingSource>) {
  const [meta, counts] = await db.batch<Record<string, unknown>>([catalogue(db, source),
    db.prepare(`SELECT count(*) AS total_count,
      count(*) FILTER (WHERE language='en') AS en_total,
      count(*) FILTER (WHERE language='en' AND availability='published') AS en_searchable,
      count(*) FILTER (WHERE language='en' AND availability='metadata-only') AS en_metadata,
      count(*) FILTER (WHERE language='fr') AS fr_total,
      count(*) FILTER (WHERE language='fr' AND availability='published') AS fr_searchable,
      count(*) FILTER (WHERE language='fr' AND availability='metadata-only') AS fr_metadata
      FROM funding_editions WHERE source=?`).bind(source)]);
  const count = z.record(z.string(), z.unknown()).parse(counts.results[0] ?? {});
  return coverage(source, meta.results, { records: Number(count.total_count ?? 0),
    en: { total: Number(count.en_total ?? 0), searchable: Number(count.en_searchable ?? 0), metadataOnly: Number(count.en_metadata ?? 0) },
    fr: { total: Number(count.fr_total ?? 0), searchable: Number(count.fr_searchable ?? 0), metadataOnly: Number(count.fr_metadata ?? 0) } });
}

export function prepareFunding(url: URL) {
  if (url.pathname === FUNDING_OPENAPI_PATH) return undefined;
  if (url.pathname === `${FUNDING_API_PATH}/coverage`) {
    return (env: Env) => {
      if (env.FUNDING_PREVIEW !== 'on') throw new AccessError('UNSUPPORTED_COVERAGE', 'The funding programme preview is disabled.', 501);
      const db = env.FUNDING_DB ?? env.CIVIC_DB;
      if (!db) throw new AccessError('RETRIEVAL_UNAVAILABLE', 'Funding catalogue storage is unavailable.', 503);
      const { source } = args(url.searchParams, FundingCoverageQuery, 'coverage');
      return () => readPublished(() => readFundingCoverage(db, source));
    };
  }
  const match = /^\/api\/funding-programs(?:\/([^/]+))?(?:\/(versions))?$/.exec(url.pathname);
  if (!match) return undefined;
  const id = match[1];
  const suffix = match[2];
  if (id === 'openapi.json' || (id === undefined && suffix)) return undefined;
  return (env: Env) => {
    if (env.FUNDING_PREVIEW !== 'on') throw new AccessError('UNSUPPORTED_COVERAGE', 'The funding programme preview is disabled.', 501);
    const db = env.FUNDING_DB ?? env.CIVIC_DB;
    if (!db) throw new AccessError('RETRIEVAL_UNAVAILABLE', 'Funding catalogue storage is unavailable.', 503);
    if (id === undefined) {
      const input = args(url.searchParams, FundingListQuery, 'list');
      return () => readPublished(() => listFundingPrograms(db, input));
    }
    const identity = /^(nserc|esdc)-[a-z0-9]+(?:-[a-z0-9]+)*$/.exec(id);
    if (!identity) throw new RequestInputError('Invalid funding programme identifier.');
    const source = identity[1] as z.infer<typeof FundingSource>;
    if (suffix === 'versions') {
      const input = args(url.searchParams, FundingVersionsQuery, 'versions');
      return () => readPublished(() => versions(db, source, id, input));
    }
    const input = args(url.searchParams, FundingLookupQuery, 'lookup');
    return () => readPublished(() => lookupFundingEdition(db, source, id, input.language));
  };
}

async function readPublished<T>(read: () => Promise<T>) {
  try { return await read(); }
  catch (error) {
    if (error instanceof AccessError || error instanceof RequestInputError) throw error;
    throw new AccessError('RETRIEVAL_UNAVAILABLE', 'Unable to read the funding catalogue.', 503);
  }
}
