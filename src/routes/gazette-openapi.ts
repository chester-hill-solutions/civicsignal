import { attributionFor } from '@chester-hill-solutions/corpus';
import { z } from 'zod';
import { CANADA_GAZETTE } from '../corpora/policies';
import { ErrorEnvelopeSchema } from '../http';
import { gazetteRecordId } from '../corpora/gazette';
import { gazetteExtraRecordId } from '../corpora/gazette-extra';
import { sourceFeedOperation } from './source-feed-openapi';
import {
  GAZETTE_ERROR_CODES, GAZETTE_PATHS,
  GazetteRecordSchema, GazetteSearchSchema,
  GazetteAnyLookupResponseSchema, GazetteAnySearchResponseSchema,
  GazetteExtraCoverageSchema, GazetteExtraRecordResponseSchema,
  GazetteCorrectionRequestSchema, GazetteCorrectionResponseSchema,
  GazettePartThreeRequestSchema, GazettePartThreeResponseSchema,
} from './gazette-contract';

const example = {
  id: gazetteRecordId({ part: 'I', language: 'en', issueDate: '2026-04-25', volume: 160, issueNumber: 17 }, 'reg1'), part: 'I', language: 'en',
  issueDate: '2026-04-25', volume: 160, issueNumber: 17, kind: 'proposal',
  title: 'Order Amending the Export Control List',
  citationUrl: 'https://gazette.gc.ca/rp-pr/p1/2026/2026-04-25/html/reg1-eng.html',
  source: CANADA_GAZETTE.publisher,
  redistribution: 'metadata-only', attribution: attributionFor(CANADA_GAZETTE),
} satisfies z.input<typeof GazetteRecordSchema>;

const historicalExtraKey = { part: 'I', language: 'en', issueDate: '2015-08-06', volume: 149, extraNumber: 2 } as const;
const historicalExtra = {
  ...historicalExtraKey,
  id: gazetteExtraRecordId(historicalExtraKey, 'e22'), editionType: 'extra', kind: 'notice',
  title: 'Withdrawal of Three By-election Writs',
  citationUrl: 'https://gazette.gc.ca/rp-pr/p1/2015/2015-08-06-x2/html/extra2-eng.html#e22',
  source: CANADA_GAZETTE.publisher, redistribution: 'metadata-only', attribution: attributionFor(CANADA_GAZETTE),
} satisfies z.input<typeof GazetteExtraRecordResponseSchema>;
const historicalExtraCoverage = {
  part: historicalExtraKey.part, language: historicalExtraKey.language, editionType: 'extra', available: true,
  issues: [{ issueDate: historicalExtraKey.issueDate, volume: historicalExtraKey.volume, extraNumber: historicalExtraKey.extraNumber, recordCount: 2 }],
} satisfies z.input<typeof GazetteExtraCoverageSchema>;

function jsonSchema(schema: z.ZodType, input = false) {
  const { $schema, ...document } = z.toJSONSchema(schema, { io: input ? 'input' : 'output' });
  return document;
}

function response(description: string, schema: z.ZodType, examples?: Record<string, { summary: string; value: unknown }>) {
  return { description, content: { 'application/json': { schema: jsonSchema(schema),
    ...(examples ? { examples } : {}) } } };
}

export function gazetteOpenApi() {
  const errors = Object.fromEntries(Object.entries(GAZETTE_ERROR_CODES).map(([status, codes]) => [status,
    response(`Request failed with ${status}.`, ErrorEnvelopeSchema.extend({ code: z.enum(codes) }))]));
  const queryExamples: Record<keyof typeof GazetteSearchSchema.shape, string | number> = {
    topic: 'export control', part: 'I', language: 'en', editionType: 'regular', since: '2026-04-20', until: '2026-04-26', limit: 20,
  };
  const parameters = Object.entries(GazetteSearchSchema.shape).map(([field, schema]) => ({
    name: field, in: 'query', required: !schema.isOptional(), schema: jsonSchema(schema, true),
    example: queryExamples[field as keyof typeof queryExamples],
  }));
  const searchErrors = { ...errors };
  delete searchErrors['404'];
  const coverageExample = { part: 'I', language: 'en', available: true,
    issues: [{ issueDate: '2026-04-25', volume: 160, issueNumber: 17, recordCount: 22 }] };
  const partThreeParameters = Object.entries(GazettePartThreeRequestSchema.shape).map(([name, schema]) => ({
    name, in: 'query', required: true, schema: jsonSchema(schema, true),
  }));
  return {
    openapi: '3.1.0',
    info: { title: 'CivicSignal Canada Gazette API', version: '0.1.0',
      description: 'Metadata search and lookup for Canada Gazette Parts I and II and a separate Part III citation preview. Responses include edition coverage, titles, dates, identifiers and official links.' },
    servers: [{ url: '/' }],
    security: [{ workspaceKey: [] }],
    components: { securitySchemes: { workspaceKey: { type: 'http', scheme: 'bearer',
      description: 'Workspace API key with the civicsignal.retrieve capability.' } } },
    paths: {
      '/api/gazette/changes': sourceFeedOperation('gazette'),
      [GAZETTE_PATHS.corrections]: { get: {
        operationId: 'getGazetteCorrections', summary: 'Look up verified corrections by Gazette registration',
        description: 'Return original publication citations, correction dates and the publisher’s language disposition. Coverage is limited to verified correction records.',
        parameters: [{ name: 'registrationNumber', in: 'query', required: true,
          schema: jsonSchema(GazetteCorrectionRequestSchema.shape.registrationNumber, true), example: 'SOR/2023-240' }],
        responses: { 200: response('Verified correction history and source citations.', GazetteCorrectionResponseSchema), ...errors },
      } },
      [GAZETTE_PATHS.partThree]: { get: {
        operationId: 'getGazettePartThreeCitation', summary: 'Look up a statute chapter in the latest verified Gazette Part III issue',
        description: 'This operation requires the Part III preview and archive binding. Supply the statute year, chapter and edition language once each. A match returns the chapter citation, official Justice Laws link, and the Gazette issue index and PDF links. A successful lookup consumes one workspace unit.',
        parameters: partThreeParameters,
        responses: { 200: response('Chapter citation and verified Gazette issue metadata.', GazettePartThreeResponseSchema), ...errors },
      } },
      [GAZETTE_PATHS.search]: { get: {
        operationId: 'searchCanadaGazette', summary: 'Search Canada Gazette metadata',
        description: 'Search record titles in a selected language and optional Gazette part and inclusive publication date range. Omit editionType for regular issues. Use extra for numbered extras or supplement for separately identified Part II supplements. Coverage lists the persisted editions available on this deployment, including historical editions when loaded. A valid search consumes one workspace unit.',
        parameters,
        responses: { 200: response('Metadata records and per-part coverage.', GazetteAnySearchResponseSchema,
          { regularIssue: { summary: 'Regular issue proposal', value: { items: [example], count: 1, coverage: [coverageExample] } },
            historicalExtra: { summary: '2015 numbered extra notice', value: { items: [historicalExtra], count: 1, coverage: [historicalExtraCoverage] } } }), ...searchErrors },
      } },
      [`${GAZETTE_PATHS.search}/{id}`]: { get: {
        operationId: 'getCanadaGazetteRecord', summary: 'Look up a Gazette record by ID',
        description: 'Resolve an ID returned by search and return its metadata and official source link. The lookup includes coverage for the record’s issue. A link to a specific notice keeps the official HTML fragment. A successful lookup consumes one workspace unit.',
        parameters: [{ name: 'id', in: 'path', required: true,
          schema: jsonSchema(GazetteRecordSchema.shape.id, true), example: example.id }],
        responses: { 200: response('Metadata record and issue coverage.', GazetteAnyLookupResponseSchema,
          { regularIssue: { summary: 'Regular issue proposal', value: { item: example, coverage: coverageExample } },
            historicalExtra: { summary: '2015 notice with official section citation', value: { item: historicalExtra, coverage: historicalExtraCoverage } } }), ...errors },
      } },
    },
    'x-source-policy': { redistribution: CANADA_GAZETTE.redistribution,
      attribution: attributionFor(CANADA_GAZETTE) },
  };
}
