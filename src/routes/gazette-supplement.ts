import { attributionFor } from '@chester-hill-solutions/corpus';
import { AccessError } from '../access';
import { GazetteSupplementRecordSchema, isVerifiedGazetteSupplementRecord, type GazetteSupplementIssueKey } from '../corpora/gazette-supplement';
import { CANADA_GAZETTE } from '../corpora/policies';
import { normalizeForSearch } from '../text';
import { GazetteSupplementCoverageSchema, GazetteSupplementLookupResponseSchema, GazetteSupplementSearchResponseSchema,
  type GazetteSearchRequest } from './gazette-contract';

type EditionRow = { issue_date: string; volume: number; supplement_number: number; record_count: number };
type RecordRow = { id: string; payload: string };

function recordFromRow(row: RecordRow) {
  const value = GazetteSupplementRecordSchema.safeParse(JSON.parse(row.payload));
  if (!value.success || value.data.id !== row.id || !isVerifiedGazetteSupplementRecord(value.data)) {
    throw new AccessError('RETRIEVAL_UNAVAILABLE', 'The Gazette supplement record failed source validation.', 503);
  }
  return { ...value.data, source: CANADA_GAZETTE.publisher, redistribution: CANADA_GAZETTE.redistribution,
    attribution: attributionFor(CANADA_GAZETTE) };
}

async function readSupplements(db: D1Database, language: 'en' | 'fr', scope: string, values: (string | number)[],
  filter: { sql: 'id = ?' | 'instr(search_text, ?) > 0'; value: string; limit: number }) {
  const [editions, records] = await db.batch<EditionRow | RecordRow>([
    db.prepare(`SELECT issue_date, volume, supplement_number, COUNT(*) AS record_count FROM gazette_supplement_records
      WHERE ${scope} GROUP BY issue_date, volume, supplement_number ORDER BY issue_date DESC, volume DESC, supplement_number DESC`).bind(...values),
    db.prepare(`SELECT id, payload FROM gazette_supplement_records WHERE (${scope}) AND ${filter.sql}
      ORDER BY issue_date DESC, volume DESC, supplement_number DESC, id LIMIT ?`).bind(...values, filter.value, filter.limit),
  ]).catch(() => { throw new AccessError('RETRIEVAL_UNAVAILABLE', 'The Gazette supplement store is unavailable.', 503); });
  if (!editions.results.length) throw new AccessError('UNSUPPORTED_COVERAGE', 'The requested Gazette supplements are outside persisted coverage.', 501);
  const coverage = GazetteSupplementCoverageSchema.parse({ part: 'II', editionType: 'supplement', language, available: true,
    issues: (editions.results as EditionRow[]).map((row) => ({ issueDate: row.issue_date, volume: row.volume,
      supplementNumber: row.supplement_number, recordCount: row.record_count })) });
  return { coverage, items: (records.results as RecordRow[]).map(recordFromRow) };
}

export async function searchGazetteSupplements(db: D1Database, query: GazetteSearchRequest) {
  if (query.part === 'I') throw new AccessError('UNSUPPORTED_COVERAGE', 'Gazette supplement coverage is limited to Part II.', 501);
  const predicates = ['language = ?'];
  const values: string[] = [query.language];
  if (query.since) { predicates.push('issue_date >= ?'); values.push(query.since); }
  if (query.until) { predicates.push('issue_date <= ?'); values.push(query.until); }
  const { coverage, items } = await readSupplements(db, query.language, predicates.join(' AND '), values,
    { sql: 'instr(search_text, ?) > 0', value: normalizeForSearch(query.topic), limit: query.limit });
  return GazetteSupplementSearchResponseSchema.parse({ items, count: items.length, coverage: [coverage] });
}

export async function lookupGazetteSupplement(db: D1Database, id: string, key: GazetteSupplementIssueKey) {
  const { coverage, items } = await readSupplements(db, key.language, 'language = ? AND issue_date = ? AND volume = ? AND supplement_number = ?',
    [key.language, key.issueDate, key.volume, key.supplementNumber], { sql: 'id = ?', value: id, limit: 1 });
  if (!items[0]) throw new AccessError('NOT_FOUND', 'No Gazette supplement record has that ID.', 404);
  return GazetteSupplementLookupResponseSchema.parse({ item: items[0], coverage });
}
