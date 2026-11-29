import { attributionFor } from '@chester-hill-solutions/corpus';
import { AccessError } from '../access';
import { GazetteCorrectionSchema, canonicalGazetteRegistration, isVerifiedGazetteCorrection } from '../corpora/gazette-correction';
import { CANADA_GAZETTE } from '../corpora/policies';
import { RequestInputError } from '../http';
import type { Env } from '../types';
import { GAZETTE_PATHS, GazetteCorrectionRequestSchema, GazetteCorrectionResponseSchema } from './gazette-contract';
import { gazetteDatabase } from './gazette';

export function prepareGazetteCorrections(url: URL) {
  if (url.pathname !== GAZETTE_PATHS.corrections) return undefined;
  return (env: Env) => {
    const db = gazetteDatabase(env);
    if (url.search.length > 8192) throw new RequestInputError('The Gazette query is too long.');
    const fields = [...url.searchParams];
    const query = GazetteCorrectionRequestSchema.safeParse(Object.fromEntries(fields));
    const registration = query.success ? canonicalGazetteRegistration(query.data.registrationNumber) : undefined;
    if (fields.length !== 1 || !registration) throw new RequestInputError('Supply one Gazette registrationNumber.');
    return () => readGazetteCorrections(db, registration);
  };
}

async function readGazetteCorrections(db: D1Database, registrationNumber: string) {
  const rows = await db.prepare('SELECT issue_date, payload FROM gazette_corrections WHERE registration_number=? ORDER BY issue_date')
    .bind(registrationNumber).all<{ issue_date: string; payload: string }>()
    .catch(() => { throw new AccessError('RETRIEVAL_UNAVAILABLE', 'The Gazette correction store is unavailable.', 503); });
  if (!rows.results.length) throw new AccessError('NOT_FOUND', 'No verified Gazette correction for this registration.', 404);
  const items = rows.results.map((row) => {
    const item = GazetteCorrectionSchema.safeParse(JSON.parse(row.payload));
    if (!item.success || item.data.registrationNumber !== registrationNumber ||
        item.data.correction.issueDate !== row.issue_date || !isVerifiedGazetteCorrection(item.data)) {
      throw new AccessError('RETRIEVAL_UNAVAILABLE', 'The Gazette correction failed source validation.', 503);
    }
    return item.data;
  });
  return GazetteCorrectionResponseSchema.parse({ registrationNumber, scope: 'verified-corrections', items,
    source: CANADA_GAZETTE.publisher, redistribution: CANADA_GAZETTE.redistribution, attribution: attributionFor(CANADA_GAZETTE) });
}
