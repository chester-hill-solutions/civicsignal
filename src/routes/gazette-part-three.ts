import { attributionFor } from '@chester-hill-solutions/corpus';
import { z } from 'zod';
import { AccessError } from '../access';
import { GAZETTE_PART_THREE_INTERNAL_PATH, GazettePartThreeLookup } from '../corpora/gazette-part-three';
import { CANADA_GAZETTE } from '../corpora/policies';
import { readJsonBody, RequestInputError } from '../http';
import type { Env } from '../types';
import { GAZETTE_PATHS, GazettePartThreeRequestSchema, GazettePartThreeResponseSchema } from './gazette-contract';

type CitationQuery = z.output<typeof GazettePartThreeRequestSchema>;

async function lookup(binding: Fetcher, { statuteYear, chapter, language }: CitationQuery) {
  const url = new URL(GAZETTE_PART_THREE_INTERNAL_PATH, 'https://gazette.internal');
  url.searchParams.set('statuteYear', String(statuteYear));
  url.searchParams.set('chapter', String(chapter));
  let data: z.output<typeof GazettePartThreeLookup> | undefined;
  let status: number;
  try {
    const response = await binding.fetch(new Request(url));
    status = response.status;
    if (status === 200) data = GazettePartThreeLookup.parse(await readJsonBody(response, 32 * 1024));
    else await response.body?.cancel();
  } catch {
    throw new AccessError('RETRIEVAL_UNAVAILABLE', 'The Gazette Part III citation could not be verified.', 503);
  }
  if (status === 404) throw new AccessError('NOT_FOUND', 'No matching chapter appears in the latest verified Part III issue.', 404);
  if (!data || data.record.statuteYear !== statuteYear || data.record.chapter !== chapter) {
    throw new AccessError('RETRIEVAL_UNAVAILABLE', 'The Gazette Part III citation could not be verified.', 503);
  }
  const { issue, record } = data;
  const edition = record.editions[language];
  return GazettePartThreeResponseSchema.parse({
    item: { part: issue.part, statuteYear, chapter, language, title: edition.title, citation: edition.citation,
      citationUrl: edition.justiceUrl, source: CANADA_GAZETTE.publisher, redistribution: CANADA_GAZETTE.redistribution,
      attribution: attributionFor(CANADA_GAZETTE) },
    coverage: { scope: 'latest-verified-issue', volume: issue.volume, number: issue.number,
      nominalVolumeYear: issue.nominalVolumeYear, publicationDate: issue.publicationDate,
      gazetteIndexUrl: issue.indexUrls[language], gazettePdfUrl: issue.pdfUrl },
  });
}

export function prepareGazettePartThree(url: URL) {
  if (url.pathname !== GAZETTE_PATHS.partThree) return undefined;
  return (env: Env) => {
    if (env.GAZETTE_PART_THREE_PREVIEW !== 'on') {
      throw new AccessError('UNSUPPORTED_COVERAGE', 'Gazette Part III preview is disabled on this deployment.', 501);
    }
    if (url.search.length > 256 || url.searchParams.size !== 3) {
      throw new RequestInputError('Supply statuteYear, chapter and language once each.');
    }
    const query = GazettePartThreeRequestSchema.safeParse(Object.fromEntries(url.searchParams));
    if (!query.success) throw new RequestInputError(`${query.error.issues[0]?.path.join('.') || 'query'} is invalid.`);
    const binding = env.GAZETTE_PART_THREE;
    if (!binding) throw new AccessError('RETRIEVAL_UNAVAILABLE', 'The Gazette Part III archive is unavailable.', 503);
    return () => lookup(binding, query.data);
  };
}
